/** How long finding a name may keep the Organizer waiting. */
const PATIENCE_MILLISECONDS = 3000

/** Short links lead straight to the full one, so more than a few steps lead nowhere. */
const MOST_FORWARDS = 3

/**
 * Finds the name of what a Google Maps link shows. Nothing but Google's short links is ever
 * opened, because otherwise a link could make the server ask anything within its own network.
 */
export async function findPlaceName(link: string, fetch: typeof globalThis.fetch): Promise<string | undefined> {
  const signal = AbortSignal.timeout(PATIENCE_MILLISECONDS)
  let address = URL.parse(link)
  try {
    for (let step = 0; address && isShortLink(address) && step < MOST_FORWARDS; step++) {
      const { headers } = await fetch(address.href, { redirect: 'manual', signal })
      address = URL.parse(headers.get('location') ?? '', address.href)
    }
    return address && isFullLink(address) ? nameIn(address) : undefined
  } catch {
    // Google can't be reached, or the name in the link is broken. The Place works without one.
    return undefined
  }
}

function isShortLink({ protocol, host, pathname }: URL): boolean {
  return protocol === 'https:' && (host === 'maps.app.goo.gl' || (host === 'goo.gl' && pathname.startsWith('/maps/')))
}

/** Google has an address for almost every country, such as google.de and google.co.uk. */
function isFullLink({ protocol, host, pathname }: URL): boolean {
  const isGoogle = /^(www\.|maps\.)?google\.(com|[a-z]{2}|com?\.[a-z]{2})$/.test(host)
  return protocol === 'https:' && isGoogle && (host.startsWith('maps.') || /^\/maps(\/|$)/.test(pathname))
}

function nameIn({ pathname, searchParams }: URL): string | undefined {
  const [, inPath] = /^\/maps\/place\/([^/]+)/.exec(pathname) ?? []
  const name = (inPath ? decodeURIComponent(inPath.replaceAll('+', ' ')) : (searchParams.get('q') ?? searchParams.get('query') ?? '')).trim()
  return isNameless(name) ? undefined : name
}

/** Whether it's only coordinates, such as 36°42'18.9"N 2°48'40.5"W, or an id that Google uses instead of a name. */
function isNameless(name: string): boolean {
  return /^([-+\d\s.,°'"′″NESW]*$|@|(loc|place_id|cid):)/.test(name)
}
