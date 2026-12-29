import { createHash } from 'node:crypto'
import type { Place, Poll, PollOption } from './polls.ts'

const DAY = 24 * 60 * 60 * 1000

/** How long a line may be, without its line break (RFC 5545, section 3.1). */
const LONGEST_LINE_BYTES = 75

/** Google answers a longer link with an error when someone isn't signed in: 4,900 characters failed, 3,700 worked. */
const LONGEST_LINK = 3500

/**
 * The Final Option of a Poll as an iCalendar file (RFC 5545). Calendars are often synced or
 * shared, so it says nothing about the Votes and doesn't lead back to the Poll.
 */
export function calendarFile({ id, title, description, place }: Poll, finalOption: PollOption, now: number): string {
  const { day, startTime } = finalOption
  const details = describeEntry(description, place)
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Whenly//Whenly//EN',
    'BEGIN:VEVENT',
    `UID:${entryId(id, finalOption)}`,
    `DTSTAMP:${compact(new Date(now).toISOString().slice(0, 19))}Z`,
    // Without a time zone, so it's the same day and time everywhere.
    ...(startTime
      ? [`DTSTART:${compact(`${day}T${startTime}:00`)}`]
      // The end is the first day after it.
      : [`DTSTART;VALUE=DATE:${compact(day)}`, `DTEND;VALUE=DATE:${compact(dayAfter(day))}`]),
    // Otherwise calendars show the whole day as busy when there is no Start Time, even for a dinner.
    'TRANSP:TRANSPARENT',
    `SUMMARY:${escapeText(nameEntry(title, finalOption))}`,
    ...(place.name ? [`LOCATION:${escapeText(place.name)}`] : []),
    ...(details ? [`DESCRIPTION:${escapeText(details)}`] : []),
    'END:VEVENT',
    'END:VCALENDAR',
  ]
  return lines.map((line) => `${fold(line)}\r\n`).join('')
}

/**
 * Opens Google Calendar with the Final Option filled in, ready to save. Like the file, it says
 * nothing about the Votes and doesn't lead back to the Poll. Google doesn't document these links,
 * but https://github.com/InteractionDesignFoundation/add-event-to-calendar-docs does.
 */
export function googleCalendarLink({ title, description, place }: Poll, finalOption: PollOption): string {
  const { day, startTime } = finalOption
  const start = compact(startTime ? `${day}T${startTime}:00` : day)
  // Google needs an end. Nobody said how long it lasts, so with a Start Time it ends right then.
  const end = startTime ? start : compact(dayAfter(day))
  const linkWith = (details: string) => {
    const query = new URLSearchParams({
      action: 'TEMPLATE',
      text: nameEntry(title, finalOption),
      dates: `${start}/${end}`,
      // Not busy, for the same reason as in the file.
      crm: 'AVAILABLE',
      ...(place.name ? { location: place.name } : {}),
      ...(details ? { details } : {}),
    })
    // Of Google's addresses, only "render" is reported to also fill in the entry in the Android app.
    return `https://calendar.google.com/calendar/render?${query.toString()}`
  }
  const link = linkWith(describeEntry(description, place))
  if (link.length <= LONGEST_LINK) return link
  const room = LONGEST_LINK - linkWith(describeEntry('…', place)).length
  return linkWith(describeEntry(`${shorten(description, room)}…`, place))
}

/** As much of the text as fits into this many characters of a link, without splitting a character. */
function shorten(text: string, room: number): string {
  let shortened = ''
  let length = 0
  for (const character of text) {
    length += new URLSearchParams({ '': character }).toString().length - '='.length
    if (length > room) break
    shortened += character
  }
  return shortened
}

function nameEntry(title: string, { note }: PollOption): string {
  return note ? `${title}, ${note}` : title
}

/** Has the link too: calendars search for a location by its name, which can miss the spot it leads to. */
function describeEntry(description: string, place: Place): string {
  return [description, place.link].filter(Boolean).join('\n')
}

/** Always the same for an Option. It's a hash, because the Poll's id would reveal its link. */
function entryId(pollId: string, { id }: PollOption): string {
  return createHash('sha256').update(`${pollId} ${id}`).digest('base64url')
}

function dayAfter(day: string): string {
  return new Date(Date.parse(day) + DAY).toISOString().slice(0, 10)
}

/** Writes a day or time the way iCalendar does, such as "20260314". */
function compact(text: string): string {
  return text.replaceAll(/[-:]/g, '')
}

/** Keeps text from being read as anything but text. */
function escapeText(text: string): string {
  return text
    .replaceAll(/[\\;,]/g, '\\$&')
    .replaceAll(/\r\n?|\n/g, '\\n')
    // iCalendar has no way to write the other control characters, apart from tabs.
    .replaceAll(/(?!\t)\p{Cc}/gu, '')
}

/** Continues a long line on the next ones, without splitting a character. */
function fold(line: string): string {
  let folded = ''
  let bytes = 0
  for (const character of line) {
    const size = Buffer.byteLength(character)
    if (bytes + size > LONGEST_LINE_BYTES) {
      folded += '\r\n '
      bytes = 1
    }
    folded += character
    bytes += size
  }
  return folded
}
