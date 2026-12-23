import type { Context, MiddlewareHandler } from 'hono'
import { secureHeaders } from 'hono/secure-headers'

const browserHeaders = secureHeaders({
  contentSecurityPolicy: {
    defaultSrc: ["'none'"],
    scriptSrc: ["'self'"],
    styleSrc: ["'self'"],
    fontSrc: ["'self'"],
    imgSrc: ["'self'"],
    manifestSrc: ["'self'"],
    formAction: ["'self'"],
    baseUri: ["'none'"],
    frameAncestors: ["'none'"],
  },
  // Not 'no-referrer': that makes browsers hide the origin of our own forms as well.
  referrerPolicy: 'same-origin',
  // Without includeSubDomains, because other subdomains aren't ours to decide about.
  strictTransportSecurity: 'max-age=15552000',
  xFrameOptions: 'DENY',
})

/** Keeps every response private: not indexed, not cached and not usable by other sites. */
export const privateResponses: MiddlewareHandler = (c, next) =>
  browserHeaders(c, async () => {
    await next()
    c.res.headers.set('X-Robots-Tag', 'noindex, nofollow')
    if (!c.res.headers.has('Cache-Control')) c.res.headers.set('Cache-Control', 'private, no-store')
  })

/** Keeps a cookie away from scripts, unencrypted connections and other sites. */
export const privateCookie = { httpOnly: true, secure: true, sameSite: 'Lax' } as const

/** Whether a request would change data on behalf of another site. */
export function isForgedChange(c: Context): boolean {
  if (c.req.method === 'GET' || c.req.method === 'HEAD') return false
  const site = c.req.header('sec-fetch-site')
  if (site) return site !== 'same-origin' && site !== 'none'
  // Older browsers and plain HTTP only send the origin. Its scheme isn't compared, because
  // a proxy in front of Whenly usually ends HTTPS. Without an origin it isn't a browser.
  const origin = c.req.header('origin')
  return origin !== undefined && URL.parse(origin)?.host !== new URL(c.req.url).host
}
