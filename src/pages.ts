import { html } from 'hono/html'
import { assetPath } from './assets.ts'
import { formatDay } from './assets/dates.js'
import { describeResults, describeUnanswered } from './assets/results.js'
import type { Option, Poll, PollDraft, PollOption, PollProblems, PollSummary } from './polls.ts'
import { answerField, answersByOption, CHANGE_FIELD, type Answer, type Vote, type VoteDraft, type VoteProblems } from './votes.ts'

type Html = ReturnType<typeof html>

/** The title is always just "Whenly", because chat previews read it. */
function page(body: Html, script?: string): Html {
  return html`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="theme-color" content="#ffffff">
<meta property="og:title" content="Whenly">
<title>Whenly</title>
<link rel="icon" href="${assetPath('icon.svg')}">
<link rel="preload" href="${assetPath('familjen-grotesk-latin.woff2')}" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="${assetPath('style.css')}">
${script ? html`<script type="module" src="${assetPath(script)}"></script>` : ''}
</head>
<body>
<main class="page">
${body}
</main>
</body>
</html>`
}

export function signInPage(problem?: string): Html {
  return page(html`<h1>Whenly</h1>
<form method="post" action="/sign-in">
<label for="password">Password</label>
<input id="password" name="password" type="password" autocomplete="current-password" required${invalid('problem', problem)}>
${problemText('problem', problem)}
<button class="primary">Sign in</button>
</form>`)
}

export function pollsPage(polls: PollSummary[]): Html {
  return page(html`<h1>Your polls</h1>
<p><a class="primary" href="/polls/new">New poll</a></p>
<div class="bands">
${polls.length > 0 ? polls.map(pollBand) : html`<p class="band">No polls yet. The polls you create appear here.</p>`}
</div>
<form method="post" action="/sign-out">
<button class="quiet">Sign out</button>
</form>`)
}

function pollBand({ id, title, optionCount, voteCount }: PollSummary): Html {
  const votes = voteCount === 0 ? 'No votes yet' : voteCount === 1 ? '1 vote' : `${voteCount} votes`
  return html`<a class="band" href="/polls/${id}">
<h2>${title}</h2>
<p>${votes}, ${optionCount} options</p>
</a>
`
}

// The fields have no maxlength: browsers would cut off pasted text without saying so.
const EMPTY_DRAFT: PollDraft = { title: '', description: '', options: [] }

export function newPollPage(currentYear: number, draft = EMPTY_DRAFT, problems: PollProblems = { notes: new Map() }): Html {
  return page(
    html`<h1>New poll</h1>
<form method="post" action="/polls/new" novalidate>
<label for="title">Title</label>
<input id="title" name="title" autocomplete="off" value="${draft.title}"${invalid('title-problem', problems.title)}>
${problemText('title-problem', problems.title)}
<label for="description">Description (optional)</label>
<textarea id="description" name="description" rows="2"${invalid('description-problem', problems.description)}>${draft.description}</textarea>
${problemText('description-problem', problems.description)}
<noscript><p class="problem">The calendar needs JavaScript. Turn it on to pick days.</p></noscript>
<div id="calendar" role="group" aria-label="Days to propose" hidden>
<div class="month">
<button type="button" id="previous-month" aria-label="Previous month">‹</button>
<h2 id="month" aria-live="polite"></h2>
<button type="button" id="next-month" aria-label="Next month">›</button>
</div>
<div class="weekdays" aria-hidden="true"><span>Mo</span><span>Tu</span><span>We</span><span>Th</span><span>Fr</span><span>Sa</span><span>Su</span></div>
<div class="days" id="days"></div>
</div>
${problems.options ? html`<p class="problem" role="alert" tabindex="-1" autofocus>${problems.options}</p>` : ''}
<p class="count" id="option-count" role="status"></p>
<div class="bands" id="options">
${draft.options.map((option, index) => optionFields(option, currentYear, `note-problem-${index}`, problems.notes.get(index)))}
</div>
<button class="primary">Create poll</button>
</form>
<template id="new-option">
${optionFields(undefined, currentYear)}
</template>`,
    'new-poll.js',
  )
}

/** One Option in the form. Without an Option it is a blank, which the browser fills in for a tapped day. */
function optionFields(option: Option | undefined, currentYear: number, problemId = '', problem?: string): Html {
  const day = option ? formatDay(option.day, currentYear) : ''
  return html`<div class="band" role="group" aria-label="${day}">
<div class="row"><h2>${day}</h2><button type="button" class="quiet" data-action="remove">Remove</button></div>
<input type="hidden" name="day" value="${option?.day ?? ''}">
<input name="note" autocomplete="off" enterkeyhint="done" aria-label="Note" placeholder="Add a note, like “from 19:00”" value="${option?.note ?? ''}"${invalid(problemId, problem)}>
${problemText(problemId, problem)}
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

export function pollReadyPage({ id }: Poll): Html {
  return page(
    html`<h1>Your poll is ready</h1>
<p class="lede">Paste the link into your group chat. Anyone who has it can open the poll.</p>
<div><button class="primary" id="copy-link" hidden>Copy link</button></div>
<p role="status" id="copy-result"></p>
<p><a id="poll-link" href="/polls/${id}">Open the poll</a></p>
<p><a href="/">Go to your polls</a></p>`,
    'copy-link.js',
  )
}

const EMPTY_VOTE: VoteDraft = { name: '', answers: new Map() }

type VoteForm = {
  /** The Vote this browser cast. The form then changes it instead of casting one. */
  ownVote?: Vote | undefined
  /** What was entered but not saved. */
  draft?: VoteDraft
  problems?: VoteProblems
}

/** The Poll with the form to cast a Vote or change one's own. */
export function pollPage(poll: Poll, currentYear: number, { ownVote, draft = ownVote ?? EMPTY_VOTE, problems }: VoteForm = {}): Html {
  const unanswered = problems?.isIncomplete ? describeUnanswered(poll.options.map(({ id }) => draft.answers.has(id))) : []
  return page(
    html`${pollIntroduction(poll)}
${ownVote && !problems ? html`<p class="notice" role="status">Your vote is saved, ${ownVote.name}. You can change it here.</p>` : ''}
<form method="post" action="/polls/${poll.id}" id="vote" novalidate>
${ownVote ? html`<input type="hidden" name="${CHANGE_FIELD}" value="yes">` : ''}
${optionBands(poll, currentYear, ownVote, (option, index) => answerButtons(option, currentYear, draft.answers.get(option.id), unanswered[index]))}
<label for="name">Your name</label>
<input id="name" name="name" autocomplete="given-name" value="${draft.name}"${invalid('name-problem', problems?.name)}>
${problemText('name-problem', problems?.name)}
${problems?.general ? html`<p class="problem" role="alert" tabindex="-1" autofocus>${problems.general}</p>` : ''}
<p class="problem" role="alert" id="offline" hidden>You’re offline, so your ${ownVote ? 'changes aren’t' : 'vote isn’t'} saved yet. Try again once you’re connected.</p>
<button class="primary">${ownVote ? 'Save changes' : 'Save vote'}</button>
</form>`,
    'vote.js',
  )
}

/** The Poll without its form, for a browser that can't vote in it, with the reason. */
export function resultsPage(poll: Poll, currentYear: number, message: string): Html {
  return page(html`${pollIntroduction(poll)}
<p class="notice" role="status">${message}</p>
${optionBands(poll, currentYear)}`)
}

function pollIntroduction({ title, description }: Poll): Html {
  return html`<h1>${title}</h1>
${description ? html`<p class="lede description">${description}</p>` : ''}`
}

/** Every Option with its result, followed by whatever else belongs in its band. */
function optionBands(poll: Poll, currentYear: number, ownVote?: Vote, controls?: (option: PollOption, index: number) => Html): Html {
  const otherVotes = poll.votes.filter((vote) => vote !== ownVote)
  // The browser adds its own name last while someone answers, so it already is last here.
  const results = describeResults(answersByOption({ ...poll, votes: ownVote ? [...otherVotes, ownVote] : otherVotes }))
  // For the browser to add its own Answers to. A Vote that is being changed already counts.
  const otherAnswers = answersByOption({ ...poll, votes: otherVotes }).map((answers) => ({ ...answers, voteCount: poll.votes.length }))
  return html`<div class="bands" id="options">
${poll.options.map((option, index) => {
  const { leads, tag, count, fill, yes, no } = results[index]!
  return html`<section class="band option${leads ? ' leads' : ''}" data-answers="${JSON.stringify(otherAnswers[index])}">
<svg class="fill" aria-hidden="true"><rect width="${fill}" height="100%"/></svg>
<div class="result">
<div><h2>${formatDay(option.day, currentYear)}</h2>
${option.note ? html`<p class="note">${option.note}</p>` : ''}</div>
<div class="tally"><p class="count">${count}</p><p class="tag">${tag}</p></div>
</div>
<p class="names" data-names="yes">${yes}</p>
<p class="names" data-names="no">${no}</p>
${controls ? controls(option, index) : ''}
</section>
`
})}
</div>`
}

function answerButtons({ id, day, note }: PollOption, currentYear: number, given?: Answer, problem?: string): Html {
  const problemId = `answer-problem-${id}`
  const button = (answer: Answer, text: string) => {
    // One of the two is enough to move to the Option.
    const focus = problem && answer === 'yes' ? html` autofocus` : ''
    const checked = given === answer ? html` checked` : ''
    return html`<label><input type="radio" name="${answerField(id)}" value="${answer}"${checked}${focus}><span>${text}</span></label>`
  }
  return html`<fieldset${problem ? html` aria-describedby="${problemId}"` : ''}>
<legend>${formatDay(day, currentYear)}${note ? `, ${note}` : ''}</legend>
${button('yes', 'Yes')}
${button('no', 'No')}
</fieldset>
${problemText(problemId, problem)}`
}

export function missingPollPage(): Html {
  return messagePage('This poll doesn’t exist', 'The link may be incomplete, or the poll was deleted.')
}

export function messagePage(heading: string, advice: string): Html {
  return page(html`<h1>${heading}</h1>
<p class="lede">${advice}</p>
<p><a href="/">Go to the front page</a></p>`)
}
