import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { bands, Browser, editEntryOn, editFields, enteredOn, newOption, resultsOn, startPoll, textOf } from './helpers.ts'

const THREE_BANDS = ['Sat 14 March', 'brunch', 'Sun 15 March', 'Sat 21 March', 'from 19:00']

/** Who is listed as "not answered" at each Option. */
function notAnsweredOn(page: string) {
  return [...page.matchAll(/data-names="missing">([^<]*)</g)].map(([, text]) => text)
}

describe('editing a Poll', () => {
  it('starts from what is saved, and saving it unchanged changes nothing', async (t) => {
    const { app, organizer, path, vote } = await startPoll(t)
    await vote('Kim', 'yes', 'no', 'no')
    const before = await textOf(new Browser(app).get(path))

    const { page, entry, send } = await organizer.openEdit(path)
    assert.match(page, /<h1>Edit poll<\/h1>/)
    assert.equal(entry.title, 'Winter walk')
    assert.deepEqual(entry.options.map(({ day, note }) => [day, note]), [['2026-03-14', 'brunch'], ['2026-03-15', ''], ['2026-03-21', 'from 19:00']])
    const response = await send()
    assert.equal(response.status, 303)
    assert.equal(response.headers.get('location'), path)
    assert.equal(await textOf(new Browser(app).get(path)), before)
  })

  it('changes the title and description, also of an answered and of a Closed Poll', async (t) => {
    const { app, organizer, path, vote } = await startPoll(t)
    await vote('Kim', 'yes', 'no', 'no')
    const check = async (title: string, description: string) => {
      assert.equal((await organizer.editPoll(path, () => ({ title, description }))).status, 303)
      const page = await textOf(new Browser(app).get(path))
      assert.ok(page.includes(`<h1>${title}</h1>`))
      assert.ok(page.includes(description))
      assert.equal(resultsOn(page)[0]?.yes, '1 yes: Kim')
    }

    await check('Spring walk', 'Bring tea.')
    await organizer.closePoll(path, 0)
    await check('Long walk', 'Bring cake.')
    assert.match(await textOf(organizer.get(path)), /It’s happening on/)
  })

  it('adds, changes and removes Options that nobody has answered', async (t) => {
    const { app, organizer, path } = await startPoll(t)

    const response = await organizer.editPoll(path, ({ options: [first, second] }) => ({
      options: [{ ...first!, note: 'dinner' }, { ...second!, day: '2026-03-10' }, newOption('2026-03-12', 'lunch')],
    }))
    assert.equal(response.status, 303)
    assert.deepEqual(bands(await textOf(new Browser(app).get(path))), ['Tue 10 March', 'Thu 12 March', 'lunch', 'Sat 14 March', 'dinner'])
  })

  it('keeps the order in which Options were added when a Note changes', async (t) => {
    const { organizer, path } = await startPoll(t, { options: [['2026-03-14', 'brnch'], ['2026-03-14', 'dinner']] })

    await organizer.editPoll(path, ({ options: [first, second] }) => ({ options: [{ ...first!, note: 'brunch' }, second!] }))
    assert.deepEqual(bands(await textOf(organizer.get(path))), ['Sat 14 March', 'brunch', 'Sat 14 March', 'dinner'])
  })

  it('saves only once after a double tap, even when a friend answers in between', async (t) => {
    const { organizer, path, vote, results } = await startPoll(t)
    const { entry, send } = await organizer.openEdit(path)
    const change = { options: [...entry.options, newOption('2026-04-01')] }

    assert.equal((await send(change)).status, 303)
    await vote('Kim', 'yes', 'yes', 'yes', 'yes')
    assert.equal((await send(change)).status, 303)
    assert.deepEqual((await results()).map(({ count }) => count), Array(4).fill('1 of 1'))
  })

  it('is offered on the Poll page and possible only for the Organizer', async (t) => {
    const { app, organizer, path } = await startPoll(t)
    const friend = new Browser(app)
    const { entry } = await organizer.openEdit(path)
    const link = `href="${path}/edit"`

    assert.ok((await textOf(organizer.get(path))).includes(link))
    assert.ok(!(await textOf(friend.get(path))).includes(link))
    const form = await friend.get(`${path}/edit`)
    assert.equal(form.status, 303)
    assert.equal(form.headers.get('location'), '/')
    assert.equal((await friend.post(`${path}/edit`, editFields({ ...entry, title: 'Taken over' }))).status, 403)
    assert.doesNotMatch(await textOf(friend.get(path)), /Taken over/)
  })

  it('says so when the Poll does not exist', async (t) => {
    const { organizer } = await startPoll(t)
    const missing = '/polls/AAAAAAAAAAAAAAAAAAAAAA/edit'

    assert.equal((await organizer.get(missing)).status, 404)
    assert.equal((await organizer.post(missing, { title: 'Winter walk' })).status, 404)
  })

  it('never touches an Option of another Poll', async (t) => {
    const { organizer, path } = await startPoll(t)
    const other = await organizer.createPoll()
    const foreign = (await organizer.openEdit(other)).entry.options[0]!

    await organizer.editPoll(path, ({ options }) => ({ options: [...options, { ...foreign, note: 'moved' }] }))
    assert.deepEqual(bands(await textOf(organizer.get(other))), ['Sat 14 March', 'Sun 15 March'])
  })
})

describe('an edit with a problem', () => {
  const many = Array.from({ length: 28 }, (_, index) => newOption(`2026-05-${String(index + 1).padStart(2, '0')}`))

  it('is refused with a clear message, keeping what was entered', async (t) => {
    const { organizer, path } = await startPoll(t)
    const { entry, send } = await organizer.openEdit(path)
    const [first, second, third] = entry.options
    const refused: [Partial<typeof entry>, RegExp][] = [
      [{ title: '' }, /Enter a title/],
      [{ title: 'New title', options: [first!] }, /Add at least 2 options/],
      [{ title: 'New title', options: [...entry.options, ...many] }, /at most 30 options, and this one has 31/],
      [{ title: 'New title', options: [first!, second!, newOption('2026-03-14', 'brunch')] }, /same day, start time and note/],
      [{ title: 'New title', options: [first!, second!, { ...third!, note: 'x'.repeat(61) }] }, /Shorten this note/],
      [{ title: 'New title', options: [first!, second!, { ...third!, day: '' }] }, /Choose a day/],
    ]

    for (const [change, message] of refused) {
      const response = await send(change)
      assert.equal(response.status, 422, String(message))
      const page = await response.text()
      assert.match(page, message)
      assert.deepEqual(editEntryOn(page), { ...entry, ...change })
    }
    const page = await textOf(organizer.get(path))
    assert.match(page, /<h1>Winter walk<\/h1>/)
    assert.deepEqual(bands(page), THREE_BANDS)
  })

  it('is accepted with exactly 30 Options', async (t) => {
    const { organizer, path, results } = await startPoll(t)

    assert.equal((await organizer.editPoll(path, ({ options }) => ({ options: [...options, ...many.slice(1)] }))).status, 303)
    assert.equal((await results()).length, 30)
  })
})

describe('an answered Option', () => {
  it('keeps its day and Note, even when it was answered while the Organizer was editing', async (t) => {
    const { organizer, path, vote } = await startPoll(t)
    const { page: unanswered, entry, send } = await organizer.openEdit(path)
    assert.equal(unanswered.match(/type="date"/g)?.length, 3)
    await vote('Kim', 'yes', 'no', 'no')

    const { page: locked } = await organizer.openEdit(path)
    assert.doesNotMatch(locked.split('<template')[0] ?? '', /type="date"|placeholder="Add a note/)
    const [first, ...others] = entry.options
    for (const change of [{ note: 'dinner' }, { day: '2026-03-13' }]) {
      const response = await send({ title: 'New title', options: [{ ...first!, ...change }, ...others] })
      assert.equal(response.status, 422)
      const page = await response.text()
      assert.match(page, /Someone answered this option in the meantime, so it can only be removed now\./)
      assert.deepEqual(editEntryOn(page), { ...entry, title: 'New title' })
    }
    const page = await textOf(organizer.get(path))
    assert.match(page, /<h1>Winter walk<\/h1>/)
    assert.deepEqual(bands(page), THREE_BANDS)
  })

  it('is removed with its Answers only after a confirmation', async (t) => {
    const { organizer, path, vote, results } = await startPoll(t)
    await vote('Kim', 'yes', 'no', 'no')
    await vote('Alex', 'no', 'yes', 'no')

    const asked = await organizer.editPoll(path, ({ options }) => ({ title: 'Say "hi"', options: [...options.slice(1), newOption('2026-04-01')] }))
    assert.equal(asked.status, 200)
    const page = await asked.text()
    assert.match(page, /Remove this option\?/)
    assert.deepEqual(bands(page), ['Sat 14 March', 'brunch'])
    assert.match(page, /2 answers: Kim, Alex/)
    assert.equal((await results()).length, 3)

    assert.equal((await organizer.post(`${path}/edit`, editFields(editEntryOn(page)))).status, 303)
    assert.deepEqual((await results()).map(({ count, yes }) => [count, yes]), [['1 of 2', '1 yes: Alex'], ['0 of 2', '0 yes'], ['0 of 2', '0 yes']])
    assert.match(await textOf(organizer.get(path)), /<h1>Say &quot;hi&quot;<\/h1>/)
  })

  it('can be kept instead, without losing the other changes', async (t) => {
    const { organizer, path, vote, results } = await startPoll(t)
    await vote('Kim', 'yes', 'no', 'no')
    const { entry, send } = await organizer.openEdit(path)
    const page = await textOf(send({ title: 'New title', options: entry.options.slice(1) }))
    const [, keep = ''] = /<button [^>]*name="([^"]*)"/.exec(page) ?? []
    assert.ok(keep)

    const kept = await textOf(organizer.post(`${path}/edit`, [...editFields(editEntryOn(page)), [keep, 'yes']]))
    assert.match(kept, /<h1>Edit poll<\/h1>/)
    assert.deepEqual(editEntryOn(kept), { ...entry, title: 'New title' })
    assert.equal((await results()).length, 3)
  })

  it('is shown in the order of the Poll page when it is kept', async (t) => {
    const { organizer, path, vote } = await startPoll(t, { options: [['2026-03-14', 'brunch'], ['2026-03-14', 'dinner'], ['2026-03-15', '']] })
    await vote('Kim', 'yes', 'no', 'no')
    const page = await textOf(organizer.editPoll(path, ({ options }) => ({ options: [...options.slice(1), newOption('2026-03-14', 'tea')] })))

    const kept = await textOf(organizer.post(`${path}/edit`, [...editFields(editEntryOn(page)), ['keep', 'yes']]))
    assert.deepEqual(editEntryOn(kept).options.map(({ note }) => note), ['brunch', 'dinner', 'tea', ''])
  })

  it('asks again when it received another Answer after the confirmation', async (t) => {
    const { organizer, path, vote } = await startPoll(t)
    await vote('Kim', 'yes', 'no', 'no')
    const page = await textOf(organizer.editPoll(path, ({ options }) => ({ options: options.slice(1) })))
    await vote('Alex', 'yes', 'no', 'no')

    const again = await textOf(organizer.post(`${path}/edit`, editFields(editEntryOn(page))))
    assert.match(again, /2 answers: Kim, Alex/)
    assert.equal((await organizer.post(`${path}/edit`, editFields(editEntryOn(again)))).status, 303)
  })

  it('asks again when another Option to be removed was answered after the confirmation', async (t) => {
    const { app, organizer, path } = await startPoll(t)
    const friend = new Browser(app)
    await friend.vote(path, 'Kim', ['yes', 'yes', 'yes'])
    await organizer.editPoll(path, ({ options }) => ({ options: [...options, newOption('2026-04-01')] }))
    const page = await textOf(organizer.editPoll(path, ({ options }) => ({ options: options.slice(1, 3) })))
    assert.deepEqual(bands(page), ['Sat 14 March', 'brunch'])
    await friend.vote(path, 'Kim', ['yes', 'yes', 'yes', 'yes'])

    const again = await textOf(organizer.post(`${path}/edit`, editFields(editEntryOn(page))))
    assert.match(again, /Remove these options\?/)
    assert.deepEqual(bands(again), ['Sat 14 March', 'brunch', 'Wed 1 April'])
  })
})

describe('an Edit poll page opened before the Options changed elsewhere', () => {
  const refuses = async (response: Response) => {
    assert.equal(response.status, 409)
    const page = await response.text()
    assert.match(page, /The options changed after you opened this page\. They are shown here as they are now, so make your changes to them again\./)
    return editEntryOn(page)
  }

  it('never undoes the newer change, and keeps the title entered', async (t) => {
    const { organizer, path } = await startPoll(t)
    const changes: ((options: ReturnType<typeof editEntryOn>['options']) => typeof options)[] = [
      (options) => [...options, newOption('2026-04-01')],
      (options) => options.slice(1),
      ([first, ...others]) => [{ ...first!, note: 'dinner' }, ...others],
    ]
    for (const change of changes) {
      const stale = await organizer.openEdit(path)
      await organizer.editPoll(path, ({ options }) => ({ options: change(options) }))
      const newer = (await organizer.openEdit(path)).entry

      const returned = await refuses(await stale.send({ title: 'New title' }))
      assert.deepEqual(returned, { ...newer, title: 'New title' })
      assert.deepEqual((await organizer.openEdit(path)).entry, newer)
      assert.equal((await organizer.post(`${path}/edit`, editFields({ ...returned, title: newer.title }))).status, 303)
    }
  })

  it('cannot remove Options through an outdated confirmation either', async (t) => {
    const { organizer, path, vote } = await startPoll(t)
    await vote('Kim', 'yes', 'no', 'no')
    const page = await textOf(organizer.editPoll(path, ({ options }) => ({ options: options.slice(1) })))
    await organizer.editPoll(path, ({ options }) => ({ options: [...options, newOption('2026-04-01')] }))

    await refuses(await organizer.post(`${path}/edit`, editFields(editEntryOn(page))))
  })
})

describe('the Options of a Closed Poll', () => {
  it('cannot be edited', async (t) => {
    const { organizer, path } = await startPoll(t)
    const { entry, send } = await organizer.openEdit(path)
    await organizer.closePoll(path, 0)

    const { page, entry: closedEntry } = await organizer.openEdit(path)
    assert.match(page, /Reopen the poll to change its options\./)
    assert.deepEqual(closedEntry.options, [])

    const [first, ...others] = entry.options
    for (const options of [[...entry.options, newOption('2026-04-01')], others, [{ ...first!, note: 'dinner' }, ...others]]) {
      const response = await send({ title: 'New title', options })
      assert.equal(response.status, 409)
      const refused = await response.text()
      assert.match(refused, /This poll was closed in the meantime, so its options can’t change\. You can still save everything else\./)
      assert.equal(editEntryOn(refused).title, 'New title')
    }
    await organizer.reopenPoll(path)
    const reopened = await textOf(organizer.get(path))
    assert.match(reopened, /<h1>Winter walk<\/h1>/)
    assert.deepEqual(bands(reopened), THREE_BANDS)
  })

  it('stay when the Poll is reopened before its title is saved', async (t) => {
    const { organizer, path } = await startPoll(t)
    await organizer.closePoll(path, 0)
    const { send } = await organizer.openEdit(path)
    await organizer.reopenPoll(path)

    assert.equal((await send({ title: 'New title' })).status, 303)
    assert.deepEqual(bands(await textOf(organizer.get(path))), THREE_BANDS)
  })
})

describe('an Option added after voting has started', () => {
  it('leaves Votes as they are and lists their Participants as "not answered", counting out of all Votes', async (t) => {
    const { app, organizer, path, vote } = await startPoll(t)
    await vote('Kim', 'yes', 'no', 'no')
    await vote('Alex', 'yes', 'yes', 'no')
    const before = resultsOn(await textOf(new Browser(app).get(path)))

    await organizer.editPoll(path, ({ options }) => ({ options: [...options, newOption('2026-04-01')] }))
    const page = await textOf(new Browser(app).get(path))
    assert.deepEqual(resultsOn(page), [...before, { count: '0 of 2', yes: '0 yes', no: '0 no', fill: '0%', leads: false }])
    assert.deepEqual(notAnsweredOn(page), ['', '', '', '2 not answered: Kim, Alex'])

    await vote('Robin', 'no', 'no', 'no', 'yes')
    const later = await textOf(new Browser(app).get(path))
    assert.equal(resultsOn(later)[3]?.count, '1 of 3')
    assert.equal(notAnsweredOn(later)[3], '2 not answered: Kim, Alex')
    await organizer.closePoll(path, 3)
    assert.equal(notAnsweredOn(await textOf(new Browser(app).get(path)))[3], '2 not answered: Kim, Alex')
  })

  it('is pointed out to a returning Participant until they answer it', async (t) => {
    const { app, organizer, path } = await startPoll(t)
    const friend = new Browser(app)
    await friend.vote(path, 'Kim', ['yes', 'no', 'yes'])
    assert.doesNotMatch(await textOf(friend.get(path)), /needs? your answer|class="problem" id="answer/)
    await organizer.editPoll(path, ({ options }) => ({ options: [newOption('2026-03-01'), ...options, newOption('2026-04-01')] }))

    const page = await textOf(friend.get(path))
    assert.match(page, /Your vote is saved, Kim\. 2 options still need your answer\./)
    assert.deepEqual(enteredOn(page), { name: 'Kim', answers: [undefined, 'yes', 'no', 'yes', undefined] })
    const marked = [...page.matchAll(/<section class="band[^]*?<\/section>/g)].map(([band]) => band.includes('class="problem"'))
    assert.deepEqual(marked, [true, false, false, false, true])

    assert.equal((await friend.vote(path, 'Kim', ['yes', 'yes', 'no', 'yes', 'no'])).status, 303)
    const answered = await textOf(friend.get(path))
    assert.doesNotMatch(answered, /needs? your answer/)
    assert.deepEqual(notAnsweredOn(answered), ['', '', '', '', ''])
  })
})

describe('a friend who was voting while the Options changed', () => {
  const CHANGED = /The options changed while you were voting, so your vote isn’t saved yet\./

  it('gets the form back with their Answers kept and the added Option pointed out', async (t) => {
    const { app, organizer, path, results } = await startPoll(t)
    const friend = new Browser(app)
    const send = await friend.openPoll(path)
    await organizer.editPoll(path, ({ options }) => ({ options: [...options, newOption('2026-04-01')] }))

    const response = await send('Kim', ['yes', 'no', 'yes'])
    assert.equal(response.status, 422)
    const page = await response.text()
    assert.match(page, CHANGED)
    assert.match(page, /1 is left\./)
    assert.deepEqual(enteredOn(page), { name: 'Kim', answers: ['yes', 'no', 'yes', undefined] })
    assert.equal((await results())[0]?.count, '0 of 0')

    // Now that they know, it's an ordinary missing Answer.
    assert.doesNotMatch(await textOf(friend.vote(path, 'Kim', ['yes', 'no', 'yes'])), CHANGED)
  })

  it('never has an Answer count for a day or Note they did not see', async (t) => {
    const { app, organizer, path } = await startPoll(t)
    const send = await new Browser(app).openPoll(path)
    await organizer.editPoll(path, ({ options: [first, second, third] }) => ({
      options: [{ ...first!, note: 'dinner' }, { ...second!, day: '2026-03-16' }, third!],
    }))

    const response = await send('Kim', ['yes', 'no', 'yes'])
    assert.equal(response.status, 422)
    const page = await response.text()
    assert.match(page, CHANGED)
    assert.deepEqual(enteredOn(page), { name: 'Kim', answers: [undefined, undefined, 'yes'] })
  })

  it('can save when Options were only removed', async (t) => {
    const { app, organizer, path, results } = await startPoll(t)
    const send = await new Browser(app).openPoll(path)
    await organizer.editPoll(path, ({ options }) => ({ options: options.slice(1) }))

    assert.equal((await send('Kim', ['yes', 'no', 'yes'])).status, 303)
    assert.deepEqual((await results()).map(({ count }) => count), ['0 of 1', '1 of 1'])
  })

  it('is told that their changes are not saved when they already voted', async (t) => {
    const { app, organizer, path } = await startPoll(t)
    const friend = new Browser(app)
    await friend.vote(path, 'Kim', ['yes', 'no', 'yes'])
    const send = await friend.openPoll(path)
    await organizer.editPoll(path, ({ options }) => ({ options: [...options, newOption('2026-04-01')] }))

    const page = await textOf(send('Kim', ['no', 'no', 'no']))
    assert.match(page, /The options changed while you were voting, so your changes aren’t saved yet\./)
    assert.deepEqual(enteredOn(page).answers, ['no', 'no', 'no', undefined])
  })
})
