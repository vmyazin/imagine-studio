import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, expect, it, vi } from 'vitest'
import { createApp } from './app.ts'
import { openRepository } from './db.ts'

let url: string

beforeEach(async () => {
  vi.stubEnv('MOCK_IMAGE_GEN', '0')
  vi.stubEnv('OPENAI_API_KEY', undefined)
  const dir = mkdtempSync(join(tmpdir(), 'imagine-api-'))
  const app = createApp(openRepository(dir), async () => ({ loggedIn: false, method: null }))
  const server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('Missing server address')
  url = 'http://127.0.0.1:' + address.port + '/api'
  return () => {
    server.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

function put(body: unknown) {
  return fetch(url + '/settings', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
}

async function get(path: string) {
  return (await fetch(url + path)).json()
}

it('merges valid settings and rejects unknown or invalid fields without mutating state', async () => {
  expect(await get('/settings')).toEqual({ backend: 'codex', theme: 'light' })
  expect((await put({ theme: 'dark', codexModel: 'example' })).status).toBe(200)
  expect((await put({ theme: 'invalid', backend: 'mock' })).status).toBe(400)
  expect((await put({ openaiApiKeyHint: 'ignored' })).status).toBe(400)
  expect(await get('/settings')).toEqual({ backend: 'codex', theme: 'dark', codexModel: 'example' })
})

it('masks local and environment values and allows clearing the stored value', async () => {
  const response = await put({ openaiApiKey: 'dummy-input' })
  expect(await response.json()).toEqual({
    theme: 'light', backend: 'codex', openaiApiKeyHint: '••••nput',
  })
  vi.stubEnv('OPENAI_API_KEY', 'tiny')
  expect(await get('/settings')).toEqual({
    theme: 'light', backend: 'codex', openaiApiKeyHint: '••••',
  })
  vi.stubEnv('OPENAI_API_KEY', undefined)
  expect(await get('/settings')).toHaveProperty('openaiApiKeyHint', '••••nput')
  await put({ openaiApiKey: '' })
  expect(await get('/settings')).not.toHaveProperty('openaiApiKeyHint')
})

it('reports the effective backend without overwriting the saved selection', async () => {
  expect(await get('/status')).toEqual({
    backend: 'codex', mock: false, codex: { loggedIn: false, method: null },
  })
  await put({ backend: 'mock' })
  expect(await get('/status')).toMatchObject({ backend: 'mock', mock: true })
  await put({ backend: 'openai' })
  vi.stubEnv('MOCK_IMAGE_GEN', '1')
  expect(await get('/status')).toMatchObject({ backend: 'mock', mock: true })
  expect(await get('/settings')).toHaveProperty('backend', 'openai')
})
