import { firstText, tooLong, type FormFields } from './form.ts'
import type { Poll, PollOption } from './polls.ts'

const LIMITS = { nameLength: 40, mostVotes: 50 }

export type Answer = 'yes' | 'no'

/** What a friend enters to vote. */
export type VoteDraft = {
  name: string
  /** By the id of the Option. An unanswered Option is missing. */
  answers: Map<number, Answer>
}

export type Vote = VoteDraft & {
  /** Of the secret that only the browser that cast the Vote has. */
  secretHash: string
}

/** Two names with the same key count as the same name. */
export function nameKey(name: string): string {
  return name.normalize('NFC').toLowerCase()
}

/** The name of the form field that holds the Answer to an Option. */
export function answerField(optionId: number): string {
  return `answer-${optionId}`
}

/** Reads a submitted Vote. Answers to Options that the Poll no longer has are left out. */
export function readVoteDraft(fields: FormFields, options: PollOption[]): VoteDraft {
  const answers = new Map<number, Answer>()
  for (const { id } of options) {
    const answer = firstText(fields[answerField(id)])
    if (answer === 'yes' || answer === 'no') answers.set(id, answer)
  }
  return { name: firstText(fields['name']), answers }
}

/** What a friend has to fix, in the words they get to read. */
export type VoteProblems = {
  name?: string
  /** The ids of the Options without an Answer. */
  unanswered: Set<number>
  /** About something other than what the friend entered. */
  saving?: string
}

export function isFull({ votes }: Poll): boolean {
  return votes.length >= LIMITS.mostVotes
}

export const FULL_POLL = `This poll is full. It already has ${LIMITS.mostVotes} votes.`

/** Checks a Vote against the rules of its Poll. Returns nothing when it can be cast. */
export function findVoteProblems({ name, answers }: VoteDraft, poll: Poll): VoteProblems | undefined {
  // Nothing the friend enters would help, so don't ask for changes.
  if (isFull(poll)) return { unanswered: new Set(), saving: FULL_POLL }

  const unanswered = poll.options.map(({ id }) => id).filter((id) => !answers.has(id))
  const problems: VoteProblems = { unanswered: new Set(unanswered) }

  const sameName = poll.votes.find((vote) => nameKey(vote.name) === nameKey(name))
  if (name === '') problems.name = 'Enter your name.'
  else if (name.length > LIMITS.nameLength) problems.name = tooLong('your name', name, LIMITS.nameLength)
  else if (sameName) problems.name = `Someone already voted as ${sameName.name}. Enter a different name.`

  return problems.name || unanswered.length > 0 ? problems : undefined
}
