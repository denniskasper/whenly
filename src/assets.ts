import { createHash } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { extname, join } from 'node:path'

const DIRECTORY = join(import.meta.dirname, 'assets')

const CONTENT_TYPES: Record<string, string> = {
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.txt': 'text/plain; charset=utf-8',
  '.woff2': 'font/woff2',
}

const files = readdirSync(DIRECTORY)
  .sort()
  .map((name) => ({ name, content: readFileSync(join(DIRECTORY, name)) }))

// Part of every asset's address. It changes with any asset, so browsers can keep them forever.
const version = files
  .reduce((hash, { name, content }) => hash.update(name).update(content), createHash('sha256'))
  .digest('hex')
  .slice(0, 12)

const byPath = new Map(
  files.map(({ name, content }) => [
    assetPath(name),
    { content: new Uint8Array(content), contentType: CONTENT_TYPES[extname(name)] ?? 'application/octet-stream' },
  ]),
)

export function assetPath(name: string): string {
  return `/assets/${version}/${name}`
}

export function findAsset(path: string) {
  return byPath.get(path)
}
