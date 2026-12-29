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

/** Starts Whenly on a temporary database, without an internet and with a clock that only moves when told to. */
export function startApp(t: TestContext, overrides: Partial<AppConfig> = {}) {
  let time = Date.parse('2026-03-01T12:00:00Z')
  const app = createApp({
    password: PASSWORD,
    databasePath: join(temporaryDirectory(t), 'whenly.db'),
    now: () => time,
    fetch: () => Promise.reject(new TypeError('Tests reach no other servers.')),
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

export type OptionEntry = [day: string, note: string, startTime?: string]

type PollEntry = { title?: string; description?: string; place?: string; mapLink?: string; options?: OptionEntry[] }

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

  readonly #userAgent: string | undefined

  constructor(app: App, { userAgent }: { userAgent?: string | undefined } = {}) {
    this.#app = app
    this.#userAgent = userAgent
  }

  /** The same browser, with its cookies, talking to another run of the app. */
  visiting(app: App): Browser {
    const browser = new Browser(app, { userAgent: this.#userAgent })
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

  /** Fills in the New poll form. Options are a day and a Note, and optionally a Start Time. */
  submitPoll({ title = 'Winter walk', description = '', place = '', mapLink = '', options = TWO_OPTIONS }: PollEntry = {}) {
    const fields: [string, string][] = [
      ['title', title],
      ['description', description],
      ['place', place],
      ['map-link', mapLink],
    ]
    for (const [day, note, startTime = ''] of options) fields.push(['day', day], ['start-time', startTime], ['note', note])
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

  /** Follows "Add to calendar" on a Closed Poll. */
  async addToCalendar(path: string): Promise<Response> {
    const link = calendarLinkOn(await textOf(this.get(path)))
    assert.ok(link, 'the final option can be added to a calendar')
    return this.get(link)
  }

  /** Follows "Delete" next to a name under "Manage poll" and returns the page that asks first and a way to confirm it. */
  async openVoteDeletion(path: string, name: string) {
    const page = await textOf(this.get(path))
    const link = deletableVotes(page).find((vote) => vote.name === name)?.link
    assert.ok(link, `the vote of ${name} can be deleted`)
    return this.#openDeletion(link)
  }

  /** Follows "Delete poll" and returns the page that asks first and a way to confirm it. */
  async openPollDeletion(path: string) {
    const [, link] = /<a [^>]*href="([^"]*)"[^>]*>Delete poll</.exec(await textOf(this.get(path))) ?? []
    assert.ok(link, 'the poll can be deleted')
    return this.#openDeletion(link)
  }

  async #openDeletion(link: string) {
    const response = await this.get(link)
    assert.equal(response.status, 200)
    const page = await response.text()
    const [, action = ''] = /<form method="post" action="([^"]*)"/.exec(page) ?? []
    return { page, link, action, confirm: () => this.post(action) }
  }

  /** Opens the Edit poll page and returns what it holds and a way to send it, like a page left open in a tab. */
  async openEdit(path: string) {
    const page = await textOf(this.get(`${path}/edit`))
    const entry = editEntryOn(page)
    return { page, entry, send: (change: Partial<EditEntry> = {}) => this.post(`${path}/edit`, editFields({ ...entry, ...change })) }
  }

  async editPoll(path: string, change: (entry: EditEntry) => Partial<EditEntry>): Promise<Response> {
    const { entry, send } = await this.openEdit(path)
    return send(change(entry))
  }

  async isSignedIn(): Promise<boolean> {
    return (await (await this.get('/')).text()).includes('Your polls')
  }

  async #send(path: string, init: RequestInit): Promise<Response> {
    const headers = new Headers(init.headers)
    if (this.#userAgent) headers.set('user-agent', this.#userAgent)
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

type EditOption = { id: string; day: string; startTime?: string; note: string }

/** What the Edit poll page holds. */
export type EditEntry = {
  title: string
  description: string
  place: string
  mapLink: string
  options: EditOption[]
  /** The fields that only the page itself fills in. */
  others: [string, string][]
}

/** An Option added on the Edit poll page. */
export function newOption(day: string, note = '', startTime = ''): EditOption {
  return { id: '', day, startTime, note }
}

/** Reads everything that the Edit poll page, or the page that asks for confirmation, would send. */
export function editEntryOn(page: string): EditEntry {
  const [content = ''] = page.split('<template')
  const controls: [string, string][] = [...content.matchAll(/<input([^>]*)>|<select([^>]*)>(.*?)<\/select>/gs)].map(([, input, select = '', choices = '']) => [
    / name="([^"]*)"/.exec(input ?? select)?.[1] ?? '',
    unescape((input === undefined ? /<option value="([^"]*)" selected>/ : / value="([^"]*)"/).exec(input ?? choices)?.[1] ?? ''),
  ])
  // Browsers only send what has a name.
  const fields = controls.filter(([name]) => name !== '')
  const [, description] = /<textarea[^>]*>([^<]*)</.exec(content) ?? []
  const values = (name: string) => fields.filter(([field]) => field === name).map(([, value]) => value)
  const days = values('day')
  const startTimes = values('start-time')
  const notes = values('note')
  return {
    title: values('title')[0] ?? '',
    description: description === undefined ? (values('description')[0] ?? '') : unescape(description),
    place: values('place')[0] ?? '',
    mapLink: values('map-link')[0] ?? '',
    options: values('option').map((id, index) => ({ id, day: days[index] ?? '', startTime: startTimes[index] ?? '', note: notes[index] ?? '' })),
    others: fields.filter(([name]) => !['title', 'description', 'place', 'map-link', 'option', 'day', 'start-time', 'note'].includes(name)),
  }
}

export function editFields({ title, description, place, mapLink, options, others }: EditEntry): [string, string][] {
  return [
    ['title', title],
    ['description', description],
    ['place', place],
    ['map-link', mapLink],
    ...options.flatMap(({ id, day, startTime = '', note }): [string, string][] => [['option', id], ['day', day], ['start-time', startTime], ['note', note]]),
    ...others,
  ]
}

export function unescape(text: string): string {
  return text.replaceAll('&quot;', '"').replaceAll('&#39;', "'").replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&amp;', '&')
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

/** The headings and Notes of the bands on a page, in order. */
export function bands(page: string): string[] {
  // Outside the bands, "Manage poll" has a heading too.
  const [content = ''] = page.split('<section class="manage">')
  return [...content.matchAll(/<(?:h2|p class="note")>([^<]*)</g)].map(([, text = '']) => text)
}

/** The part of a Poll page about when it's happening. */
export function finalSectionOn(page: string): string | undefined {
  return /<div class="final">[^]*?<\/div>/.exec(page)?.[0]
}

/** Where "Add to calendar" on a Poll page leads. */
export function calendarLinkOn(page: string): string | undefined {
  return /<a [^>]*href="([^"]*)"[^>]*>Add to calendar</.exec(page)?.[1]
}

/** Where the link to the calendar file leads that stands below "Add to calendar" on Android. */
export function calendarFileLinkOn(page: string): string | undefined {
  return /<a [^>]*href="([^"]*)"[^>]*>Download calendar file</.exec(page)?.[1]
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

/** The Votes listed under "Manage poll", with the links to delete them. */
export function deletableVotes(page: string) {
  const [, manage = ''] = page.split('<section class="manage">')
  return [...manage.matchAll(/<li[^>]*>\s*<span>([^<]*)<\/span>\s*<a [^>]*href="([^"]*)"/g)].map(([, name = '', link = '']) => ({ name, link }))
}

/** What a Poll page has filled in: the name and the Answers in the order of the Options. */
export function enteredOn(page: string) {
  const [, name] = /<input id="name"[^>]*value="([^"]*)"/.exec(page) ?? []
  const answers = [...page.matchAll(/<fieldset[^]*?<\/fieldset>/g)].map(
    ([group]) => /value="(yes|no)" checked/.exec(group)?.[1],
  )
  return { name, answers }
}
