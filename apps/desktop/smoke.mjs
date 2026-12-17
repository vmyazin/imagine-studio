// Run from the workspace after desktop:build. A copy outside the checkout cannot
// accidentally satisfy missing dependencies from the developer's node_modules.
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { setTimeout as delay } from 'node:timers/promises'

const dir = mkdtempSync(join(tmpdir(), 'imagine-smoke-'))
const bundle = join(dir, 'Imagine Studio.app')
const runtime = join(bundle, 'Contents/Resources/runtime')
const node = join(bundle, 'Contents/MacOS/node')
const env = { PATH: '/usr/bin:/bin', HOME: dir, MOCK_IMAGE_GEN: '1' }

async function check(previous) {
  const child = spawn(node, ['server.mjs', join(dir, 'library')], {
    cwd: runtime, env, stdio: ['pipe', 'pipe', 'inherit'],
  })
  const exited = once(child, 'exit')
  const timeout = setTimeout(() => child.kill('SIGKILL'), 30000)
  try {
    const lines = createInterface({ input: child.stdout })
    const ready = await lines[Symbol.asyncIterator]().next()
    assert.ok(!ready.done, 'Sidecar failed to start')
    const [port, token] = ready.value.split(' ')
    const url = 'http://127.0.0.1:' + port
    const headers = { 'User-Agent': 'ImagineStudio/' + token }
    const get = path => fetch(url + path, { headers })
    assert.equal((await fetch(url + '/api/settings')).status, 403)
    assert.equal((await fetch(url + '/', { headers: { ...headers, Origin: 'https://example.org' } })).status, 403)
    assert.match(await (await get('/')).text(), /Imagine Studio/)
    if (previous) {
      assert.equal((await get(previous)).status, 200)
      return
    }
    const response = await fetch(url + '/api/generations', {
      method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt: 'Desktop smoke test', batchSize: 1 }),
    })
    assert.equal(response.status, 202)
    const { id, backend } = await response.json()
    assert.equal(backend, 'mock')
    let generation
    do {
      await delay(100)
      generation = await (await get('/api/generations/' + id)).json()
    } while (generation.status === 'running')
    assert.equal(generation.status, 'done')
    const file = generation.images[0].file
    assert.equal((await fetch(url + file)).status, 403)
    assert.equal((await get(file)).headers.get('content-type'), 'image/png')
    return file
  } finally {
    child.stdin.end()
    const [code] = await exited
    clearTimeout(timeout)
    assert.equal(code, 0, 'Sidecar did not exit cleanly')
  }
}

try {
  execFileSync('ditto', ['src-tauri/target/release/bundle/macos/Imagine Studio.app', bundle])
  execFileSync('codesign', ['--verify', '--deep', '--strict', bundle])
  const file = await check()
  await check(file)
  console.log('Verified app signature, local access, mock generation, restart and shutdown.')
} finally {
  rmSync(dir, { recursive: true, force: true })
}
