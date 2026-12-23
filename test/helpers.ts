import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { TestContext } from 'node:test'
import { createApp, type AppConfig } from '../src/app.ts'

export const PASSWORD = 'correct horse battery staple'
export const ORIGIN = 'https://whenly.example'

export const SECOND = 1000
export const DAY = 24 * 60 * 60 * SECOND

export function temporaryDirectory(t: TestContext): string {
  const directory = mkdtempSync(join(tmpdir(), 'whenly-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  return directory
}

/** Starts Whenly on a temporary database, with a clock that only moves when told to. */
export function startApp(t: TestContext, overrides: Partial<AppConfig> = {}) {
  let time = Date.parse('2026-03-01T12:00:00Z')
  const app = createApp({
    password: PASSWORD,
    databasePath: join(temporaryDirectory(t), 'whenly.db'),
    now: () => time,
    ...overrides,
  })
  t.after(() => app.close())
  return {
    ...app,
    advance: (milliseconds: number) => {
      time += milliseconds
    },
  }
}

type App = Pick<ReturnType<typeof createApp>, 'fetch'>

/** A browser: it keeps cookies between requests and sends the headers browsers send with forms. */
export class Browser {
  readonly #app: App
  readonly #cookies = new Map<string, string>()

  constructor(app: App) {
    this.#app = app
  }

  /** The same browser, with its cookies, talking to another run of the app. */
  visiting(app: App): Browser {
    const browser = new Browser(app)
    for (const [name, value] of this.#cookies) browser.#cookies.set(name, value)
    return browser
  }

  get(path: string): Promise<Response> {
    return this.#send(path, {})
  }

  /** Extra headers replace the usual ones; null leaves a header out. */
  post(path: string, fields: Record<string, string> = {}, extraHeaders: Record<string, string | null> = {}) {
    const headers = new Headers({ origin: ORIGIN, 'sec-fetch-site': 'same-origin' })
    for (const [name, value] of Object.entries(extraHeaders)) {
      if (value === null) headers.delete(name)
      else headers.set(name, value)
    }
    return this.#send(path, { method: 'POST', body: new URLSearchParams(fields), headers })
  }

  signIn(password = PASSWORD) {
    return this.post('/sign-in', { password })
  }

  async isSignedIn(): Promise<boolean> {
    return (await (await this.get('/')).text()).includes('Your polls')
  }

  async #send(path: string, init: RequestInit): Promise<Response> {
    const headers = new Headers(init.headers)
    if (this.#cookies.size > 0) {
      headers.set('cookie', [...this.#cookies].map(([name, value]) => `${name}=${value}`).join('; '))
    }
    const response = await this.#app.fetch(new Request(ORIGIN + path, { ...init, headers }))
    for (const cookie of response.headers.getSetCookie()) {
      const [pair = '', ...attributes] = cookie.split('; ')
      const separator = pair.indexOf('=')
      const name = pair.slice(0, separator)
      if (attributes.includes('Max-Age=0')) this.#cookies.delete(name)
      else this.#cookies.set(name, pair.slice(separator + 1))
    }
    return response
  }
}
