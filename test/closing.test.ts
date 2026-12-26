import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { Browser, DAY, finalSectionOn, resultsOn, startPoll, textOf } from './helpers.ts'

/** What a Poll page says about when it's happening: the day and the Note. */
function finalOptionOn(page: string) {
  const final = finalSectionOn(page)
  return final && [...final.matchAll(/<(?:h2|p class="note")>([^<]*)</g)].map(([, text]) => text)
}

describe('closing a Poll', () => {
  it('shows everyone the Final Option above the Votes, whatever its number of yeses', async (t) => {
    const { app, organizer, path, vote } = await startPoll(t)
    await vote('Kim', 'yes', 'no', 'no')
    await vote('Alex', 'yes', 'yes', 'no')
    assert.equal(finalOptionOn(await textOf(new Browser(app).get(path))), undefined)

    const response = await organizer.closePoll(path, 2)
    assert.equal(response.status, 303)
    assert.equal(response.headers.get('location'), path)

    const page = await textOf(new Browser(app).get(path))
    assert.deepEqual(finalOptionOn(page), ['Sat 21 March', 'from 19:00'])
    assert.ok(page.indexOf('class="final"') < page.indexOf('class="band'))
    assert.deepEqual(resultsOn(page), [
      { count: '2 of 2', yes: '2 yes: Kim, Alex', no: '0 no', fill: '100%', leads: false },
      { count: '1 of 2', yes: '1 yes: Alex', no: '1 no: Kim', fill: '50%', leads: false },
      { count: '0 of 2', yes: '0 yes', no: '2 no: Kim, Alex', fill: '0%', leads: false },
    ])
  })
})

describe('a Closed Poll', () => {
  it('takes no new Votes and tells a friend who was still voting why', async (t) => {
    const { app, organizer, path, vote } = await startPoll(t)
    await vote('Alex', 'yes', 'yes', 'no')
    const friend = new Browser(app)
    const send = await friend.openPoll(path)
    await organizer.closePoll(path, 1)

    const response = await send('Kim', ['yes', 'yes', 'yes'])
    assert.equal(response.status, 409)
    assert.deepEqual(response.headers.getSetCookie(), [])
    const page = await response.text()
    assert.match(page, /This poll was closed in the meantime, so your vote wasn’t saved\./)
    assert.deepEqual(finalOptionOn(page), ['Sun 15 March'])
    const opened = await textOf(friend.get(path))
    assert.doesNotMatch(opened, /Kim|Save vote|wasn’t saved/)
    assert.equal(resultsOn(opened)[0]?.yes, '1 yes: Alex')
  })

  it('takes no changed Votes, not even an incomplete one, and keeps the earlier Vote', async (t) => {
    const { app, organizer, path } = await startPoll(t)
    const friend = new Browser(app)
    await friend.vote(path, 'Kim', ['yes', 'no', 'yes'])
    const send = await friend.openPoll(path)
    await organizer.closePoll(path, 1)

    for (const answers of [['no', 'no', 'no'], ['no']] satisfies 'no'[][]) {
      const response = await send('Kimberly', answers)
      assert.equal(response.status, 409)
      assert.match(await response.text(), /so your changes weren’t saved\. Your earlier vote still counts\./)
    }
    const opened = await textOf(friend.get(path))
    assert.doesNotMatch(opened, /Save changes/)
    assert.equal(resultsOn(opened)[0]?.yes, '1 yes: Kim')
  })
})

describe('reopening a Poll', () => {
  it('clears the Final Option, keeps all Votes and allows voting again', async (t) => {
    const { app, organizer, path, vote, results } = await startPoll(t)
    const friend = new Browser(app)
    await friend.vote(path, 'Kim', ['yes', 'no', 'yes'])
    await vote('Alex', 'yes', 'yes', 'no')
    const before = await results()
    await organizer.closePoll(path, 1)

    const response = await organizer.reopenPoll(path)
    assert.equal(response.status, 303)
    assert.equal(response.headers.get('location'), path)
    assert.equal(finalOptionOn(await textOf(friend.get(path))), undefined)
    assert.deepEqual(await results(), before)

    assert.equal((await friend.vote(path, 'Kim', ['no', 'yes', 'yes'])).status, 303)
    await vote('Robin', 'yes', 'yes', 'yes')
    assert.deepEqual((await results()).map(({ count }) => count), ['2 of 3', '3 of 3', '2 of 3'])
  })

  it('makes room for another Final Option', async (t) => {
    const { organizer, path } = await startPoll(t)
    await organizer.closePoll(path, 1)
    await organizer.reopenPoll(path)
    await organizer.closePoll(path, 0)

    assert.deepEqual(finalOptionOn(await textOf(organizer.get(path))), ['Sat 14 March', 'brunch'])
  })
})

describe('managing a Poll', () => {
  it('is offered only to the Organizer, whether they voted or not and whether the Poll is open, full or closed', async (t) => {
    const { app, organizer, path } = await startPoll(t)
    const check = async (state: string, offered: RegExp) => {
      const page = await textOf(organizer.get(path))
      assert.match(page, /<h2>Manage poll<\/h2>/, state)
      assert.match(page, /Copy message/, state)
      assert.match(page, offered, state)
      assert.doesNotMatch(await textOf(new Browser(app).get(path)), /Manage poll|Copy message|Close poll|Reopen poll/, state)
    }

    await check('open', /Close poll/)
    await organizer.vote(path, 'Robin', ['yes', 'yes', 'yes'])
    await check('voted', /Close poll/)
    assert.match(await textOf(organizer.vote(path, '', [])), /Manage poll/)
    await organizer.closePoll(path, 0)
    await check('closed', /Reopen poll/)

    const full = await organizer.createPoll()
    for (let number = 1; number <= 50; number++) await new Browser(app).vote(full, `Friend ${number}`, ['yes', 'no'])
    assert.match(await textOf(organizer.get(full)), /This poll is full[^]*Close poll/)
  })

  it('is possible only for the Organizer', async (t) => {
    const { app, organizer, path } = await startPoll(t)
    const friend = new Browser(app)
    await friend.vote(path, 'Kim', ['yes', 'no', 'yes'])
    const [, option = ''] = /name="option" value="([^"]*)"/.exec(await textOf(organizer.get(`${path}/close`))) ?? []
    assert.ok(option)

    const form = await friend.get(`${path}/close`)
    assert.equal(form.status, 303)
    assert.equal(form.headers.get('location'), '/')
    assert.equal((await friend.post(`${path}/close`, { option })).status, 403)
    assert.equal(finalOptionOn(await textOf(friend.get(path))), undefined)

    await organizer.closePoll(path, 0)
    assert.equal((await friend.reopenPoll(path)).status, 403)
    assert.deepEqual(finalOptionOn(await textOf(friend.get(path))), ['Sat 14 March', 'brunch'])
  })

  it('says so when the Poll does not exist', async (t) => {
    const { organizer } = await startPoll(t)
    const missing = '/polls/AAAAAAAAAAAAAAAAAAAAAA'

    assert.equal((await organizer.get(`${missing}/close`)).status, 404)
    assert.equal((await organizer.post(`${missing}/close`, { option: '1' })).status, 404)
    assert.equal((await organizer.reopenPoll(missing)).status, 404)
  })
})

describe('choosing the Final Option', () => {
  it('happens on the bands, and going back leaves the Poll open', async (t) => {
    const { organizer, path, vote } = await startPoll(t)
    await vote('Kim', 'yes', 'no', 'no')

    const page = await textOf(organizer.get(`${path}/close`))
    const bands = [...page.matchAll(/<section class="band[^]*?<\/section>/g)].map(([band]) => band)
    assert.equal(bands.length, 3)
    for (const band of bands) assert.match(band, /Choose this option/)
    assert.equal(resultsOn(page)[0]?.yes, '1 yes: Kim')
    assert.match(page, new RegExp(`<a [^>]*href="${path}"[^>]*>Keep voting open</a>`))
    assert.equal(finalOptionOn(await textOf(organizer.get(path))), undefined)
  })

  it('is refused for anything but an Option of this Poll', async (t) => {
    const { organizer, path } = await startPoll(t)
    const otherPage = await textOf(organizer.get(`${await organizer.createPoll()}/close`))
    const [, foreign = ''] = /name="option" value="([^"]*)"/.exec(otherPage) ?? []
    assert.ok(foreign)

    for (const option of [foreign, '', 'soon']) {
      const response = await organizer.post(`${path}/close`, { option })
      assert.equal(response.status, 422, option)
      assert.match(await response.text(), /That option is no longer in this poll\. Choose another one\./)
    }
    assert.equal(finalOptionOn(await textOf(organizer.get(path))), undefined)
  })

  it('never replaces the Final Option of a Closed Poll', async (t) => {
    const { organizer, path } = await startPoll(t)
    const page = await textOf(organizer.get(`${path}/close`))
    const [first = '', second = ''] = [...page.matchAll(/name="option" value="([^"]*)"/g)].map(([, id = '']) => id)
    await organizer.post(`${path}/close`, { option: first })

    // A double tap.
    assert.equal((await organizer.post(`${path}/close`, { option: first })).status, 303)
    const response = await organizer.post(`${path}/close`, { option: second })
    assert.equal(response.status, 409)
    const refused = await response.text()
    assert.match(refused, /This poll was already closed\. To choose another option, reopen it first\./)
    assert.deepEqual(finalOptionOn(refused), ['Sat 14 March', 'brunch'])
    assert.equal((await organizer.get(`${path}/close`)).headers.get('location'), path)
  })
})

describe('"Your polls"', () => {
  it('shows the Final Option of each Closed Poll', async (t) => {
    const { app, organizer, path, vote } = await startPoll(t)
    await vote('Kim', 'yes', 'no', 'no')
    await organizer.get(path)
    const listed = async () =>
      [...(await textOf(organizer.get('/'))).matchAll(/<a class="band"[^]*?<\/a>/g)].map(([band]) =>
        [...band.matchAll(/<p>([^<]*)</g)].map(([, text]) => text),
      )

    await organizer.closePoll(path, 0)
    app.advance(DAY)
    const open = await organizer.createPoll()
    assert.deepEqual(await listed(), [['No votes yet, 2 options'], ['Final option: Sat 14 March, brunch', '1 vote, 3 options']])

    await organizer.reopenPoll(path)
    await organizer.closePoll(open, 1)
    assert.deepEqual(await listed(), [['Final option: Sun 15 March', 'No votes yet, 2 options'], ['1 vote, 3 options']])
  })
})
