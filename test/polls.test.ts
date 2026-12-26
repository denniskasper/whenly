import assert from 'node:assert/strict'
import { describe, it, type TestContext } from 'node:test'
import { bands, Browser, DAY, ORIGIN, startApp, textOf, type OptionEntry } from './helpers.ts'

async function signedIn(t: TestContext) {
  const app = startApp(t)
  const organizer = new Browser(app)
  await organizer.signIn()
  return { app, organizer }
}

describe('creating a Poll', () => {
  it('gives it a link that shows it to anyone', async (t) => {
    const { app, organizer } = await signedIn(t)
    const path = await organizer.createPoll({
      title: 'Winter walk',
      description: 'Bring warm shoes.',
      options: [
        ['2026-03-14', 'brunch'],
        ['2026-03-21', ''],
      ],
    })

    const response = await new Browser(app).get(path)
    assert.equal(response.status, 200)
    const page = await response.text()
    assert.match(page, /<h1>Winter walk<\/h1>/)
    assert.match(page, /Bring warm shoes\./)
    assert.deepEqual(bands(page), ['Sat 14 March', 'brunch', 'Sat 21 March'])
  })
})

describe('access to Polls', () => {
  it('lets only the Organizer create them', async (t) => {
    const { app, organizer } = await signedIn(t)
    const friend = new Browser(app)

    const form = await friend.get('/polls/new')
    assert.equal(form.status, 303)
    assert.equal(form.headers.get('location'), '/')
    assert.equal((await friend.submitPoll()).status, 403)
    assert.match(await textOf(organizer.get('/')), /No polls yet/)
  })

  it('shows the page for sharing only to the Organizer', async (t) => {
    const { app, organizer } = await signedIn(t)
    const ready = (await organizer.submitPoll()).headers.get('location') ?? ''

    assert.equal((await organizer.get(ready)).status, 200)
    assert.equal((await new Browser(app).get(ready)).status, 303)
  })

  it('gives every Poll a different, long link', async (t) => {
    const { organizer } = await signedIn(t)
    const ids = [await organizer.createPoll(), await organizer.createPoll()].map((path) => path.split('/').at(-1) ?? '')

    assert.notEqual(ids[0], ids[1])
    // 128 bits take 22 characters of 6 bits.
    for (const id of ids) assert.match(id, /^[\w-]{22,}$/)
  })

  it('says so when a link is wrong', async (t) => {
    const { app } = await signedIn(t)

    for (const path of ['/polls/AAAAAAAAAAAAAAAAAAAAAA', '/polls/%00']) {
      const response = await new Browser(app).get(path)
      assert.equal(response.status, 404)
      assert.match(await response.text(), /This poll doesn’t exist/)
    }
  })
})

describe('the Poll page', () => {
  it('orders Options by day, then by the order in which they were added', async (t) => {
    const { organizer } = await signedIn(t)
    const path = await organizer.createPoll({
      options: [
        ['2026-04-02', ''],
        ['2026-03-14', 'dinner'],
        ['2026-03-09', ''],
        ['2026-03-14', 'brunch'],
      ],
    })

    const page = await textOf(organizer.get(path))
    assert.deepEqual(bands(page), ['Mon 9 March', 'Sat 14 March', 'dinner', 'Sat 14 March', 'brunch', 'Thu 2 April'])
  })

  it('adds the year only when it is not the current one', async (t) => {
    const { app, organizer } = await signedIn(t)
    const path = await organizer.createPoll({
      options: [
        ['2026-12-31', ''],
        ['2027-01-02', ''],
      ],
    })

    assert.deepEqual(bands(await textOf(organizer.get(path))), ['Thu 31 December', 'Sat 2 January 2027'])
    app.advance(365 * DAY)
    assert.deepEqual(bands(await textOf(organizer.get(path))), ['Thu 31 December 2026', 'Sat 2 January'])
  })

  it('shows everything entered as plain text', async (t) => {
    const { organizer } = await signedIn(t)
    const path = await organizer.createPoll({
      title: '<b>title</b>',
      description: '<img src=x onerror=alert(1)>',
      options: [
        ['2026-03-14', '<script>note</script>'],
        ['2026-03-15', ''],
      ],
    })

    for (const page of [await textOf(organizer.get(path)), await textOf(organizer.get('/'))]) {
      assert.match(page, /&lt;b&gt;title&lt;\/b&gt;/)
      assert.doesNotMatch(page, /<b>|<img|<script>note/)
    }
    assert.match(await textOf(organizer.get(path)), /&lt;script&gt;note/)

    const returned = await textOf(organizer.submitPoll({ options: [['2026-03-14', '"onfocus="alert(1)']] }))
    assert.match(returned, /value="&quot;onfocus=&quot;alert\(1\)"/)
  })

  it('keeps the title out of the page title that chat previews read', async (t) => {
    const { organizer } = await signedIn(t)
    const page = await textOf(organizer.get(await organizer.createPoll({ title: 'Winter walk' })))

    assert.match(page, /<title>Whenly<\/title>/)
    assert.match(page, /<meta property="og:title" content="Whenly">/)
  })

  it('gives chat previews the picture of Whenly, whether the Poll is open or closed', async (t) => {
    const { app, organizer } = await signedIn(t)
    const path = await organizer.createPoll()
    const messenger = new Browser(app)
    const check = async () => {
      // Messengers need the whole address, and most of them can't show an SVG.
      const [, picture = ''] = /<meta property="og:image" content="([^"]*)">/.exec(await textOf(messenger.get(path))) ?? []
      assert.equal(URL.parse(picture)?.origin, ORIGIN)
      const response = await messenger.get(new URL(picture).pathname)
      assert.equal(response.status, 200)
      assert.equal(response.headers.get('content-type'), 'image/png')
    }

    await check()
    await organizer.closePoll(path, 0)
    await check()
  })
})

describe('"Your polls"', () => {
  it('lists every Poll, newest first, with its number of Options', async (t) => {
    const { app, organizer } = await signedIn(t)
    const older = await organizer.createPoll({ title: 'Picnic' })
    app.advance(DAY)
    const newer = await organizer.createPoll({
      title: 'Game night',
      options: [
        ['2026-03-14', ''],
        ['2026-03-15', ''],
        ['2026-03-16', ''],
      ],
    })

    const page = await textOf(organizer.get('/'))
    assert.doesNotMatch(page, /No polls yet/)
    const listed = [...page.matchAll(/<a class="band" href="([^"]*)">\s*<h2>([^<]*)<\/h2>\s*<p>([^<]*)</g)]
    assert.deepEqual(
      listed.map((match) => match.slice(1)),
      [
        [newer, 'Game night', 'No votes yet, 3 options'],
        [older, 'Picnic', 'No votes yet, 2 options'],
      ],
    )
  })

  it('offers creating a Poll', async (t) => {
    const { organizer } = await signedIn(t)

    assert.match(await textOf(organizer.get('/')), /<a [^>]*href="\/polls\/new"[^>]*>New poll</)
    const form = await organizer.get('/polls/new')
    assert.equal(form.status, 200)
    assert.match(await form.text(), /<h1>New poll<\/h1>/)
  })
})

describe('a New poll form with a problem', () => {
  const entry = {
    title: 'Winter walk',
    description: 'Bring "warm" shoes.\nAnd tea.',
    options: [
      ['2026-03-14', 'brunch'],
      ['2026-03-14', 'dinner'],
      ['2027-01-02', ''],
    ] satisfies OptionEntry[],
  }
  const days = (count: number) =>
    Array.from({ length: count }, (_, index): OptionEntry => [`2026-05-${String(index + 1).padStart(2, '0')}`, ''])

  const refused: [string, Parameters<Browser['submitPoll']>[0], RegExp][] = [
    ['no title', { title: '' }, /Enter a title/],
    ['only spaces as title', { title: '   ' }, /Enter a title/],
    ['no Options', { options: [] }, /Add at least 2 options/],
    ['one Option', { options: days(1) }, /Add at least 2 options/],
    ['31 Options', { options: days(31) }, /at most 30 options/],
    ['a title of 101 characters', { title: 'x'.repeat(101) }, /Shorten the title to 100 characters/],
    ['a description of 1,001 characters', { description: 'x'.repeat(1001) }, /Shorten the description to 1,000 characters/],
    ['a Note of 61 characters', { options: [...days(1), ['2026-06-01', 'x'.repeat(61)]] }, /Shorten this note to 60 characters/],
    ['a repeated day and Note', { options: [['2026-03-14', 'brunch'], ['2026-03-14', ' brunch ']] }, /same day, start time and note/],
    ['a repeated day without Notes', { options: [['2026-03-14', ''], ['2026-03-14', '']] }, /same day, start time and note/],
  ]
  for (const [problem, change, message] of refused) {
    it(`is refused with a clear message: ${problem}`, async (t) => {
      const { organizer } = await signedIn(t)

      const response = await organizer.submitPoll({ ...entry, ...change })
      assert.equal(response.status, 422)
      assert.match(await response.text(), message)
      assert.match(await textOf(organizer.get('/')), /No polls yet/)
    })
  }

  it('keeps everything entered', async (t) => {
    const { organizer } = await signedIn(t)

    const page = await textOf(organizer.submitPoll({ ...entry, title: 'x'.repeat(101) }))
    const [form = ''] = page.split('<template')
    const values = (name: string) =>
      [...form.matchAll(new RegExp(`<input[^>]*name="${name}"[^>]*value="([^"]*)"`, 'g'))].map(([, value]) => value)
    assert.deepEqual(values('title'), ['x'.repeat(101)])
    assert.match(form, />Bring &quot;warm&quot; shoes\.\r?\nAnd tea\.<\/textarea>/)
    assert.deepEqual(values('day'), ['2026-03-14', '2026-03-14', '2027-01-02'])
    assert.deepEqual(values('note'), ['brunch', 'dinner', ''])
    assert.deepEqual(bands(form), ['Sat 14 March', 'Sat 14 March', 'Sat 2 January 2027'])
  })

  it('does not let the browser silently cut off text that is too long', async (t) => {
    const { organizer } = await signedIn(t)

    assert.doesNotMatch(await textOf(organizer.get('/polls/new')), /maxlength/)
  })

  it('is accepted at exactly the limits', async (t) => {
    const { organizer } = await signedIn(t)

    const path = await organizer.createPoll({
      title: 'x'.repeat(100),
      // Browsers send a line break as two characters but count it as one.
      description: `${'x'.repeat(499)}\r\n${'x'.repeat(500)}`,
      options: days(30).map(([day]) => [day, 'x'.repeat(60)]),
    })
    assert.equal(bands(await textOf(organizer.get(path))).length, 60)
  })

  it('ignores days that no calendar has', async (t) => {
    const { organizer } = await signedIn(t)

    for (const day of ['', 'soon', '2026-02-30', '2026-3-1', '2026-13-01']) {
      const response = await organizer.submitPoll({ options: [['2026-03-14', ''], [day, '']] })
      assert.match(await response.text(), /Add at least 2 options/, day)
    }
  })

  it('keeps each Note with its own day when a day is ignored', async (t) => {
    const { organizer } = await signedIn(t)

    const path = await organizer.createPoll({
      options: [
        ['soon', 'lost'],
        ['2026-03-14', 'brunch'],
        ['2026-03-15', 'dinner'],
      ],
    })
    assert.deepEqual(bands(await textOf(organizer.get(path))), ['Sat 14 March', 'brunch', 'Sun 15 March', 'dinner'])
  })
})

describe('scripts', () => {
  it('are served by Whenly on the pages that need them', async (t) => {
    const { organizer } = await signedIn(t)
    const ready = (await organizer.submitPoll()).headers.get('location') ?? ''

    for (const path of ['/polls/new', ready, await organizer.createPoll()]) {
      const [, script = ''] = /<script[^>]*src="([^"]*)"/.exec(await textOf(organizer.get(path))) ?? []
      const response = await organizer.get(script)
      assert.equal(response.status, 200)
      assert.match(response.headers.get('content-type') ?? '', /^text\/javascript/)
    }
  })
})
