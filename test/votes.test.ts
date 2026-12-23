import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
// Only for what Whenly can't do itself yet or on request: deleting a Vote and keeping the database busy.
// eslint-disable-next-line no-restricted-imports
import { DatabaseSync } from 'node:sqlite'
import { describe, it, type TestContext } from 'node:test'
import { Browser, startApp, temporaryDirectory, textOf, type OptionEntry } from './helpers.ts'

const THREE_OPTIONS: OptionEntry[] = [
  ['2026-03-14', 'brunch'],
  ['2026-03-15', ''],
  ['2026-03-21', 'from 19:00'],
]

async function startPoll(t: TestContext, { options = THREE_OPTIONS, databasePath }: { options?: OptionEntry[]; databasePath?: string } = {}) {
  const app = startApp(t, databasePath ? { databasePath } : {})
  const organizer = new Browser(app)
  await organizer.signIn()
  const path = await organizer.createPoll({ options })
  /** Every friend votes in a browser of their own. */
  const vote = async (name: string, ...answers: ('yes' | 'no')[]) => {
    const response = await new Browser(app).vote(path, name, answers)
    assert.equal(response.status, 303)
  }
  const results = async () => resultsOn(await textOf(new Browser(app).get(path)))
  return { app, organizer, path, vote, results }
}

/** What the bands of a Poll page say, in order. */
function resultsOn(page: string) {
  return [...page.matchAll(/<section class="band[^]*?<\/section>/g)].map(([band]) => {
    const text = (pattern: RegExp) => pattern.exec(band)?.[1]?.trim()
    return {
      count: text(/class="count">([^<]*)</),
      yes: text(/data-names="yes">([^<]*)</),
      no: text(/data-names="no">([^<]*)</),
      fill: text(/<rect width="([^"]*)"/),
      leads: band.includes('Most yeses so far'),
    }
  })
}

describe('voting', () => {
  it('needs only the link and a name, and shows everyone the result', async (t) => {
    const { app, path, vote, results } = await startPoll(t)

    const friend = new Browser(app)
    const response = await friend.vote(path, 'Kim', ['yes', 'no', 'yes'])
    assert.equal(response.status, 303)
    assert.equal(response.headers.get('location'), path)
    await vote('Alex', 'yes', 'no', 'no')

    assert.deepEqual(await results(), [
      { count: '2 of 2', yes: '2 yes: Kim, Alex', no: '0 no', fill: '100%', leads: true },
      { count: '0 of 2', yes: '0 yes', no: '2 no: Kim, Alex', fill: '0%', leads: false },
      { count: '1 of 2', yes: '1 yes: Kim', no: '1 no: Alex', fill: '50%', leads: false },
    ])
  })

  it('accepts a name of exactly 40 characters', async (t) => {
    const { vote, results } = await startPoll(t)
    await vote('x'.repeat(40), 'yes', 'no', 'no')

    assert.equal((await results())[0]?.count, '1 of 1')
  })

  it('accepts a name from another Poll', async (t) => {
    const { app, organizer, path, vote } = await startPoll(t)
    await vote('Kim', 'yes', 'no', 'no')

    assert.equal((await new Browser(app).vote(await organizer.createPoll(), 'Kim', ['yes', 'no'])).status, 303)
    assert.equal((await new Browser(app).vote(path, 'Kim', ['yes', 'no', 'no'])).status, 422)
  })

  it('shows a name as plain text', async (t) => {
    const { app, path, vote } = await startPoll(t)
    await vote('"><b>Kim</b>', 'yes', 'no', 'no')

    const page = await textOf(new Browser(app).get(path))
    assert.match(page, /&lt;b&gt;Kim/)
    assert.doesNotMatch(page, /<b>/)
  })
})

/** What a Poll page has filled in: the name and the Answers in the order of the Options. */
function enteredOn(page: string) {
  const [, name] = /<input id="name"[^>]*value="([^"]*)"/.exec(page) ?? []
  const answers = [...page.matchAll(/<fieldset[^]*?<\/fieldset>/g)].map(
    ([group]) => /value="(yes|no)" checked/.exec(group)?.[1],
  )
  return { name, answers }
}

describe('the Options with the most yeses', () => {
  it('are not marked while there are no yeses', async (t) => {
    const { vote, results } = await startPoll(t)
    const marks = async () => (await results()).map(({ leads }) => leads)

    assert.deepEqual(await marks(), [false, false, false])
    await vote('Kim', 'no', 'no', 'no')
    assert.deepEqual(await marks(), [false, false, false])
  })

  it('are all marked when they tie', async (t) => {
    const { vote, results } = await startPoll(t)
    await vote('Kim', 'yes', 'no', 'yes')
    await vote('Alex', 'yes', 'yes', 'yes')

    assert.deepEqual((await results()).map(({ leads }) => leads), [true, false, true])
  })
})

describe('a Vote with a problem', () => {
  it('is refused with the number of missing Answers, which never count as no', async (t) => {
    const { app, path, results } = await startPoll(t)

    const response = await new Browser(app).vote(path, 'Kim', ['yes', undefined, undefined])
    assert.equal(response.status, 422)
    const page = await response.text()
    assert.match(page, /Answer every option to save\. 2 are left\./)
    assert.deepEqual(enteredOn(page), { name: 'Kim', answers: ['yes', undefined, undefined] })
    assert.deepEqual((await results()).map(({ count, no }) => [count, no]), Array(3).fill(['0 of 0', '0 no']))

    assert.match(await textOf(new Browser(app).vote(path, 'Kim', ['yes', 'no', undefined])), /1 is left\./)
  })

  it('is refused when an Answer is neither yes nor no', async (t) => {
    const { app, path } = await startPoll(t)
    const [, field = ''] = /type="radio" name="([^"]*)"/.exec(await textOf(new Browser(app).get(path))) ?? []

    const response = await new Browser(app).post(path, { name: 'Kim', [field]: 'maybe' })
    assert.equal(response.status, 422)
    assert.match(await response.text(), /3 are left\./)
  })

  const refusedNames: [string, string, RegExp][] = [
    ['no name', '', /Enter your name/],
    ['only spaces as name', '   ', /Enter your name/],
    ['a name of 41 characters', 'x'.repeat(41), /Shorten your name to 40 characters\. It has 41\./],
    ['a name that is taken', 'Zoë', /Someone already voted as Zoë\./],
    ['a taken name in another case', 'zOË', /Someone already voted as/],
    ['a taken name with spaces around it', '  Zoë ', /Someone already voted as/],
    ['a taken name in another Unicode form', 'Zoe\u0308', /Someone already voted as/],
  ]
  for (const [problem, name, message] of refusedNames) {
    it(`is refused with a clear message, keeping what was entered: ${problem}`, async (t) => {
      const { app, path, vote, results } = await startPoll(t)
      await vote('Zoë', 'yes', 'yes', 'yes')

      const response = await new Browser(app).vote(path, name, ['no', 'yes', 'no'])
      assert.equal(response.status, 422)
      assert.deepEqual(response.headers.getSetCookie(), [])
      const page = await response.text()
      assert.match(page, message)
      assert.deepEqual(enteredOn(page), { name: name.trim(), answers: ['no', 'yes', 'no'] })
      assert.equal((await results())[0]?.count, '1 of 1')
    })
  }

  it('is refused when the Poll already has 50', async (t) => {
    const { app, path, vote, results } = await startPoll(t)
    for (let number = 1; number < 50; number++) await vote(`Friend ${number}`, 'yes', 'no', 'no')
    const late = await new Browser(app).openPoll(path)
    await vote('Friend 50', 'yes', 'no', 'no')

    const response = await late('Kim', ['yes', 'yes', 'no'])
    assert.equal(response.status, 422)
    const page = await response.text()
    assert.match(page, /This poll is full/)
    assert.deepEqual(enteredOn(page), { name: 'Kim', answers: ['yes', 'yes', 'no'] })
    assert.equal((await results())[0]?.count, '50 of 50')

    const opened = await textOf(new Browser(app).get(path))
    assert.match(opened, /This poll is full/)
    assert.doesNotMatch(opened, /Save vote/)
  })

  it('keeps what was entered when the database cannot save it', async (t) => {
    t.mock.method(console, 'error', () => {})
    const databasePath = join(temporaryDirectory(t), 'whenly.db')
    const { app, path } = await startPoll(t, { databasePath })
    const friend = new Browser(app)
    const send = await friend.openPoll(path)

    const other = new DatabaseSync(databasePath)
    other.exec('BEGIN IMMEDIATE')
    const response = await send('Kim', ['yes', 'no', 'yes'])
    other.close()

    assert.equal(response.status, 500)
    assert.deepEqual(response.headers.getSetCookie(), [])
    const page = await response.text()
    assert.match(page, /Your vote couldn’t be saved\. Try again\./)
    assert.deepEqual(enteredOn(page), { name: 'Kim', answers: ['yes', 'no', 'yes'] })
    assert.equal((await send('Kim', ['yes', 'no', 'yes'])).status, 303)
  })

  it('is refused when the Poll does not exist or the form came from another site', async (t) => {
    const { app, path } = await startPoll(t)

    assert.equal((await new Browser(app).post('/polls/AAAAAAAAAAAAAAAAAAAAAA', { name: 'Kim' })).status, 404)
    const forged = await new Browser(app).post(path, { name: 'Kim' }, { 'sec-fetch-site': 'cross-site' })
    assert.equal(forged.status, 403)
  })
})

describe('the browser that voted', () => {
  it('is told that the Vote was saved', async (t) => {
    const { app, path } = await startPoll(t)
    const friend = new Browser(app)
    await friend.vote(path, 'Kim', ['yes', 'no', 'yes'])

    const page = await textOf(friend.get(path))
    assert.match(page, /Your vote is saved, Kim\./)
    assert.doesNotMatch(await textOf(new Browser(app).get(path)), /Your vote is saved/)
  })

  it('receives a different random secret for every Poll, sent only to that Poll', async (t) => {
    const { app, organizer, path } = await startPoll(t)
    const otherPath = await organizer.createPoll()
    const friend = new Browser(app)

    const secrets = []
    for (const poll of [path, otherPath]) {
      const cookies = (await friend.vote(poll, 'Kim', ['yes', 'yes', 'yes'])).headers.getSetCookie()
      assert.equal(cookies.length, 1)
      const [pair = '', ...attributes] = (cookies[0] ?? '').split('; ')
      assert.ok(attributes.includes(`Path=${poll}`))
      for (const attribute of ['HttpOnly', 'Secure', 'SameSite=Lax']) assert.ok(attributes.includes(attribute), attribute)
      // Without it, the browser would forget the Vote when it closes.
      assert.ok(attributes.some((attribute) => attribute.startsWith('Max-Age=')))
      const secret = pair.split('=')[1] ?? ''
      // 128 bits take 22 characters of 6 bits.
      assert.match(secret, /^[\w-]{22,}$/)
      secrets.push(secret)
    }
    assert.notEqual(secrets[0], secrets[1])
  })

  it('is the only one that knows its secret', async (t) => {
    const databasePath = join(temporaryDirectory(t), 'whenly.db')
    const { app, path } = await startPoll(t, { databasePath })
    const response = await new Browser(app).vote(path, 'Kim', ['yes', 'no', 'yes'])
    const [, secret = ''] = /=([^;]*)/.exec(response.headers.getSetCookie()[0] ?? '') ?? []

    // No page shows what is stored, so only the file itself can tell.
    const stored = readFileSync(databasePath)
    assert.ok(stored.includes('Kim'))
    assert.ok(secret && !stored.includes(secret))
  })

  it('cannot cast a second Vote, not even from a tab opened before the first', async (t) => {
    const { app, path, results } = await startPoll(t)
    const friend = new Browser(app)
    const otherTab = await friend.openPoll(path)
    await friend.vote(path, 'Kim', ['yes', 'no', 'yes'])

    const response = await otherTab('Alex', ['yes', 'yes', 'yes'])
    assert.equal(response.status, 409)
    const page = await response.text()
    assert.match(page, /You already voted in this poll as Kim/)
    assert.doesNotMatch(page, /Your vote is saved/)
    assert.deepEqual(enteredOn(page), { name: 'Alex', answers: ['yes', 'yes', 'yes'] })
    assert.deepEqual((await results()).map(({ count }) => count), ['1 of 1', '0 of 1', '1 of 1'])
  })

  it('can vote in other Polls', async (t) => {
    const { app, organizer, path } = await startPoll(t)
    const otherPath = await organizer.createPoll()
    const friend = new Browser(app)
    await friend.vote(path, 'Kim', ['yes', 'no', 'yes'])

    assert.equal((await friend.vote(otherPath, 'Kim', ['yes', 'yes'])).status, 303)
  })

  it('can be the Organizer', async (t) => {
    const { organizer, path, results } = await startPoll(t)

    assert.equal((await organizer.vote(path, 'Robin', ['no', 'yes', 'no'])).status, 303)
    assert.match(await textOf(organizer.get(path)), /Your vote is saved, Robin\./)
    assert.equal((await results())[1]?.yes, '1 yes: Robin')
    assert.match(await textOf(organizer.get('/')), /1 vote, 3 options/)
  })
})

describe('changing a Vote', () => {
  it('starts from the saved name and Answers, and updates the Vote instead of adding one', async (t) => {
    const { app, path, vote, results } = await startPoll(t)
    const friend = new Browser(app)
    await friend.vote(path, 'Kim', ['yes', 'no', 'yes'])
    await vote('Alex', 'yes', 'yes', 'no')
    assert.deepEqual(enteredOn(await textOf(friend.get(path))), { name: 'Kim', answers: ['yes', 'no', 'yes'] })

    const response = await friend.vote(path, 'Kimberly', ['no', 'yes', 'yes'])
    assert.equal(response.status, 303)
    assert.equal(response.headers.get('location'), path)

    const page = await textOf(friend.get(path))
    assert.match(page, /Your vote is saved, Kimberly\./)
    assert.deepEqual(enteredOn(page), { name: 'Kimberly', answers: ['no', 'yes', 'yes'] })
    assert.deepEqual((await results()).map(({ count, yes, no }) => [count, yes, no]), [
      ['1 of 2', '1 yes: Alex', '1 no: Kimberly'],
      ['2 of 2', '2 yes: Kimberly, Alex', '0 no'],
      ['1 of 2', '1 yes: Kimberly', '1 no: Alex'],
    ])
  })

  it('keeps the own name free to use, also in another spelling', async (t) => {
    const { app, path, results } = await startPoll(t)
    const friend = new Browser(app)
    await friend.vote(path, 'zoë', ['yes', 'no', 'yes'])

    assert.equal((await friend.vote(path, 'zoë', ['yes', 'yes', 'yes'])).status, 303)
    assert.equal((await friend.vote(path, 'Zoë', ['yes', 'yes', 'yes'])).status, 303)
    assert.equal((await results())[1]?.yes, '1 yes: Zoë')
  })

  it('is refused when the name is taken or an Answer is missing, keeping what was entered', async (t) => {
    const { app, path, vote, results } = await startPoll(t)
    const friend = new Browser(app)
    await friend.vote(path, 'Kim', ['yes', 'no', 'yes'])
    await vote('Alex', 'no', 'no', 'no')
    const before = await results()

    const taken = await friend.vote(path, 'ALEX', ['no', 'yes', 'no'])
    assert.equal(taken.status, 422)
    const page = await taken.text()
    assert.match(page, /Someone already voted as Alex\./)
    assert.doesNotMatch(page, /Your vote is saved/)
    assert.deepEqual(enteredOn(page), { name: 'ALEX', answers: ['no', 'yes', 'no'] })

    const incomplete = await friend.vote(path, 'Kim', ['no', undefined, 'no'])
    assert.equal(incomplete.status, 422)
    assert.match(await incomplete.text(), /1 is left\./)
    assert.deepEqual(await results(), before)
  })

  it('is possible in a full Poll', async (t) => {
    const { app, path, vote, results } = await startPoll(t)
    const friend = new Browser(app)
    await friend.vote(path, 'Kim', ['yes', 'no', 'yes'])
    for (let number = 2; number <= 50; number++) await vote(`Friend ${number}`, 'yes', 'no', 'no')

    assert.equal((await friend.vote(path, 'Kim', ['no', 'no', 'no'])).status, 303)
    assert.equal((await results())[0]?.count, '49 of 50')
  })

  it('is refused without the secret of the Vote, even in a hand-made request and for the Organizer', async (t) => {
    const { app, organizer, path, results } = await startPoll(t)
    const friend = new Browser(app)
    const page = await friend.openPoll(path)
    const secret = (await page('Kim', ['yes', 'no', 'yes'])).headers.getSetCookie()[0]?.split(';')[0]
    assert.ok(secret)
    const before = await results()
    // Everything the friend's own form sends, which anyone could copy.
    const form = await textOf(friend.get(path))
    const fields: [string, string][] = [['name', 'Kim']]
    for (const [, name = '', value = ''] of form.matchAll(/<input type="hidden" name="([^"]*)" value="([^"]*)"/g)) fields.push([name, value])
    for (const [, name = ''] of form.matchAll(/<input type="radio" name="([^"]*)" value="no"/g)) fields.push([name, 'no'])

    const attempts = {
      'no secret': await new Browser(app).post(path, fields),
      'a wrong secret': await new Browser(app).post(path, fields, { cookie: 'vote=AAAAAAAAAAAAAAAAAAAAAA' }),
      'the Organizer': await organizer.post(path, fields),
    }
    for (const [attempt, response] of Object.entries(attempts)) {
      assert.equal(response.status, 422, attempt)
      assert.match(await response.text(), /Someone already voted as Kim\./, attempt)
    }
    assert.deepEqual(await results(), before)
    // The same request does work with the secret.
    assert.equal((await new Browser(app).post(path, fields, { cookie: secret })).status, 303)
    assert.equal((await results())[0]?.no, '1 no: Kim')
  })

  it('becomes voting again when the Vote was deleted in the meantime', async (t) => {
    const databasePath = join(temporaryDirectory(t), 'whenly.db')
    const { app, path, results } = await startPoll(t, { databasePath })
    const friend = new Browser(app)
    await friend.vote(path, 'Kim', ['yes', 'no', 'yes'])
    const openTab = await friend.openPoll(path)
    const deleteVotes = () => {
      const other = new DatabaseSync(databasePath)
      other.exec('DELETE FROM vote')
      other.close()
    }

    deleteVotes()
    const page = await textOf(friend.get(path))
    assert.match(page, /Save vote/)
    assert.deepEqual(enteredOn(page), { name: '', answers: [undefined, undefined, undefined] })
    assert.equal((await openTab('Kim', ['no', 'no', 'yes'])).status, 303)
    assert.match(await textOf(friend.get(path)), /Your vote is saved, Kim\./)
    assert.deepEqual((await results()).map(({ count }) => count), ['0 of 1', '0 of 1', '1 of 1'])

    deleteVotes()
    assert.equal((await friend.vote(path, 'Kim', ['yes', 'yes', 'yes'])).status, 303)
    assert.equal((await results())[0]?.count, '1 of 1')
  })

  it('keeps the saved Vote and what was entered when the database cannot save it', async (t) => {
    t.mock.method(console, 'error', () => {})
    const databasePath = join(temporaryDirectory(t), 'whenly.db')
    const { app, path, results } = await startPoll(t, { databasePath })
    const friend = new Browser(app)
    await friend.vote(path, 'Kim', ['yes', 'no', 'yes'])
    const send = await friend.openPoll(path)

    const other = new DatabaseSync(databasePath)
    other.exec('BEGIN IMMEDIATE')
    const response = await send('Kimberly', ['no', 'no', 'no'])
    other.close()

    assert.equal(response.status, 500)
    const page = await response.text()
    assert.match(page, /Your changes couldn’t be saved\. Try again\./)
    assert.deepEqual(enteredOn(page), { name: 'Kimberly', answers: ['no', 'no', 'no'] })
    assert.equal((await results())[0]?.yes, '1 yes: Kim')
  })
})
