import assert from 'node:assert/strict'
import { describe, it, type TestContext } from 'node:test'
import { Browser, calendarFileLinkOn, calendarLinkOn, finalSectionOn, SECOND, startApp, startPoll, textOf } from './helpers.ts'

type Property = [name: string, value: string]

/** Reads a calendar file like RFC 5545 says, and checks the rules that every line has to follow. */
function readCalendar(file: string): Property[] {
  assert.ok(file.endsWith('\r\n'))
  const lines = file.slice(0, -2).split('\r\n')
  for (const line of lines) {
    assert.ok(Buffer.byteLength(line) <= 75, `at most 75 bytes: ${line}`)
    // A tab is the only control character that a line may contain.
    assert.doesNotMatch(line, /(?!\t)\p{Cc}/u)
    assert.ok(line.isWellFormed() && !line.includes('\ufffd'), `whole characters: ${line}`)
  }
  return lines
    .join('\r\n')
    .replaceAll('\r\n ', '')
    .split('\r\n')
    .map((line) => {
      const separator = line.indexOf(':')
      assert.ok(separator > 0, line)
      return [line.slice(0, separator), line.slice(separator + 1)]
    })
}

/** Reads a text value back, which also has to have every special character escaped. */
function readText(value: string): string {
  assert.match(value, /^(?:[^\\;,]|\\[\\;,n])*$/)
  return value.replace(/\\(.)/g, (_, character: string) => (character === 'n' ? '\n' : character))
}

/** Creates a Poll, closes it with its first Option and returns its calendar file. */
async function fileFor(t: TestContext, entry: Parameters<Browser['createPoll']>[0]) {
  const organizer = new Browser(startApp(t))
  await organizer.signIn()
  const path = await organizer.createPoll(entry)
  await organizer.closePoll(path, 0)
  return textOf(organizer.addToCalendar(path))
}

function valueOf(file: string, property: string): string | undefined {
  return readCalendar(file).find(([name]) => name === property)?.[1]
}

describe('"Add to calendar"', () => {
  it('is shown with the Final Option of a Closed Poll, to friends and the Organizer', async (t) => {
    const { app, organizer, path } = await startPoll(t)
    const friend = new Browser(app)
    for (const browser of [friend, organizer]) assert.equal(calendarLinkOn(await textOf(browser.get(path))), undefined)

    await organizer.closePoll(path, 0)
    for (const browser of [friend, organizer]) {
      assert.ok(calendarLinkOn(finalSectionOn(await textOf(browser.get(path))) ?? ''))
      const response = await browser.addToCalendar(path)
      assert.equal(response.status, 200)
      assert.equal(response.headers.get('content-type'), 'text/calendar; charset=utf-8')
    }
  })

  it('gives no calendar file while the Poll is open, after it was reopened and for a wrong link', async (t) => {
    const { app, organizer, path } = await startPoll(t)
    const friend = new Browser(app)
    await organizer.closePoll(path, 0)
    const link = calendarLinkOn(await textOf(friend.get(path)))
    assert.ok(link)
    await organizer.reopenPoll(path)
    const open = await organizer.createPoll()

    for (const poll of [path, open]) {
      const response = await friend.get(link.replace(path, poll))
      assert.equal(response.status, 303)
      assert.equal(response.headers.get('location'), poll)
      assert.equal(await response.text(), '')
    }
    const wrong = await friend.get(link.replace(path, '/polls/AAAAAAAAAAAAAAAAAAAAAA'))
    assert.equal(wrong.status, 404)
    assert.match(await wrong.text(), /This poll doesn’t exist/)
  })

  it('names the file differently every time, without revealing the title', async (t) => {
    const { app, organizer, path } = await startPoll(t)
    await organizer.closePoll(path, 0)
    const disposition = async () => (await organizer.addToCalendar(path)).headers.get('content-disposition') ?? ''

    const first = await disposition()
    app.advance(SECOND)
    const second = await disposition()
    for (const value of [first, second]) assert.match(value, /^inline; filename="whenly-\d+\.ics"$/)
    assert.notEqual(first, second)
  })
})

describe('the calendar entry', () => {
  it('lasts the whole day and has the title, Note and description, but nothing about the Votes', async (t) => {
    const app = startApp(t)
    const organizer = new Browser(app)
    await organizer.signIn()
    const path = await organizer.createPoll({
      title: 'Winter walk',
      description: 'Bring tea',
      options: [
        ['2026-03-14', ''],
        ['2026-03-31', 'from 19:00'],
      ],
    })
    await new Browser(app).vote(path, 'Kim', ['yes', 'yes'])
    await organizer.closePoll(path, 1)

    const properties = readCalendar(await textOf(organizer.addToCalendar(path)))
    const uid = properties.find(([name]) => name === 'UID')?.[1] ?? ''
    assert.match(uid, /^[\w-]{20,}$/)
    assert.ok(!uid.includes(path.replace('/polls/', '')))
    // The whole file, so names, Answers and links can't be in it.
    assert.deepEqual(properties, [
      ['BEGIN', 'VCALENDAR'],
      ['VERSION', '2.0'],
      ['PRODID', '-//Whenly//Whenly//EN'],
      ['BEGIN', 'VEVENT'],
      ['UID', uid],
      ['DTSTAMP', '20260301T120000Z'],
      // Without a time or time zone, it's the same day everywhere. The end is the first day after it.
      ['DTSTART;VALUE=DATE', '20260331'],
      ['DTEND;VALUE=DATE', '20260401'],
      // The day stays free, because the Poll only takes up some of it.
      ['TRANSP', 'TRANSPARENT'],
      ['SUMMARY', 'Winter walk\\, from 19:00'],
      ['DESCRIPTION', 'Bring tea'],
      ['END', 'VEVENT'],
      ['END', 'VCALENDAR'],
    ])
  })

  it('begins at the Start Time, wherever it is opened, without an end and without marking it as busy', async (t) => {
    const file = await fileFor(t, { title: 'Winter walk', options: [['2026-03-14', 'dinner', '19:15'], ['2026-03-15', '']] })

    assert.equal(valueOf(file, 'DTSTART'), '20260314T191500')
    assert.ok(!readCalendar(file).some(([name]) => /^(DTEND|DURATION|DTSTART;)/.test(name)))
    assert.equal(valueOf(file, 'TRANSP'), 'TRANSPARENT')
    assert.equal(valueOf(file, 'SUMMARY'), 'Winter walk\\, dinner')
  })

  it('leaves out a missing Note and description', async (t) => {
    const file = await fileFor(t, { title: 'Winter walk' })

    assert.equal(valueOf(file, 'SUMMARY'), 'Winter walk')
    assert.equal(valueOf(file, 'DESCRIPTION'), undefined)
  })

  const link = 'https://maps.app.goo.gl/a,b;c?x=1'
  const places: [string, { description?: string; place?: string; mapLink?: string }, { location: string | undefined; description: string | undefined }][] = [
    ['a name and a link', { description: 'Bring tea', place: 'Zoo, Berlin; gate 1', mapLink: link }, { location: 'Zoo, Berlin; gate 1', description: `Bring tea\n${link}` }],
    ['only a name', { description: 'Bring tea', place: 'Zoo' }, { location: 'Zoo', description: 'Bring tea' }],
    ['only a link and no description', { mapLink: link }, { location: undefined, description: link }],
  ]
  for (const [name, entry, expected] of places) {
    it(`has the Place with ${name}`, async (t) => {
      const file = await fileFor(t, entry)
      const read = (property: string) => {
        const value = valueOf(file, property)
        return value === undefined ? undefined : readText(value)
      }

      assert.deepEqual({ location: read('LOCATION'), description: read('DESCRIPTION') }, expected)
    })
  }

  const texts: [string, { title: string; note: string; description: string }][] = [
    ['special characters', { title: 'Tea; cake, \\n and C:\\new', note: 'a\\,b;c "d"', description: 'One: 1\n\nTwo, 2;\n\\' }],
    ['emoji', { title: '🎄'.repeat(50), note: '👩‍👩‍👧 é ü'.repeat(4), description: '🧑🏽‍🚀x'.repeat(100) }],
    ['the longest text', { title: 'ü'.repeat(100), note: ','.repeat(60), description: 'a€\n;'.repeat(249) + 'last' }],
    [
      'lines that look like a calendar file',
      { title: 'Walk\nEND:VEVENT', note: 'x\nBEGIN:VALARM', description: 'x\nEND:VEVENT\nBEGIN:VEVENT\nSUMMARY:Fake\n ATTENDEE:Kim' },
    ],
  ]
  for (const [name, { title, note, description }] of texts) {
    it(`keeps ${name} unchanged and to itself`, async (t) => {
      const file = await fileFor(t, { title, description, options: [['2026-03-14', note], ['2026-03-15', '']] })

      assert.equal(readText(valueOf(file, 'SUMMARY') ?? ''), `${title}, ${note}`)
      assert.equal(readText(valueOf(file, 'DESCRIPTION') ?? ''), description)
      // As many lines as any entry with a description has, so the text added none.
      assert.equal(readCalendar(file).length, 13)
    })
  }

  it('turns a lone carriage return into a line break and drops characters that calendar files forbid', async (t) => {
    const file = await fileFor(t, { title: 'Walk\0\x1b\x7f', description: 'One\rEND:VEVENT\tTwo' })

    assert.equal(valueOf(file, 'SUMMARY'), 'Walk')
    assert.equal(readText(valueOf(file, 'DESCRIPTION') ?? ''), 'One\nEND:VEVENT\tTwo')
  })

  it('keeps its identifier when it is added again, and shares it with no other entry', async (t) => {
    const { app, organizer, path } = await startPoll(t)
    const identifier = async (poll: string) => valueOf(await textOf(new Browser(app).addToCalendar(poll)), 'UID')
    await organizer.closePoll(path, 0)
    const first = await identifier(path)
    assert.ok(first)

    app.advance(90 * SECOND)
    assert.equal(await identifier(path), first)
    await organizer.reopenPoll(path)
    await organizer.closePoll(path, 0)
    assert.equal(await identifier(path), first)

    await organizer.reopenPoll(path)
    await organizer.closePoll(path, 1)
    const other = await organizer.createPoll()
    await organizer.closePoll(other, 0)
    assert.equal(new Set([first, await identifier(path), await identifier(other)]).size, 3)
  })
})

const ANDROID = 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36'
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1'
const COMPUTER = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36'

/** Creates a Poll, closes it with its first Option and returns what "Add to calendar" on Android hands to Google. */
async function googleEntryFor(t: TestContext, entry: Parameters<Browser['createPoll']>[0]) {
  const organizer = new Browser(startApp(t), { userAgent: ANDROID })
  await organizer.signIn()
  const path = await organizer.createPoll(entry)
  await organizer.closePoll(path, 0)
  const link = calendarLinkOn(await textOf(organizer.get(path)))
  assert.ok(link)
  const { origin, pathname, searchParams } = new URL(link.replaceAll('&amp;', '&'))
  assert.equal(origin + pathname, 'https://calendar.google.com/calendar/render')
  return Object.fromEntries(searchParams)
}

describe('"Add to calendar" on Android', () => {
  it('opens Google Calendar with the whole entry, but nothing about the Poll or its Votes', async (t) => {
    const entry = await googleEntryFor(t, {
      title: 'Tea & cake',
      description: 'Bring tea',
      place: 'Zoo, Berlin',
      mapLink: 'https://maps.app.goo.gl/a?x=1&y=2',
      options: [['2026-03-31', 'dinner'], ['2026-04-02', '']],
    })

    // The whole link, so names, Answers and the Poll's own link can't be in it.
    assert.deepEqual(entry, {
      action: 'TEMPLATE',
      text: 'Tea & cake, dinner',
      dates: '20260331/20260401',
      crm: 'AVAILABLE',
      location: 'Zoo, Berlin',
      details: 'Bring tea\nhttps://maps.app.goo.gl/a?x=1&y=2',
    })
  })

  it('begins and ends at the Start Time, and leaves out what the Poll does not have', async (t) => {
    const entry = await googleEntryFor(t, { title: 'Winter walk', options: [['2026-03-14', '', '19:15'], ['2026-03-15', '']] })

    assert.deepEqual(entry, { action: 'TEMPLATE', text: 'Winter walk', dates: '20260314T191500/20260314T191500', crm: 'AVAILABLE' })
  })

  it('shortens a description that makes the link too long for Google, and keeps the map link', async (t) => {
    const mapLink = 'https://maps.app.goo.gl/a'
    for (const character of ['я', '茶', '🎄']) {
      const description = character.repeat(1000 / character.length)
      const entry = await googleEntryFor(t, { title: 'Tea', description, mapLink })

      // Signed out, Google refused a link of 4,900 characters and took one of 3,700.
      assert.ok(new URLSearchParams(entry).toString().length <= 3600)
      const [shortened = '', link] = entry['details']?.split('\n') ?? []
      assert.match(shortened, new RegExp(`^(?:${character}){200,}…$`, 'u'))
      assert.equal(link, mapLink)
    }
    const description = 'a'.repeat(1000)
    assert.equal((await googleEntryFor(t, { title: 'Tea', description }))['details'], description)
  })

  it('still offers the calendar file for other calendar apps', async (t) => {
    const { app, organizer, path } = await startPoll(t)
    await organizer.closePoll(path, 0)
    const friend = new Browser(app, { userAgent: ANDROID })

    const link = calendarFileLinkOn(finalSectionOn(await textOf(friend.get(path))) ?? '')
    assert.ok(link)
    assert.equal((await friend.get(link)).headers.get('content-type'), 'text/calendar; charset=utf-8')
  })

  it('is also there when a Vote comes too late', async (t) => {
    const { app, organizer, path } = await startPoll(t)
    const friend = new Browser(app, { userAgent: ANDROID })
    const send = await friend.openPoll(path)
    await organizer.closePoll(path, 0)

    const response = await send('Kim', ['yes', 'yes'])
    assert.equal(response.status, 409)
    assert.match(calendarLinkOn(await response.text()) ?? '', /^https:\/\/calendar\.google\.com\//)
  })

  for (const [device, userAgent] of [['an iPhone', IPHONE], ['a computer', COMPUTER], ['an unknown browser', undefined]] as const) {
    it(`leads straight to the calendar file on ${device} instead`, async (t) => {
      const { app, organizer, path } = await startPoll(t)
      await organizer.closePoll(path, 0)

      const page = await textOf(new Browser(app, { userAgent }).get(path))
      assert.equal(calendarLinkOn(page), `${path}/calendar.ics`)
      assert.equal(calendarFileLinkOn(page), undefined)
    })
  }
})
