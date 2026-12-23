// Copies the link of the Poll that the button names. The address is taken from the browser, because behind a proxy the
// server doesn't reliably know its own.

const button = document.querySelector('#copy-link')
const result = document.querySelector('#copy-result')

if (button instanceof HTMLButtonElement && result) {
  const link = new URL(button.dataset['link'] ?? '', location.href).href
  button.hidden = false
  button.addEventListener('click', () => {
    void copy(link).then((copied) => {
      result.textContent = copied ? 'Link copied.' : `Copy this link yourself: ${link}`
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
