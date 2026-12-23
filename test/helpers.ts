import assert from 'node:assert/strict'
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

export type OptionEntry = [day: string, note: string]

type PollEntry = { title?: string; description?: string; options?: OptionEntry[] }

const TWO_OPTIONS: OptionEntry[] = [
  ['2026-03-14', ''],
  ['2026-03-15', ''],
]

/** Pairs instead of a record when a form repeats a field. */
type Fields = Record<string, string> | [string, string][]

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
  post(path: string, fields: Fields = {}, extraHeaders: Record<string, string | null> = {}) {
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

  /** Fills in the New poll form. Options are pairs of a day and a Note. */
  submitPoll({ title = 'Winter walk', description = '', options = TWO_OPTIONS }: PollEntry = {}) {
    const fields: [string, string][] = [
      ['title', title],
      ['description', description],
    ]
    for (const [day, note] of options) fields.push(['day', day], ['note', note])
    return this.post('/polls/new', fields)
  }

  /** Creates a Poll the way the Organizer does and returns the path of its link. */
  async createPoll(entry: PollEntry = {}): Promise<string> {
    const response = await this.submitPoll(entry)
    assert.equal(response.status, 303)
    const ready = await (await this.get(response.headers.get('location') ?? '')).text()
    const [, path] = /href="([^"]*)"[^>]*>Open the poll</.exec(ready) ?? []
    assert.ok(path, 'the page after creating links to the poll')
    return path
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
