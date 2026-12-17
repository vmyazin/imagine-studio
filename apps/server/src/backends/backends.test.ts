import { chmodSync, copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { PNG } from 'pngjs'
import { beforeEach, expect, it, vi } from 'vitest'
import { codexBackend } from './codex.ts'
import { openaiBackend } from './openai.ts'
import type { ImageRequest } from './index.ts'

const bytes = PNG.sync.write(new PNG({ width: 3, height: 2 }))
let req: ImageRequest
beforeEach(() => {
  const dir = mkdtempSync(join(tmpdir(), 'studio-backend-'))
  const ref = join(dir, 'ref.png')
  writeFileSync(ref, bytes)
  const executable = join(dir, 'fake-codex.mjs')
  copyFileSync(fileURLToPath(new URL('../fixtures/fake-codex.mjs', import.meta.url)), executable)
  chmodSync(executable, 0o700)
  vi.stubEnv('CODEX_BIN', executable)
  vi.stubEnv('CODEX_HOME', dir)
  vi.stubEnv('FIXTURE_PNG', bytes.toString('base64'))
  req = {
    size: { width: 1536, height: 1024 },
    prompt: 'landscape',
    quality: 'high',
    referenceFiles: [ref],
    outFile: join(dir, 'result.png'),
    signal: new AbortController().signal,
  }
  return () => rmSync(dir, { recursive: true, force: true })
})

it.each(['output', 'nested', 'path', 'encoded'])('discovers fake Codex %s results', async (mode) => {
  vi.stubEnv('FIXTURE_MODE', mode)
  expect(await codexBackend().generateOne(req)).toEqual({ width: 3, height: 2 })
  expect(readFileSync(req.outFile)).toEqual(bytes)
})
it('center-crops Codex results to the requested aspect ratio', async () => {
  vi.stubEnv('FIXTURE_MODE', 'output')
  const square = { ...req, ratio: 1 }
  expect(await codexBackend().generateOne(square)).toEqual({ width: 2, height: 2 })
})
it('rejects Codex paths outside output directories', async () => {
  vi.stubEnv('FIXTURE_MODE', 'missing')
  await expect(codexBackend().generateOne(req)).rejects.toThrow('No image')
})

it.each(['generations', 'edits'])('sends one OpenAI %s request and saves the response', async (route) => {
  const fetchMock = vi
    .spyOn(globalThis, 'fetch')
    .mockResolvedValue(Response.json({ data: [{ b64_json: bytes.toString('base64') }] }))
  if (route === 'generations') req.referenceFiles = []
  expect(await openaiBackend('test').generateOne(req)).toEqual({ width: 3, height: 2 })
  expect(fetchMock).toHaveBeenCalledTimes(1)
  const [url, init] = fetchMock.mock.calls[0]!
  expect(url).toBe('https://api.openai.com/v1/images/' + route)
  expect(init?.signal).toBe(req.signal)
  const body = init?.body
  if (route === 'edits') {
    expect(body).toBeInstanceOf(FormData)
    const data = body as FormData
    expect(data.get('image[]')).toBeInstanceOf(Blob)
    expect(data.get('n')).toBe('1')
    expect(data.get('model')).toBe('gpt-image-2')
  } else {
    expect(JSON.parse(String(body))).toMatchObject({
      model: 'gpt-image-2',
      n: 1,
      quality: 'high',
      size: '1536x1024',
    })
  }
  expect(readFileSync(req.outFile)).toEqual(bytes)
})

it('does not forward provider error bodies', async () => {
  vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('provider diagnostic', { status: 401 }))
  await expect(openaiBackend('test').generateOne(req)).rejects.toThrow(
    /^OpenAI request failed \(HTTP 401\)\.$/,
  )
})

it('creates reproducible mock variations from the actual source pixels', async () => {
  const { mockBackend } = await import('./mock.ts')
  req.size = { width: 10, height: 8 }
  req.action = 'vary-subtle'
  const source = new PNG({ width: 3, height: 2 })
  source.data.fill(100)
  for (let i = 3; i < source.data.length; i += 4) source.data[i] = 255
  writeFileSync(req.referenceFiles[0]!, PNG.sync.write(source))
  async function render() {
    await mockBackend.generateOne(req)
    return PNG.sync.read(readFileSync(req.outFile))
  }
  const first = await render()
  expect((await render()).data).toEqual(first.data)
  expect(first.data[0]).toBeGreaterThan(100)
  req.action = 'vary-strong'
  expect((await render()).data[0]).toBeGreaterThan(first.data[0]!)
  source.data[0] = 0
  writeFileSync(req.referenceFiles[0]!, PNG.sync.write(source))
  expect((await render()).data[0]).toBeLessThan(100)
  req.action = 'upscale-subtle'
  expect((await render()).data[0]).toBe(0)
})
