import { readFileSync } from 'node:fs'
import { join } from 'node:path'

/** The latest Release this Whenly is based on. Publishing a Release changes it in package.json. */
export const { version } = JSON.parse(readFileSync(join(import.meta.dirname, '../package.json'), 'utf8')) as { version: string }
