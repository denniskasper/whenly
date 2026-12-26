import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, it } from 'node:test'
import { Browser, deletableVotes, enteredOn, startPoll, temporaryDirectory, textOf } from './helpers.ts'

describe('deleting a Vote', () => {
  it('removes its name and Answers and updates the counts, after a confirmation that names it', async (t) => {
    const { app, organizer, path, vote, results } = await startPoll(t)
    await vote('Kim', 'yes', 'no', 'yes')
    await vote('Alex', 'yes', 'yes', 'no')
    const listed = async () => deletableVotes(await textOf(organizer.get(path))).map(({ name }) => name)
    assert.deepEqual(await listed(), ['Kim', 'Alex'])

    const { page, confirm } = await organizer.openVoteDeletion(path, 'Kim')
    assert.match(page, /<h1>Delete Kim’s vote\?<\/h1>/)
    assert.match(page, new RegExp(`<a [^>]*href="${path}"[^>]*>Keep the vote</a>`))
    assert.deepEqual(await listed(), ['Kim', 'Alex'], 'asking deletes nothing')

    const response = await confirm()
    assert.equal(response.status, 303)
    assert.equal(response.headers.get('location'), path)
    assert.deepEqual(await listed(), ['Alex'])
    assert.doesNotMatch(await textOf(new Browser(app).get(path)), /Kim/)
    assert.deepEqual(await results(), [
      { count: '1 of 1', yes: '1 yes: Alex', no: '0 no', fill: '100%', leads: true },
      { count: '1 of 1', yes: '1 yes: Alex', no: '0 no', fill: '100%', leads: true },
      { count: '0 of 1', yes: '0 yes', no: '1 no: Alex', fill: '0%', leads: false },
    ])
  })

  it('frees the name and lets the friend vote again, from the same browser or another one', async (t) => {
    const { app, organizer, path, results } = await startPoll(t)
    const friend = new Browser(app)
    for (const browser of [friend, new Browser(app)]) {
      await friend.vote(path, 'Kim', ['yes', 'no', 'yes'])
      await (await organizer.openVoteDeletion(path, 'Kim')).confirm()

      const page = await textOf(friend.get(path))
      assert.match(page, /Save vote/)
      assert.deepEqual(enteredOn(page), { name: '', answers: [undefined, undefined, undefined] })
      assert.equal((await browser.vote(path, 'Kim', ['no', 'yes', 'yes'])).status, 303)
      assert.match(await textOf(browser.get(path)), /Your vote is saved, Kim\./)
      assert.deepEqual((await results()).map(({ count }) => count), ['0 of 1', '1 of 1', '1 of 1'])
      await (await organizer.openVoteDeletion(path, 'Kim')).confirm()
    }
  })

  it('makes room in a full Poll', async (t) => {
    const { app, organizer, path, vote } = await startPoll(t)
    for (let number = 1; number <= 50; number++) await vote(`Friend ${number}`, 'yes', 'no', 'no')
    assert.doesNotMatch(await textOf(new Browser(app).get(path)), /Save vote/)

    await (await organizer.openVoteDeletion(path, 'Friend 7')).confirm()
    await vote('Kim', 'yes', 'no', 'no')
  })

  it('is possible in a Closed Poll, which stays closed', async (t) => {
    const { app, organizer, path, vote, results } = await startPoll(t)
    await vote('Kim', 'yes', 'no', 'yes')
    await organizer.closePoll(path, 0)

    const { page, confirm } = await organizer.openVoteDeletion(path, 'Kim')
    assert.doesNotMatch(page, /vote again/)
    await confirm()
    assert.equal((await results())[0]?.count, '0 of 0')
    assert.match(await textOf(new Browser(app).get(path)), /It’s happening on/)
  })

  it('happens only once after a double tap, and leads back to the Poll when the Vote is already gone', async (t) => {
    const { organizer, path, vote, results } = await startPoll(t)
    await vote('Kim', 'yes', 'no', 'yes')
    await vote('Alex', 'yes', 'no', 'yes')
    const { link, confirm } = await organizer.openVoteDeletion(path, 'Kim')
    await confirm()

    for (const response of [await confirm(), await organizer.get(link)]) {
      assert.equal(response.status, 303)
      assert.equal(response.headers.get('location'), path)
    }
    assert.equal((await results())[0]?.yes, '1 yes: Alex')
  })

  it('never touches a Vote in another Poll', async (t) => {
    const { app, organizer, path, vote, results } = await startPoll(t)
    await vote('Kim', 'yes', 'no', 'yes')
    const other = await organizer.createPoll()
    const { action } = await organizer.openVoteDeletion(path, 'Kim')

    await organizer.post(action.replace(path, other))
    assert.equal((await results())[0]?.yes, '1 yes: Kim')
    assert.equal((await new Browser(app).get(other)).status, 200)
  })

  it('is offered to and possible for the Organizer only, not even for the friend who cast it', async (t) => {
    const { app, organizer, path, results } = await startPoll(t)
    const friend = new Browser(app)
    await friend.vote(path, 'Kim', ['yes', 'no', 'yes'])
    const { link, action } = await organizer.openVoteDeletion(path, 'Kim')

    assert.doesNotMatch(await textOf(friend.get(path)), /Delete/)
    const asked = await friend.get(link)
    assert.equal(asked.status, 303)
    assert.equal(asked.headers.get('location'), '/')
    assert.equal((await friend.post(action)).status, 403)
    assert.equal((await organizer.post(action, {}, { 'sec-fetch-site': 'cross-site' })).status, 403)
    assert.equal((await results())[0]?.yes, '1 yes: Kim')
  })
})

describe('deleting a Poll', () => {
  it('removes it with everything in it, after a confirmation that names it', async (t) => {
    const { app, organizer, path, vote } = await startPoll(t)
    await vote('Kim', 'yes', 'no', 'yes')
    const kept = await organizer.createPoll({ title: 'Summer swim' })
    await new Browser(app).vote(kept, 'Kim', ['yes', 'no'])
    await organizer.get(kept)

    const { page, confirm } = await organizer.openPollDeletion(path)
    assert.match(page, /<h1>Delete “Winter walk”\?<\/h1>/)
    assert.match(page, /3 options and 1 vote/)
    assert.match(page, new RegExp(`<a [^>]*href="${path}"[^>]*>Keep the poll</a>`))
    assert.equal((await organizer.get(path)).status, 200, 'asking deletes nothing')

    const response = await confirm()
    assert.equal(response.status, 303)
    assert.equal(response.headers.get('location'), '/')
    for (const browser of [organizer, new Browser(app)]) {
      const missing = await browser.get(path)
      assert.equal(missing.status, 404)
      assert.match(await missing.text(), /This poll doesn’t exist/)
    }
    const list = await textOf(organizer.get('/'))
    assert.doesNotMatch(list, /Winter walk/)
    assert.match(list, /Summer swim[^]*1 vote, 2 options/)
    assert.equal((await confirm()).status, 404)
  })

  it('is possible for a Closed Poll', async (t) => {
    const { organizer, path, vote } = await startPoll(t)
    await vote('Kim', 'yes', 'no', 'yes')
    await organizer.closePoll(path, 0)

    assert.equal((await (await organizer.openPollDeletion(path)).confirm()).status, 303)
    assert.equal((await organizer.get(path)).status, 404)
  })

  // Looks into the file, because no response could tell.
  it('leaves no trace of its names and texts in the database', async (t) => {
    const databasePath = join(temporaryDirectory(t), 'whenly.db')
    const { organizer, path, vote } = await startPoll(t, { databasePath })
    await vote('Kimberly', 'yes', 'no', 'yes')
    assert.ok(readFileSync(databasePath).includes('Kimberly'))

    await (await organizer.openPollDeletion(path)).confirm()
    const stored = readFileSync(databasePath)
    for (const text of ['Kimberly', 'Winter walk', 'from 19:00']) assert.ok(!stored.includes(text), text)
  })

  it('tells a friend who was still voting that the Poll is gone', async (t) => {
    const { app, organizer, path } = await startPoll(t)
    const send = await new Browser(app).openPoll(path)
    await (await organizer.openPollDeletion(path)).confirm()

    const response = await send('Kim', ['yes', 'yes', 'yes'])
    assert.equal(response.status, 404)
    assert.match(await response.text(), /This poll doesn’t exist/)
  })

  it('is offered to and possible for the Organizer only', async (t) => {
    const { app, organizer, path } = await startPoll(t)
    const friend = new Browser(app)
    const { link, action } = await organizer.openPollDeletion(path)

    assert.doesNotMatch(await textOf(friend.get(path)), /Delete/)
    const asked = await friend.get(link)
    assert.equal(asked.status, 303)
    assert.equal(asked.headers.get('location'), '/')
    assert.equal((await friend.post(action)).status, 403)
    assert.equal((await organizer.post(action, {}, { 'sec-fetch-site': 'cross-site' })).status, 403)
    assert.equal((await friend.get(path)).status, 200)
  })
})

describe('deleting', () => {
  it('says so when the Poll does not exist', async (t) => {
    const { organizer } = await startPoll(t)
    for (const path of ['/polls/AAAAAAAAAAAAAAAAAAAAAA/delete', '/polls/AAAAAAAAAAAAAAAAAAAAAA/votes/1/delete']) {
      for (const response of [await organizer.get(path), await organizer.post(path)]) {
        assert.equal(response.status, 404)
        assert.match(await response.text(), /This poll doesn’t exist/)
      }
    }
  })
})
