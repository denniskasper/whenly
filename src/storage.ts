import { existsSync, mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import type { Option, Poll, PollDraft, PollSummary } from './polls.ts'
import { nameKey, type Vote, type VoteDraft } from './votes.ts'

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
  // The key is what makes a name unique. A Vote without a row for an Option hasn't answered it.
  `CREATE TABLE vote (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    poll_id TEXT NOT NULL REFERENCES poll (id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    name_key TEXT NOT NULL,
    secret_hash TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    UNIQUE (poll_id, name_key),
    UNIQUE (poll_id, secret_hash)
  ) STRICT;
  CREATE TABLE answer (
    vote_id INTEGER NOT NULL REFERENCES vote (id) ON DELETE CASCADE,
    option_id INTEGER NOT NULL REFERENCES option (id) ON DELETE CASCADE,
    answer TEXT NOT NULL CHECK (answer IN ('yes', 'no')),
    PRIMARY KEY (vote_id, option_id)
  ) STRICT, WITHOUT ROWID;
  CREATE INDEX answer_by_option ON answer (option_id)`,
  // Empty until the Participant changes the Vote.
  `ALTER TABLE vote ADD COLUMN changed_at INTEGER`,
  // Set exactly while the Poll is closed.
  `ALTER TABLE poll ADD COLUMN final_option_id INTEGER REFERENCES option (id)`,
  // Goes up whenever the day, Start Time or Note changes.
  `ALTER TABLE option ADD COLUMN revision INTEGER NOT NULL DEFAULT 0`,
  // Empty once the Organizer has seen the Vote, which includes every Vote from before this was recorded.
  `ALTER TABLE vote ADD COLUMN unseen TEXT CHECK (unseen IN ('new', 'changed'))`,
  // Both are empty when a Poll has no Place.
  `ALTER TABLE poll ADD COLUMN place_name TEXT NOT NULL DEFAULT '';
  ALTER TABLE poll ADD COLUMN place_link TEXT NOT NULL DEFAULT ''`,
  // Empty when an Option has no Start Time.
  `ALTER TABLE option ADD COLUMN start_time TEXT NOT NULL DEFAULT ''`,
]

/** Opens the database, creating or upgrading it first. */
export function openStorage(path: string) {
  mkdirSync(dirname(path), { recursive: true })
  const database = new DatabaseSync(path)
  try {
    // Otherwise deleted names stay readable in the file until something else overwrites them.
    database.exec('PRAGMA secure_delete = ON')
    upgrade(database)
  } catch (error) {
    database.close()
    throw error
  }

  return {
    addPoll: ({ id, title, description, place, options }: PollDraft & { id: string }, createdAt: number): void => {
      inTransaction(database, () => {
        database
          .prepare('INSERT INTO poll (id, title, description, place_name, place_link, created_at) VALUES (?, ?, ?, ?, ?, ?)')
          .run(id, title, description, place.name, place.link, createdAt)
        for (const option of options) addOption(database, id, option)
      })
    },

    /** Replaces the title, description, Place and Options. An Option that is left out is deleted with its Answers. */
    changePoll: (pollId: string, { title, description, place, options }: PollDraft): void => {
      inTransaction(database, () => {
        database
          .prepare('UPDATE poll SET title = ?, description = ?, place_name = ?, place_link = ? WHERE id = ?')
          .run(title, description, place.name, place.link, pollId)
        const kept = new Set(options.map(({ id }) => id))
        const deleteOption = database.prepare('DELETE FROM option WHERE id = ?')
        for (const { id } of database.prepare('SELECT id FROM option WHERE poll_id = ?').all(pollId)) {
          if (!kept.has(Number(id))) deleteOption.run(Number(id))
        }
        const changeOption = database.prepare(
          `UPDATE option SET day = :day, start_time = :startTime, note = :note, revision = revision + 1
          WHERE id = :id AND poll_id = :pollId AND (day <> :day OR start_time <> :startTime OR note <> :note)`,
        )
        for (const { id, day, startTime, note } of options) {
          if (id === undefined) addOption(database, pollId, { day, startTime, note })
          else changeOption.run({ id, day, startTime, note, pollId })
        }
      })
    },

    findPoll: (id: string): Poll | undefined => {
      const poll = database.prepare('SELECT title, description, place_name, place_link, final_option_id FROM poll WHERE id = ?').get(id)
      if (!poll) return undefined
      const options = database
        .prepare('SELECT id, day, start_time, note, revision FROM option WHERE poll_id = ? ORDER BY day, start_time, id')
        .all(id)
        .map(({ id, day, start_time, note, revision }) => ({
          id: Number(id),
          day: String(day),
          startTime: String(start_time),
          note: String(note),
          revision: Number(revision),
        }))
      return {
        id,
        title: String(poll['title']),
        description: String(poll['description']),
        place: { name: String(poll['place_name']), link: String(poll['place_link']) },
        options,
        finalOption: options.find(({ id }) => id === poll['final_option_id']),
        votes: findVotes(database, id),
      }
    },

    closePoll: (id: string, finalOptionId: number): void => {
      database.prepare('UPDATE poll SET final_option_id = ? WHERE id = ?').run(finalOptionId, id)
    },

    reopenPoll: (id: string): void => {
      database.prepare('UPDATE poll SET final_option_id = NULL WHERE id = ?').run(id)
    },

    addVote: (pollId: string, { name, answers }: VoteDraft, secretHash: string, createdAt: number, { isSeen }: { isSeen: boolean }): void => {
      inTransaction(database, () => {
        const { lastInsertRowid } = database
          .prepare('INSERT INTO vote (poll_id, name, name_key, secret_hash, created_at, unseen) VALUES (?, ?, ?, ?, ?, ?)')
          .run(pollId, name, nameKey(name), secretHash, createdAt, isSeen ? null : 'new')
        addAnswers(database, lastInsertRowid, answers)
      })
    },

    /** Replaces the name and Answers of an existing Vote. */
    changeVote: (voteId: number, { name, answers }: VoteDraft, changedAt: number, { isSeen }: { isSeen: boolean }): void => {
      inTransaction(database, () => {
        // One that was cast and then changed before the Organizer looked is still new.
        database
          .prepare(
            `UPDATE vote SET name = :name, name_key = :nameKey, changed_at = :changedAt,
              unseen = CASE WHEN :isSeen THEN NULL ELSE coalesce(unseen, 'changed') END
            WHERE id = :voteId`,
          )
          .run({ name, nameKey: nameKey(name), changedAt, isSeen: Number(isSeen), voteId })
        database.prepare('DELETE FROM answer WHERE vote_id = ?').run(voteId)
        addAnswers(database, voteId, answers)
      })
    },

    /** Marks all Votes that the Poll has now as seen by the Organizer. */
    markVotesSeen: (pollId: string): void => {
      database.prepare('UPDATE vote SET unseen = NULL WHERE poll_id = ? AND unseen IS NOT NULL').run(pollId)
    },

    /** Its Options, Votes and Answers go with it. */
    deletePoll: (id: string): void => {
      database.prepare('DELETE FROM poll WHERE id = ?').run(id)
    },

    /** Its Answers go with it. */
    deleteVote: (id: number): void => {
      database.prepare('DELETE FROM vote WHERE id = ?').run(id)
    },

    /** Newest first. */
    listPolls: (): PollSummary[] =>
      database
        .prepare(
          `SELECT poll.id, title, day, start_time, note,
            (SELECT count(*) FROM option WHERE poll_id = poll.id) AS options,
            (SELECT count(*) FROM vote WHERE poll_id = poll.id) AS votes,
            (SELECT count(*) FROM vote WHERE poll_id = poll.id AND unseen = 'new') AS new_votes,
            (SELECT count(*) FROM vote WHERE poll_id = poll.id AND unseen = 'changed') AS changed_votes
          FROM poll LEFT JOIN option ON option.id = final_option_id
          ORDER BY created_at DESC, poll.rowid DESC`,
        )
        .all()
        .map(({ id, title, day, start_time, note, options, votes, new_votes, changed_votes }) => ({
          id: String(id),
          title: String(title),
          optionCount: Number(options),
          voteCount: Number(votes),
          newVoteCount: Number(new_votes),
          changedVoteCount: Number(changed_votes),
          finalOption: day === null ? undefined : { day: String(day), startTime: String(start_time), note: String(note) },
        })),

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

function addOption(database: DatabaseSync, pollId: string, { day, startTime, note }: Option): void {
  database.prepare('INSERT INTO option (poll_id, day, start_time, note) VALUES (?, ?, ?, ?)').run(pollId, day, startTime, note)
}

function addAnswers(database: DatabaseSync, voteId: number | bigint, answers: VoteDraft['answers']): void {
  const addAnswer = database.prepare('INSERT INTO answer (vote_id, option_id, answer) VALUES (?, ?, ?)')
  for (const [optionId, answer] of answers) addAnswer.run(voteId, optionId, answer)
}

/** In the order in which they were cast. */
function findVotes(database: DatabaseSync, pollId: string): Vote[] {
  const votes = new Map(
    database
      .prepare('SELECT id, name, secret_hash, unseen FROM vote WHERE poll_id = ? ORDER BY id')
      .all(pollId)
      .map(({ id, name, secret_hash, unseen }): [unknown, Vote] => [
        id,
        {
          id: Number(id),
          name: String(name),
          secretHash: String(secret_hash),
          unseen: unseen === 'new' || unseen === 'changed' ? unseen : undefined,
          answers: new Map(),
        },
      ]),
  )
  const answers = database
    .prepare('SELECT vote_id, option_id, answer FROM answer JOIN vote ON vote.id = vote_id WHERE poll_id = ?')
    .all(pollId)
  for (const { vote_id, option_id, answer } of answers) {
    votes.get(vote_id)?.answers.set(Number(option_id), answer === 'yes' ? 'yes' : 'no')
  }
  return [...votes.values()]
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
