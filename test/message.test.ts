import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { Browser, DAY, startApp, startPoll, textOf, unescape } from './helpers.ts'

/** What "Copy message" on a page would copy, line by line. The browser completes the link with its own address. */
function messageOn(page: string): string[] | undefined {
  const [, attributes] = /<button([^>]*)>Copy message</.exec(page) ?? []
  if (attributes === undefined) return undefined
  const data = (name: string) => unescape(new RegExp(` data-${name}="([^"]*)"`).exec(attributes)?.[1] ?? '')
  return [...data('text').split('\n'), data('link')]
}

describe('the message for the chat', () => {
  it('asks for Votes while the Poll is open, and leaves out everything else about it', async (t) => {
    const organizer = new Browser(startApp(t))
    await organizer.signIn()
    const ready = (await organizer.submitPoll({ title: 'Game night', description: 'Bring snacks.' })).headers.get('location') ?? ''
    const path = ready.replace(/\/ready$/, '')

    for (const page of [ready, path]) {
      assert.deepEqual(messageOn(await textOf(organizer.get(page))), ['Game night', 'Which days work for you?', path], page)
    }
  })

  it('announces the Final Option once the Poll is closed, until it is reopened', async (t) => {
    const { organizer, path, vote } = await startPoll(t)
    await vote('Kim', 'yes', 'no', 'yes')
    const secondLine = async () => messageOn(await textOf(organizer.get(path)))?.[1]

    await organizer.closePoll(path, 2)
    for (const page of [path, `${path}/ready`]) {
      assert.deepEqual(messageOn(await textOf(organizer.get(page))), ['Winter walk', 'Sat 21 March, from 19:00', path], page)
    }
    await organizer.reopenPoll(path)
    assert.equal(await secondLine(), 'Which days work for you?')
    await organizer.closePoll(path, 1)
    assert.equal(await secondLine(), 'Sun 15 March')
  })

  it('says the time and place, while the Poll is open and once it is closed', async (t) => {
    const { organizer } = await startPoll(t)
    const path = await organizer.createPoll({ title: 'Winter walk', place: 'Zoo Berlin', mapLink: 'https://example.com/map', options: [['2026-03-14', 'dinner', '19:00'], ['2026-03-15', '', '19:00']] })
    const message = async () => messageOn(await textOf(organizer.get(path)))

    assert.deepEqual(await message(), ['Winter walk', 'Which days work for you?', '19:00', 'Zoo Berlin', path])
    await organizer.closePoll(path, 0)
    assert.deepEqual(await message(), ['Winter walk', 'Sat 14 March, 19:00, dinner', 'Zoo Berlin', path])
  })

  it('leaves out a time that not every Option has, and a Place without a name', async (t) => {
    for (const other of ['11:00', '']) {
      const { organizer } = await startPoll(t)
      const path = await organizer.createPoll({ title: 'Winter walk', mapLink: 'https://example.com/map', options: [['2026-03-14', '', '19:00'], ['2026-03-15', '', other]] })

      assert.deepEqual(messageOn(await textOf(organizer.get(path))), ['Winter walk', 'Which days work for you?', path])
    }
  })

  it('names the year of the Final Option only when it is not the current one', async (t) => {
    const { app, organizer, path } = await startPoll(t)
    await organizer.closePoll(path, 0)

    app.advance(365 * DAY)
    await organizer.signIn()
    assert.equal(messageOn(await textOf(organizer.get(path)))?.[1], 'Sat 14 March 2026, brunch')
  })

  it('keeps titles and Notes exactly as entered, without running them as HTML', async (t) => {
    const organizer = new Browser(startApp(t))
    await organizer.signIn()
    const title = `<b>"Kim's" &amp; 🎲  night?</b>`.padEnd(100, '!')
    const note = `<script>'"&lt;🎉</script>`.padEnd(60, '.')
    const path = await organizer.createPoll({ title, options: [['2026-03-14', note], ['2026-03-15', '']] })

    assert.equal(messageOn(await textOf(organizer.get(path)))?.[0], title)
    await organizer.closePoll(path, 0)
    const page = await textOf(organizer.get(path))
    assert.deepEqual(messageOn(page), [title, `Sat 14 March, ${note}`, path])
    for (const entered of [title, note]) assert.ok(!page.includes(entered), 'the page holds it only escaped')
  })

  it('is offered only to the Organizer', async (t) => {
    const { app, organizer, path } = await startPoll(t)
    const friend = new Browser(app)

    const check = async (state: string) => {
      const page = await textOf(friend.get(path))
      assert.equal(messageOn(page), undefined, state)
      assert.doesNotMatch(page, /copy-message|Which days work for you/, state)
    }

    await check('open')
    await friend.vote(path, 'Kim', ['yes', 'no', 'no'])
    await check('voted')
    await organizer.closePoll(path, 0)
    await check('closed')
  })
})
