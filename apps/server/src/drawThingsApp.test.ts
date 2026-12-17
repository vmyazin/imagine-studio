import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PNG } from 'pngjs'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createApp } from './app.ts'
import { openRepository } from './db.ts'
import type { Generation } from '@imagine-studio/shared/types'

let api: string
let drawThings: http.Server
let drawThingsUrl: string
let requests: { path?: string; body: Record<string, unknown> }[]
let active: number
let peak: number
let delayMs: number
let closers: (() => void)[]

const png = (width: number, height: number) =>
  PNG.sync.write(new PNG({ width, height }), { deflateLevel: 1 }).toString('base64')

beforeEach(async () => {
  vi.stubEnv('MOCK_IMAGE_GEN', '0')
  vi.stubEnv('OPENAI_API_KEY', undefined)
  vi.stubEnv('DRAW_THINGS_URL', undefined)
  vi.stubEnv('IMAGE_CONCURRENCY', undefined)
  vi.stubEnv('IMAGE_TIMEOUT_MS', '20000')
  requests = []
  active = peak = delayMs = 0
  drawThings = http.createServer((request, res) => {
    const chunks: Buffer[] = []
    request.on('data', (c: Buffer) => chunks.push(c))
    request.on('end', () => {
      res.setHeader('Content-Type', 'application/json')
      if (request.method === 'GET') return res.end(JSON.stringify({ model: 'flux_2_klein_4b_q8p.ckpt', steps: 4 }))
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')
      requests.push({ path: request.url, body })
      peak = Math.max(peak, ++active)
      setTimeout(() => {
        active--
        res.end(JSON.stringify({ images: [png(body.width, body.height)] }))
      }, delayMs)
    })
  })
  drawThings.listen(0, '127.0.0.1')
  await once(drawThings, 'listening')
  drawThingsUrl = 'http://127.0.0.1:' + (drawThings.address() as AddressInfo).port
  const dir = mkdtempSync(join(tmpdir(), 'imagine-draw-things-'))
  const app = createApp(openRepository(dir), async () => ({ loggedIn: false, method: null }))
  const server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  api = 'http://127.0.0.1:' + (server.address() as AddressInfo).port + '/api'
  closers = [() => server.close(), () => drawThings.close(), () => rmSync(dir, { recursive: true, force: true })]
})
afterEach(() => {
  drawThings.closeAllConnections()
  for (const close of closers) close()
})

const send = (path: string, body: unknown, method = 'POST') =>
  fetch(api + path, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
const get = async (path: string) => (await fetch(api + path)).json()
const put = (body: unknown) => send('/settings', body, 'PUT')
async function finished(id: string) {
  await vi.waitFor(async () => expect(((await get('/generations/' + id)) as Generation).status).not.toBe('running'), {
    timeout: 15000,
  })
  return (await get('/generations/' + id)) as Generation
}

it('selects Draw Things and validates and normalizes its URL', async () => {
  expect((await put({ backend: 'draw-things' })).status).toBe(200)
  expect(await get('/settings')).toEqual({ backend: 'draw-things', theme: 'light' })
  const saved = await put({ drawThingsUrl: ' http://localhost:7860/ ' })
  expect(await saved.json()).toMatchObject({ backend: 'draw-things', drawThingsUrl: 'http://localhost:7860' })
  for (const bad of ['ftp://localhost:7860', 'localhost:7860', 'javascript:alert(1)', 'http://u:p@localhost', 'nope', 7860]) {
    expect((await put({ drawThingsUrl: bad })).status).toBe(400)
  }
  expect(await get('/settings')).toMatchObject({ drawThingsUrl: 'http://localhost:7860' })
  expect((await put({ drawThingsUrl: '' })).status).toBe(200)
  expect(await get('/settings')).not.toHaveProperty('drawThingsUrl')
})

it('lets DRAW_THINGS_URL override the saved URL', async () => {
  await put({ drawThingsUrl: 'http://127.0.0.1:1' })
  vi.stubEnv('DRAW_THINGS_URL', drawThingsUrl + '/')
  expect(await get('/settings')).toMatchObject({ drawThingsUrl, drawThingsUrlFromEnv: true })
  await put({ backend: 'draw-things' })
  expect(await get('/status')).toMatchObject({ drawThings: { connected: true, url: drawThingsUrl } })
})

it('reports Draw Things only when it is selected or requested', async () => {
  await put({ drawThingsUrl })
  expect(await get('/status')).not.toHaveProperty('drawThings')
  expect(await get('/status?probe=draw-things')).toMatchObject({
    backend: 'codex',
    drawThings: { connected: true, url: drawThingsUrl, model: 'flux_2_klein_4b_q8p.ckpt' },
  })
  await put({ backend: 'draw-things' })
  expect(await get('/status')).toEqual({
    backend: 'draw-things',
    mock: false,
    codex: { loggedIn: false, method: null },
    drawThings: { connected: true, url: drawThingsUrl, model: 'flux_2_klein_4b_q8p.ckpt' },
  })
})

it('stays healthy and gives a hint when Draw Things is offline', async () => {
  await put({ backend: 'draw-things', drawThingsUrl })
  drawThings.closeAllConnections()
  await new Promise((accept) => drawThings.close(accept))
  const started = Date.now()
  const response = await fetch(api + '/status')
  expect(response.status).toBe(200)
  const status = (await response.json()) as { drawThings: { hint?: string } }
  expect(status).toMatchObject({
    backend: 'draw-things',
    codex: { loggedIn: false },
    drawThings: { connected: false, url: drawThingsUrl, error: 'Draw Things is not reachable.' },
  })
  expect(status.drawThings.hint).toContain('API Server')
  expect(status.drawThings).not.toHaveProperty('model')
  expect(Date.now() - started).toBeLessThan(3000)
})

it('survives an invalid DRAW_THINGS_URL in status', async () => {
  vi.stubEnv('DRAW_THINGS_URL', 'ftp://nope')
  await put({ backend: 'draw-things' })
  const response = await fetch(api + '/status')
  expect(response.status).toBe(200)
  expect(await response.json()).toMatchObject({ drawThings: { connected: false } })
})

it('runs a batch sequentially by default and uses img2img for Vary and Upscale', async () => {
  await put({ backend: 'draw-things', drawThingsUrl })
  delayMs = 40
  const response = await send('/generations', {
    prompt: 'A quiet lake',
    aspectRatio: '16:9',
    batchSize: 4,
    stylePresetId: undefined,
  })
  const created = (await response.json()) as Generation
  expect(created.backend).toBe('draw-things')
  const done = await finished(created.id)
  expect(done.status).toBe('done')
  expect(peak).toBe(1)
  expect(requests).toHaveLength(4)
  expect(requests.every((r) => r.path === '/sdapi/v1/txt2img')).toBe(true)
  expect(requests[0]!.body).toMatchObject({ prompt: 'A quiet lake', width: 1344, height: 768 })
  expect(new Set(requests.map((r) => r.body.seed)).size).toBe(4)
  expect(done.images.map((i) => [i.width, i.height])).toEqual(Array(4).fill([1344, 768]))
  expect(done.images[0]!.file).toMatch(/^\/images\/.+\/quiet-lake-\d{8}\.png$/)
  expect((await fetch(new URL(done.images[0]!.file!, api))).status).toBe(200)

  requests.length = 0
  const vary = (await (
    await send('/generations/' + done.id + '/images/1/actions', { action: 'vary-subtle', batchSize: 2 })
  ).json()) as Generation
  expect((await finished(vary.id)).status).toBe('done')
  expect(requests.map((r) => [r.path, r.body.denoising_strength])).toEqual([
    ['/sdapi/v1/img2img', 0.35],
    ['/sdapi/v1/img2img', 0.35],
  ])

  requests.length = 0
  const strong = (await (
    await send('/generations/' + done.id + '/images/0/actions', { action: 'vary-strong', batchSize: 1 })
  ).json()) as Generation
  await finished(strong.id)
  expect(requests[0]!.body).toMatchObject({ denoising_strength: 0.65, width: 1344, height: 768 })

  requests.length = 0
  const upscale = (await (
    await send('/generations/' + done.id + '/images/2/actions', { action: 'upscale-creative', batchSize: 1 })
  ).json()) as Generation
  const upscaled = await finished(upscale.id)
  expect(requests[0]).toMatchObject({ path: '/sdapi/v1/img2img', body: { denoising_strength: 0.48, width: 2048, height: 1152 } })
  expect(upscaled.images[0]).toMatchObject({ width: 2048, height: 1152 })

  requests.length = 0
  const rerun = (await (await send('/generations/' + done.id + '/rerun', { batchSize: 1 })).json()) as Generation
  await finished(rerun.id)
  expect(requests.map((r) => r.path)).toEqual(['/sdapi/v1/txt2img'])
}, 30000)

it('sends the preset avoid list as a negative prompt and drops chatty instructions', async () => {
  await put({ backend: 'draw-things', drawThingsUrl })
  const preset = (await (
    await send('/presets', { name: 'Clean', promptModifiers: 'film grain', negative: 'text, watermark' })
  ).json()) as { id: string }
  const created = (await (
    await send('/generations', { prompt: 'A fox', batchSize: 1, stylePresetId: preset.id })
  ).json()) as Generation
  await finished(created.id)
  expect(requests[0]!.body).toMatchObject({
    prompt: 'A fox, film grain',
    negative_prompt: 'text, watermark',
    width: 1024,
    height: 1024,
  })
})

it('honors an explicit IMAGE_CONCURRENCY', async () => {
  vi.stubEnv('IMAGE_CONCURRENCY', '2')
  await put({ backend: 'draw-things', drawThingsUrl })
  delayMs = 60
  const created = (await (await send('/generations', { prompt: 'A fox', batchSize: 4 })).json()) as Generation
  await finished(created.id)
  expect(peak).toBe(2)
})

it('fails each slot with an actionable message when Draw Things is closed', async () => {
  await put({ backend: 'draw-things', drawThingsUrl })
  drawThings.closeAllConnections()
  await new Promise((accept) => drawThings.close(accept))
  const created = (await (await send('/generations', { prompt: 'A fox', batchSize: 2 })).json()) as Generation
  const done = await finished(created.id)
  expect(done.status).toBe('error')
  expect(done.error).toMatch(/Could not reach Draw Things at http:\/\/127\.0\.0\.1:\d+\. .*API Server/)
  expect(done.images.map((i) => i.status)).toEqual(['error', 'error'])
})

it('cancels a running Draw Things batch', async () => {
  await put({ backend: 'draw-things', drawThingsUrl })
  delayMs = 10000
  const created = (await (await send('/generations', { prompt: 'A fox', batchSize: 2 })).json()) as Generation
  await vi.waitFor(() => expect(requests).toHaveLength(1))
  const cancelled = (await (await send('/generations/' + created.id + '/cancel', {})).json()) as Generation
  expect(cancelled.images.map((i) => i.error)).toEqual(['Cancelled.', 'Cancelled.'])
  expect(requests).toHaveLength(1)
})

it('filters the library by the Draw Things backend', async () => {
  await put({ backend: 'mock' })
  await finished(((await (await send('/generations', { prompt: 'Mock lake', batchSize: 1 })).json()) as Generation).id)
  await put({ backend: 'draw-things', drawThingsUrl })
  await finished(((await (await send('/generations', { prompt: 'Local fox', batchSize: 2 })).json()) as Generation).id)
  const all = (await get('/images')) as { backend: string }[]
  expect(all.map((i) => i.backend).sort()).toEqual(['draw-things', 'draw-things', 'mock'])
  const only = (await get('/images?backend=draw-things')) as { backend: string; prompt: string }[]
  expect(only.map((i) => [i.backend, i.prompt])).toEqual([
    ['draw-things', 'Local fox'],
    ['draw-things', 'Local fox'],
  ])
  expect((await fetch(api + '/images?backend=nope')).status).toBe(400)
}, 30000)
