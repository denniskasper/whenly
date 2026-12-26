// The calendar on the New poll and Edit poll pages. The form itself holds the Options, so what is on the
// page is what gets sent, including Options that came back from the server with a problem.

import { formatDay, isDay, MONTHS } from './dates.js'
import { element } from './element.js'

const options = element('options')
const blank = /** @type {HTMLTemplateElement} */ (element('new-option'))
const allStartTimes = /** @type {HTMLSelectElement} */ (element('all-start-times').querySelector('select'))
const previous = /** @type {HTMLButtonElement} */ (element('previous-month'))
const next = /** @type {HTMLButtonElement} */ (element('next-month'))

/**
 * The Options removed by tapping their day in the calendar.
 * @type {Map<string, Element[]>}
 */
const untapped = new Map()

/**
 * The Option added last, whose Start Time the next tapped day begins with. On a form that already
 * has Options, those without an id are the newest, and the latest day stands for them.
 */
let lastAdded = bands().sort((one, other) => addedOrder(one) - addedOrder(other)).at(-1)

let now = new Date()
let today = toDay(now)

// Opens on the first proposed month, which matters when the form comes back with a problem.
const firstDay = proposedDays()[0] ?? today
let shown = monthOf(firstDay > today ? firstDay : today)

previous.addEventListener('click', () => turnMonth(-1))
next.addEventListener('click', () => turnMonth(1))

element('days').addEventListener('click', ({ target }) => {
  const day = target instanceof HTMLButtonElement && target.dataset['day']
  if (!day) return
  const proposed = bands().filter((band) => dayOf(band) === day)
  if (proposed.length > 0) {
    proposed.forEach((band) => band.remove())
    untapped.set(day, proposed)
  } else {
    // Tapping the day again brings back its Start Times and Notes.
    const former = untapped.get(day)
    untapped.delete(day)
    if (former) former.forEach((band) => insertBand(band, day))
    else addOption(day, lastAdded && field(lastAdded, 'start-time').value)
  }
  update()
})

options.addEventListener('click', ({ target }) => {
  if (!(target instanceof HTMLButtonElement)) return
  const band = target.closest('.band')
  if (!band) return
  if (target.dataset['action'] === 'repeat') {
    field(addOption(dayOf(band)), 'note').focus()
  } else {
    // The focused button disappears, so move on to the nearest one that does the same.
    const neighbour = band.nextElementSibling ?? band.previousElementSibling
    band.remove()
    const nextFocus = neighbour?.querySelector('[data-action=remove]') ?? element('title')
    if (nextFocus instanceof HTMLElement) nextFocus.focus()
  }
  update()
})

// The day of an Option that the Poll already has can be changed in place. While someone types,
// the field is empty or holds a year like 0002, so nothing follows it until the day is usable.
options.addEventListener('change', ({ target }) => {
  if (!isDayField(target) || !isUsable(target)) return
  target.dataset['chosen'] = target.value
  nameBand(target.closest('.band'), target.value)
  update()
})
options.addEventListener('focusout', ({ target }) => {
  if (!isDayField(target) || isUsable(target)) return
  target.value = target.dataset['chosen'] ?? target.defaultValue
  update()
})

allStartTimes.addEventListener('change', () => {
  for (const startTime of startTimes()) startTime.value = allStartTimes.value
})
options.addEventListener('change', ({ target }) => {
  if (target instanceof HTMLSelectElement) update()
})

// "Done" on a phone's keyboard would otherwise send the form halfway through the Options.
options.addEventListener('keydown', (event) => {
  if (event.key !== 'Enter' || !(event.target instanceof HTMLInputElement)) return
  event.preventDefault()
  event.target.blur()
})

// Saving can take a few seconds while Whenly looks up the Place, and tapping again would create
// the Poll twice. The button works again after a while, in case the page never got through.
let sentAt = -Infinity
options.closest('form')?.addEventListener('submit', (event) => {
  if (performance.now() - sentAt < 10_000) event.preventDefault()
  else sentAt = performance.now()
})
// The browser may show this very page again when someone goes back to it.
window.addEventListener('pageshow', () => (sentAt = -Infinity))

// The page may have been open since yesterday.
document.addEventListener('visibilitychange', () => {
  if (document.hidden || toDay(new Date()) === today) return
  now = new Date()
  today = toDay(now)
  const current = monthOf(today)
  if (new Date(shown.year, shown.month) < new Date(current.year, current.month)) shown = current
  drawMonth()
  update()
})

element('calendar').hidden = false
drawMonth()
update()

/** @param {number} step */
function turnMonth(step) {
  const date = new Date(shown.year, shown.month + step)
  shown = { year: date.getFullYear(), month: date.getMonth() }
  drawMonth()
  update()
  // A disabled button loses the focus.
  if (previous.disabled && step < 0) next.focus()
}

function drawMonth() {
  const { year, month } = shown
  const current = monthOf(today)
  const isCurrent = year === current.year && month === current.month
  previous.disabled = isCurrent
  element('month').textContent = `${MONTHS[month]} ${year}`

  // Weeks start on Monday. Weeks that are entirely over are left out.
  const first = isCurrent ? Math.max(1, now.getDate() - daysSinceMonday(now)) : 1
  const last = new Date(year, month + 1, 0).getDate()
  const gaps = daysSinceMonday(new Date(year, month, first))

  const cells = Array.from({ length: gaps }, () => document.createElement('span'))
  for (let date = first; date <= last; date++) {
    const day = toDay(new Date(year, month, date))
    const button = document.createElement('button')
    button.type = 'button'
    button.dataset['day'] = day
    button.disabled = day < today
    button.textContent = String(date)
    button.setAttribute('aria-label', formatDay(day, now.getFullYear()))
    cells.push(button)
  }
  element('days').replaceChildren(...cells)
}

/** Brings everything that depends on the Options up to date. */
function update() {
  const [first, ...others] = startTimes().map(({ value }) => value)
  element('all-start-times').hidden = others.length === 0
  allStartTimes.value = others.every((value) => value === first) ? (first ?? '') : 'different'

  const days = proposedDays()
  for (const button of element('days').querySelectorAll('button')) {
    button.setAttribute('aria-pressed', String(days.includes(button.dataset['day'] ?? '')))
  }
  element('option-count').textContent =
    days.length === 0 ? 'Tap the days you want to propose.' : days.length === 1 ? '1 option' : `${days.length} options`
}

/**
 * Adds a new Option.
 * @param {string} day
 * @param {string} [startTime]
 */
function addOption(day, startTime = '') {
  const band = /** @type {DocumentFragment} */ (blank.content.cloneNode(true)).querySelector('.band')
  if (!band) throw new Error('The page has no blank option.')
  nameBand(band, day)
  band.classList.add('new')
  field(band, 'day').value = day
  field(band, 'start-time').value = startTime
  insertBand(band, day)
  lastAdded = band
  return band
}

/**
 * Puts an Option after the ones on the same day or earlier.
 * @param {Element} band
 * @param {string} day
 */
function insertBand(band, day) {
  options.insertBefore(band, bands().find((other) => dayOf(other) > day) ?? null)
}

/**
 * @param {Element | null} band
 * @param {string} day
 */
function nameBand(band, day) {
  const text = formatDay(day, now.getFullYear())
  band?.setAttribute('aria-label', text)
  const heading = band?.querySelector('h2')
  if (heading) heading.textContent = text
}

/**
 * @param {EventTarget | null} target
 * @returns {target is HTMLInputElement}
 */
function isDayField(target) {
  return target instanceof HTMLInputElement && target.type === 'date'
}

/**
 * Whether a day field holds a day that can be proposed. One that has passed may stay.
 * @param {HTMLInputElement} dayField
 */
function isUsable({ value, defaultValue }) {
  return isDay(value) && (value >= today || value === defaultValue)
}

function bands() {
  return [...options.querySelectorAll('.band')]
}

/** The Start Times that can still be chosen, which leaves out those of answered Options. */
function startTimes() {
  return [...options.querySelectorAll('select')]
}

function proposedDays() {
  return bands().map(dayOf).sort()
}

/** @param {Element} band */
function addedOrder(band) {
  return Number(field(band, 'option').value || Number.MAX_SAFE_INTEGER)
}

/** @param {Element} band */
function dayOf(band) {
  return field(band, 'day').value
}

/**
 * @param {Element} band
 * @param {string} name
 */
function field(band, name) {
  const input = band.querySelector(`[name=${name}]`)
  if (!(input instanceof HTMLInputElement || input instanceof HTMLSelectElement)) throw new Error(`An option has no ${name}.`)
  return input
}

/** @param {Date} date */
function daysSinceMonday(date) {
  return (date.getDay() + 6) % 7
}

/** @param {Date} date */
function toDay(date) {
  return [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, '0'),
    String(date.getDate()).padStart(2, '0'),
  ].join('-')
}

/** @param {string} day */
function monthOf(day) {
  const [year = 0, month = 1] = day.split('-').map(Number)
  return { year, month: month - 1 }
}
