import { serve } from '@hono/node-server'
import { createApp } from './app.ts'

const {
  WHENLY_PASSWORD: password = '',
  DATABASE_PATH: databasePath = 'data/whenly.db',
  HOST: hostname = '127.0.0.1',
  PORT: port = '3000',
} = process.env

if (password.trim() === '') {
  console.error('Whenly needs a password to start. Set WHENLY_PASSWORD to the one the Organizer signs in with.')
  process.exit(1)
}

const app = createApp({ password, databasePath })
const server = serve({ fetch: app.fetch, hostname, port: Number(port) }, (address) => {
  console.log(`Whenly is running on http://${hostname}:${address.port}`)
})

function stop() {
  server.close(() => app.close())
}
process.once('SIGTERM', stop)
process.once('SIGINT', stop)
