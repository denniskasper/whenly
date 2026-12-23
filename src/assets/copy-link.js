// Copies a Poll's link. The address is taken from the browser, because behind a proxy the
// server doesn't reliably know its own.

const button = document.querySelector('#copy-link')
const link = document.querySelector('#poll-link')
const result = document.querySelector('#copy-result')

if (button instanceof HTMLButtonElement && link instanceof HTMLAnchorElement && result) {
  button.hidden = false
  button.addEventListener('click', () => {
    void copy(link.href).then((copied) => {
      result.textContent = copied ? 'Link copied.' : `Copy this link yourself: ${link.href}`
    })
  })
}

/** @param {string} text */
async function copy(text) {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    return false
  }
}
