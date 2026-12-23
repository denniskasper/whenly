import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { Browser, ORIGIN, startApp } from './helpers.ts'

function matches(text: string, pattern: RegExp): string[] {
  return [...text.matchAll(pattern)].map(([, value = '']) => value)
}

describe('assets', () => {
  it('are all served by Whenly itself', async (t) => {
    const browser = new Browser(startApp(t))
    const page = await (await browser.get('/')).text()
    const linked = matches(page, /<(?:link|script|img)[^>]*(?:href|src)="([^"]*)"/g)
    const stylesheet = linked.find((path) => path.endsWith('.css'))
    assert.ok(stylesheet, 'the page links a stylesheet')

    const response = await browser.get(stylesheet)
    assert.match(response.headers.get('content-type') ?? '', /^text\/css/)
    const styles = await response.text()
    const fonts = matches(styles, /url\(['"]?([^'")]*)/g).map((path) => new URL(path, ORIGIN + stylesheet))
    assert.ok(fonts.length > 0, 'the stylesheet loads the font')

    for (const font of fonts) {
      assert.equal(font.origin, ORIGIN)
      const file = await browser.get(font.pathname)
      assert.equal(file.status, 200)
      assert.equal(file.headers.get('content-type'), 'font/woff2')
    }
    for (const path of linked) assert.equal((await browser.get(path)).status, 200, path)
  })

  it('are kept by browsers, unlike pages', async (t) => {
    const browser = new Browser(startApp(t))
    const [stylesheet = ''] = matches(await (await browser.get('/')).text(), /href="([^"]*\.css)"/g)

    const { headers } = await browser.get(stylesheet)
    assert.equal(headers.get('cache-control'), 'public, max-age=31536000, immutable')
    assert.match(headers.get('x-robots-tag') ?? '', /noindex/)
  })
})
