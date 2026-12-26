// Copies the message that the button holds. The address of its link is taken from the browser,
// because behind a proxy the server doesn't reliably know its own.

import { element } from './element.js'

const button = element('copy-message')
const result = element('copy-result')
const fallback = element('uncopied-message')

const link = new URL(button.dataset['link'] ?? '', location.href).href
const message = `${button.dataset['text'] ?? ''}\n${link}`

button.hidden = false
button.addEventListener('click', () => {
  void copy(message).then((copied) => {
    result.textContent = copied ? 'Message copied.' : 'Your browser didn’t copy the message. Select it here and copy it yourself:'
    fallback.textContent = copied ? '' : message
    fallback.hidden = copied
  })
})

/** @param {string} text */
async function copy(text) {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    return false
  }
}
