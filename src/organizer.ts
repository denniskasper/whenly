import { createHash, scryptSync, timingSafeEqual } from 'node:crypto'
import type { Context } from 'hono'
import { deleteCookie, getSignedCookie, setSignedCookie } from 'hono/cookie'
import { privateCookie } from './protection.ts'

const SESSION_COOKIE = 'session'
const SESSION_SECONDS = 90 * 24 * 60 * 60

const LONGEST_DELAY_SECONDS = 30

export type SignInResult = { outcome: 'signed in' | 'wrong password' } | { outcome: 'too soon'; waitSeconds: number }

/** Recognises the Organizer: checks the password and remembers who signed in. */
export function createOrganizer(password: string, now: () => number) {
  // Derived from the password, so changing it ends every session. Scrypt is slow on purpose:
  // it keeps someone who gets hold of a cookie from quickly guessing the password behind it.
  const signingKey = scryptSync(password, 'whenly session', 32)
  const passwordDigest = digest(password)
  // One count for the whole installation, because visitor addresses behind a proxy aren't reliable.
  let failures = 0
  let nextAttemptAt = 0

  return {
    signIn: async (c: Context, attempt: string): Promise<SignInResult> => {
      const wait = nextAttemptAt - now()
      if (wait > 0) return { outcome: 'too soon', waitSeconds: Math.ceil(wait / 1000) }
      if (!timingSafeEqual(digest(attempt), passwordDigest)) {
        nextAttemptAt = now() + Math.min(2 ** failures, LONGEST_DELAY_SECONDS) * 1000
        failures++
        return { outcome: 'wrong password' }
      }
      failures = 0
      const expiresAt = now() + SESSION_SECONDS * 1000
      await setSignedCookie(c, SESSION_COOKIE, String(expiresAt), signingKey, {
        ...cookieScope,
        maxAge: SESSION_SECONDS,
      })
      return { outcome: 'signed in' }
    },

    signOut: (c: Context): void => {
      deleteCookie(c, SESSION_COOKIE, cookieScope)
    },

    isSignedIn: async (c: Context): Promise<boolean> => {
      const expiresAt = await getSignedCookie(c, signingKey, SESSION_COOKIE)
      return Boolean(expiresAt) && now() < Number(expiresAt)
    },
  }
}

const cookieScope = { ...privateCookie, path: '/' }

/** Gives passwords of any length the same length, which a constant-time comparison needs. */
function digest(text: string): Buffer {
  return createHash('sha256').update(text).digest()
}
