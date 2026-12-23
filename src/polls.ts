import { randomBytes } from 'node:crypto'
import { isDay } from './assets/dates.js'
import { firstText, texts, tooLong, type FormFields } from './form.ts'
import type { Vote } from './votes.ts'

const LIMITS = {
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

/** An Option as entered. It has an id when it stands for an Option that the Poll already has. */
export type OptionDraft = Option & { id?: number }

/** What the Organizer enters to create or edit a Poll. */
export type PollDraft = {
  title: string
  /** Empty when there is none. */
  description: string
  options: OptionDraft[]
}

export type PollOption = Option & {
  id: number
  /** Goes up whenever the day or Note changes, so an Answer to what it said before can be told apart. */
  revision: number
}

export type Poll = Omit<PollDraft, 'options'> & {
  id: string
  options: PollOption[]
  /** When it's actually happening. The Poll is closed exactly when it has one. */
  finalOption: PollOption | undefined
  /** In the order in which they were cast. */
  votes: Vote[]
}

/** What the Organizer's list shows of a Poll. */
export type PollSummary = Pick<Poll, 'id' | 'title'> & {
  optionCount: number
  voteCount: number
  finalOption: Option | undefined
}

/** Whoever knows it can open the Poll, so it has to be impossible to guess. */
export function newPollId(): string {
  return randomBytes(16).toString('base64url')
}

/**
 * Reads a submitted Poll form, which repeats the fields "option", "day" and "note" for every
 * Option. When editing, it takes the Options that the Poll has now.
 */
export function readPollDraft(fields: FormFields, current: PollOption[] = []): PollDraft {
  const ids = texts(fields['option'])
  const notes = texts(fields['note'])
  const entries = texts(fields['day']).map((day, index) => ({ id: ids[index], day, note: notes[index] ?? '' }))

  const unmatched = new Set(current)
  const take = (matches: (option: PollOption) => boolean) => {
    const found = [...unmatched].find(matches)
    if (found) unmatched.delete(found)
    return found
  }
  const byId = entries.map((entry) => take(({ id }) => String(id) === entry.id))
  const options = entries.map(({ day, note }, index): OptionDraft => {
    // An Option that was removed and added again, or saved twice by a double tap, is still the same one.
    const match = byId[index] ?? take((option) => isSame(option, { day, note }))
    return match ? { id: match.id, day, note } : { day, note }
  })
  return {
    title: firstText(fields['title']),
    description: firstText(fields['description']),
    // The calendar only offers real days, so anything else wasn't entered by a person. Only the
    // day of an Option that the Poll already has can be cleared.
    options: options.filter(({ id, day }) => id !== undefined || isDay(day)),
  }
}

function isSame(one: Option, other: Option): boolean {
  return one.day === other.day && one.note === other.note
}

/** The names of everyone who answered an Option. */
export function namesBehind({ votes }: Poll, optionId: number): string[] {
  return votes.filter(({ answers }) => answers.has(optionId)).map(({ name }) => name)
}

/** The answered Options that a draft no longer has. */
export function findAnsweredRemovals(draft: PollDraft, poll: Poll): PollOption[] {
  return poll.options.filter(({ id }) => namesBehind(poll, id).length > 0 && !draft.options.some((option) => option.id === id))
}

/** Whether a draft would add, change or remove Options. */
export function changesOptions(draft: PollDraft, poll: Poll): boolean {
  if (draft.options.length !== poll.options.length) return true
  return draft.options.some((option) => {
    const saved = poll.options.find(({ id }) => id === option.id)
    return !saved || !isSame(saved, option)
  })
}

/**
 * Checks an edit against the limits and against what has been answered. In the returned draft,
 * answered Options have their saved day and Note again.
 */
export function checkEdit(draft: PollDraft, poll: Poll): { draft: PollDraft; problems: PollProblems | undefined } {
  const locked = new Set<number>()
  const options = draft.options.map((option, index) => {
    const saved = poll.options.find(({ id }) => id === option.id)
    if (!saved || isSame(saved, option) || namesBehind(poll, saved.id).length === 0) return option
    locked.add(index)
    return saved
  })
  const checked = { ...draft, options }
  const problems = findProblems(checked)
  if (locked.size === 0) return { draft: checked, problems }
  const byOption = new Map(problems?.byOption)
  for (const index of locked) byOption.set(index, 'Someone answered this option in the meantime, so its day and note can’t change anymore.')
  return { draft: checked, problems: { ...problems, byOption } }
}

/** What the Organizer has to fix, in the words they get to read. */
export type PollProblems = {
  title?: string
  description?: string
  /** About the number of Options. */
  options?: string
  /** About single Options, by their position in the draft. */
  byOption: Map<number, string>
}

/** Checks a draft against the limits. Returns nothing when it can be saved. */
export function findProblems({ title, description, options }: PollDraft): PollProblems | undefined {
  const problems: PollProblems = { byOption: new Map() }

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
    if (!isDay(day)) {
      problems.byOption.set(index, 'Choose a day.')
    } else if (note.length > LIMITS.noteLength) {
      problems.byOption.set(index, tooLong('this note', note, LIMITS.noteLength))
    } else if (options.findIndex((other) => isSame(other, { day, note })) < index) {
      problems.byOption.set(index, 'Another option has the same day and note. Change the note or remove one of them.')
    }
  })

  const hasProblems = problems.title || problems.description || problems.options || problems.byOption.size > 0
  return hasProblems ? problems : undefined
}
