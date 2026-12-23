// The calendar on the New poll page. The form itself holds the Options, so what is on the
// page is what gets sent, including Options that came back from the server with a problem.

import { formatDay, MONTHS } from './dates.js'

const options = element('options')
const blank = /** @type {HTMLTemplateElement} */ (element('new-option'))
const previous = /** @type {HTMLButtonElement} */ (element('previous-month'))
const next = /** @type {HTMLButtonElement} */ (element('next-month'))

const now = new Date()
const today = toDay(now.getFullYear(), now.getMonth(), now.getDate())

// Opens on the first proposed month, which matters when the form comes back with a problem.
const firstDay = proposedDays()[0] ?? today
let shown = monthOf(firstDay > today ? firstDay : today)

previous.addEventListener('click', () => turnMonth(-1))
next.addEventListener('click', () => turnMonth(1))

element('days').addEventListener('click', ({ target }) => {
  const day = target instanceof HTMLButtonElement && target.dataset['day']
  if (!day) return
  const proposed = bands().filter((band) => dayOf(band) === day)
  if (proposed.length > 0) proposed.forEach((band) => band.remove())
  else addOption(day)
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

// "Done" on a phone's keyboard would otherwise create the Poll halfway through the Notes.
options.addEventListener('keydown', (event) => {
  if (event.key !== 'Enter' || !(event.target instanceof HTMLInputElement)) return
  event.preventDefault()
  event.target.blur()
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
  const daysSinceMonday = (now.getDay() + 6) % 7
  const first = isCurrent ? Math.max(1, now.getDate() - daysSinceMonday) : 1
  const last = new Date(year, month + 1, 0).getDate()
  const gaps = (new Date(year, month, first).getDay() + 6) % 7

  const cells = Array.from({ length: gaps }, () => document.createElement('span'))
  for (let date = first; date <= last; date++) {
    const day = toDay(year, month, date)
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
  const days = proposedDays()
  for (const button of element('days').querySelectorAll('button')) {
    button.setAttribute('aria-pressed', String(days.includes(button.dataset['day'] ?? '')))
  }
  element('option-count').textContent =
    days.length === 0 ? 'Tap the days you want to propose.' : days.length === 1 ? '1 option' : `${days.length} options`
}

/**
 * Adds an Option after the ones on the same day or earlier.
 * @param {string} day
 */
function addOption(day) {
  const band = /** @type {DocumentFragment} */ (blank.content.cloneNode(true)).querySelector('.band')
  if (!band) throw new Error('The page has no blank option.')
  const text = formatDay(day, now.getFullYear())
  band.setAttribute('aria-label', text)
  band.classList.add('new')
  const heading = band.querySelector('h2')
  if (heading) heading.textContent = text
  field(band, 'day').value = day
  options.insertBefore(band, bands().find((other) => dayOf(other) > day) ?? null)
  return band
}

function bands() {
  return [...options.querySelectorAll('.band')]
}

function proposedDays() {
  return bands().map(dayOf).sort()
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
  const input = band.querySelector(`input[name=${name}]`)
  if (!(input instanceof HTMLInputElement)) throw new Error(`An option has no ${name}.`)
  return input
}

/**
 * @param {number} year
 * @param {number} month From 0, like Date.
 * @param {number} date
 */
function toDay(year, month, date) {
  return [year, String(month + 1).padStart(2, '0'), String(date).padStart(2, '0')].join('-')
}

/** @param {string} day */
function monthOf(day) {
  const [year = 0, month = 1] = day.split('-').map(Number)
  return { year, month: month - 1 }
}

/** @param {string} id */
function element(id) {
  const found = document.getElementById(id)
  if (!found) throw new Error(`The page has no element "${id}".`)
  return found
}
