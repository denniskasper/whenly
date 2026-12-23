import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { rmSync, truncateSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
// Only to prepare a database file that the current version of Whenly can't create itself.
// eslint-disable-next-line no-restricted-imports
import { DatabaseSync } from 'node:sqlite'
import { describe, it } from 'node:test'
import { Browser, startApp, temporaryDirectory } from './helpers.ts'

describe('database', () => {
  it('is created on start, along with its directory, and can be opened by the next start', async (t) => {
    const databasePath = join(temporaryDirectory(t), 'not', 'there', 'whenly.db')

    const first = startApp(t, { databasePath })
    assert.equal((await new Browser(first).get('/health')).status, 200)
    first.close()

    const second = startApp(t, { databasePath })
    assert.equal((await new Browser(second).get('/health')).status, 200)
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
