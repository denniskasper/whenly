import { createHash, randomBytes } from 'node:crypto'
import type { Context } from 'hono'
import { getCookie, setCookie } from 'hono/cookie'
import type { Poll } from './polls.ts'
import { privateCookie } from './protection.ts'
import type { Vote } from './votes.ts'

const SECRET_COOKIE = 'vote'
/** As long as browsers keep a cookie at most. */
const SECRET_SECONDS = 400 * 24 * 60 * 60

/** The Vote that this browser cast in the Poll, if it's still there. */
export function findOwnVote(c: Context, { votes }: Poll): Vote | undefined {
  const secret = getCookie(c, SECRET_COOKIE)
  if (!secret) return undefined
  const secretHash = hash(secret)
  return votes.find((vote) => vote.secretHash === secretHash)
}

/**
 * Makes the browser the owner of its Vote in this Poll. Every Poll gets its own secret, so
 * nothing connects a friend's Votes in different Polls.
 */
export function giveSecret(c: Context, pollId: string, secret: string): void {
  setCookie(c, SECRET_COOKIE, secret, { ...privateCookie, path: `/polls/${pollId}`, maxAge: SECRET_SECONDS })
}

/** The secret is for the browser, its hash for the database. */
export function newSecret(): { secret: string; secretHash: string } {
  const secret = randomBytes(16).toString('base64url')
  return { secret, secretHash: hash(secret) }
}

/** A fast hash is enough, because a random secret can't be guessed the way a password can. */
function hash(secret: string): string {
  return createHash('sha256').update(secret).digest('base64url')
}
