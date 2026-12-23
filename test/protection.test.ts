import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { Browser, startApp } from './helpers.ts'

describe('requests that change data', () => {
  const refused: [string, Record<string, string | null>][] = [
    ['another site', { origin: 'https://elsewhere.example', 'sec-fetch-site': 'cross-site' }],
    ['a sibling subdomain', { origin: 'https://other.whenly.example', 'sec-fetch-site': 'same-site' }],
    ['another site in a browser without fetch metadata', { origin: 'https://elsewhere.example', 'sec-fetch-site': null }],
    ['a page that hides its origin', { origin: 'null', 'sec-fetch-site': null }],
  ]
  for (const [source, headers] of refused) {
    it(`are refused when they come from ${source}`, async (t) => {
      const browser = new Browser(startApp(t))
      await browser.signIn()

      assert.equal((await browser.post('/sign-out', {}, headers)).status, 403)
      assert.equal(await browser.isSignedIn(), true)
    })
  }

  it('are accepted from Whenly itself in a browser without fetch metadata', async (t) => {
    const browser = new Browser(startApp(t))

    assert.equal((await browser.post('/sign-out', {}, { 'sec-fetch-site': null })).status, 303)
  })

  it('are accepted from Whenly behind a proxy that ends HTTPS', async (t) => {
    const app = startApp(t)
    const response = await app.fetch(
      new Request('http://whenly.example/sign-out', {
        method: 'POST',
        headers: { origin: 'https://whenly.example', host: 'whenly.example' },
      }),
    )

    assert.equal(response.status, 303)
  })

  it('are refused when they are far larger than any form', async (t) => {
    const browser = new Browser(startApp(t))

    assert.equal((await browser.signIn('x'.repeat(200_000))).status, 413)
  })
})

describe('every response', () => {
  const cases: [string, (browser: Browser) => Promise<Response>][] = [
    ['the front page', (browser) => browser.get('/')],
    ['a redirect', (browser) => browser.signIn()],
    ['a wrong password', (browser) => browser.signIn('wrong')],
    ['a missing page', (browser) => browser.get('/nothing-here')],
    [
      'a calendar file',
      async (browser) => {
        await browser.signIn()
        const path = await browser.createPoll()
        await browser.closePoll(path, 0)
        return browser.addToCalendar(path)
      },
    ],
    ['a refused request', (browser) => browser.post('/sign-out', {}, { 'sec-fetch-site': 'cross-site' })],
  ]
  for (const [name, request] of cases) {
    it(`carries the privacy and security headers: ${name}`, async (t) => {
      const { headers } = await request(new Browser(startApp(t)))

      assert.match(headers.get('x-robots-tag') ?? '', /noindex/)
      assert.equal(headers.get('referrer-policy'), 'same-origin')
      assert.equal(headers.get('x-content-type-options'), 'nosniff')
      assert.equal(headers.get('cache-control'), 'private, no-store')
      const policy = headers.get('content-security-policy') ?? ''
      assert.match(policy, /default-src 'none'/)
      assert.match(policy, /script-src 'self'(;|$)/)
      assert.match(policy, /style-src 'self'(;|$)/)
      assert.match(policy, /frame-ancestors 'none'/)
    })
  }

  it('is titled just "Whenly" when it is a page', async (t) => {
    const browser = new Browser(startApp(t))
    const pages = [await browser.get('/'), await browser.get('/nothing-here'), await browser.signIn('wrong')]
    for (const response of pages) assert.match(await response.text(), /<title>Whenly<\/title>/)
  })

  it('does not stop crawlers from seeing that pages must not be indexed', async (t) => {
    const robots = await (await new Browser(startApp(t)).get('/robots.txt')).text()

    assert.doesNotMatch(robots, /disallow/i)
  })
})
