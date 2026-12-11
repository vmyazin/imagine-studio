import type { Generation, ReferenceImage, StylePreset } from '../src/shared/types.ts'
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
    theme: 'light',
    backend: 'codex',
    openaiApiKeyHint: '••••nput',
  })
  vi.stubEnv('OPENAI_API_KEY', 'tiny')
  expect(await get('/settings')).toEqual({
    theme: 'light',
    backend: 'codex',
    openaiApiKeyHint: '••••',
  })
  vi.stubEnv('OPENAI_API_KEY', undefined)
  expect(await get('/settings')).toHaveProperty('openaiApiKeyHint', '••••nput')
  await put({ openaiApiKey: '' })
  expect(await get('/settings')).not.toHaveProperty('openaiApiKeyHint')
})

it('reports the effective backend without overwriting the saved selection', async () => {
  expect(await get('/status')).toEqual({
    backend: 'codex',
    mock: false,
    codex: { loggedIn: false, method: null },
  })
  await put({ backend: 'mock' })
  expect(await get('/status')).toMatchObject({ backend: 'mock', mock: true })
  await put({ backend: 'openai' })
  vi.stubEnv('MOCK_IMAGE_GEN', '1')
  expect(await get('/status')).toMatchObject({ backend: 'mock', mock: true })
  expect(await get('/settings')).toHaveProperty('backend', 'openai')
})

function send(path: string, data: unknown, method = 'POST') {
  return fetch(url + path, {
    method,
    body: JSON.stringify(data),
    headers: { 'Content-Type': 'application/json' },
  })
}

it('uploads references and supports preset editing and a single default', async () => {
  const { PNG } = await import('pngjs')
  const form = new FormData()
  form.set('file', new Blob([Uint8Array.from(PNG.sync.write(new PNG({ width: 4, height: 4 })))]), 'image.png')
  form.set('kind', 'style')
  const ref = (await (
    await fetch(url + '/references', { method: 'POST', body: form })
  ).json()) as ReferenceImage
  expect(ref.kind).toBe('style')
  const original = await fetch(url + '/references/' + ref.id)
  expect(original.headers.get('content-type')).toBe('image/png')
  const preset = (await (
    await send('/presets', { name: 'One', styleReferenceIds: [ref.id], isDefault: true })
  ).json()) as StylePreset
  await send('/presets', { name: 'Two', isDefault: true })
  expect(await get('/presets/' + preset.id)).toMatchObject({ isDefault: false })
  const edit = await send('/presets/' + preset.id, { isDefault: true, negative: 'text' }, 'PUT')
  expect(await edit.json()).toMatchObject({
    name: 'One',
    isDefault: true,
    negative: 'text',
    styleReferenceIds: [ref.id],
  })
  expect(await get('/presets')).toMatchObject([{ isDefault: true }, { isDefault: false }])
  expect((await fetch(url + '/presets/' + preset.id, { method: 'DELETE' })).status).toBe(204)
  expect(await get('/presets')).toHaveLength(1)
})

it('rejects invalid parameters, limits cross-site requests and keeps private storage off HTTP', async () => {
  vi.stubEnv('MOCK_IMAGE_GEN', '1')
  for (const body of [
    { prompt: ' ' },
    { prompt: 'Test', batchSize: 3 },
    { prompt: 'Test', stylePresetId: 'unknown' },
  ]) {
    expect((await send('/generations', body)).status).toBe(400)
  }
  expect((await fetch(url + '/settings', { headers: { Origin: 'https://example.com' } })).status).toBe(403)
  expect((await fetch(url + '/../data/db.json')).status).toBe(404)
})

it('returns immediately, streams progress, serves output, marks favorites and cancels a rerun', async () => {
  vi.stubEnv('MOCK_IMAGE_GEN', '1')
  const stream = await fetch(url + '/events', { signal: AbortSignal.timeout(8000) })
  const reader = stream.body!.getReader()
  try {
    const response = await send('/generations', { prompt: 'abstract', batchSize: 1 })
    expect(response.status).toBe(202)
    const generation = (await response.json()) as Generation
    expect(generation).toMatchObject({ status: 'running', backend: 'mock' })
    let events = ''
    while (!events.includes('"status":"done"')) {
      const { done, value } = await reader.read()
      if (done) break
      events += new TextDecoder().decode(value)
    }
    expect(events).toContain('"status":"running"')
    expect(events).toContain('"status":"done"')
    const path = '/generations/' + generation.id
    const result = (await get(path)) as Generation
    const image = await fetch(new URL(result.images[0]!.file!, url))
    expect(image.headers.get('content-type')).toBe('image/png')
    expect((await send(path + '/images/0', { favorite: true }, 'PUT')).ok).toBe(true)
    expect(((await get(path)) as Generation).images[0]!.favorite).toBe(true)
    const child = (await (await send(path + '/rerun', {})).json()) as Generation
    expect(child).toMatchObject({ action: 'rerun', parentId: generation.id })
    expect((await fetch(url + '/generations/' + child.id, { method: 'DELETE' })).status).toBe(204)
    expect(await get('/generations')).toHaveLength(1)
  } finally {
    await reader.cancel()
  }
}, 10000)
