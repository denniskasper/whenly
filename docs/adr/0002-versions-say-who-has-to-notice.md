# Versions say who has to notice, and main goes live before a Release

Whenly uses semantic versioning, which is defined for libraries with a public API. Whenly has none, so the parts say who has to notice a change. The last part moves when something wrong is now right. The middle part moves when the Organizer or a friend can do something new. The first part moves when someone has to act or relearn, such as a renamed setting, a manual step when updating, or something that's gone. Internal work, docs and base image updates move nothing.

The Organizer decides when to publish a Release. The live site doesn't wait for one: every merge to `main` is deployed once its checks pass. There is one site with few users, so a fix shouldn't need a second step to reach them.

## Considered Options

- **A Version for every merge**: several numbers on a busy day, none of them chosen by anyone.
- **Deploying only Releases**: the number would always say exactly what is live, but every fix would wait for a Release.

## Consequences

- The live site can be ahead of the Version it shows. The open release pull request lists what is live but not yet released.
- Commit types decide the Version, so a wrong `feat`, `fix` or `!` gives a wrong number. Commit subjects also become public release notes.
- Before 1.0.0, a change that would move the first part moves the middle one instead. 1.0.0 is released on purpose, once Whenly works on real phones and has been used for a real plan with friends.
- The Version is shown on the sign-in page and with "Your polls", so the Organizer can check what is running without signing in. Strangers who open the front page can read it too, which is accepted because it only names a public Release. Friends' pages don't show it, because they don't need it.
