import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { rmSync, truncateSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
// Only to prepare a database file that the current version of Whenly can't create itself.
// eslint-disable-next-line no-restricted-imports
import { DatabaseSync } from 'node:sqlite'
import { describe, it } from 'node:test'
import { bands, Browser, resultsOn, startApp, temporaryDirectory, textOf } from './helpers.ts'

/** A database as Whenly left it before it recorded which Votes are unseen. */
const BEFORE_UNSEEN_VOTES = `
  CREATE TABLE poll (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    description TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    final_option_id INTEGER REFERENCES option (id)
  ) STRICT;
  CREATE TABLE option (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    poll_id TEXT NOT NULL REFERENCES poll (id) ON DELETE CASCADE,
    day TEXT NOT NULL,
    note TEXT NOT NULL,
    revision INTEGER NOT NULL DEFAULT 0
  ) STRICT;
  CREATE INDEX option_by_poll ON option (poll_id, day);
  CREATE TABLE vote (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    poll_id TEXT NOT NULL REFERENCES poll (id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    name_key TEXT NOT NULL,
    secret_hash TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    changed_at INTEGER,
    UNIQUE (poll_id, name_key),
    UNIQUE (poll_id, secret_hash)
  ) STRICT;
  CREATE TABLE answer (
    vote_id INTEGER NOT NULL REFERENCES vote (id) ON DELETE CASCADE,
    option_id INTEGER NOT NULL REFERENCES option (id) ON DELETE CASCADE,
    answer TEXT NOT NULL CHECK (answer IN ('yes', 'no')),
    PRIMARY KEY (vote_id, option_id)
  ) STRICT, WITHOUT ROWID;
  CREATE INDEX answer_by_option ON answer (option_id);
  INSERT INTO poll VALUES ('old', 'Winter walk', '', 1, NULL);
  INSERT INTO option VALUES (1, 'old', '2026-03-14', 'brunch', 0), (2, 'old', '2026-03-15', '', 0);
  INSERT INTO vote VALUES (1, 'old', 'Kim', 'kim', 'a', 2, NULL), (2, 'old', 'Ben', 'ben', 'b', 3, 4);
  INSERT INTO answer VALUES (1, 1, 'yes'), (1, 2, 'no'), (2, 1, 'yes'), (2, 2, 'yes');
  PRAGMA user_version = 6;
`

describe('database', () => {
  it('is created on start, along with its directory, and can be opened by the next start', async (t) => {
    const databasePath = join(temporaryDirectory(t), 'not', 'there', 'whenly.db')

    const first = startApp(t, { databasePath })
    assert.equal((await new Browser(first).get('/health')).status, 200)
    first.close()

    const second = startApp(t, { databasePath })
    assert.equal((await new Browser(second).get('/health')).status, 200)
  })

  it('keeps its Polls and Votes when it is upgraded, with every Vote seen', async (t) => {
    const databasePath = join(temporaryDirectory(t), 'whenly.db')
    const database = new DatabaseSync(databasePath)
    database.exec(BEFORE_UNSEEN_VOTES)
    database.close()

    const organizer = new Browser(startApp(t, { databasePath }))
    await organizer.signIn()
    const list = await textOf(organizer.get('/'))
    assert.match(list, /Winter walk/)
    assert.match(list, /<p>2 votes, 2 options</)

    const page = await textOf(organizer.get('/polls/old'))
    assert.deepEqual(bands(page), ['Sat 14 March', 'brunch', 'Sun 15 March'])
    assert.deepEqual(resultsOn(page).map(({ yes, no }) => [yes, no]), [['2 yes: Kim, Ben', '0 no'], ['1 yes: Ben', '1 no: Kim']])
    assert.doesNotMatch(page, /Since you last looked|class="place"/)
  })

  it('stops the start when it belongs to a newer Whenly', (t) => {
    const databasePath = join(temporaryDirectory(t), 'whenly.db')
    const database = new DatabaseSync(databasePath)
    database.exec('PRAGMA user_version = 1000')
    database.close()

    assert.throws(() => startApp(t, { databasePath }), /newer version of Whenly/)
  })

  it('stops the start when the file is not a database', (t) => {
    const databasePath = join(temporaryDirectory(t), 'whenly.db')
    writeFileSync(databasePath, 'certainly not a database '.repeat(100))

    assert.throws(() => startApp(t, { databasePath }), /not a database/)
  })
})

describe('health check', () => {
  const losses: [string, (databasePath: string) => void][] = [
    ['deleted', (databasePath) => rmSync(databasePath)],
    ['emptied', (databasePath) => truncateSync(databasePath)],
  ]
  for (const [loss, lose] of losses) {
    it(`fails when the database was ${loss} while running`, async (t) => {
      const databasePath = join(temporaryDirectory(t), 'whenly.db')
      const browser = new Browser(startApp(t, { databasePath }))
      assert.equal((await browser.get('/health')).status, 200)

      lose(databasePath)

      assert.equal((await browser.get('/health')).status, 503)
    })
  }

  it('fails when the database cannot be reached', async (t) => {
    const app = startApp(t)
    app.close()

    assert.equal((await new Browser(app).get('/health')).status, 503)
  })
})

describe('starting Whenly', () => {
  for (const [name, password] of [['no', undefined], ['a blank', '  ']] as const) {
    it(`fails with a clear message with ${name} password`, (t) => {
      const { status, stderr } = spawnSync(process.execPath, [join(import.meta.dirname, '../src/main.ts')], {
        env: { WHENLY_PASSWORD: password, DATABASE_PATH: join(temporaryDirectory(t), 'whenly.db'), PORT: '0' },
        encoding: 'utf8',
        timeout: 10_000,
      })

      assert.equal(status, 1)
      assert.match(stderr, /WHENLY_PASSWORD/)
    })
  }
})
