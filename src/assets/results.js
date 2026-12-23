// Used by both the server and the browser, so results read the same before and while someone answers.

/**
 * The Answers to one Option.
 * @typedef {object} OptionAnswers
 * @property {string[]} yes The names behind yes.
 * @property {string[]} no The names behind no.
 * @property {string[]} missing The names of those who voted without an Answer to this Option.
 * @property {number} voteCount All Votes, including those without an Answer to this Option.
 */

/**
 * The texts and the fill of each Option's band. It takes all Options at once, because which
 * ones lead depends on the others.
 * @param {OptionAnswers[]} options
 * @param {boolean} [isClosed] Then the Final Option counts, so none of them leads.
 */
export function describeResults(options, isClosed = false) {
  const most = Math.max(...options.map(({ yes }) => yes.length))
  return options.map(({ yes, no, missing, voteCount }) => {
    const leads = !isClosed && yes.length > 0 && yes.length === most
    return {
      leads,
      tag: leads ? 'Most yeses so far' : '',
      count: `${yes.length} of ${voteCount}`,
      fill: `${voteCount === 0 ? 0 : Math.round((yes.length / voteCount) * 100)}%`,
      yes: describeNames('yes', yes),
      no: describeNames('no', no),
      missing: missing.length === 0 ? '' : describeNames('not answered', missing),
    }
  })
}

/**
 * "2 yes: Alex, Kim"
 * @param {'yes' | 'no' | 'not answered'} answer
 * @param {string[]} names
 */
function describeNames(answer, names) {
  const count = `${names.length} ${answer}`
  return names.length === 0 ? count : `${count}: ${names.join(', ')}`
}

/**
 * What to say at each Option that still needs an Answer, by its position. The first one also
 * says how many there are, because that's where the browser moves to.
 * @param {boolean[]} answered
 */
export function describeUnanswered(answered) {
  const left = answered.filter((isAnswered) => !isAnswered).length
  const first = answered.indexOf(false)
  return answered.map((isAnswered, index) => {
    if (isAnswered) return ''
    if (index !== first) return 'Answer this option too.'
    return `Answer every option to save. ${left === 1 ? '1 is' : `${left} are`} left.`
  })
}
