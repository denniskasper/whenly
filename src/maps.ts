/** How long finding a name may keep the Organizer waiting, in milliseconds. */
const PATIENCE = 3000

/** Short links lead straight to the full one, so more than a few steps lead nowhere. */
const MOST_FORWARDS = 3

/**
 * Finds the name of what a Google Maps link shows. Nothing but Google's short links is ever
 * opened, because otherwise a link could make the server ask anything within its own network.
 */
export async function findPlaceName(link: string, fetch: typeof globalThis.fetch): Promise<string | undefined> {
  const signal = AbortSignal.timeout(PATIENCE)
  let address = URL.parse(link)
  try {
    for (let step = 0; address && isShort(address) && step < MOST_FORWARDS; step++) {
      const { headers } = await fetch(address.href, { redirect: 'manual', signal })
      address = URL.parse(headers.get('location') ?? '', address.href)
    }
    return address && isFull(address) ? nameIn(address) : undefined
  } catch {
    // Google can't be reached, or the name in the link is broken. The Place works without one.
    return undefined
  }
}

function isShort({ protocol, host, pathname }: URL): boolean {
  return protocol === 'https:' && (host === 'maps.app.goo.gl' || (host === 'goo.gl' && pathname.startsWith('/maps/')))
}

/** Google has an address for almost every country, such as google.de and google.co.uk. */
function isFull({ protocol, host, pathname }: URL): boolean {
  const isGoogle = /^(www\.|maps\.)?google\.(com|[a-z]{2}|com?\.[a-z]{2})$/.test(host)
  return protocol === 'https:' && isGoogle && (host.startsWith('maps.') || /^\/maps(\/|$)/.test(pathname))
}

function nameIn({ pathname, searchParams }: URL): string | undefined {
  const [, inPath] = /^\/maps\/place\/([^/]+)/.exec(pathname) ?? []
  const name = (inPath ? decodeURIComponent(inPath.replaceAll('+', ' ')) : (searchParams.get('q') ?? searchParams.get('query') ?? '')).trim()
  return isCoordinates(name) ? undefined : name
}

/** What Google calls a pin somewhere without a name, such as 36°42'18.9"N 2°48'40.5"W. */
function isCoordinates(name: string): boolean {
  return /^[-+\d\s.,°'"′″NESW]*$/.test(name)
}
