// Private entry point for the bundled Node sidecar. Never load the checkout's .env files.
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { config } from 'dotenv'
import { createApp } from './app.ts'
import { openRepository } from './db.ts'

const directory = process.argv[2]
if (!directory) throw new Error('Missing desktop library path')
config({ path: join(directory, '.env.local'), quiet: true })
// Finder does not inherit the login shell PATH. Include the bundled Node for npm CLI shims.
process.env.PATH = [
  dirname(process.execPath), process.env.PATH, join(homedir(), '.local/bin'),
  '/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/bin',
].filter(Boolean).join(':')

const shutdown = new AbortController()
const app = createApp(openRepository(directory), undefined, {
  dist: join(import.meta.dirname, 'dist'),
  shutdown: shutdown.signal,
})
// A private WebKit user agent covers EventSource, images and downloads as well as fetch.
// The native window only loads this origin and opens external links in the system browser.
const token = randomBytes(32).toString('hex')
const server = createServer((req, res) => {
  const host = '127.0.0.1:' + req.socket.localPort
  if (req.headers.host !== host || req.headers['user-agent'] !== 'ImagineStudio/' + token ||
      (req.headers.origin && req.headers.origin !== 'http://' + host)) {
    res.writeHead(403).end()
    return
  }
  res.setHeader('Cache-Control', 'no-store')
  res.setHeader('Content-Security-Policy', [
    "default-src 'self'", "script-src 'self' 'unsafe-inline'", "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:", "object-src 'none'", "frame-ancestors 'none'", "base-uri 'none'",
    "form-action 'none'",
  ].join('; '))
  app(req, res)
})

function stop() {
  server.close()
  server.closeAllConnections()
  shutdown.abort()
  process.exit(0)
}
// The pipe is also closed if the shell is killed or crashes.
process.stdin.once('end', stop).resume()
process.once('SIGTERM', stop)

// Prefer a stable origin for WebKit localStorage, falling back if the port is busy.
async function listen(port: number) {
  server.listen(port, '127.0.0.1')
  await once(server, 'listening')
}
try {
  await listen(48787)
} catch (err) {
  if ((err as NodeJS.ErrnoException).code !== 'EADDRINUSE') throw err
  await listen(0)
}
const address = server.address()
if (!address || typeof address === 'string') throw new Error('Missing server address')
// stdout is a private pipe to the parent, never a log.
process.stdout.write(address.port + ' ' + token + '\n')
