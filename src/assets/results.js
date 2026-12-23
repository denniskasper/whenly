// Used by both the server and the browser, so results read the same before and while someone answers.

/**
 * What the Votes say about one Option.
 * @typedef {object} OptionVotes
 * @property {string[]} yes The names behind yes.
 * @property {string[]} no The names behind no.
 * @property {number} votes All Votes, including those without an Answer to this Option.
 */

/**
 * The texts and the fill of each Option's band. It takes all Options at once, because which
 * ones lead depends on the others.
 * @param {OptionVotes[]} options
 */
export function describeResults(options) {
  const most = Math.max(...options.map(({ yes }) => yes.length))
  return options.map(({ yes, no, votes }) => {
    const leads = yes.length > 0 && yes.length === most
    return {
      leads,
      tag: leads ? 'Most yeses so far' : '',
      count: `${yes.length} of ${votes}`,
      fill: `${votes === 0 ? 0 : Math.round((yes.length / votes) * 100)}%`,
      yes: describeNames('yes', yes),
      no: describeNames('no', no),
    }
  })
}

/**
 * "2 yes: Alex, Kim"
 * @param {'yes' | 'no'} answer
 * @param {string[]} names
 */
function describeNames(answer, names) {
  const count = `${names.length} ${answer}`
  return names.length === 0 ? count : `${count}: ${names.join(', ')}`
}
