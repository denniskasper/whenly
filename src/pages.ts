import { html } from 'hono/html'
import { assetPath } from './assets.ts'

type Html = ReturnType<typeof html>

/** The title is always just "Whenly", because chat previews read it. */
function page(body: Html): Html {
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
<input id="password" name="password" type="password" autocomplete="current-password" required${problem ? html` autofocus aria-invalid="true" aria-describedby="problem"` : ''}>
${problem ? html`<p class="problem" id="problem" role="alert">${problem}</p>` : ''}
<button class="primary">Sign in</button>
</form>`)
}

export function pollsPage(): Html {
  return page(html`<h1>Your polls</h1>
<div class="bands">
<p class="band">No polls yet. The polls you create appear here.</p>
</div>
<form method="post" action="/sign-out">
<button class="quiet">Sign out</button>
</form>`)
}

export function messagePage(heading: string, advice: string): Html {
  return page(html`<h1>${heading}</h1>
<p class="lede">${advice}</p>
<p><a href="/">Go to the front page</a></p>`)
}
