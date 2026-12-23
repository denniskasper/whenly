# Whenly

A small, self-hosted way to find a date with friends. Create a poll with a few days, share the link, and everyone says which ones work. Friends need no account or password.

Whenly is in early development: you can create polls, share their links, vote and change your vote, but not close a poll yet. The [first version](https://github.com/denniskasper/whenly/issues/1) is planned in the issues.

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
  --env WHENLY_PASSWORD='<PASSWORD>' \
  --volume whenly-data:/data \
  --publish 127.0.0.1:3000:3000 \
  whenly
```

Everything Whenly stores is in the `whenly-data` volume, so it survives restarts and updates. To update, build the image again, remove the old container with `docker rm --force whenly`, then start a new one. Never run two containers on the same volume.

Put a reverse proxy with HTTPS in front of it and pass on the original `Host` header. Browsers only keep you signed in over HTTPS or on `localhost`.

`GET /health` answers `200` when Whenly is running and can reach its database, and `503` when it can't.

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
```

## Licence

[MIT](LICENSE). The typeface, Familjen Grotesk, is under the [SIL Open Font License](src/assets/familjen-grotesk-license.txt).
