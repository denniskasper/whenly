import { html } from 'hono/html'
import { assetPath } from './assets.ts'
import { formatDay } from './assets/dates.js'
import { LIMITS, type Option, type Poll, type PollDraft, type PollProblems, type PollSummary } from './polls.ts'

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

function pollBand({ id, title, optionCount }: PollSummary): Html {
  return html`<a class="band" href="/polls/${id}">
<h2>${title}</h2>
<p>No votes yet, ${optionCount} options</p>
</a>
`
}

const EMPTY_DRAFT: PollDraft = { title: '', description: '', options: [] }

export function newPollPage(currentYear: number, draft = EMPTY_DRAFT, problems: PollProblems = { notes: new Map() }): Html {
  return page(
    html`<h1>New poll</h1>
<form method="post" action="/polls/new" novalidate>
<label for="title">Title</label>
<input id="title" name="title" maxlength="${LIMITS.titleLength}" autocomplete="off" value="${draft.title}"${invalid('title-problem', problems.title)}>
${problemText('title-problem', problems.title)}
<label for="description">Description (optional)</label>
<textarea id="description" name="description" rows="2" maxlength="${LIMITS.descriptionLength}"${invalid('description-problem', problems.description)}>${draft.description}</textarea>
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
<input name="note" maxlength="${LIMITS.noteLength}" autocomplete="off" enterkeyhint="done" aria-label="Note" placeholder="Add a note, like “from 19:00”" value="${option?.note ?? ''}"${invalid(problemId, problem)}>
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

export function pollPage({ title, description, options }: Poll, currentYear: number): Html {
  return page(html`<h1>${title}</h1>
${description ? html`<p class="lede description">${description}</p>` : ''}
<div class="bands">
${options.map((option) => optionBand(option, currentYear))}
</div>`)
}

function optionBand({ day, note }: Option, currentYear: number): Html {
  return html`<section class="band">
<h2>${formatDay(day, currentYear)}</h2>
${note ? html`<p class="note">${note}</p>` : ''}
</section>
`
}

export function missingPollPage(): Html {
  return messagePage('This poll doesn’t exist', 'The link may be incomplete, or the poll was deleted.')
}

export function messagePage(heading: string, advice: string): Html {
  return page(html`<h1>${heading}</h1>
<p class="lede">${advice}</p>
<p><a href="/">Go to the front page</a></p>`)
}
