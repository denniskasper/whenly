import { existsSync, mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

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

  // One transaction, so a failed upgrade leaves the database as it was.
  database.exec('BEGIN IMMEDIATE')
  for (const migration of MIGRATIONS.slice(version)) database.exec(migration)
  database.exec(`PRAGMA user_version = ${MIGRATIONS.length}`)
  database.exec('COMMIT')
}

function schemaVersion(database: DatabaseSync): number {
  return Number(database.prepare('PRAGMA user_version').get()?.['user_version'])
}
