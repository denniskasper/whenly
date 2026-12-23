import { existsSync, mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import type { Poll, PollSummary } from './polls.ts'

/**
 * Each entry upgrades the schema by one version. Entries that have been released never change,
 * because existing databases have already run them: add a new one instead.
 */
const MIGRATIONS = [
  `CREATE TABLE poll (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    description TEXT NOT NULL,
    created_at INTEGER NOT NULL
  ) STRICT`,
  // Ids are never reused, so they also tell the order in which Options were added.
  `CREATE TABLE option (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    poll_id TEXT NOT NULL REFERENCES poll (id) ON DELETE CASCADE,
    day TEXT NOT NULL,
    note TEXT NOT NULL
  ) STRICT;
  CREATE INDEX option_by_poll ON option (poll_id, day)`,
]

/** Opens the database, creating or upgrading it first. */
export function openStorage(path: string) {
  mkdirSync(dirname(path), { recursive: true })
  const database = new DatabaseSync(path)
  try {
    upgrade(database)
  } catch (error) {
    database.close()
    throw error
  }

  return {
    addPoll: ({ id, title, description, options }: Poll, createdAt: number): void => {
      inTransaction(database, () => {
        database
          .prepare('INSERT INTO poll (id, title, description, created_at) VALUES (?, ?, ?, ?)')
          .run(id, title, description, createdAt)
        const addOption = database.prepare('INSERT INTO option (poll_id, day, note) VALUES (?, ?, ?)')
        for (const { day, note } of options) addOption.run(id, day, note)
      })
    },

    findPoll: (id: string): Poll | undefined => {
      const poll = database.prepare('SELECT title, description FROM poll WHERE id = ?').get(id)
      if (!poll) return undefined
      const options = database.prepare('SELECT day, note FROM option WHERE poll_id = ? ORDER BY day, id').all(id)
      return {
        id,
        title: String(poll['title']),
        description: String(poll['description']),
        options: options.map(({ day, note }) => ({ day: String(day), note: String(note) })),
      }
    },

    /** Newest first. */
    listPolls: (): PollSummary[] =>
      database
        .prepare(
          `SELECT id, title, (SELECT count(*) FROM option WHERE poll_id = poll.id) AS options
          FROM poll ORDER BY created_at DESC, rowid DESC`,
        )
        .all()
        .map(({ id, title, options }) => ({ id: String(id), title: String(title), optionCount: Number(options) })),

    isReachable: (): boolean => {
      try {
        // A deleted file stays readable through the open connection, and an emptied one has version 0.
        return existsSync(path) && schemaVersion(database) === MIGRATIONS.length
      } catch {
        return false
      }
    },

    close: (): void => {
      if (database.isOpen) database.close()
    },
  }
}

function upgrade(database: DatabaseSync): void {
  const version = schemaVersion(database)
  if (version > MIGRATIONS.length) throw new Error('The database was created by a newer version of Whenly.')

  inTransaction(database, () => {
    for (const migration of MIGRATIONS.slice(version)) database.exec(migration)
    database.exec(`PRAGMA user_version = ${MIGRATIONS.length}`)
  })
}

/** Applies all changes or, when one fails, none. */
function inTransaction(database: DatabaseSync, change: () => void): void {
  database.exec('BEGIN IMMEDIATE')
  try {
    change()
    database.exec('COMMIT')
  } catch (error) {
    if (database.isTransaction) database.exec('ROLLBACK')
    throw error
  }
}

function schemaVersion(database: DatabaseSync): number {
  return Number(database.prepare('PRAGMA user_version').get()?.['user_version'])
}
