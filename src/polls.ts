import { randomBytes } from 'node:crypto'
import { isDay } from './assets/dates.js'

export const LIMITS = {
  titleLength: 100,
  descriptionLength: 1000,
  noteLength: 60,
  fewestOptions: 2,
  mostOptions: 30,
}

export type Option = {
  /** A calendar day, such as "2026-03-14". */
  day: string
  /** Empty when there is none. */
  note: string
}

/** What the Organizer enters to create a Poll. */
export type PollDraft = {
  title: string
  /** Empty when there is none. */
  description: string
  options: Option[]
}

export type Poll = PollDraft & { id: string }

/** What the Organizer's list shows of a Poll. */
export type PollSummary = Pick<Poll, 'id' | 'title'> & { optionCount: number }

/** Whoever knows it can open the Poll, so it has to be impossible to guess. */
export function newPollId(): string {
  return randomBytes(16).toString('base64url')
}

type FormFields = Record<string, unknown>

/** Reads a submitted Poll form, which repeats the fields "day" and "note" for every Option. */
export function readPollDraft(fields: FormFields): PollDraft {
  const notes = texts(fields['note'])
  return {
    title: texts(fields['title'])[0] ?? '',
    description: texts(fields['description'])[0] ?? '',
    options: texts(fields['day'])
      .map((day, index) => ({ day, note: notes[index] ?? '' }))
      // The calendar only offers real days, so anything else wasn't entered by a person.
      .filter(({ day }) => isDay(day)),
  }
}

function texts(field: unknown): string[] {
  const values: unknown[] = Array.isArray(field) ? field : [field]
  // Browsers send a line break as two characters, but count it as one towards a limit.
  return values.map((value) => (typeof value === 'string' ? value.replaceAll('\r\n', '\n').trim() : ''))
}

/** What the Organizer has to fix, in the words they get to read. */
export type PollProblems = {
  title?: string
  description?: string
  /** About the number of Options. */
  options?: string
  /** About single Options, by their position in the draft. */
  notes: Map<number, string>
}

/** Checks a draft against the limits. Returns nothing when a Poll can be created from it. */
export function findProblems({ title, description, options }: PollDraft): PollProblems | undefined {
  const problems: PollProblems = { notes: new Map() }

  if (title === '') problems.title = 'Enter a title.'
  else if (title.length > LIMITS.titleLength) problems.title = tooLong('the title', title, LIMITS.titleLength)

  if (description.length > LIMITS.descriptionLength) {
    problems.description = tooLong('the description', description, LIMITS.descriptionLength)
  }

  if (options.length < LIMITS.fewestOptions) {
    problems.options = `Add at least ${LIMITS.fewestOptions} options.`
  } else if (options.length > LIMITS.mostOptions) {
    problems.options = `A poll can have at most ${LIMITS.mostOptions} options, and this one has ${options.length}. Remove some.`
  }

  options.forEach(({ day, note }, index) => {
    if (note.length > LIMITS.noteLength) {
      problems.notes.set(index, tooLong('this note', note, LIMITS.noteLength))
    } else if (options.findIndex((other) => other.day === day && other.note === note) < index) {
      problems.notes.set(index, 'Another option has the same day and note. Change the note or remove one of them.')
    }
  })

  const hasProblems = problems.title || problems.description || problems.options || problems.notes.size > 0
  return hasProblems ? problems : undefined
}

function tooLong(what: string, text: string, limit: number): string {
  const count = (length: number) => length.toLocaleString('en-GB')
  return `Shorten ${what} to ${count(limit)} characters. It has ${count(text.length)}.`
}
