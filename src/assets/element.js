/**
 * Finds an element that the page always has.
 * @param {string} id
 */
export function element(id) {
  const found = document.getElementById(id)
  if (!found) throw new Error(`The page has no element "${id}".`)
  return found
}
