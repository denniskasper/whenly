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

export async function textOf(response: Response | Promise<Response>): Promise<string> {
  return (await response).text()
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

/** Answers to the Options in the order of the page. Undefined leaves one unanswered. */
type AnswerEntry = ('yes' | 'no' | undefined)[]

type Cookie = { name: string; value: string; path: string }

/** A browser: it keeps cookies between requests and sends the headers browsers send with forms. */
export class Browser {
  readonly #app: App
  readonly #cookies = new Map<string, Cookie>()

  constructor(app: App) {
    this.#app = app
  }

  /** The same browser, with its cookies, talking to another run of the app. */
  visiting(app: App): Browser {
    const browser = new Browser(app)
    for (const [key, cookie] of this.#cookies) browser.#cookies.set(key, cookie)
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

  /** Opens a Poll and returns a way to send its form, which stays usable like a page left open in a tab. */
  async openPoll(path: string) {
    const page = await (await this.get(path)).text()
    assert.match(page, /<form method="post"/, 'the poll page has a form')
    return (name: string, answers: AnswerEntry) => this.post(path, voteFields(page, name, answers))
  }

  async vote(path: string, name: string, answers: AnswerEntry): Promise<Response> {
    return (await this.openPoll(path))(name, answers)
  }

  /** Chooses the Final Option on its band, by its position on the page. */
  async closePoll(path: string, index: number): Promise<Response> {
    const page = await textOf(this.get(`${path}/close`))
    const choices = [...page.matchAll(/<button [^>]*name="option" value="([^"]*)"/g)].map(([, id = '']) => id)
    return this.post(`${path}/close`, { option: choices[index] ?? '' })
  }

  reopenPoll(path: string): Promise<Response> {
    return this.post(`${path}/reopen`)
  }

  async isSignedIn(): Promise<boolean> {
    return (await (await this.get('/')).text()).includes('Your polls')
  }

  async #send(path: string, init: RequestInit): Promise<Response> {
    const headers = new Headers(init.headers)
    const cookies = [...this.#cookies.values()].filter((cookie) => isWithin(path, cookie.path))
    if (cookies.length > 0) headers.set('cookie', cookies.map(({ name, value }) => `${name}=${value}`).join('; '))
    const response = await this.#app.fetch(new Request(ORIGIN + path, { ...init, headers }))
    for (const cookie of response.headers.getSetCookie()) {
      const [pair = '', ...attributes] = cookie.split('; ')
      const separator = pair.indexOf('=')
      const name = pair.slice(0, separator)
      const scope = attributes.find((attribute) => attribute.startsWith('Path='))?.slice('Path='.length) ?? '/'
      const key = `${name} ${scope}`
      if (attributes.includes('Max-Age=0')) this.#cookies.delete(key)
      else this.#cookies.set(key, { name, value: pair.slice(separator + 1), path: scope })
    }
    return response
  }
}

/** Everything the form on a Poll page sends once it's filled in. */
export function voteFields(page: string, name: string, answers: AnswerEntry): [string, string][] {
  const fields: [string, string][] = [['name', name]]
  for (const [, field = '', value = ''] of page.matchAll(/<input type="hidden" name="([^"]*)" value="([^"]*)"/g)) {
    fields.push([field, value])
  }
  const groups = new Set([...page.matchAll(/<input type="radio" name="([^"]*)"/g)].map(([, group = '']) => group))
  ;[...groups].forEach((group, index) => {
    const answer = answers[index]
    if (answer) fields.push([group, answer])
  })
  return fields
}

/** Whether browsers send a cookie limited to the scope along to the path. */
function isWithin(path: string, scope: string): boolean {
  return path === scope || path.startsWith(scope.endsWith('/') ? scope : `${scope}/`)
}

const THREE_OPTIONS: OptionEntry[] = [
  ['2026-03-14', 'brunch'],
  ['2026-03-15', ''],
  ['2026-03-21', 'from 19:00'],
]

/** Starts Whenly with one Poll in it. */
export async function startPoll(t: TestContext, { options = THREE_OPTIONS, databasePath }: { options?: OptionEntry[]; databasePath?: string } = {}) {
  const app = startApp(t, databasePath ? { databasePath } : {})
  const organizer = new Browser(app)
  await organizer.signIn()
  const path = await organizer.createPoll({ options })
  /** Every friend votes in a browser of their own. */
  const vote = async (name: string, ...answers: ('yes' | 'no')[]) => {
    const response = await new Browser(app).vote(path, name, answers)
    assert.equal(response.status, 303)
  }
  const results = async () => resultsOn(await textOf(new Browser(app).get(path)))
  return { app, organizer, path, vote, results }
}

/** What the bands of a Poll page say, in order. */
export function resultsOn(page: string) {
  return [...page.matchAll(/<section class="band[^]*?<\/section>/g)].map(([band]) => {
    const text = (pattern: RegExp) => pattern.exec(band)?.[1]?.trim()
    return {
      count: text(/class="count">([^<]*)</),
      yes: text(/data-names="yes">([^<]*)</),
      no: text(/data-names="no">([^<]*)</),
      fill: text(/<rect width="([^"]*)"/),
      leads: band.includes('Most yeses so far'),
    }
  })
}
