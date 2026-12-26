import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { Browser, startPoll, textOf, unescape } from './helpers.ts'

/** What "Your polls" says about each Poll's Votes and Options, from top to bottom. */
async function countsFor(organizer: Browser): Promise<string[]> {
  const page = await textOf(organizer.get('/'))
  const counts = /<p>([^<]*)(?:<span class="unseen">([^<]*)<\/span>)?([^<]*) options<\/p>/g
  return [...page.matchAll(counts)].map(([, votes = '', unseen = '', options = '']) => votes + unseen + options)
}

/** What a Poll page says about its Unseen Votes. */
function newsOn(page: string): string | undefined {
  const [, news] = />(Since you last looked[^<]*)</.exec(page) ?? []
  return news && unescape(news)
}

async function newsFor(browser: Browser, path: string): Promise<string | undefined> {
  return newsOn(await textOf(browser.get(path)))
}

describe('Unseen Votes in "Your polls"', () => {
  it('are counted until the Organizer opens the Poll', async (t) => {
    const { organizer, path, vote } = await startPoll(t)
    assert.deepEqual(await countsFor(organizer), ['No votes yet, 3'])

    await vote('Kim', 'yes', 'no', 'no')
    await vote('Ben', 'yes', 'yes', 'no')
    assert.deepEqual(await countsFor(organizer), ['2 votes (2 new), 3'])
    assert.deepEqual(await countsFor(organizer), ['2 votes (2 new), 3'], 'opening the list marks nothing as seen')

    await organizer.get(path)
    assert.deepEqual(await countsFor(organizer), ['2 votes, 3'])
  })

  it('leave the Polls in their order', async (t) => {
    const { app, organizer, vote } = await startPoll(t)
    app.advance(1000)
    await organizer.createPoll()
    await vote('Kim', 'yes', 'no', 'no')

    assert.deepEqual(await countsFor(organizer), ['No votes yet, 2', '1 vote (1 new), 3'])
  })

  it('are counted apart when they were only changed, and once per Participant', async (t) => {
    const { app, organizer, path } = await startPoll(t)
    const [anna, ben] = [new Browser(app), new Browser(app)]
    await anna.vote(path, 'Anna', ['yes', 'yes', 'yes'])
    await organizer.get(path)

    await anna.vote(path, 'Anna', ['no', 'yes', 'yes'])
    await anna.vote(path, 'Anna B.', ['no', 'no', 'yes'])
    assert.deepEqual(await countsFor(organizer), ['1 vote (1 changed), 3'])

    await ben.vote(path, 'Ben', ['yes', 'yes', 'yes'])
    await ben.vote(path, 'Ben', ['yes', 'yes', 'no'])
    assert.deepEqual(await countsFor(organizer), ['2 votes (1 new, 1 changed), 3'])
  })

  it('never include what the Organizer cast or changed while signed in', async (t) => {
    const { app, organizer, path, vote } = await startPoll(t)
    const page = await organizer.openPoll(path)
    await vote('Kim', 'yes', 'no', 'no')

    // The answer to saving isn't followed yet, so the page hasn't shown Kim's Vote.
    await page('Robin', ['yes', 'yes', 'yes'])
    assert.deepEqual(await countsFor(organizer), ['2 votes (1 new), 3'])

    await organizer.vote(path, 'Robin', ['no', 'yes', 'yes'])
    assert.deepEqual(await countsFor(organizer), ['2 votes, 3'])

    const signedOut = new Browser(app)
    await signedOut.vote(path, 'Alex', ['yes', 'yes', 'yes'])
    assert.deepEqual(await countsFor(organizer), ['3 votes (1 new), 3'])
  })

  it('stop being unseen when the Organizer changes them', async (t) => {
    const { app, organizer, path } = await startPoll(t)
    const phone = new Browser(app)
    const send = await phone.openPoll(path)
    await send('Robin', ['yes', 'yes', 'yes'])
    const change = await phone.openPoll(path)
    assert.deepEqual(await countsFor(organizer), ['1 vote (1 new), 3'])

    await phone.signIn()
    await change('Robin', ['no', 'yes', 'yes'])
    assert.deepEqual(await countsFor(organizer), ['1 vote, 3'])
  })
})

describe('Unseen Votes on the Poll page', () => {
  it('are named once, the next time the Organizer opens it on any device', async (t) => {
    const { app, organizer, path, vote } = await startPoll(t)
    const anna = new Browser(app)
    await anna.vote(path, 'Anna', ['yes', 'yes', 'yes'])
    assert.equal(await newsFor(organizer, path), 'Since you last looked: Anna voted.')

    await vote('Ben', 'yes', 'no', 'no')
    await anna.vote(path, 'Anna', ['no', 'yes', 'yes'])
    const laptop = new Browser(app)
    await laptop.signIn()
    assert.equal(await newsFor(laptop, path), 'Since you last looked: Ben voted, Anna changed their vote.')
    assert.equal(await newsFor(laptop, path), undefined)
    assert.equal(await newsFor(organizer, path), undefined)
    assert.deepEqual(await countsFor(organizer), ['2 votes, 3'])
  })

  it('are listed together when there are several', async (t) => {
    const { app, organizer, path, vote } = await startPoll(t)
    const [anna, ben] = [new Browser(app), new Browser(app)]
    await anna.vote(path, 'Anna', ['yes', 'yes', 'yes'])
    await ben.vote(path, 'Ben', ['yes', 'yes', 'yes'])
    await organizer.get(path)

    await anna.vote(path, 'Anna', ['no', 'yes', 'yes'])
    await ben.vote(path, 'Ben', ['no', 'yes', 'yes'])
    assert.equal(await newsFor(organizer, path), 'Since you last looked: Anna and Ben changed their votes.')

    for (const name of ['Kim', 'Alex', '<b>Jo</b>']) await vote(name, 'yes', 'yes', 'yes')
    assert.equal(await newsFor(organizer, path), 'Since you last looked: Kim, Alex and <b>Jo</b> voted.')
  })

  it('are named on a Closed Poll too', async (t) => {
    const { organizer, path, vote } = await startPoll(t)
    await vote('Kim', 'yes', 'no', 'no')
    await organizer.closePoll(path, 0)

    assert.equal(await newsFor(organizer, path), 'Since you last looked: Kim voted.')
    assert.equal(await newsFor(organizer, path), undefined)
  })

  it('wait for the next time when the page only says why something was not saved', async (t) => {
    const { organizer, path, vote } = await startPoll(t)
    const send = await organizer.openPoll(path)
    await vote('Kim', 'yes', 'no', 'no')

    const incomplete = await send('Robin', ['yes'])
    assert.equal(incomplete.status, 422)
    assert.equal(newsOn(await incomplete.text()), undefined)
    await organizer.closePoll(path, 0)
    for (const late of [await send('Robin', ['yes', 'yes', 'yes']), await organizer.post(`${path}/close`, { option: 'another' })]) {
      assert.equal(late.status, 409)
      assert.equal(newsOn(await late.text()), undefined)
    }

    assert.equal(await newsFor(organizer, path), 'Since you last looked: Kim voted.')
  })

  it('stay unseen when friends open it, who are told nothing about them', async (t) => {
    const { app, organizer, path, vote } = await startPoll(t)
    await vote('Kim', 'yes', 'no', 'no')

    assert.equal(await newsFor(new Browser(app), path), undefined)
    await organizer.closePoll(path, 0)
    assert.equal(await newsFor(new Browser(app), path), undefined)
    assert.deepEqual(await countsFor(organizer), ['1 vote (1 new), 3'])
  })

  it('are forgotten when they are deleted, and deleting makes none', async (t) => {
    const { app, organizer, path, vote } = await startPoll(t)
    const kim = new Browser(app)
    await kim.vote(path, 'Kim', ['yes', 'no', 'no'])
    const deletion = await organizer.openVoteDeletion(path, 'Kim')
    await kim.vote(path, 'Kim', ['no', 'no', 'no'])
    await vote('Ben', 'yes', 'no', 'no')
    assert.deepEqual(await countsFor(organizer), ['2 votes (1 new, 1 changed), 3'])
    await deletion.confirm()
    assert.deepEqual(await countsFor(organizer), ['1 vote (1 new), 3'])

    const { confirm } = await organizer.openVoteDeletion(path, 'Ben')
    await confirm()
    assert.deepEqual(await countsFor(organizer), ['No votes yet, 3'])
  })
})
