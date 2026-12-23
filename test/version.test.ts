import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, it } from 'node:test'
import { Browser, startPoll, textOf } from './helpers.ts'

const { version } = JSON.parse(readFileSync(join(import.meta.dirname, '../package.json'), 'utf8')) as { version: string }

describe('the version', () => {
  it('is shown to the Organizer with "Your polls"', async (t) => {
    const { organizer } = await startPoll(t)

    assert.match(version, /^\d+\.\d+\.\d+$/)
    assert.ok((await textOf(organizer.get('/'))).includes(`Whenly ${version}<`))
  })

  it('is not shown to anyone else', async (t) => {
    const { app, path } = await startPoll(t)
    const friend = new Browser(app)

    for (const page of ['/', path, '/nothing-here', '/health']) {
      assert.ok(!(await textOf(friend.get(page))).includes(version), page)
    }
  })
})
