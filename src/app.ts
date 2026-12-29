import { Hono, type Context } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { findAsset, findInstallFile } from './assets.ts'
import { calendarFile } from './calendar.ts'
import { texts } from './form.ts'
import { findPlaceName } from './maps.ts'
import { createOrganizer } from './organizer.ts'
import {
  closePollPage,
  confirmation,
  CONFIRMED_FIELD,
  confirmRemovalPage,
  deletePollPage,
  deleteVotePage,
  editPollPage,
  KEEP_FIELD,
  messagePage,
  missingPollPage,
  newPollPage,
  pollPage,
  pollReadyPage,
  pollsPage,
  resultsPage,
  signedOutPage,
  signInPage,
} from './pages.ts'
import { findOwnVote, giveSecret, newSecret } from './participant.ts'
import { changesOptions, checkEdit, findAnsweredRemovals, findProblems, isOutdated, isPlaceName, keepOptions, newPollId, readPlace, readPollDraft, type Place } from './polls.ts'
import { isForgedChange, privateResponses } from './protection.ts'
import { openStorage } from './storage.ts'
import { CHANGE_FIELD, findVote, findVoteProblems, FULL_POLL, isFull, readVoteDraft } from './votes.ts'

/** Leaves ample room for the largest Poll form. */
const LARGEST_BODY_BYTES = 100_000

/** Browsers that show the desktop site don't say so, and are treated like a computer. */
function isOnAndroid(c: Context): boolean {
  return /\bAndroid\b/.test(c.req.header('user-agent') ?? '')
}

export type AppConfig = {
  /** The Organizer's password. */
  password: string
  databasePath: string
  /** The current time in milliseconds since the epoch. */
  now?: () => number
  /** Reaches other servers. It's only used to find the name of a Place on Google Maps. */
  fetch?: typeof globalThis.fetch
}

export function createApp({ password, databasePath, now = Date.now, fetch = globalThis.fetch }: AppConfig) {
  const organizer = createOrganizer(password, now)
  const storage = openStorage(databasePath)
  const app = new Hono()
  const currentYear = () => new Date(now()).getFullYear()

  /**
   * Gives a Place that only has a link the name that the link leads to, if there is one. It's for
   * saving only: in a form that comes back, the name would stay when the link is corrected.
   */
  const withFoundName = async (place: Place): Promise<Place> => {
    const found = place.name === '' && place.link !== '' ? await findPlaceName(place.link, fetch) : undefined
    return found && isPlaceName(found) ? { ...place, name: found } : place
  }

  app.use(privateResponses)
  app.use(async (c, next) => {
    if (isForgedChange(c)) return c.html(messagePage('This request came from another site', 'Open Whenly and try again there.'), 403)
    await next()
  })
  app.use(
    bodyLimit({
      maxSize: LARGEST_BODY_BYTES,
      onError: (c) => c.html(messagePage('That was too much text', 'Go back, shorten it and try again.'), 413),
    }),
  )

  app.get('/', async (c) => c.html((await organizer.isSignedIn(c)) ? pollsPage(storage.listPolls(), currentYear()) : signInPage()))

  // A failed sign-in leaves this address in the address bar.
  app.get('/sign-in', (c) => c.redirect('/', 303))

  app.post('/sign-in', async (c) => {
    const { password: attempt } = await c.req.parseBody()
    const result = await organizer.signIn(c, typeof attempt === 'string' ? attempt : '')
    switch (result.outcome) {
      case 'signed in':
        return c.redirect('/', 303)
      case 'wrong password':
        return c.html(signInPage('That password is wrong. Try again.'), 401)
      case 'too soon': {
        const { waitSeconds } = result
        c.header('Retry-After', String(waitSeconds))
        const seconds = waitSeconds === 1 ? '1 second' : `${waitSeconds} seconds`
        return c.html(signInPage(`Wait ${seconds}, then try again.`), 429)
      }
    }
  })

  app.post('/sign-out', (c) => {
    organizer.signOut(c)
    return c.redirect('/', 303)
  })

  app.get('/polls/new', async (c) => ((await organizer.isSignedIn(c)) ? c.html(newPollPage(currentYear())) : c.redirect('/', 303)))

  app.post('/polls/new', async (c) => {
    if (!(await organizer.isSignedIn(c))) return c.html(signedOutPage('create the poll again'), 403)
    const fields = await c.req.parseBody({ all: true })
    const draft = readPollDraft(fields)
    const problems = findProblems(draft)
    if (problems) return c.html(newPollPage(currentYear(), draft, problems), 422)
    const id = newPollId()
    storage.addPoll({ id, ...draft, place: await withFoundName(draft.place) }, now())
    return c.redirect(`/polls/${id}/ready`, 303)
  })

  app.get('/polls/:id/ready', async (c) => {
    if (!(await organizer.isSignedIn(c))) return c.redirect('/', 303)
    const poll = storage.findPoll(c.req.param('id'))
    return poll ? c.html(pollReadyPage(poll, currentYear())) : c.html(missingPollPage(), 404)
  })

  app.get('/polls/:id', async (c) => {
    const isOrganizer = await organizer.isSignedIn(c)
    const poll = storage.findPoll(c.req.param('id'))
    if (!poll) return c.html(missingPollPage(), 404)
    // Nothing waited since reading the Poll, so these are exactly the Votes that the page shows.
    if (isOrganizer) storage.markVotesSeen(poll.id)
    // Messengers only reach Whenly over HTTPS, which usually ends at a proxy that passes on the host.
    const viewer = { isOrganizer, isOnAndroid: isOnAndroid(c), origin: `https://${new URL(c.req.url).host}` }
    if (poll.finalOption) return c.html(resultsPage(poll, currentYear(), viewer))
    const ownVote = findOwnVote(c, poll)
    if (ownVote) return c.html(pollPage(poll, currentYear(), { ...viewer, ownVote }))
    return c.html(isFull(poll) ? resultsPage(poll, currentYear(), { ...viewer, notice: FULL_POLL }) : pollPage(poll, currentYear(), viewer))
  })

  app.post('/polls/:id', async (c) => {
    const isOrganizer = await organizer.isSignedIn(c)
    const fields = await c.req.parseBody({ all: true })
    // From here on nothing waits, so no other Vote can come in between checking and saving.
    const poll = storage.findPoll(c.req.param('id'))
    if (!poll) return c.html(missingPollPage(), 404)
    const ownVote = findOwnVote(c, poll)
    if (poll.finalOption) {
      const unsaved = ownVote ? 'your changes weren’t saved. Your earlier vote still counts.' : 'your vote wasn’t saved.'
      return c.html(resultsPage(poll, currentYear(), { isOrganizer, isOnAndroid: isOnAndroid(c), problem: `This poll was closed in the meantime, so ${unsaved}` }), 409)
    }
    const draft = readVoteDraft(fields, poll.options)
    if (ownVote && !(CHANGE_FIELD in fields)) {
      // From a page opened before voting, so it may not be meant to replace the Vote.
      const general = `You already voted in this poll as ${ownVote.name}, so this wasn’t saved. Save it to replace your earlier vote.`
      return c.html(pollPage(poll, currentYear(), { isOrganizer, ownVote, draft, problems: { general } }), 409)
    }
    const problems = findVoteProblems(draft, poll, ownVote)
    if (problems?.isIncomplete && isOutdated(fields, poll)) problems.haveOptionsChanged = true
    if (problems) return c.html(pollPage(poll, currentYear(), { isOrganizer, ownVote, draft, problems }), 422)
    const { secret, secretHash } = newSecret()
    try {
      if (ownVote) storage.changeVote(ownVote.id, draft, now(), { isSeen: isOrganizer })
      else storage.addVote(poll.id, draft, secretHash, now(), { isSeen: isOrganizer })
    } catch (error) {
      console.error(error)
      const failure = { general: `Your ${ownVote ? 'changes' : 'vote'} couldn’t be saved. Try again.` }
      return c.html(pollPage(poll, currentYear(), { isOrganizer, ownVote, draft, problems: failure }), 500)
    }
    if (!ownVote) giveSecret(c, poll.id, secret)
    return c.redirect(`/polls/${poll.id}`, 303)
  })

  app.get('/polls/:id/calendar.ics', (c) => {
    const poll = storage.findPoll(c.req.param('id'))
    if (!poll) return c.html(missingPollPage(), 404)
    if (!poll.finalOption) return c.redirect(`/polls/${poll.id}`, 303)
    return c.body(calendarFile(poll, poll.finalOption, now()), 200, {
      'Content-Type': 'text/calendar; charset=utf-8',
      // Not an attachment: iPhones then save the file instead of offering to add the entry.
      // A new name every time, because phones ask before downloading a name they already have.
      'Content-Disposition': `inline; filename="whenly-${now()}.ics"`,
    })
  })

  app.get('/polls/:id/edit', async (c) => {
    if (!(await organizer.isSignedIn(c))) return c.redirect('/', 303)
    const poll = storage.findPoll(c.req.param('id'))
    return poll ? c.html(editPollPage(poll, currentYear())) : c.html(missingPollPage(), 404)
  })

  app.post('/polls/:id/edit', async (c) => {
    if (!(await organizer.isSignedIn(c))) return c.html(signedOutPage('edit the poll again'), 403)
    const fields = await c.req.parseBody({ all: true })
    const place = await withFoundName(readPlace(fields))
    // From here on nothing waits, so no Answer can come in between checking and saving.
    const poll = storage.findPoll(c.req.param('id'))
    if (!poll) return c.html(missingPollPage(), 404)
    const entered = readPollDraft(fields, poll.options)
    if (changesOptions(entered, poll) && (poll.finalOption || isOutdated(fields, poll))) {
      const general = poll.finalOption
        ? 'This poll was closed in the meantime, so its options can’t change. You can still save everything else.'
        : 'The options changed after you opened this page. They are shown here as they are now, so make your changes to them again.'
      const draft = { ...entered, options: poll.options }
      return c.html(editPollPage(poll, currentYear(), draft, { general, byOption: new Map() }), 409)
    }

    const { draft, problems } = checkEdit(entered, poll)
    const removals = findAnsweredRemovals(draft, poll)
    if (KEEP_FIELD in fields) return c.html(editPollPage(poll, currentYear(), keepOptions(draft, removals)))
    if (problems) return c.html(editPollPage(poll, currentYear(), draft, problems), 422)
    const confirmed = texts(fields[CONFIRMED_FIELD])
    if (removals.some((option) => !confirmed.includes(confirmation(poll, option)))) return c.html(confirmRemovalPage(poll, currentYear(), draft, removals))
    storage.changePoll(poll.id, { ...draft, place })
    return c.redirect(`/polls/${poll.id}`, 303)
  })

  app.get('/polls/:id/close', async (c) => {
    if (!(await organizer.isSignedIn(c))) return c.redirect('/', 303)
    const poll = storage.findPoll(c.req.param('id'))
    if (!poll) return c.html(missingPollPage(), 404)
    return poll.finalOption ? c.redirect(`/polls/${poll.id}`, 303) : c.html(closePollPage(poll, currentYear()))
  })

  app.post('/polls/:id/close', async (c) => {
    if (!(await organizer.isSignedIn(c))) return c.html(signedOutPage('close the poll'), 403)
    const { option: chosenId } = await c.req.parseBody()
    const poll = storage.findPoll(c.req.param('id'))
    if (!poll) return c.html(missingPollPage(), 404)
    const chosen = poll.options.find(({ id }) => String(id) === chosenId)
    // From a page opened before closing. Choosing the same Option again is just a double tap.
    if (poll.finalOption && poll.finalOption !== chosen) {
      const problem = 'This poll was already closed. To choose another option, reopen it first.'
      return c.html(resultsPage(poll, currentYear(), { isOrganizer: true, isOnAndroid: isOnAndroid(c), problem }), 409)
    }
    if (!chosen) return c.html(closePollPage(poll, currentYear(), 'That option is no longer in this poll. Choose another one.'), 422)
    storage.closePoll(poll.id, chosen.id)
    return c.redirect(`/polls/${poll.id}`, 303)
  })

  app.post('/polls/:id/reopen', async (c) => {
    if (!(await organizer.isSignedIn(c))) return c.html(signedOutPage('reopen the poll'), 403)
    const poll = storage.findPoll(c.req.param('id'))
    if (!poll) return c.html(missingPollPage(), 404)
    storage.reopenPoll(poll.id)
    return c.redirect(`/polls/${poll.id}`, 303)
  })

  app.get('/polls/:id/delete', async (c) => {
    if (!(await organizer.isSignedIn(c))) return c.redirect('/', 303)
    const poll = storage.findPoll(c.req.param('id'))
    return poll ? c.html(deletePollPage(poll)) : c.html(missingPollPage(), 404)
  })

  app.post('/polls/:id/delete', async (c) => {
    if (!(await organizer.isSignedIn(c))) return c.html(signedOutPage('delete the poll'), 403)
    const poll = storage.findPoll(c.req.param('id'))
    if (!poll) return c.html(missingPollPage(), 404)
    storage.deletePoll(poll.id)
    return c.redirect('/', 303)
  })

  app.get('/polls/:id/votes/:vote/delete', async (c) => {
    if (!(await organizer.isSignedIn(c))) return c.redirect('/', 303)
    const poll = storage.findPoll(c.req.param('id'))
    if (!poll) return c.html(missingPollPage(), 404)
    const vote = findVote(poll, c.req.param('vote'))
    return vote ? c.html(deleteVotePage(poll, vote)) : c.redirect(`/polls/${poll.id}`, 303)
  })

  app.post('/polls/:id/votes/:vote/delete', async (c) => {
    if (!(await organizer.isSignedIn(c))) return c.html(signedOutPage('delete the vote'), 403)
    const poll = storage.findPoll(c.req.param('id'))
    if (!poll) return c.html(missingPollPage(), 404)
    const vote = findVote(poll, c.req.param('vote'))
    // After a double tap it's already gone, which is what the Organizer wanted.
    if (vote) storage.deleteVote(vote.id)
    return c.redirect(`/polls/${poll.id}`, 303)
  })

  app.get('/health', (c) => (storage.isReachable() ? c.text('ok') : c.text('database unreachable', 503)))

  app.get('/assets/*', (c, next) => {
    const asset = findAsset(c.req.path)
    if (!asset) return next()
    return c.body(asset.content, 200, {
      'Content-Type': asset.contentType,
      'Cache-Control': 'public, max-age=31536000, immutable',
    })
  })

  app.get('/install/*', (c, next) => {
    const file = findInstallFile(c.req.path)
    return file ? c.body(file.content, 200, { 'Content-Type': file.contentType }) : next()
  })

  app.notFound((c) => c.html(messagePage('This page doesn’t exist', 'Check the link and try again.'), 404))
  app.onError((error, c) => {
    console.error(error)
    return c.html(messagePage('Something went wrong', 'Go back and try again.'), 500)
  })

  return {
    fetch: async (request: Request): Promise<Response> => app.fetch(request),
    close: () => storage.close(),
  }
}
