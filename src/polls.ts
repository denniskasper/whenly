import { randomBytes } from 'node:crypto'
import { isDay } from './assets/dates.js'
import { firstText, texts, tooLong, type FormFields } from './form.ts'
import type { Vote } from './votes.ts'

const LIMITS = {
  titleLength: 100,
  descriptionLength: 1000,
  noteLength: 60,
  placeNameLength: 100,
  placeLinkLength: 2000,
  fewestOptions: 2,
  mostOptions: 30,
}

/** Every Start Time that an Option can have: each quarter of an hour, from "00:00" to "23:45". */
export const START_TIMES = Array.from({ length: 24 * 4 }, (_, index) => {
  const hour = String(Math.floor(index / 4)).padStart(2, '0')
  const minute = String((index % 4) * 15).padStart(2, '0')
  return `${hour}:${minute}`
})

export type Option = {
  /** A calendar day, such as "2026-03-14". */
  day: string
  /** A time of day, such as "19:00". Empty when there is none. */
  startTime: string
  /** Empty when there is none. */
  note: string
}

/** Where a Poll is meant to happen. */
export type Place = {
  /** Empty when there is none. */
  name: string
  /** Leads to a map. Empty when there is none. */
  link: string
}

/** An Option as entered. It has an id when it stands for an Option that the Poll already has. */
export type OptionDraft = Option & { id?: number }

/** What the Organizer enters to create or edit a Poll. */
export type PollDraft = {
  title: string
  /** Empty when there is none. */
  description: string
  place: Place
  options: OptionDraft[]
}

export type PollOption = Option & {
  id: number
  /** Goes up whenever the day, Start Time or Note changes, so an Answer to what it said before can be told apart. */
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
  /** The Unseen Votes that are new. */
  newVoteCount: number
  /** The Unseen Votes that are changed. */
  changedVoteCount: number
  finalOption: Option | undefined
}

/** Whoever knows it can open the Poll, so it has to be impossible to guess. */
export function newPollId(): string {
  return randomBytes(16).toString('base64url')
}

/**
 * Reads a submitted Poll form, which repeats the fields "option", "day", "start-time" and "note" for every
 * Option. When editing, it takes the Options that the Poll has now.
 */
export function readPollDraft(fields: FormFields, current?: PollOption[]): PollDraft {
  return {
    title: firstText(fields['title']),
    description: firstText(fields['description']),
    place: readPlace(fields),
    // The form of a Closed Poll shows no Options, which doesn't mean to remove them all.
    options: current && !(SHOWN_FIELD in fields) ? current : readOptions(fields, current ?? []),
  }
}

export function readPlace(fields: FormFields): Place {
  return { name: firstText(fields['place']), link: firstText(fields['map-link']) }
}

/** Whether the Place could be saved with this name. */
export function isPlaceName(name: string): boolean {
  return name !== '' && name.length <= LIMITS.placeNameLength
}

function readOptions(fields: FormFields, current: PollOption[]): OptionDraft[] {
  const ids = texts(fields['option'])
  const startTimes = texts(fields['start-time'])
  const notes = texts(fields['note'])
  const entries = texts(fields['day']).map((day, index) => ({
    id: ids[index],
    option: { day, startTime: readStartTime(startTimes[index]), note: notes[index] ?? '' },
  }))

  const unmatched = new Set(current)
  const take = (matches: (option: PollOption) => boolean) => {
    const found = [...unmatched].find(matches)
    if (found) unmatched.delete(found)
    return found
  }
  const byId = entries.map((entry) => take(({ id }) => String(id) === entry.id))
  const options = entries.map(({ option }, index): OptionDraft => {
    // An Option that was removed and added again, or saved twice by a double tap, is still the same one.
    const match = byId[index] ?? take((saved) => isSame(saved, option))
    return match ? { id: match.id, ...option } : option
  })
  // The calendar only offers real days, so anything else wasn't entered by a person. Only the
  // day of an Option that the Poll already has can be cleared.
  return options.filter(({ id, day }) => id !== undefined || isDay(day))
}

/** The form only offers the Start Times, so anything else wasn't entered by a person. */
function readStartTime(text = ''): string {
  return START_TIMES.includes(text) ? text : ''
}

function isSame(one: Option, other: Option): boolean {
  return one.day === other.day && one.startTime === other.startTime && one.note === other.note
}

/** The name of the form field that holds which Options the form shows. */
export const SHOWN_FIELD = 'shown'

/** What a form remembers of the Options it shows. */
export function shownOptions(options: PollOption[]): string {
  return options.map(optionKey).join(' ')
}

/** Whether Options were added, changed or removed since the form was opened. */
export function isOutdated(fields: FormFields, { options }: Poll): boolean {
  return fields[SHOWN_FIELD] !== shownOptions(options)
}

/** Differs for every Option and for everything that it has said so far. */
export function optionKey({ id, revision }: PollOption): string {
  return `${id}-${revision}`
}

/** The names of everyone who answered an Option. */
export function namesBehind({ votes }: Poll, optionId: number): string[] {
  return votes.filter(({ answers }) => answers.has(optionId)).map(({ name }) => name)
}

export function isAnswered(poll: Poll, optionId: number): boolean {
  return namesBehind(poll, optionId).length > 0
}

/** Puts removed Options back in their place. */
export function keepOptions(draft: PollDraft, removals: PollOption[]): PollDraft {
  const order = ({ id = Infinity }: OptionDraft) => id
  const options = [...draft.options, ...removals].sort((one, other) => {
    if (one.day !== other.day) return one.day < other.day ? -1 : 1
    if (one.startTime !== other.startTime) return one.startTime < other.startTime ? -1 : 1
    return order(one) < order(other) ? -1 : order(one) > order(other) ? 1 : 0
  })
  return { ...draft, options }
}

/** The answered Options that a draft no longer has. */
export function findAnsweredRemovals(draft: PollDraft, poll: Poll): PollOption[] {
  return poll.options.filter(({ id }) => isAnswered(poll, id) && !draft.options.some((option) => option.id === id))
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
 * answered Options have their saved day, Start Time and Note again.
 */
export function checkEdit(draft: PollDraft, poll: Poll): { draft: PollDraft; problems: PollProblems | undefined } {
  const locked = new Set<number>()
  const options = draft.options.map((option, index) => {
    const saved = poll.options.find(({ id }) => id === option.id)
    if (!saved || isSame(saved, option) || !isAnswered(poll, saved.id)) return option
    locked.add(index)
    return saved
  })
  const checked = { ...draft, options }
  const problems = findProblems(checked)
  if (locked.size === 0) return { draft: checked, problems }
  const byOption = new Map(problems?.byOption)
  for (const index of locked) byOption.set(index, 'Someone answered this option in the meantime, so it can only be removed now.')
  return { draft: checked, problems: { ...problems, byOption } }
}

/** What the Organizer has to fix, in the words they get to read. */
export type PollProblems = {
  title?: string
  description?: string
  placeName?: string
  placeLink?: string
  /** About the number of Options. */
  options?: string
  /** About single Options, by their position in the draft. */
  byOption: Map<number, string>
  /** About something other than what the Organizer entered. */
  general?: string
}

/** Checks a draft against the limits. Returns nothing when it can be saved. */
export function findProblems({ title, description, place, options }: PollDraft): PollProblems | undefined {
  const problems: PollProblems = { byOption: new Map() }

  if (title === '') problems.title = 'Enter a title.'
  else if (title.length > LIMITS.titleLength) problems.title = tooLong('the title', title, LIMITS.titleLength)

  if (description.length > LIMITS.descriptionLength) {
    problems.description = tooLong('the description', description, LIMITS.descriptionLength)
  }

  if (place.name.length > LIMITS.placeNameLength) problems.placeName = tooLong('the place', place.name, LIMITS.placeNameLength)
  if (place.link.length > LIMITS.placeLinkLength) problems.placeLink = tooLong('the map link', place.link, LIMITS.placeLinkLength)
  else if (place.link && !isSecureLink(place.link)) problems.placeLink = 'Enter only a link that starts with https://.'

  if (options.length < LIMITS.fewestOptions) {
    problems.options = `Add at least ${LIMITS.fewestOptions} options.`
  } else if (options.length > LIMITS.mostOptions) {
    problems.options = `A poll can have at most ${LIMITS.mostOptions} options, and this one has ${options.length}. Remove some.`
  }

  options.forEach((option, index) => {
    const { day, note } = option
    if (!isDay(day)) {
      problems.byOption.set(index, 'Choose a day.')
    } else if (note.length > LIMITS.noteLength) {
      problems.byOption.set(index, tooLong('this note', note, LIMITS.noteLength))
    } else if (options.findIndex((other) => isSame(other, option)) < index) {
      problems.byOption.set(index, 'Another option has the same day, start time and note. Change or remove one of them.')
    }
  })

  const { byOption, ...others } = problems
  return byOption.size > 0 || Object.keys(others).length > 0 ? problems : undefined
}

/** Whether the text is nothing but a link, and one that can't run a script when it's followed. */
function isSecureLink(text: string): boolean {
  return /^https:\/\/\S+$/i.test(text) && URL.canParse(text)
}
