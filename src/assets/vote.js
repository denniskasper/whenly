// Updates the bands on the Poll page while someone answers. Voting itself is a plain form.

import { describeResults } from './results.js'

const form = /** @type {HTMLFormElement} */ (element('vote'))
const name = /** @type {HTMLInputElement} */ (element('name'))
const offline = element('offline')

const bands = [...form.querySelectorAll('.option')].map((band) => ({
  band,
  /** @type {import('./results.js').OptionVotes} */
  saved: JSON.parse(band.getAttribute('data-votes') ?? ''),
}))

let sending = false

form.addEventListener('input', update)

form.addEventListener('submit', (event) => {
  // The browser's own error page would lose what was entered.
  offline.hidden = navigator.onLine
  // A second tap would send the Vote again, and then its own name is already taken.
  if (sending || !navigator.onLine) event.preventDefault()
  else sending = true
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
        votes: answer ? saved.votes + 1 : saved.votes,
      }
    }),
  )
  bands.forEach(({ band }, index) => {
    const result = results[index]
    if (!result) return
    band.classList.toggle('leads', result.leads)
    band.querySelector('.fill rect')?.setAttribute('width', result.fill)
    setText(band, '.count', result.count)
    setText(band, '.tag', result.tag)
    setText(band, '[data-names=yes]', result.yes)
    setText(band, '[data-names=no]', result.no)
    const problem = band.querySelector('.problem')
    if (problem instanceof HTMLElement && answers[index]) problem.hidden = true
  })
}

/**
 * @param {Element} band
 * @param {string} selector
 * @param {string} text
 */
function setText(band, selector, text) {
  const found = band.querySelector(selector)
  if (found) found.textContent = text
}

/** @param {string} id */
function element(id) {
  const found = document.getElementById(id)
  if (!found) throw new Error(`The page has no element "${id}".`)
  return found
}
