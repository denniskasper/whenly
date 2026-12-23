// Used by both the server and the browser, so a day reads the same everywhere.
// Days are calendar days written as "2026-03-14", without a time or time zone.

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

export const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
]

/**
 * "Sat 14 March", with the year only when it isn't the current one.
 * @param {string} day
 * @param {number} currentYear
 */
export function formatDay(day, currentYear) {
  const date = new Date(day)
  const year = date.getUTCFullYear()
  const text = `${WEEKDAYS[date.getUTCDay()]} ${date.getUTCDate()} ${MONTHS[date.getUTCMonth()]}`
  return year === currentYear ? text : `${text} ${year}`
}

/**
 * Whether the text is a day that exists, unlike "2026-02-30".
 * @param {string} text
 */
export function isDay(text) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return false
  const date = new Date(text)
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(text)
}
