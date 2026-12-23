import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { Browser, DAY, SECOND, startApp } from './helpers.ts'

describe('front page', () => {
  it('shows the name Whenly and a password field when signed out', async (t) => {
    const response = await new Browser(startApp(t)).get('/')

    assert.equal(response.status, 200)
    const page = await response.text()
    assert.match(page, /<h1>Whenly<\/h1>/)
    assert.match(page, /<input[^>]*type="password"/)
    assert.doesNotMatch(page, /Your polls/)
  })
})

async function isSignedIn(browser: Browser): Promise<boolean> {
  return (await (await browser.get('/')).text()).includes('Your polls')
}

describe('signing in', () => {
  it('shows an empty list of Polls and a way to sign out', async (t) => {
    const browser = new Browser(startApp(t))

    const response = await browser.signIn()
    assert.equal(response.status, 303)
    assert.equal(response.headers.get('location'), '/')

    const page = await (await browser.get('/')).text()
    assert.match(page, /<h1>Your polls<\/h1>/)
    assert.match(page, /No polls yet/)
    assert.match(page, /<button[^>]*>Sign out<\/button>/)
    assert.doesNotMatch(page, /type="password"/)
  })

  it('refuses a wrong password and says so', async (t) => {
    const browser = new Browser(startApp(t))

    const response = await browser.signIn('wrong')
    assert.equal(response.status, 401)
    const page = await response.text()
    assert.match(page, /That password is wrong/)
    assert.match(page, /type="password"/)
    assert.equal(await isSignedIn(browser), false)
  })

  it('refuses a sign-in without a password', async (t) => {
    const browser = new Browser(startApp(t))

    assert.equal((await browser.post('/sign-in')).status, 401)
    assert.equal(await isSignedIn(browser), false)
  })

  it('keeps the session in a cookie that scripts and other sites cannot use', async (t) => {
    const response = await new Browser(startApp(t)).signIn()

    const [cookie = ''] = response.headers.getSetCookie()
    assert.match(cookie, /; HttpOnly/)
    assert.match(cookie, /; Secure/)
    assert.match(cookie, /; SameSite=Lax/)
    assert.match(cookie, /; Max-Age=7776000/)
  })
})

describe('the sign-in address', () => {
  it('leads to the front page when opened directly', async (t) => {
    const response = await new Browser(startApp(t)).get('/sign-in')

    assert.equal(response.status, 303)
    assert.equal(response.headers.get('location'), '/')
  })
})

describe('session', () => {
  it('ends when signing out', async (t) => {
    const browser = new Browser(startApp(t))
    await browser.signIn()

    const response = await browser.post('/sign-out')

    assert.equal(response.status, 303)
    assert.equal(response.headers.get('location'), '/')
    assert.equal(await isSignedIn(browser), false)
  })

  it('lasts 90 days', async (t) => {
    const app = startApp(t)
    const browser = new Browser(app)
    await browser.signIn()

    app.advance(90 * DAY - 1)
    assert.equal(await isSignedIn(browser), true)

    app.advance(1)
    assert.equal(await isSignedIn(browser), false)
  })

  it('survives a restart with the same password', async (t) => {
    const browser = new Browser(startApp(t))
    await browser.signIn()

    assert.equal(await isSignedIn(browser.visiting(startApp(t))), true)
  })

  it('ends when the password changes', async (t) => {
    const browser = new Browser(startApp(t))
    await browser.signIn()

    assert.equal(await isSignedIn(browser.visiting(startApp(t, { password: 'a new password' }))), false)
  })

  it('cannot be extended by editing the cookie', async (t) => {
    const app = startApp(t)
    const [cookie = ''] = (await new Browser(app).signIn()).headers.getSetCookie()
    const signed = cookie.split(';')[0] ?? ''
    const edited = signed.replace(/=\d/, '=9')
    assert.notEqual(edited, signed)

    const visit = (header: string) =>
      app.fetch(new Request('https://whenly.example/', { headers: { cookie: header } })).then((r) => r.text())

    assert.match(await visit(signed), /Your polls/)
    assert.doesNotMatch(await visit(edited), /Your polls/)
  })
})

describe('failed sign-ins', () => {
  /** The announced delay in seconds, seen by trying again straight away. */
  async function announcedDelay(browser: Browser): Promise<number> {
    const response = await browser.signIn()
    assert.equal(response.status, 429)
    return Number(response.headers.get('retry-after'))
  }

  it('make every browser wait, even with the right password', async (t) => {
    const app = startApp(t)
    await new Browser(app).signIn('wrong')
    const browser = new Browser(app)

    const refused = await browser.signIn()
    assert.equal(refused.status, 429)
    assert.match(await refused.text(), /Wait 1 second, then try again/)
    assert.equal(await isSignedIn(browser), false)

    app.advance(1 * SECOND)
    assert.equal((await browser.signIn()).status, 303)
  })

  it('cause a growing delay of at most 30 seconds', async (t) => {
    const app = startApp(t)
    const browser = new Browser(app)

    const delays: number[] = []
    for (let attempt = 0; attempt < 7; attempt++) {
      assert.equal((await browser.signIn('wrong')).status, 401)
      const delay = await announcedDelay(browser)
      delays.push(delay)
      app.advance(delay * SECOND)
    }

    assert.deepEqual(delays, [1, 2, 4, 8, 16, 30, 30])
  })

  it('do not add up while waiting', async (t) => {
    const app = startApp(t)
    const browser = new Browser(app)
    await browser.signIn('wrong')
    await browser.signIn('wrong')
    await browser.signIn('wrong')

    assert.equal(await announcedDelay(browser), 1)
  })

  it('are forgotten after a successful sign-in', async (t) => {
    const app = startApp(t)
    const browser = new Browser(app)
    await browser.signIn('wrong')
    app.advance(1 * SECOND)
    await browser.signIn('wrong')
    app.advance(2 * SECOND)
    await browser.signIn()

    await browser.signIn('wrong')
    assert.equal(await announcedDelay(browser), 1)
  })
})
