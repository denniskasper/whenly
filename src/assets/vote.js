// Updates the bands on the Poll page while someone answers. Voting itself is a plain form.

import { element } from './element.js'
import { describeResults, describeUnanswered } from './results.js'

const form = /** @type {HTMLFormElement} */ (element('vote'))
const name = /** @type {HTMLInputElement} */ (element('name'))
const offline = element('offline')

/** Whether the form changes a Vote, which the counts then already include. */
const isChange = form.elements.namedItem('change') !== null

const bands = [...form.querySelectorAll('.option')].map((band) => ({
  band,
  /**
   * The names are those of the other Participants.
   * @type {import('./results.js').OptionAnswers}
   */
  saved: JSON.parse(band.getAttribute('data-answers') ?? ''),
}))

/** Far longer than a double tap, but short enough to try again after stopping a slow request. */
const RESEND_MILLISECONDS = 5000

let sending = false

form.addEventListener('input', update)

form.addEventListener('submit', (event) => {
  // The browser's own error page would lose what was entered.
  offline.hidden = navigator.onLine
  // A second tap would send the Vote again, and then its own name is already taken.
  if (sending || !navigator.onLine) event.preventDefault()
  else {
    sending = true
    setTimeout(() => (sending = false), RESEND_MILLISECONDS)
  }
})

// Coming back to this page can bring back its earlier state, including the Answers.
window.addEventListener('pageshow', () => {
  sending = false
  update()
})

/** Shows the result as if this Vote was already saved. */
function update() {
  const me = name.value.trim() || 'You'
  const answers = bands.map(({ band }) => band.querySelector('input:checked')?.getAttribute('value'))
  const results = describeResults(
    bands.map(({ saved }, index) => {
      const answer = answers[index]
      return {
        yes: answer === 'yes' ? [...saved.yes, me] : saved.yes,
        no: answer === 'no' ? [...saved.no, me] : saved.no,
        missing: !answer && isChange ? [...saved.missing, me] : saved.missing,
        voteCount: answer && !isChange ? saved.voteCount + 1 : saved.voteCount,
      }
    }),
  )
  const unanswered = describeUnanswered(answers.map(Boolean))
  bands.forEach(({ band }, index) => {
    const result = results[index]
    if (!result) return
    band.classList.toggle('leads', result.leads)
    band.querySelector('.fill rect')?.setAttribute('width', result.fill)
    setText(band, '.count', result.count)
    setText(band, '.tag', result.tag)
    setText(band, '[data-names=yes]', result.yes)
    setText(band, '[data-names=no]', result.no)
    setText(band, '[data-names=missing]', result.missing)
    // Only there after trying to save too early or when Options were added since voting.
    setText(band, '.problem', unanswered[index] ?? '')
  })
}

/**
 * @param {Element} band
 * @param {string} selector
 * @param {string} text
 */
function setText(band, selector, text) {
  const found = band.querySelector(selector)
  // Screen readers read a problem out again whenever it's set.
  if (found && found.textContent !== text) found.textContent = text
}
