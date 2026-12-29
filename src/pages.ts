import { html } from 'hono/html'
import { assetPath, installPath } from './assets.ts'
import { formatDay, isDay } from './assets/dates.js'
import { describeResults, describeUnanswered } from './assets/results.js'
import { googleCalendarLink } from './calendar.ts'
import { isAnswered, namesBehind, SHOWN_FIELD, shownOptions, START_TIMES, type Option, type OptionDraft, type Place, type Poll, type PollDraft, type PollOption, type PollProblems, type PollSummary } from './polls.ts'
import { version } from './version.ts'
import { answerField, answersByOption, CHANGE_FIELD, type Answer, type Unseen, type Vote, type VoteDraft, type VoteProblems } from './votes.ts'

type Html = ReturnType<typeof html>

type PageParts = {
  /** Friends are never asked to install Whenly, so their pages don't mention that it can be. */
  isInstallable: boolean
  scripts?: string[]
  /** The address of Whenly itself, on pages whose link is shared. Chat previews need it to find the picture. */
  origin?: string | undefined
}

/** A page that only the Organizer needs, so it can also be installed from there. */
function organizerPage(body: Html, ...scripts: string[]): Html {
  return page(body, { isInstallable: true, scripts })
}

/** The title is always just "Whenly", because chat previews read it. */
function page(body: Html, { isInstallable, scripts = [], origin }: PageParts): Html {
  return html`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="dark">
<meta name="theme-color" content="#132019">
<meta property="og:title" content="Whenly">
${origin ? html`<meta property="og:image" content="${origin}${installPath('icon-maskable-512.png')}">` : ''}
<title>Whenly</title>
<link rel="icon" href="${assetPath('icon.svg')}">
${isInstallable ? installation() : ''}
<link rel="preload" href="${assetPath('familjen-grotesk-latin.woff2')}" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="${assetPath('style.css')}">
${scripts.map((script) => html`<script type="module" src="${assetPath(script)}"></script>`)}
</head>
<body>
<main class="page">
${body}
</main>
</body>
</html>`
}

/**
 * The iPhones with a home screen app, as width, height and pixels per point. They launch with a
 * white screen unless a picture has exactly the size of theirs. Those pictures are
 * src/install/startup-*.png, filled with the background colour of the pages.
 */
const IPHONE_SCREENS = [
  [320, 568, 2],
  [375, 667, 2],
  [375, 812, 3],
  [390, 844, 3],
  [393, 852, 3],
  [402, 874, 3],
  [414, 736, 3],
  [414, 896, 2],
  [414, 896, 3],
  [420, 912, 3],
  [428, 926, 3],
  [430, 932, 3],
  [440, 956, 3],
  // The foldable one, closed and open.
  [466, 678, 3],
  [669, 951, 3],
] as const

/** What phones need to install Whenly. Everything after the manifest is only for iPhones. */
function installation(): Html {
  return html`<link rel="manifest" href="${installPath('manifest.webmanifest')}">
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-status-bar-style" content="black">
<link rel="apple-touch-icon" href="${installPath('apple-touch-icon.png')}">
${IPHONE_SCREENS.map(([width, height, ratio]) => html`<link rel="apple-touch-startup-image" media="(device-width: ${width}px) and (device-height: ${height}px) and (-webkit-device-pixel-ratio: ${ratio}) and (orientation: portrait)" href="${installPath(`startup-${width * ratio}x${height * ratio}.png`)}">
`)}`
}

const VERSION_LINE = html`<p class="version">Whenly ${version}</p>`

export function signInPage(problem?: string): Html {
  return organizerPage(html`<h1>Whenly</h1>
<form method="post" action="/sign-in">
<label for="password">Password</label>
<input id="password" name="password" type="password" autocomplete="current-password" required${invalid('problem', problem)}>
${problemText('problem', problem)}
<button class="primary">Sign in</button>
</form>
${VERSION_LINE}`)
}

export function pollsPage(polls: PollSummary[], currentYear: number): Html {
  return organizerPage(html`<h1>Your polls</h1>
<p><a class="primary" href="/polls/new">New poll</a></p>
<div class="bands">
${polls.length > 0 ? polls.map((poll) => pollBand(poll, currentYear)) : html`<p class="band">No polls yet. The polls you create appear here.</p>`}
</div>
<form method="post" action="/sign-out">
<button class="quiet">Sign out</button>
</form>
${VERSION_LINE}`)
}

function pollBand({ id, title, optionCount, voteCount, newVoteCount, changedVoteCount, finalOption }: PollSummary, currentYear: number): Html {
  const votes = voteCount === 0 ? 'No votes yet' : countVotes(voteCount)
  const unseen = [newVoteCount > 0 && `${newVoteCount} new`, changedVoteCount > 0 && `${changedVoteCount} changed`].filter(Boolean).join(', ')
  return html`<a class="band" href="/polls/${id}">
<h2>${title}</h2>
${finalOption ? html`<p>Final option: ${describeOption(finalOption, currentYear)}</p>` : ''}
<p>${votes}${unseen ? html` <span class="unseen">(${unseen})</span>` : ''}, ${optionCount} options</p>
</a>
`
}

function countVotes(count: number): string {
  return count === 1 ? '1 vote' : `${count} votes`
}

const EMPTY_DRAFT: PollDraft = { title: '', description: '', place: { name: '', link: '' }, options: [] }
const NO_PROBLEMS: PollProblems = { byOption: new Map() }

export function newPollPage(currentYear: number, draft = EMPTY_DRAFT, problems = NO_PROBLEMS): Html {
  return organizerPage(
    html`<h1>New poll</h1>
<form method="post" action="/polls/new" novalidate>
${textFields(draft, problems)}
${optionsEditor(draft, currentYear, problems)}
<button class="primary">Create poll</button>
</form>
<p><a class="secondary" href="/">Go back without creating</a></p>
${blankOption(currentYear)}`,
    'poll-form.js',
  )
}

/** The name of the form field that holds a confirmation for each answered Option to be removed. */
export const CONFIRMED_FIELD = 'confirmed'
/** The name of the button that keeps the Options instead of removing them. */
export const KEEP_FIELD = 'keep'

/** Allows deleting the Answers that the Organizer saw, but none that came in since. */
export function confirmation(poll: Poll, { id }: PollOption): string {
  return `${id}-${namesBehind(poll, id).length}`
}

/** The Poll in a form. A Closed Poll keeps its Options, so its form has everything else. */
export function editPollPage(poll: Poll, currentYear: number, draft: PollDraft = poll, problems = NO_PROBLEMS): Html {
  const isClosed = Boolean(poll.finalOption)
  return organizerPage(
    html`<h1>Edit poll</h1>
${generalProblem(problems.general)}
<form method="post" action="/polls/${poll.id}/edit" novalidate>
${textFields(draft, problems)}
${isClosed ? html`<p class="hint">Reopen the poll to change its options.</p>` : html`${hiddenField(SHOWN_FIELD, shownOptions(poll.options))}${optionsEditor(draft, currentYear, problems, poll)}`}
<button class="primary">Save changes</button>
</form>
<p><a class="secondary" href="/polls/${poll.id}">Go back without saving</a></p>
${isClosed ? '' : blankOption(currentYear)}`,
    ...(isClosed ? [] : ['poll-form.js']),
  )
}

/** Asks before an edit deletes Answers. It carries the whole edit along, so nothing entered is lost. */
export function confirmRemovalPage(poll: Poll, currentYear: number, { title, description, place, options }: PollDraft, removals: PollOption[]): Html {
  const isOne = removals.length === 1
  return organizerPage(html`<h1>Remove ${isOne ? 'this option' : 'these options'}?</h1>
<p class="lede">${isOne ? 'Its' : 'Their'} answers will be deleted for good.</p>
<div class="bands">
${removals.map((option) => {
  const names = namesBehind(poll, option.id)
  return html`<div class="band">
<h2>${formatDay(option.day, currentYear)}</h2>
${detailsLine(option)}
<p>${names.length === 1 ? '1 answer' : `${names.length} answers`}: ${names.join(', ')}</p>
</div>
`
})}
</div>
<form method="post" action="/polls/${poll.id}/edit">
${hiddenField('title', title)}
${hiddenField('description', description)}
${hiddenField('place', place.name)}
${hiddenField('map-link', place.link)}
${hiddenField(SHOWN_FIELD, shownOptions(poll.options))}
${options.map(hiddenOption)}
${removals.map((option) => hiddenField(CONFIRMED_FIELD, confirmation(poll, option)))}
<button class="primary">Remove and save changes</button>
<button class="secondary" name="${KEEP_FIELD}" value="yes">Keep ${isOne ? 'it' : 'them'} and continue editing</button>
</form>`)
}

function hiddenField(name: string, value: string | number): Html {
  return html`<input type="hidden" name="${name}" value="${value}">
`
}

// The fields have no maxlength: browsers would cut off pasted text without saying so.
function textFields(draft: PollDraft, problems: PollProblems): Html {
  return html`<label for="title">Title</label>
<input id="title" name="title" autocomplete="off" value="${draft.title}"${invalid('title-problem', problems.title)}>
${problemText('title-problem', problems.title)}
<label for="description">Description (optional)</label>
<textarea id="description" name="description" rows="2"${invalid('description-problem', problems.description)}>${draft.description}</textarea>
${problemText('description-problem', problems.description)}
<label for="place">Place (optional)</label>
<input id="place" name="place" autocomplete="off" value="${draft.place.name}"${invalid('place-problem', problems.placeName)}>
${problemText('place-problem', problems.placeName)}
<label for="map-link">Map link (optional)</label>
<input id="map-link" name="map-link" type="url" autocomplete="off" value="${draft.place.link}"${invalid('map-link-problem', problems.placeLink)}>
${problemText('map-link-problem', problems.placeLink)}`
}

/** The calendar and the Options. Needs the script poll-form.js and the blank Option. */
function optionsEditor({ options }: PollDraft, currentYear: number, problems: PollProblems, poll?: Poll): Html {
  return html`<noscript><p class="problem">The calendar needs JavaScript. Turn it on to pick days.</p></noscript>
<div id="calendar" role="group" aria-label="Days to propose" hidden>
<div class="month">
<button type="button" id="previous-month" aria-label="Previous month">‹</button>
<h2 id="month" aria-live="polite"></h2>
<button type="button" id="next-month" aria-label="Next month">›</button>
</div>
<div class="weekdays" aria-hidden="true"><span>Mo</span><span>Tu</span><span>We</span><span>Th</span><span>Fr</span><span>Sa</span><span>Su</span></div>
<div class="days" id="days"></div>
</div>
${generalProblem(problems.options)}
<p class="count" id="option-count" role="status"></p>
<label class="start-time" id="all-start-times" hidden>Same start time for all <select autocomplete="off">
<option value="different" disabled hidden>Different</option>
${startTimeChoices()}
</select></label>
<div class="bands" id="options">
${options.map((option, index) => {
  const problem = problems.byOption.get(index)
  const isLocked = poll && option.id !== undefined && isAnswered(poll, option.id)
  return isLocked ? lockedOption(option, currentYear, problem) : optionFields(option, currentYear, `option-problem-${index}`, problem)
})}
</div>`
}

/** What the browser copies and fills in for a tapped day. */
function blankOption(currentYear: number): Html {
  return html`<template id="new-option">
${optionFields(undefined, currentYear)}
</template>`
}

/** One Option in the form. Only one that the Poll already has can move to another day: a new one is added again instead. */
function optionFields(option: OptionDraft | undefined, currentYear: number, problemId = '', problem?: string): Html {
  const isMissingDay = option !== undefined && !isDay(option.day)
  const dayField = option?.id === undefined
    ? hiddenField('day', option?.day ?? '')
    : html`<input type="date" name="day" autocomplete="off" aria-label="Day" value="${option.day}"${invalid(problemId, isMissingDay ? problem : undefined)}>`
  return editorBand(option && !isMissingDay ? formatDay(option.day, currentYear) : '', html`${hiddenField('option', option?.id ?? '')}${dayField}
${startTimeField(option?.startTime)}
<input name="note" autocomplete="off" enterkeyhint="done" aria-label="Note" placeholder="Add a note, like “brunch”" value="${option?.note ?? ''}"${invalid(problemId, isMissingDay ? undefined : problem)}>
${problemText(problemId, problem)}`)
}

/** A list, because the browser's own time picker shows AM and PM on some devices, and every single minute. */
function startTimeField(chosen = ''): Html {
  return html`<label class="start-time">Start time (optional) <select name="start-time" autocomplete="off">
${startTimeChoices(chosen)}
</select></label>`
}

function startTimeChoices(chosen?: string): Html[] {
  return ['', ...START_TIMES].map((time) => html`<option value="${time}"${time === chosen ? html` selected` : ''}>${time || '–'}</option>`)
}

/** An answered Option in the form. It can only be removed, so that nobody's Answer ends up meaning something else. */
function lockedOption(option: OptionDraft, currentYear: number, problem?: string): Html {
  return editorBand(formatDay(option.day, currentYear), html`${detailsLine(option)}
${hiddenOption(option)}
<p class="hint">Already answered, so it can only be removed.</p>
${generalProblem(problem)}`)
}

/** What poll-form.js needs in the band of every Option. */
function editorBand(day: string, content: Html): Html {
  return html`<div class="band" role="group" aria-label="${day}">
<div class="row"><h2>${day}</h2><button type="button" class="quiet" data-action="remove">Remove</button></div>
${content}
<button type="button" class="quiet" data-action="repeat">Add this day again</button>
</div>
`
}

/** Marks a field as wrong. The browser moves to the first one on the page. */
function invalid(problemId: string, problem: string | undefined) {
  return problem ? html` autofocus aria-invalid="true" aria-describedby="${problemId}"` : ''
}

function problemText(id: string, problem: string | undefined) {
  return problem ? html`<p class="problem" id="${id}" role="alert">${problem}</p>` : ''
}

/** A problem that belongs to no single field, so the browser moves to its text instead. */
function generalProblem(problem: string | undefined) {
  return problem ? html`<p class="problem" role="alert" tabindex="-1" autofocus>${problem}</p>` : ''
}

export function pollReadyPage(poll: Poll, currentYear: number): Html {
  return organizerPage(
    html`<h1>Your poll is ready</h1>
<p class="lede">Paste the message into your group chat. Anyone who has its link can open the poll.</p>
<div>${copyMessage(poll, currentYear)}</div>
<p><a href="/polls/${poll.id}">Open the poll</a></p>
<p><a href="/">Go to your polls</a></p>`,
    'copy-message.js',
  )
}

/** Needs the script copy-message.js, which adds the link's address and also shows the button. */
function copyMessage(poll: Poll, currentYear: number): Html {
  return html`<button class="primary" id="copy-message" data-text="${chatText(poll, currentYear)}" data-link="/polls/${poll.id}" hidden>Copy message</button>
<p role="status" id="copy-result"></p>
<div class="uncopied" id="uncopied-message" hidden></div>`
}

/**
 * What the message for the chat says above the link. It leaves out the link to the map, because
 * messengers would show a preview of that instead of the Poll.
 */
function chatText({ title, place, options, finalOption }: Poll, currentYear: number): string {
  const startTime = options[0]?.startTime
  const isSameTime = options.every((option) => option.startTime === startTime)
  return [
    title,
    finalOption ? describeOption(finalOption, currentYear) : 'Which days work for you?',
    // The Final Option already says its own.
    !finalOption && startTime && isSameTime ? startTime : '',
    place.name,
  ].filter(Boolean).join('\n')
}

const EMPTY_VOTE: VoteDraft = { name: '', answers: new Map() }

type Viewer = Pick<PageParts, 'origin'> & {
  isOrganizer: boolean
}

type VoteForm = Viewer & {
  /** The Vote this browser cast. The form then changes it instead of casting one. */
  ownVote?: Vote | undefined
  /** What was entered but not saved. */
  draft?: VoteDraft
  problems?: VoteProblems
}

/** The Poll with the form to cast a Vote or change one's own. */
export function pollPage(poll: Poll, currentYear: number, { isOrganizer, origin, ownVote, draft = ownVote ?? EMPTY_VOTE, problems }: VoteForm): Html {
  // Someone who hasn't voted yet only hears about missing Answers after trying to save.
  const unanswered = problems?.isIncomplete || ownVote ? describeUnanswered(poll.options.map(({ id }) => draft.answers.has(id))) : []
  return page(
    html`${isOrganizer ? BACK_TO_POLLS : ''}
${pollIntroduction(poll, currentYear)}
${isOrganizer && !problems ? unseenNotice(poll) : ''}
${ownVote && !problems ? savedNotice(ownVote, unanswered.filter(Boolean).length) : ''}
${generalProblem(problems?.haveOptionsChanged ? `The options changed while you were voting, so your ${ownVote ? 'changes aren’t' : 'vote isn’t'} saved yet.` : undefined)}
<form method="post" action="/polls/${poll.id}" id="vote" novalidate>
${ownVote ? html`<input type="hidden" name="${CHANGE_FIELD}" value="yes">` : ''}
${hiddenField(SHOWN_FIELD, shownOptions(poll.options))}${optionBands(poll, currentYear, ownVote, (option, index) => answerButtons(option, currentYear, draft.answers.get(option.id), unanswered[index], problems?.isIncomplete))}
<label for="name">Your name</label>
<input id="name" name="name" autocomplete="given-name" value="${draft.name}"${invalid('name-problem', problems?.name)}>
${problemText('name-problem', problems?.name)}
${generalProblem(problems?.general)}
<p class="problem" role="alert" id="offline" hidden>You’re offline, so your ${ownVote ? 'changes aren’t' : 'vote isn’t'} saved yet. Try again once you’re connected.</p>
<button class="primary">${ownVote ? 'Save changes' : 'Save vote'}</button>
</form>
${isOrganizer ? managePoll(poll, currentYear) : ''}`,
    { isInstallable: isOrganizer, origin, scripts: ['vote.js', ...managePollScripts(isOrganizer)] },
  )
}

function savedNotice({ name }: Vote, missingCount: number): Html {
  const advice = missingCount === 0 ? 'You can change it here.' : `${missingCount === 1 ? '1 option still needs' : `${missingCount} options still need`} your answer.`
  return html`<p class="notice" role="status">Your vote is saved, ${name}. ${advice}</p>`
}

const NAME_LIST = new Intl.ListFormat('en-GB')

/** Tells the Organizer whose Votes are unseen, such as "Ben voted, Anna changed their vote." */
function unseenNotice({ votes }: Poll): Html | '' {
  const names = (unseen: Unseen) => votes.filter((vote) => vote.unseen === unseen).map(({ name }) => name)
  const voted = names('new')
  const changed = names('changed')
  const news = [
    voted.length > 0 && `${NAME_LIST.format(voted)} voted`,
    changed.length > 0 && `${NAME_LIST.format(changed)} changed their ${changed.length === 1 ? 'vote' : 'votes'}`,
  ].filter(Boolean)
  return news.length > 0 ? html`<p class="notice">Since you last looked: ${news.join(', ')}.</p>` : ''
}

type Results = Viewer & {
  isOnAndroid: boolean
  /** Why this browser can't vote. */
  notice?: string
  /** Why what it sent wasn't saved. */
  problem?: string
}

/** The Poll without its form, for a browser that can't vote in it. */
export function resultsPage(poll: Poll, currentYear: number, { isOrganizer, isOnAndroid, origin, notice, problem }: Results): Html {
  return page(
    html`${isOrganizer ? BACK_TO_POLLS : ''}
${pollIntroduction(poll, currentYear, isOnAndroid)}
${isOrganizer && !problem ? unseenNotice(poll) : ''}
${notice ? html`<p class="notice" role="status">${notice}</p>` : ''}
${generalProblem(problem)}
${optionBands(poll, currentYear)}
${isOrganizer ? managePoll(poll, currentYear) : ''}`,
    { isInstallable: isOrganizer, origin, scripts: managePollScripts(isOrganizer) },
  )
}

/** The installed app has no back button of its own. */
const BACK_TO_POLLS = html`<nav class="back"><a href="/">Your polls</a></nav>`

/** What only the Organizer can do with the Poll. */
function managePoll(poll: Poll, currentYear: number): Html {
  return html`<section class="manage">
<h2>Manage poll</h2>
<p>Only you see this part.</p>
${copyMessage(poll, currentYear)}
<a class="secondary" href="/polls/${poll.id}/edit">Edit poll</a>
${poll.finalOption ? html`<form method="post" action="/polls/${poll.id}/reopen">
<button class="secondary">Reopen poll</button>
</form>
<p>Reopening clears the final option and keeps all votes.</p>` : html`<a class="secondary" href="/polls/${poll.id}/close">Close poll</a>`}
${poll.votes.length > 0 ? voteList(poll) : ''}
<a class="secondary" href="/polls/${poll.id}/delete">Delete poll</a>
</section>`
}

function voteList({ id: pollId, votes }: Poll): Html {
  return html`<h3 id="votes">Votes</h3>
<ul class="votes" aria-labelledby="votes">
${votes.map(({ id, name }) => html`<li class="row"><span>${name}</span><a class="quiet" href="/polls/${pollId}/votes/${id}/delete" aria-label="Delete ${name}’s vote">Delete</a></li>
`)}
</ul>`
}

/** Asks before a Poll is deleted. */
export function deletePollPage({ id, title, options, votes }: Poll): Html {
  const contents = votes.length === 0 ? `${options.length} options` : `${options.length} options and ${countVotes(votes.length)}`
  return organizerPage(html`<h1>Delete “${title}”?</h1>
<p class="lede">The poll with its ${contents} will be deleted for good, and its link will stop working.</p>
<form method="post" action="/polls/${id}/delete">
<button class="primary">Delete poll</button>
</form>
<p><a class="secondary" href="/polls/${id}">Keep the poll</a></p>`)
}

/** Asks before a Vote is deleted. */
export function deleteVotePage({ id: pollId, finalOption }: Poll, { id, name }: Vote): Html {
  return organizerPage(html`<h1>Delete ${name}’s vote?</h1>
<p class="lede">The name and its answers will be deleted for good.${finalOption ? '' : ` ${name} can then vote again.`}</p>
<form method="post" action="/polls/${pollId}/votes/${id}/delete">
<button class="primary">Delete vote</button>
</form>
<p><a class="secondary" href="/polls/${pollId}">Keep the vote</a></p>`)
}

function managePollScripts(isOrganizer: boolean): string[] {
  return isOrganizer ? ['copy-message.js'] : []
}

/** Lets the Organizer close the Poll by choosing the Final Option on its band. */
export function closePollPage(poll: Poll, currentYear: number, problem?: string): Html {
  return organizerPage(html`<h1>${poll.title}</h1>
<p class="lede">Choose the final option. This closes the poll, and you can reopen it later.</p>
${generalProblem(problem)}
<form method="post" action="/polls/${poll.id}/close">
${optionBands(poll, currentYear, undefined, (option) => chooseButton(option, currentYear))}
</form>
<p><a class="secondary" href="/polls/${poll.id}">Keep voting open</a></p>`)
}

function hiddenOption({ id, day, startTime, note }: OptionDraft): Html {
  return html`${hiddenField('option', id ?? '')}${hiddenField('day', day)}${hiddenField('start-time', startTime)}${hiddenField('note', note)}`
}

function chooseButton(option: PollOption, currentYear: number): Html {
  const text = 'Choose this option'
  return html`<button class="primary" name="option" value="${option.id}" aria-label="${text}: ${describeOption(option, currentYear)}">${text}</button>`
}

/** An Option in one line, such as "Sat 14 March, 19:00, brunch". */
function describeOption(option: Option, currentYear: number): string {
  return [formatDay(option.day, currentYear), describeDetails(option)].filter(Boolean).join(', ')
}

/** What an Option says besides its day, such as "19:00, brunch". */
function describeDetails({ startTime, note }: Option): string {
  return [startTime, note].filter(Boolean).join(', ')
}

function detailsLine(option: Option): Html | '' {
  const details = describeDetails(option)
  return details ? html`<p class="note">${details}</p>` : ''
}

/** Leaves the Poll open, because Answers that aren't saved yet would be gone after coming back. */
function placeLine({ name, link }: Place): Html | '' {
  if (!name && !link) return ''
  return html`<p class="place">${link ? html`<a href="${link}" target="_blank" rel="noreferrer">${name || 'Open map'}</a>` : name}</p>`
}

function pollIntroduction(poll: Poll, currentYear: number, isOnAndroid = false): Html {
  const { title, description, place, finalOption } = poll
  return html`<h1>${title}</h1>
${description ? html`<p class="lede description">${description}</p>` : ''}
${finalOption ? html`<div class="final">
<p>It’s happening on</p>
<h2>${formatDay(finalOption.day, currentYear)}</h2>
${detailsLine(finalOption)}
${placeLine(place)}
${calendarLinks(poll, finalOption, isOnAndroid)}
</div>` : placeLine(place)}`
}

/** Android only downloads a calendar file, while iPhones and most computers offer to add its entry. */
function calendarLinks(poll: Poll, finalOption: PollOption, isOnAndroid: boolean): Html {
  const file = `/polls/${poll.id}/calendar.ics`
  if (!isOnAndroid) return html`<a class="secondary" href="${file}">Add to calendar</a>`
  return html`<a class="secondary" href="${googleCalendarLink(poll, finalOption)}">Add to calendar</a>
<a class="quiet" href="${file}">Download calendar file</a>`
}

/** Every Option with its result, followed by whatever else belongs in its band. */
function optionBands(poll: Poll, currentYear: number, ownVote?: Vote, controls?: (option: PollOption, index: number) => Html): Html {
  const otherVotes = poll.votes.filter((vote) => vote !== ownVote)
  // The browser adds its own name last while someone answers, so it already is last here.
  const results = describeResults(answersByOption({ ...poll, votes: ownVote ? [...otherVotes, ownVote] : otherVotes }), Boolean(poll.finalOption))
  // For the browser to add its own Answers to. A Vote that is being changed already counts.
  const otherAnswers = answersByOption({ ...poll, votes: otherVotes }).map((answers) => ({ ...answers, voteCount: poll.votes.length }))
  return html`<div class="bands" id="options">
${poll.options.map((option, index) => {
  const { leads, tag, count, fill, yes, no, missing } = results[index]!
  return html`<section class="band option${leads ? ' leads' : ''}" data-answers="${JSON.stringify(otherAnswers[index])}">
<svg class="fill" aria-hidden="true"><rect width="${fill}" height="100%"/></svg>
<div class="result">
<div><h2>${formatDay(option.day, currentYear)}</h2>
${detailsLine(option)}</div>
<div class="tally"><p class="count">${count}</p>${poll.finalOption ? '' : html`<p class="tag">${tag}</p>`}</div>
</div>
<p class="names" data-names="yes">${yes}</p>
<p class="names" data-names="no">${no}</p>
<p class="names" data-names="missing">${missing}</p>
${controls ? controls(option, index) : ''}
</section>
`
})}
</div>`
}

function answerButtons(option: PollOption, currentYear: number, given?: Answer, problem?: string, hasFocus = false): Html {
  const problemId = `answer-problem-${option.id}`
  const button = (answer: Answer, text: string) => {
    // One of the two is enough to move to the Option.
    const focus = hasFocus && problem && answer === 'yes' ? html` autofocus` : ''
    const checked = given === answer ? html` checked` : ''
    return html`<label><input type="radio" name="${answerField(option)}" value="${answer}"${checked}${focus}><span>${text}</span></label>`
  }
  return html`<fieldset${problem ? html` aria-describedby="${problemId}"` : ''}>
<legend>${describeOption(option, currentYear)}</legend>
${button('yes', 'Yes')}
${button('no', 'No')}
</fieldset>
${problemText(problemId, problem)}`
}

export function missingPollPage(): Html {
  return messagePage('This poll doesn’t exist', 'The link may be incomplete, or the poll was deleted.')
}

/** For a change that only the Organizer can make, such as "close the poll". */
export function signedOutPage(change: string): Html {
  return messagePage('You’re signed out', `Sign in on the front page, then ${change}.`)
}

export function messagePage(heading: string, advice: string): Html {
  const body = html`<h1>${heading}</h1>
<p class="lede">${advice}</p>
<p><a href="/">Go to the front page</a></p>`
  return page(body, { isInstallable: false })
}
