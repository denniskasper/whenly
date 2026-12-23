import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { Browser, ORIGIN, startApp, startPoll, textOf } from './helpers.ts'

type Manifest = {
  name: string
  short_name: string
  start_url: string
  scope: string
  display: string
  background_color: string
  icons: { src: string; sizes: string; type: string; purpose: string }[]
}

/** The addresses of all links of one kind, such as "manifest". */
function linksOn(page: string, kind: string): string[] {
  return [...page.matchAll(new RegExp(`<link rel="${kind}"[^>]* href="([^"]*)"`, 'g'))].map(([, path = '']) => path)
}

/** Fetches a picture and returns its size, such as "512x512", and its only colour if it has just one. */
async function openPicture(browser: Browser, path: string) {
  const response = await browser.get(path)
  assert.equal(response.status, 200, path)
  assert.equal(response.headers.get('content-type'), 'image/png')
  const content = Buffer.from(await response.arrayBuffer())
  assert.equal(content.toString('latin1', 1, 4), 'PNG')
  const palette = content.indexOf('PLTE')
  const hasOneColour = palette > 0 && content.readUInt32BE(palette - 4) === 3
  return {
    size: `${content.readUInt32BE(16)}x${content.readUInt32BE(20)}`,
    onlyColour: hasOneColour ? `#${content.toString('hex', palette + 4, palette + 7)}` : undefined,
  }
}

describe('installing Whenly', () => {
  it('opens the front page like an app, dark from the start', async (t) => {
    const browser = new Browser(startApp(t))
    const [link = ''] = linksOn(await textOf(browser.get('/')), 'manifest')
    const response = await browser.get(link)

    assert.equal(response.status, 200)
    assert.match(response.headers.get('content-type') ?? '', /^application\/manifest\+json/)
    const manifest = (await response.json()) as Manifest
    assert.equal(manifest.name, 'Whenly')
    assert.equal(manifest.short_name, 'Whenly')
    assert.equal(manifest.start_url, '/')
    assert.equal(manifest.scope, '/')
    assert.equal(manifest.display, 'standalone')
    assert.equal(manifest.background_color, '#132019')
  })

  it('has icons in the sizes Android needs, also for cropping', async (t) => {
    const browser = new Browser(startApp(t))
    const [link = ''] = linksOn(await textOf(browser.get('/')), 'manifest')
    const { icons } = (await (await browser.get(link)).json()) as Manifest

    assert.deepEqual(
      icons.map(({ sizes, purpose }) => `${sizes} ${purpose}`),
      ['192x192 any', '512x512 any', '512x512 maskable'],
    )
    for (const { src, sizes, type } of icons) {
      const address = new URL(src, ORIGIN + link)
      assert.equal(address.origin, ORIGIN)
      assert.equal(type, 'image/png')
      assert.equal((await openPicture(browser, address.pathname)).size, sizes)
    }
  })

  it('lets browsers load only its own manifest', async (t) => {
    const { headers } = await new Browser(startApp(t)).get('/')

    assert.match(headers.get('content-security-policy') ?? '', /manifest-src 'self'(;|$)/)
  })

  it('has an icon and dark launch screens for iPhones', async (t) => {
    const browser = new Browser(startApp(t))
    const page = await textOf(browser.get('/'))

    const [icon = ''] = linksOn(page, 'apple-touch-icon')
    assert.equal((await openPicture(browser, icon)).size, '180x180')
    assert.match(page, /<meta name="apple-mobile-web-app-status-bar-style" content="black">/)
    const screens = [...page.matchAll(/<link rel="apple-touch-startup-image" media="\(device-width: (\d+)px\) and \(device-height: (\d+)px\) and \(-webkit-device-pixel-ratio: (\d)\)[^"]*" href="([^"]*)"/g)]
    assert.ok(screens.length > 0, 'the page links launch screens')
    // iPhones ignore a launch screen that doesn't fill theirs exactly, and show a white one.
    for (const [, width, height, ratio, path = ''] of screens) {
      const size = `${Number(width) * Number(ratio)}x${Number(height) * Number(ratio)}`
      assert.deepEqual(await openPicture(browser, path), { size, onlyColour: '#132019' })
    }
  })

  it('is possible from the pages of the Organizer, but never offered to friends', async (t) => {
    const { app, organizer, path } = await startPoll(t)
    const friend = new Browser(app)
    const offers = async (browser: Browser, address: string) => /rel="manifest"|apple-/.test(await textOf(browser.get(address)))

    assert.equal(await offers(organizer, '/'), true)
    assert.equal(await offers(organizer, path), true)
    assert.equal(await offers(friend, path), false)
    assert.equal(await offers(friend, '/polls/unknown'), false)
    await organizer.closePoll(path, 0)
    assert.equal(await offers(organizer, path), true)
    assert.equal(await offers(friend, path), false)
  })
})

describe('the way back to "Your polls"', () => {
  it('is on the Poll page for the Organizer only', async (t) => {
    const { app, organizer, path, vote } = await startPoll(t)
    const friend = new Browser(app)
    const check = async () => {
      assert.match(await textOf(organizer.get(path)), /<a [^>]*href="\/"[^>]*>Your polls<\/a>/)
      assert.doesNotMatch(await textOf(friend.get(path)), /href="\/"|Your polls/)
    }

    await check()
    await friend.vote(path, 'Kim', ['yes', 'no', 'no'])
    await check()
    await organizer.closePoll(path, 0)
    await check()
    await organizer.reopenPoll(path)
    for (let number = 2; number <= 50; number++) await vote(`Friend ${number}`, 'yes', 'no', 'no')
    await check()
  })

  it('is on the Poll page when a Vote is refused', async (t) => {
    const { organizer, path } = await startPoll(t)
    const response = await organizer.vote(path, '', ['yes', 'no', 'no'])

    assert.equal(response.status, 422)
    assert.match(await response.text(), /<a [^>]*href="\/"[^>]*>Your polls<\/a>/)
  })

  it('is one or two links away on every other page of the Organizer', async (t) => {
    const { organizer, path, vote } = await startPoll(t)
    await vote('Kim', 'yes', 'no', 'no')
    const { link: voteDeletion } = await organizer.openVoteDeletion(path, 'Kim')

    for (const address of ['/polls/new', `${path}/ready`, '/polls/unknown', '/unknown']) {
      assert.match(await textOf(organizer.get(address)), /<a [^>]*href="\/"/, address)
    }
    for (const address of [`${path}/edit`, `${path}/close`, `${path}/delete`, voteDeletion]) {
      assert.ok((await textOf(organizer.get(address))).includes(` href="${path}"`), address)
    }
  })
})
