import type { OptionAnswers } from './assets/results.js'
import { firstText, tooLong, type FormFields } from './form.ts'
import { optionKey, type Poll, type PollOption } from './polls.ts'

const LIMITS = { nameLength: 40, mostVotes: 50 }

export type Answer = 'yes' | 'no'

/** What a friend enters to vote. */
export type VoteDraft = {
  name: string
  /** By the id of the Option. An unanswered Option is missing. */
  answers: Map<number, Answer>
}

/** Whether an Unseen Vote was cast or only changed since the Organizer last opened its Poll. */
export type Unseen = 'new' | 'changed'

export type Vote = VoteDraft & {
  id: number
  /** Of the secret that only the browser that cast the Vote has. */
  secretHash: string
  /** Missing once the Organizer has seen it. */
  unseen: Unseen | undefined
}

/** Two names with the same key count as the same name. */
export function nameKey(name: string): string {
  return name.normalize('NFC').toLowerCase()
}

/** The name of the form field that marks a form as changing a Vote instead of casting one. assets/vote.js looks for it too. */
export const CHANGE_FIELD = 'change'

/** The name of the form field that holds the Answer to an Option. An Answer to what the Option said before it changed doesn't fit. */
export function answerField(option: PollOption): string {
  return `answer-${optionKey(option)}`
}

/** Reads a submitted Vote. Answers to Options that were removed or changed since are left out. */
export function readVoteDraft(fields: FormFields, options: PollOption[]): VoteDraft {
  const answers = new Map<number, Answer>()
  for (const option of options) {
    const answer = firstText(fields[answerField(option)])
    if (answer === 'yes' || answer === 'no') answers.set(option.id, answer)
  }
  return { name: firstText(fields['name']), answers }
}

/** The Vote of a Poll with this id, as it appears in an address. */
export function findVote({ votes }: Poll, voteId: string): Vote | undefined {
  return votes.find(({ id }) => String(id) === voteId)
}

/** The Answers to each Option of a Poll, in the order of the Options. */
export function answersByOption({ options, votes }: Poll): OptionAnswers[] {
  return options.map(({ id }) => {
    const names = (answer?: Answer) => votes.filter(({ answers }) => answers.get(id) === answer).map(({ name }) => name)
    return { yes: names('yes'), no: names('no'), missing: names(), voteCount: votes.length }
  })
}

/** What a friend has to fix, in the words they get to read. */
export type VoteProblems = {
  name?: string
  /** Whether Answers are missing. */
  isIncomplete?: boolean
  /** Whether that's because the Options changed since the friend opened the form. */
  haveOptionsChanged?: boolean
  /** About something other than what the friend entered. */
  general?: string
}

export function isFull({ votes }: Poll): boolean {
  return votes.length >= LIMITS.mostVotes
}

export const FULL_POLL = `This poll is full. It already has ${LIMITS.mostVotes} votes.`

/**
 * Checks a Vote against the rules of its Poll. Returns nothing when it can be saved. A
 * Participant's own Vote is the one being changed, so it doesn't stand in its own way.
 */
export function findVoteProblems({ name, answers }: VoteDraft, poll: Poll, ownVote?: Vote): VoteProblems | undefined {
  // Nothing the friend enters would help, so don't ask for changes.
  if (!ownVote && isFull(poll)) return { general: FULL_POLL }

  const problems: VoteProblems = { isIncomplete: poll.options.some(({ id }) => !answers.has(id)) }

  const sameName = poll.votes.find((vote) => vote !== ownVote && nameKey(vote.name) === nameKey(name))
  if (name === '') problems.name = 'Enter your name.'
  else if (name.length > LIMITS.nameLength) problems.name = tooLong('your name', name, LIMITS.nameLength)
  else if (sameName) problems.name = `Someone already voted as ${sameName.name}. Enter a different name.`

  return problems.name || problems.isIncomplete ? problems : undefined
}
