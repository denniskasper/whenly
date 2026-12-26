import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { bands, Browser, editEntryOn, editFields, finalSectionOn, newOption, startPoll, textOf, type OptionEntry } from './helpers.ts'

const EVENING: OptionEntry[] = [
  ['2026-03-14', 'dinner', '19:00'],
  ['2026-03-15', '', '09:30'],
  ['2026-03-21', 'brunch'],
]

describe('the Start Time of an Option', () => {
  it('is shown with the Note to friends, and in one line for screen readers', async (t) => {
    const { app, path } = await startPoll(t, { options: EVENING })
    const page = await textOf(new Browser(app).get(path))

    assert.deepEqual(bands(page), ['Sat 14 March', '19:00, dinner', 'Sun 15 March', '09:30', 'Sat 21 March', 'brunch'])
    const legends = [...page.matchAll(/<legend>([^<]*)</g)].map(([, text]) => text)
    assert.deepEqual(legends, ['Sat 14 March, 19:00, dinner', 'Sun 15 March, 09:30', 'Sat 21 March, brunch'])
  })

  it('is shown with the Final Option, in "Your polls" and in the message for the chat', async (t) => {
    const { organizer, path } = await startPoll(t, { options: EVENING })
    assert.match(await textOf(organizer.get(`${path}/close`)), /aria-label="Choose this option: Sat 14 March, 19:00, dinner"/)
    await organizer.closePoll(path, 0)

    const page = await textOf(organizer.get(path))
    assert.match(finalSectionOn(page) ?? '', /<p class="note">19:00, dinner</)
    assert.match(page, /data-text="[^"]*\nSat 14 March, 19:00, dinner"/)
    assert.match(await textOf(organizer.get('/')), /Final option: Sat 14 March, 19:00, dinner</)
  })

  it('orders Options on the same day, with those without one first', async (t) => {
    const { organizer, path } = await startPoll(t, {
      options: [['2026-03-15', 'last'], ['2026-03-14', '', '19:00'], ['2026-03-14', '', '09:00'], ['2026-03-14', 'b'], ['2026-03-14', 'a'], ['2026-03-14', 'x', '09:00']],
    })

    const notes = bands(await textOf(organizer.get(path))).filter((text) => !/March/.test(text))
    assert.deepEqual(notes, ['b', 'a', '09:00', '09:00, x', '19:00', 'last'])
  })

  it('makes two Options on the same day different', async (t) => {
    const { organizer } = await startPoll(t)

    assert.equal((await organizer.submitPoll({ options: [['2026-03-14', 'x', '11:00'], ['2026-03-14', 'x', '19:00'], ['2026-03-14', 'x']] })).status, 303)
    const refused = await organizer.submitPoll({ options: [['2026-03-14', 'x', '11:00'], ['2026-03-14', 'x', '11:00']] })
    assert.equal(refused.status, 422)
    const page = await refused.text()
    assert.match(page, /same day, start time and note/)
    assert.deepEqual(editEntryOn(page).options.map(({ startTime }) => startTime), ['11:00', '11:00'])
  })

  it('is chosen from every quarter of an hour, on a 24-hour clock', async (t) => {
    const { organizer } = await startPoll(t)
    const [, choices = ''] = /<select[^>]*name="start-time"[^>]*>(.*?)<\/select>/s.exec(await textOf(organizer.get('/polls/new'))) ?? []
    const times = [...choices.matchAll(/<option value="([^"]*)"[^>]*>([^<]*)</g)].map(([, value, text]) => [value, text])

    assert.equal(times.length, 1 + 24 * 4)
    assert.deepEqual(times.slice(0, 4), [['', '–'], ['00:00', '00:00'], ['00:15', '00:15'], ['00:30', '00:30']])
    assert.deepEqual(times.at(-1), ['23:45', '23:45'])
  })

  it('is left out when it could not have been chosen', async (t) => {
    const { organizer, path } = await startPoll(t, { options: [['2026-03-14', '', '24:00'], ['2026-03-15', '', '<b>'], ['2026-03-16', '', '19:05']] })

    assert.deepEqual(bands(await textOf(organizer.get(path))), ['Sat 14 March', 'Sun 15 March', 'Mon 16 March'])
  })

  it('can be added, changed and cleared while nobody has answered', async (t) => {
    const { organizer, path } = await startPoll(t, { options: EVENING })

    const response = await organizer.editPoll(path, ({ options: [first, second, third] }) => ({
      options: [{ ...first!, startTime: '20:00' }, { ...second!, startTime: '' }, { ...third!, startTime: '11:00' }, newOption('2026-03-22', '', '10:00')],
    }))
    assert.equal(response.status, 303)
    assert.deepEqual(bands(await textOf(organizer.get(path))), ['Sat 14 March', '20:00, dinner', 'Sun 15 March', 'Sat 21 March', '11:00, brunch', 'Sun 22 March', '10:00'])
  })

  it('is locked once someone has answered', async (t) => {
    const { organizer, path, vote } = await startPoll(t, { options: EVENING })
    const before = await organizer.openEdit(path)
    await vote('Kim', 'yes', 'yes', 'yes')

    assert.doesNotMatch((await organizer.openEdit(path)).page.split('<template')[0] ?? '', /<select name="start-time"/)
    for (const startTime of ['20:00', '']) {
      const [first, ...others] = before.entry.options
      const refused = await before.send({ options: [{ ...first!, startTime }, ...others] })
      assert.equal(refused.status, 422)
      assert.match(await refused.text(), /Someone answered this option in the meantime, so it can only be removed now\./)
    }
    assert.equal(bands(await textOf(organizer.get(path)))[1], '19:00, dinner')
  })

  it('tells a friend who was still voting when it changed', async (t) => {
    const { app, organizer, path } = await startPoll(t, { options: EVENING })
    const friend = new Browser(app)
    const send = await friend.openPoll(path)
    await organizer.editPoll(path, ({ options: [first, ...others] }) => ({ options: [{ ...first!, startTime: '20:00' }, ...others] }))

    const response = await send('Kim', ['yes', 'yes', 'yes'])
    assert.equal(response.status, 422)
    assert.match(await response.text(), /The options changed while you were voting/)
  })

  it('is asked about and kept when an answered Option is removed', async (t) => {
    const { organizer, path, vote } = await startPoll(t, { options: EVENING })
    await vote('Kim', 'yes', 'yes', 'yes')

    const { send, entry } = await organizer.openEdit(path)
    const page = await textOf(send({ options: [...entry.options.slice(1), newOption('2026-03-14', '', '08:00')] }))
    assert.deepEqual(bands(page), ['Sat 14 March', '19:00, dinner'])
    const kept = editEntryOn(await textOf(organizer.post(`${path}/edit`, [...editFields(editEntryOn(page)), ['keep', 'yes']])))
    assert.deepEqual(kept.options.map(({ day, startTime }) => [day, startTime]), [['2026-03-14', '08:00'], ['2026-03-14', '19:00'], ['2026-03-15', '09:30'], ['2026-03-21', '']])
  })
})
