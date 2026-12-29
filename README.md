# Whenly

A small, self-hosted way to find a date with friends. Create a poll with a few days, add start times and a place if you like, share the link, and everyone says which ones work. Friends need no account or password.

You create, edit, close and delete polls. Friends vote and can change their vote later from the same browser. If someone switches phones, delete their vote and they can vote again. "Your polls" shows which polls have new or changed votes since you last opened them. If you add a place with only a Google Maps link, Whenly asks Google for its name. Once you've closed a poll by picking the final option, everyone can add it to their calendar. On Android that opens Google Calendar with the date filled in, which tells Google the title, date, note, description and place, but nothing about the votes.

## Install it on your phone

Open your Whenly's front page over HTTPS. Friends don't need to install anything.

- **Android**: in Chrome, open the menu and choose "Add to Home screen", then "Install".
- **iPhone**: in Safari, tap the share button, which may be behind the "•••" button, and choose "Add to Home Screen". If it offers "Open as Web App", leave that on.

On an iPhone, the installed app doesn't share its cookies with Safari. Sign in once more there, and change a vote where you cast it: the app can't change one from Safari, or the other way round.

## Settings

Whenly reads its settings from the environment.

| Variable          | Meaning                                                        | Default          |
| ----------------- | -------------------------------------------------------------- | ---------------- |
| `WHENLY_PASSWORD` | The password you sign in with. Whenly doesn't start without it | none             |
| `DATABASE_PATH`   | The database file, created on the first start                  | `data/whenly.db` |
| `HOST`            | The address to listen on                                       | `127.0.0.1`      |
| `PORT`            | The port to listen on                                          | `3000`           |

The container image already sets `DATABASE_PATH`, `HOST` and `PORT`. Changing the password signs out every browser.

## Run it in a container

```sh
docker build --tag whenly .
docker run --detach --name whenly --restart unless-stopped \
  --read-only --cap-drop ALL --security-opt no-new-privileges \
  --pids-limit 100 --memory 256m \
  --env WHENLY_PASSWORD='<PASSWORD>' \
  --volume whenly-data:/data \
  --publish 127.0.0.1:3000:3000 \
  whenly
```

Whenly runs with as few rights as it needs: apart from its volume, it can't write anywhere.

Everything Whenly stores is in the `whenly-data` volume, so it survives restarts and updates. To update, build the image again, remove the old container with `docker rm --force whenly`, then start a new one. Never run two containers on the same volume.

Put a reverse proxy with HTTPS in front of it and pass on the original `Host` header. Browsers only keep you signed in over HTTPS or on `localhost`.

`GET /health` answers `200` when Whenly is running and can reach its database, and `503` when it can't.

## Deploy every merge

After the checks pass on `main`, the workflow asks [Dokploy](https://dokploy.com) to build and restart Whenly, and waits for the result. Pull requests never deploy. It reaches Dokploy over [Tailscale](https://tailscale.com), so Dokploy needs no public address. Set it up once:

1. In Dokploy, create a **Compose** service from this repository's `main` branch, with `./deploy/compose.yml` as the compose path.
2. Turn off **Auto Deploy**. Otherwise Dokploy can deploy before the checks have passed.
3. Set `WHENLY_PASSWORD` in the service's environment.
4. Add your domain with HTTPS, for the service `app` and port `3000`.
5. In Tailscale, let `tag:ci` reach Dokploy's port, and create an OAuth client that may create auth keys with that tag.
6. Add these as Actions secrets in the GitHub repository:

| Secret               | Meaning                                                    |
| -------------------- | ---------------------------------------------------------- |
| `DOKPLOY_URL`        | Dokploy's address in the tailnet, with its scheme and port |
| `DOKPLOY_API_KEY`    | An API key generated in your Dokploy profile               |
| `DOKPLOY_COMPOSE_ID` | The ID of the Compose service in Dokploy                   |
| `TS_OAUTH_CLIENT_ID` | The ID of the Tailscale OAuth client                       |
| `TS_OAUTH_SECRET`    | The secret of the Tailscale OAuth client                   |

Whenly's data is in the service's `data` volume and survives deployments. Compose stops the old container before it starts the new one, so expect a few seconds of downtime.

## Publish a release

Every merge to `main` goes live, whether it's released or not. A pull request named "chore(main): release …" collects what changed since the last release and works out the next version from the commit types. Merge it to publish the release on GitHub. The version is at the bottom of the sign-in page and "Your polls".

This needs one GitHub setting: under **Settings → Actions → General**, allow GitHub Actions to create and approve pull requests.

## Run it locally

You need Node.js 24 and [pnpm](https://pnpm.io).

```sh
pnpm install
```

Create a file named `.env`, which git ignores, with this line:

```sh
WHENLY_PASSWORD='<PASSWORD>'
```

Run `pnpm dev`, then open <http://localhost:3000>. Safari refuses to keep you signed in without HTTPS, so use another browser locally.

Before you commit, run the same checks as the pull requests:

```sh
pnpm typecheck
pnpm lint
pnpm test
pnpm test:browser
```

The last one votes in a real browser at phone size. Download that browser once with `pnpm exec playwright install --only-shell chromium`.

## Licence

[MIT](LICENSE). The typeface, Familjen Grotesk, is under the [SIL Open Font License](src/assets/familjen-grotesk-license.txt).
