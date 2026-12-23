import { createHash } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { extname, join } from 'node:path'


const CONTENT_TYPES: Record<string, string> = {
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.txt': 'text/plain; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
  '.woff2': 'font/woff2',
}

const files = readFiles('assets')

// Part of every asset's address. It changes with any asset, so browsers can keep them forever.
const version = files
  .reduce((hash, { name, content }) => hash.update(name).update(content), createHash('sha256'))
  .digest('hex')
  .slice(0, 12)

const byPath = new Map(files.map((file) => [assetPath(file.name), file]))
const installFilesByPath = new Map(readFiles('install').map((file) => [installPath(file.name), file]))

function readFiles(directory: string) {
  const path = join(import.meta.dirname, directory)
  return readdirSync(path)
    .sort()
    .map((name) => ({
      name,
      content: new Uint8Array(readFileSync(join(path, name))),
      contentType: CONTENT_TYPES[extname(name)] ?? 'application/octet-stream',
    }))
}

export function assetPath(name: string): string {
  return `/assets/${version}/${name}`
}

export function findAsset(path: string) {
  return byPath.get(path)
}

/**
 * The address of a file that phones use to install Whenly. It never changes, because Android
 * rebuilds the installed app whenever an address in its manifest does.
 */
export function installPath(name: string): string {
  return `/install/${name}`
}

export function findInstallFile(path: string) {
  return installFilesByPath.get(path)
}
