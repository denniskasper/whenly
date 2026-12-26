import assert from 'node:assert/strict'
import { describe, it, type TestContext } from 'node:test'
import type { AppConfig } from '../src/app.ts'
import { Browser, editEntryOn, editFields, finalSectionOn, startApp, textOf, unescape } from './helpers.ts'

type AppFetch = NonNullable<AppConfig['fetch']>

const LINK = 'https://maps.app.goo.gl/abc123?g_st=ic&x=1'

/** Starts Whenly with a Poll that has a Place. */
async function startWithPlace(t: TestContext, place: string, mapLink: string) {
  const app = startApp(t)
  const organizer = new Browser(app)
  await organizer.signIn()
  const path = await organizer.createPoll({ place, mapLink })
  return { app, organizer, path }
}

/** What a page says about the Place, once for every time it does: the text and where it leads. */
function placesOn(page: string) {
  return [...page.matchAll(/<p class="place">(?:<a href="([^"]*)"[^>]*>)?([^<]*)</g)].map(([, link, text = '']) => ({
    text: unescape(text),
    link: link && unescape(link),
  }))
}

describe('the Place on the Poll page', () => {
  const entries: [string, { place: string; mapLink: string }, ReturnType<typeof placesOn>][] = [
    ['a name and a link', { place: 'Zoo Berlin', mapLink: LINK }, [{ text: 'Zoo Berlin', link: LINK }]],
    ['only a name', { place: 'Kim’s garden', mapLink: '' }, [{ text: 'Kim’s garden', link: undefined }]],
    ['only a link', { place: '', mapLink: LINK }, [{ text: 'Open map', link: LINK }]],
    ['neither', { place: ' ', mapLink: ' ' }, []],
  ]
  for (const [name, { place, mapLink }, shown] of entries) {
    it(`is shown to friends with ${name}, on an open and on a Closed Poll`, async (t) => {
      const { app, organizer, path } = await startWithPlace(t, place, mapLink)
      const friend = new Browser(app)

      const open = await textOf(friend.get(path))
      assert.deepEqual(placesOn(open), shown)
      assert.ok(open.indexOf('class="place"') < open.indexOf('class="band'), 'above the Options')

      await organizer.closePoll(path, 0)
      const closed = await textOf(friend.get(path))
      assert.deepEqual(placesOn(closed), shown)
      assert.deepEqual(placesOn(finalSectionOn(closed) ?? ''), shown)
    })
  }

  it('is below the title and description, or below the day and Note once the Poll is closed', async (t) => {
    const organizer = new Browser(startApp(t))
    await organizer.signIn()
    const path = await organizer.createPoll({ description: 'Bring snacks.', place: 'Zoo Berlin', options: [['2026-03-14', 'brunch'], ['2026-03-15', '']] })
    const isInOrder = (page: string, ...texts: string[]) => {
      const positions = texts.map((text) => page.indexOf(text))
      assert.ok(!positions.includes(-1), 'the page has every text')
      assert.deepEqual(positions, positions.toSorted((one, other) => one - other))
    }

    isInOrder(await textOf(organizer.get(path)), '<h1>', 'Bring snacks.', 'Zoo Berlin', 'Sat 14 March')
    await organizer.closePoll(path, 0)
    isInOrder(finalSectionOn(await textOf(organizer.get(path))) ?? '', 'Sat 14 March', 'brunch', 'Zoo Berlin', 'Add to calendar')
  })

  it('opens the map beside the Poll, without telling it which Poll', async (t) => {
    const { app, path } = await startWithPlace(t, 'Zoo Berlin', LINK)

    // Unsaved Answers would be gone if the map replaced the page.
    assert.match(await textOf(new Browser(app).get(path)), /<p class="place"><a [^>]*target="_blank" rel="noreferrer">/)
  })

  it('is never run as HTML', async (t) => {
    const place = `<b>"Kim's" & 🎲</b>`
    const link = `https://example.com/"><script>alert('🎲')</script>`
    const { app, path } = await startWithPlace(t, place, link)
    const page = await textOf(new Browser(app).get(path))

    assert.deepEqual(placesOn(page), [{ text: place, link }])
    for (const entered of [place, link]) assert.ok(!page.includes(entered))
  })
})

describe('entering a Place', () => {
  it('is offered below the description, for a new Poll and when editing', async (t) => {
    const { organizer, path } = await startWithPlace(t, '', '')

    for (const form of ['/polls/new', `${path}/edit`]) {
      const labels = [...(await textOf(organizer.get(form))).matchAll(/<label for="[^"]*">([^<]*)</g)].map(([, label]) => label)
      assert.deepEqual(labels, ['Title', 'Description (optional)', 'Place (optional)', 'Map link (optional)'])
    }
  })

  it('is possible at exactly the limits', async (t) => {
    const place = 'x'.repeat(100)
    const link = 'https://example.com/'.padEnd(2000, 'x')
    const { organizer, path } = await startWithPlace(t, place, link)

    assert.deepEqual(placesOn(await textOf(organizer.get(path))), [{ text: place, link }])
  })

  const refused: [string, { place?: string; mapLink?: string }, RegExp][] = [
    ['a name of 101 characters', { place: 'x'.repeat(101) }, /Shorten the place to 100 characters/],
    ['a link of 2,001 characters', { mapLink: 'https://example.com/'.padEnd(2001, 'x') }, /Shorten the map link to 2,000 characters/],
    ...['http://example.com', 'maps.app.goo.gl/abc', 'javascript:alert(1)//https://', 'https://', 'Zoo https://example.com', 'https://example.com Zoo'].map(
      (mapLink): [string, { mapLink: string }, RegExp] => [`the link “${mapLink}”`, { mapLink }, /Enter only a link that starts with https:\/\//],
    ),
  ]
  for (const [problem, change, message] of refused) {
    it(`is refused with a clear message, keeping everything entered: ${problem}`, async (t) => {
      const { organizer, path } = await startWithPlace(t, 'Zoo Berlin', LINK)
      const entry = { title: 'Game night', place: 'Kim’s garden', mapLink: 'https://example.com/', ...change }

      const { send } = await organizer.openEdit(path)
      for (const response of [await organizer.submitPoll(entry), await send(entry)]) {
        assert.equal(response.status, 422)
        const page = await response.text()
        assert.match(page, message)
        const { title, place, mapLink } = editEntryOn(page)
        assert.deepEqual({ title, place, mapLink }, entry)
      }
      assert.deepEqual(placesOn(await textOf(organizer.get(path))), [{ text: 'Zoo Berlin', link: LINK }])
    })
  }

  it('can be changed and cleared at any time, also on a Closed Poll', async (t) => {
    const { organizer, path } = await startWithPlace(t, 'Zoo Berlin', LINK)
    const change = async (place: string, mapLink: string) => {
      assert.equal((await organizer.editPoll(path, () => ({ place, mapLink }))).status, 303)
      return placesOn(await textOf(organizer.get(path)))
    }

    assert.deepEqual(await change('Kim’s garden', LINK), [{ text: 'Kim’s garden', link: LINK }])
    await organizer.closePoll(path, 0)
    assert.deepEqual(await change('', LINK), [{ text: 'Open map', link: LINK }])
    assert.deepEqual(await change('', ''), [])
  })

  it('is not lost when removing an answered Option has to be confirmed', async (t) => {
    const { app, organizer, path } = await startWithPlace(t, '', '')
    await organizer.editPoll(path, ({ options }) => ({ options: [...options, { id: '', day: '2026-03-20', note: '' }] }))
    await new Browser(app).vote(path, 'Kim', ['yes', 'yes', 'yes'])

    const question = await organizer.editPoll(path, ({ options }) => ({ place: 'Zoo "Berlin"', mapLink: LINK, options: options.slice(1) }))
    assert.equal(question.status, 200)
    const answer = editFields(editEntryOn(await question.text()))
    const kept = editEntryOn(await textOf(organizer.post(`${path}/edit`, [...answer, ['keep', 'yes']])))
    assert.deepEqual([kept.place, kept.mapLink], ['Zoo "Berlin"', LINK])

    assert.equal((await organizer.post(`${path}/edit`, answer)).status, 303)
    assert.deepEqual(placesOn(await textOf(organizer.get(path))), [{ text: 'Zoo "Berlin"', link: LINK }])
  })

  it('is not lost when the Options changed or the Poll was closed in the meantime', async (t) => {
    const { organizer, path } = await startWithPlace(t, '', '')
    const { entry, send } = await organizer.openEdit(path)
    const change = { place: 'Zoo Berlin', mapLink: LINK, options: entry.options.map((option) => ({ ...option, note: 'dinner' })) }
    const check = async () => {
      const response = await send(change)
      assert.equal(response.status, 409)
      const { place, mapLink } = editEntryOn(await response.text())
      assert.deepEqual([place, mapLink], ['Zoo Berlin', LINK])
    }

    await organizer.editPoll(path, ({ options }) => ({ options: [...options, { id: '', day: '2026-03-20', note: '' }] }))
    await check()
    await organizer.closePoll(path, 0)
    await check()
  })
})

describe('the name of a Place entered only as a link', () => {
  const SHORT = 'https://maps.app.goo.gl/abc123'
  const NAMED = 'https://www.google.com/maps/place/Pura+Vida+Almerimar/@36.7,-2.8,15z/data=!4m6'

  /** Starts Whenly with an internet in which each address forwards to another one. */
  async function startWithForwards(t: TestContext, forwards: Record<string, string>) {
    const asked: string[] = []
    const app = startApp(t, {
      fetch: (address) => {
        const link = address instanceof Request ? address.url : String(address)
        asked.push(link)
        const location = forwards[link]
        return Promise.resolve(location ? new Response(null, { status: 302, headers: { location } }) : new Response('A page'))
      },
    })
    const organizer = new Browser(app)
    await organizer.signIn()
    const shown = async (path: string) => placesOn(await textOf(new Browser(app).get(path)))[0]?.text
    return { app, organizer, asked, shown }
  }

  it('is found when the Poll is created, and nobody asks again when it is opened', async (t) => {
    const { organizer, asked, shown } = await startWithForwards(t, { [SHORT]: NAMED })
    const path = await organizer.createPoll({ mapLink: SHORT })

    assert.equal(await shown(path), 'Pura Vida Almerimar')
    assert.deepEqual(asked, [SHORT])
    assert.equal((await organizer.openEdit(path)).entry.place, 'Pura Vida Almerimar')
  })

  it('never ends up with another link that replaced a wrong one before saving', async (t) => {
    const { organizer, shown } = await startWithForwards(t, { [SHORT]: NAMED })
    const path = await organizer.createPoll()

    const { send } = await organizer.openEdit(path)
    for (const returned of [await organizer.submitPoll({ title: '', mapLink: SHORT }), await send({ title: '', mapLink: SHORT })]) {
      assert.equal(returned.status, 422)
      const { place, mapLink } = editEntryOn(await returned.text())
      assert.deepEqual([place, mapLink], ['', SHORT])
    }
    await organizer.editPoll(path, () => ({ mapLink: SHORT }))
    assert.equal(await shown(path), 'Pura Vida Almerimar')
  })

  for (const nameless of ['place/@36.7,-2.8,15z', 'place/?q=place_id:ChIJabc', '?q=loc:36.7,-2.8']) {
    it(`is not made up from what isn’t one: ${nameless}`, async (t) => {
      const { organizer, shown } = await startWithForwards(t, {})

      assert.equal(await shown(await organizer.createPoll({ mapLink: `https://www.google.com/maps/${nameless}` })), 'Open map')
    })
  }

  it('is found when the Poll is edited, and can be replaced', async (t) => {
    const { organizer, asked, shown } = await startWithForwards(t, { [SHORT]: NAMED })
    const path = await organizer.createPoll()

    await organizer.editPoll(path, () => ({ mapLink: SHORT }))
    assert.equal(await shown(path), 'Pura Vida Almerimar')
    await organizer.editPoll(path, () => ({ place: 'The beach bar' }))
    assert.equal(await shown(path), 'The beach bar')
    assert.deepEqual(asked, [SHORT])
  })

  const links: [string, string, string][] = [
    ['a full link', NAMED, 'Pura Vida Almerimar'],
    ['a link of another country', 'https://www.google.co.uk/maps/place/Caf%C3%A9+%22M%26M%22+%3Cb%3E/', 'Café "M&M" <b>'],
    ['a search', 'https://www.google.com/maps/search/?api=1&query=Zoo+Berlin', 'Zoo Berlin'],
    ['a link with an address', 'https://maps.google.com/?q=Zoo+Berlin,+Hardenbergplatz+8', 'Zoo Berlin, Hardenbergplatz 8'],
    ['a pin with coordinates', 'https://www.google.com/maps/place/36%C2%B042\'18.9%22N+2%C2%B048\'40.5%22W/@36.7,-2.8', 'Open map'],
    ['coordinates to search for', 'https://www.google.com/maps?q=36.7052,-2.8112', 'Open map'],
    ['a name that is too long', `https://www.google.com/maps/place/${'x'.repeat(101)}/`, 'Open map'],
    ['a broken name', 'https://www.google.com/maps/place/%E0%A4%A/', 'Open map'],
    ['a map without a place', 'https://www.google.com/maps/@36.7,-2.8,15z', 'Open map'],
    ['another site', 'https://example.com/maps/place/Zoo+Berlin/', 'Open map'],
    ['a site that looks like Google', 'https://www.google.com.example.com/maps/place/Zoo+Berlin/', 'Open map'],
  ]
  for (const [name, link, text] of links) {
    it(`is read from ${name}, without asking anyone: “${text}”`, async (t) => {
      const { organizer, asked, shown } = await startWithForwards(t, {})

      assert.equal(await shown(await organizer.createPoll({ mapLink: link })), text)
      assert.deepEqual(asked, [])
    })
  }

  it('is not looked for anywhere but on Google Maps', async (t) => {
    const inside = 'https://192.168.0.1/maps/place/Router/'
    const { organizer, asked, shown } = await startWithForwards(t, { [SHORT]: inside, [inside]: NAMED })

    assert.equal(await shown(await organizer.createPoll({ mapLink: SHORT })), 'Open map')
    assert.deepEqual(asked, [SHORT])
  })

  it('is given up on when links only forward to each other', async (t) => {
    const other = 'https://goo.gl/maps/xyz'
    const { organizer, asked, shown } = await startWithForwards(t, { [SHORT]: other, [other]: SHORT })

    assert.equal(await shown(await organizer.createPoll({ mapLink: SHORT })), 'Open map')
    assert.ok(asked.length < 10)
  })

  it('does not keep the Poll from being saved when Google fails or takes too long', async (t) => {
    const failures: AppFetch[] = [
      () => Promise.reject(new TypeError('fetch failed')),
      (_, init) => new Promise((_, reject) => init?.signal?.addEventListener('abort', () => reject(new Error('aborted')))),
    ]
    for (const fetch of failures) {
      const organizer = new Browser(startApp(t, { fetch }))
      await organizer.signIn()
      const start = performance.now()
      const path = await organizer.createPoll({ mapLink: SHORT })

      assert.ok(performance.now() - start < 4000)
      assert.deepEqual(placesOn(await textOf(organizer.get(path))), [{ text: 'Open map', link: SHORT }])
    }
  })

  it('still notices an Answer that comes in while Whenly waits for it', async (t) => {
    let answer = () => {}
    const waiting = new Promise<void>((resolve) => (answer = resolve))
    let isAsked = () => {}
    const asked = new Promise<void>((resolve) => (isAsked = resolve))
    const app = startApp(t, {
      fetch: async () => {
        isAsked()
        await waiting
        return new Response(null, { status: 302, headers: { location: NAMED } })
      },
    })
    const organizer = new Browser(app)
    await organizer.signIn()
    const path = await organizer.createPoll({ options: [['2026-03-14', ''], ['2026-03-15', ''], ['2026-03-16', '']] })

    const edit = organizer.editPoll(path, ({ options }) => ({ mapLink: SHORT, options: options.slice(1) }))
    await Promise.race([asked, edit])
    await new Browser(app).vote(path, 'Kim', ['yes', 'yes', 'yes'])
    answer()
    const page = await textOf(edit)
    assert.match(page, /Remove this option\?/)

    // The question carries the link along, so the name is found once more when it is confirmed.
    assert.equal((await organizer.post(`${path}/edit`, editFields(editEntryOn(page)))).status, 303)
    assert.equal(placesOn(await textOf(organizer.get(path)))[0]?.text, 'Pura Vida Almerimar')
  })
})
