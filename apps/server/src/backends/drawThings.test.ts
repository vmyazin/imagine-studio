import { once } from 'node:events'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PhotonImage } from '@cf-wasm/photon/node'
import { PNG } from 'pngjs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ratios, ratioValue } from '@imagine-studio/shared/defaults'
import {
  drawThingsBackend,
  drawThingsSize,
  drawThingsStatus,
  drawThingsStrength,
  drawThingsUpscaleSize,
  normalizeDrawThingsUrl,
  rawDrawThingsUrl,
} from './drawThings.ts'
import type { ImageRequest } from './index.ts'

function png(width: number, height: number) {
  return PNG.sync.write(new PNG({ width, height }), { deflateLevel: 1 })
}
const dimensions = (bytes: Buffer) => ({ width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) })

interface Seen {
  method?: string
  path?: string
  body: Record<string, unknown>
}
let seen: Seen[]
let reply: (seen: Seen, res: http.ServerResponse) => void
let server: http.Server
let base: string
let dir: string
let req: ImageRequest

beforeEach(async () => {
  seen = []
  // By default behave like Draw Things: answer with a PNG of the requested size.
  reply = ({ body }, res) => {
    res.setHeader('Content-Type', 'application/json')
    res.end(JSON.stringify({ images: [png(Number(body.width), Number(body.height)).toString('base64')] }))
  }
  server = http.createServer((request, res) => {
    const chunks: Buffer[] = []
    request.on('data', (c: Buffer) => chunks.push(c))
    request.on('end', () => {
      const text = Buffer.concat(chunks).toString('utf8')
      const entry: Seen = { method: request.method, path: request.url, body: text ? JSON.parse(text) : {} }
      seen.push(entry)
      reply(entry, res)
    })
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  base = 'http://127.0.0.1:' + (server.address() as AddressInfo).port
  dir = mkdtempSync(join(tmpdir(), 'draw-things-'))
  req = {
    prompt: 'a red fox, soft light',
    size: { width: 1024, height: 1024 },
    quality: 'low',
    referenceFiles: [],
    outFile: join(dir, 'out.png'),
    signal: new AbortController().signal,
  }
  vi.stubEnv('DRAW_THINGS_URL', '')
})
afterEach(() => {
  server.closeAllConnections()
  server.close()
  rmSync(dir, { recursive: true, force: true })
})

function referenceFile(width: number, height: number) {
  const file = join(dir, 'reference-' + width + 'x' + height + '.png')
  writeFileSync(file, png(width, height))
  return file
}

describe('sizes', () => {
  it.each(ratios)('maps %s to multiples of 64 near one megapixel', (ratio) => {
    const { width, height } = drawThingsSize(ratioValue(ratio))
    expect(width % 64).toBe(0)
    expect(height % 64).toBe(0)
    expect(Math.abs(Math.log(width / height / ratioValue(ratio)))).toBeLessThanOrEqual(0.02)
    expect(width * height).toBeGreaterThan(500000)
    expect(width * height).toBeLessThan(1500000)
  })
  it('picks known sizes', () => {
    expect(drawThingsSize(1)).toEqual({ width: 1024, height: 1024 })
    expect(drawThingsSize(16 / 9)).toEqual({ width: 1344, height: 768 })
    expect(drawThingsSize(9 / 16)).toEqual({ width: 768, height: 1344 })
    expect(drawThingsSize(3 / 2)).toEqual({ width: 1344, height: 896 })
  })
  it.each(ratios)('caps %s upscales at 2048 px and about 3.2 megapixels', (ratio) => {
    const { width, height } = drawThingsUpscaleSize(ratioValue(ratio))
    expect(width % 64).toBe(0)
    expect(height % 64).toBe(0)
    expect(Math.max(width, height)).toBeLessThanOrEqual(2048)
    expect(width * height).toBeLessThanOrEqual(3200000)
    expect(Math.abs(Math.log(width / height / ratioValue(ratio)))).toBeLessThanOrEqual(0.02)
    const base = drawThingsSize(ratioValue(ratio))
    expect(width * height).toBeGreaterThan(base.width * base.height)
  })
})

describe('URL handling', () => {
  it.each([
    ['grpc://localhost', 'grpc://localhost:7859'],
    ['grpc://127.0.0.1:8000/', 'grpc://127.0.0.1:8000'],
    ['http://127.0.0.1:7860', 'http://127.0.0.1:7860'],
    ['  http://localhost:7860/  ', 'http://localhost:7860'],
    ['https://mac.local:7860///', 'https://mac.local:7860'],
    ['http://127.0.0.1:7860/?a=1#x', 'http://127.0.0.1:7860'],
  ])('normalizes %s', (input, expected) => expect(normalizeDrawThingsUrl(input)).toBe(expected))
  it.each(['grpc://remote:7859', 'grpc://user@localhost', 'grpc://localhost/path', '', 'localhost:7860', 'ftp://127.0.0.1:7860', 'file:///etc/passwd', 'javascript:alert(1)', 'http://user:pw@127.0.0.1', 'nope'])(
    'rejects %j',
    (input) => expect(normalizeDrawThingsUrl(input)).toBeUndefined(),
  )
  it('prefers the environment over the saved URL and the default', () => {
    expect(rawDrawThingsUrl()).toBe('http://127.0.0.1:7860')
    expect(rawDrawThingsUrl('http://127.0.0.1:9000')).toBe('http://127.0.0.1:9000')
    vi.stubEnv('DRAW_THINGS_URL', ' http://127.0.0.1:1234 ')
    expect(rawDrawThingsUrl('http://127.0.0.1:9000')).toBe('http://127.0.0.1:1234')
  })
  it('refuses an invalid URL before sending anything', async () => {
    await expect(drawThingsBackend('ftp://127.0.0.1:7860').generateOne(req)).rejects.toThrow(
      'Draw Things URL must use http://, https:// or local grpc://.',
    )
    expect(seen).toEqual([])
  })
})

describe('txt2img', () => {
  it('sends only keys Draw Things knows and saves the PNG', async () => {
    req.size = { width: 1344, height: 768 }
    req.negativePrompt = '  blurry, text  '
    req.ratio = 16 / 9
    const result = await drawThingsBackend(base).generateOne(req)
    expect(seen).toHaveLength(1)
    expect(seen[0]).toMatchObject({ method: 'POST', path: '/sdapi/v1/txt2img' })
    expect(Object.keys(seen[0]!.body).sort()).toEqual(['height', 'negative_prompt', 'prompt', 'seed', 'width'])
    expect(seen[0]!.body).toMatchObject({
      prompt: 'a red fox, soft light',
      negative_prompt: 'blurry, text',
      width: 1344,
      height: 768,
    })
    expect(Number.isInteger(seen[0]!.body.seed)).toBe(true)
    expect(result).toEqual({ width: 1344, height: 768 })
    expect(dimensions(readFileSync(req.outFile))).toEqual({ width: 1344, height: 768 })
  })
  it('omits an empty negative prompt so the app keeps its own', async () => {
    req.negativePrompt = '  '
    await drawThingsBackend(base).generateOne(req)
    expect(seen[0]!.body).not.toHaveProperty('negative_prompt')
    expect(seen[0]!.body).not.toHaveProperty('init_images')
  })
  it('snaps odd sizes to multiples of 64', async () => {
    req.size = { width: 1000, height: 700 }
    await drawThingsBackend(base).generateOne(req)
    expect(seen[0]!.body).toMatchObject({ width: 1024, height: 704 })
  })
  it('gives every call its own seed', async () => {
    const backend = drawThingsBackend(base)
    for (let i = 0; i < 4; i++) await backend.generateOne(req)
    expect(new Set(seen.map((s) => s.body.seed)).size).toBe(4)
  })
  it('ignores style references that cannot be used for img2img', async () => {
    req.referenceFiles = [referenceFile(64, 64)]
    req.subjectReferenceCount = 0
    await drawThingsBackend(base).generateOne(req)
    expect(seen[0]!.path).toBe('/sdapi/v1/txt2img')
  })
  it('converts non-PNG responses and crops to the requested ratio', async () => {
    const source = PhotonImage.new_from_byteslice(png(8, 4))
    const jpeg = Buffer.from(source.get_bytes_jpeg(90))
    source.free()
    req.ratio = 1
    reply = (_s, res) => {
      res.end(JSON.stringify({ images: ['data:image/jpeg;base64,' + jpeg.toString('base64')] }))
    }
    const result = await drawThingsBackend(base).generateOne(req)
    expect(result).toEqual({ width: 4, height: 4 })
    expect(readFileSync(req.outFile).toString('ascii', 1, 4)).toBe('PNG')
  })
})

describe('img2img', () => {
  it.each([
    ['vary-subtle', 0.35],
    ['vary-strong', 0.65],
    ['upscale-subtle', 0.28],
    ['upscale-creative', 0.48],
    [undefined, 0.55],
  ] as const)('maps %s to a denoising strength of %s', async (action, strength) => {
    const upscale = action?.startsWith('upscale')
    req.action = action
    req.size = upscale ? { width: 1536, height: 1024 } : { width: 1024, height: 1024 }
    // A reference with another aspect ratio and size must be cover-fitted to the request.
    req.referenceFiles = [referenceFile(300, 200)]
    req.subjectReferenceCount = 1
    await drawThingsBackend(base).generateOne(req)
    expect(seen[0]).toMatchObject({ method: 'POST', path: '/sdapi/v1/img2img' })
    const body = seen[0]!.body as { init_images: string[]; denoising_strength: number; width: number; height: number }
    expect(Object.keys(body).sort()).toEqual(
      ['denoising_strength', 'height', 'init_images', 'prompt', 'seed', 'width'],
    )
    expect(body.denoising_strength).toBe(strength)
    expect(body.init_images).toHaveLength(1)
    // Draw Things rejects an init image whose size differs from width x height.
    expect(dimensions(Buffer.from(body.init_images[0]!, 'base64'))).toEqual({
      width: body.width,
      height: body.height,
    })
    expect({ width: body.width, height: body.height }).toEqual(req.size)
  })
  it('exposes the strengths in one table', () => {
    expect(drawThingsStrength['vary-subtle']).toBeLessThan(drawThingsStrength['vary-strong'])
    expect(drawThingsStrength['upscale-subtle']).toBeLessThan(drawThingsStrength['upscale-creative'])
  })
  it('crops tall references to a wide request', async () => {
    req.size = { width: 1344, height: 768 }
    req.referenceFiles = [referenceFile(200, 400)]
    await drawThingsBackend(base).generateOne(req)
    const init = (seen[0]!.body.init_images as string[])[0]!
    expect(dimensions(Buffer.from(init, 'base64'))).toEqual({ width: 1344, height: 768 })
  })
  it('uses the first reference as the subject when style references follow', async () => {
    req.referenceFiles = [referenceFile(64, 64), referenceFile(32, 32)]
    req.subjectReferenceCount = 1
    await drawThingsBackend(base).generateOne(req)
    expect(seen[0]!.body.init_images).toHaveLength(1)
  })
  it('reports an unreadable reference', async () => {
    const bad = join(dir, 'bad.png')
    writeFileSync(bad, 'not an image')
    req.referenceFiles = [bad]
    await expect(drawThingsBackend(base).generateOne(req)).rejects.toThrow('Could not read the reference image.')
    expect(seen).toEqual([])
  })
})

describe('errors', () => {
  it('explains how to enable the server when it is unreachable', async () => {
    const closed = await new Promise<number>((accept) => {
      const probe = http.createServer().listen(0, '127.0.0.1', () => {
        const port = (probe.address() as AddressInfo).port
        probe.close(() => accept(port))
      })
    })
    await expect(drawThingsBackend('http://127.0.0.1:' + closed).generateOne(req)).rejects.toThrow(
      /Could not reach Draw Things at http:\/\/127\.0\.0\.1:\d+\. .*API Server/,
    )
  })
  it('surfaces the server detail of a 422', async () => {
    reply = (_s, res) => {
      res.statusCode = 422
      res.end(JSON.stringify({ error: 'HTTPException', detail: 'Unrecognized keys: ["foo"]\n', body: '', errors: '' }))
    }
    await expect(drawThingsBackend(base).generateOne(req)).rejects.toThrow(
      'Draw Things returned HTTP 422: Unrecognized keys: ["foo"]',
    )
  })
  it('handles a non-JSON error status', async () => {
    reply = (_s, res) => {
      res.statusCode = 500
      res.end('<html>boom</html>')
    }
    await expect(drawThingsBackend(base).generateOne(req)).rejects.toThrow(/^Draw Things returned HTTP 500\.$/)
  })
  it.each([
    ['an empty images array', JSON.stringify({ images: [] })],
    ['a missing images array', JSON.stringify({ ok: true })],
    ['a non-string image', JSON.stringify({ images: [42] })],
    ['an empty image', JSON.stringify({ images: [''] })],
  ])('rejects %s', async (_name, body) => {
    reply = (_s, res) => {
      res.end(body)
    }
    await expect(drawThingsBackend(base).generateOne(req)).rejects.toThrow('Draw Things returned no image.')
  })
  it('rejects an unreadable response and an undecodable image', async () => {
    reply = (_s, res) => {
      res.end('not json')
    }
    await expect(drawThingsBackend(base).generateOne(req)).rejects.toThrow('unreadable response')
    reply = (_s, res) => {
      res.end(JSON.stringify({ images: [Buffer.from('definitely not an image').toString('base64')] }))
    }
    await expect(drawThingsBackend(base).generateOne(req)).rejects.toThrow('could not read')
  })
  it('stops waiting when the batch is cancelled', async () => {
    reply = () => {
      /* Never answer, like a busy GPU. */
    }
    const controller = new AbortController()
    req.signal = controller.signal
    const pending = drawThingsBackend(base).generateOne(req)
    await vi.waitFor(() => expect(seen).toHaveLength(1))
    controller.abort(new Error('cancelled'))
    await expect(pending).rejects.toThrow('cancelled')
  })
  it('does not start when already cancelled', async () => {
    const controller = new AbortController()
    controller.abort(new Error('cancelled'))
    req.signal = controller.signal
    await expect(drawThingsBackend(base).generateOne(req)).rejects.toThrow('cancelled')
    expect(seen).toEqual([])
  })
})

describe('status', () => {
  it('reports the active model', async () => {
    reply = (_s, res) => {
      res.end(JSON.stringify({ model: 'flux_2_klein_4b_q8p.ckpt', steps: 4, seed: 1 }))
    }
    expect(await drawThingsStatus(base + '/')).toEqual({
      connected: true,
      url: base,
      model: 'flux_2_klein_4b_q8p.ckpt',
    })
    expect(seen[0]).toMatchObject({ method: 'GET', path: '/sdapi/v1/options' })
  })
  it('is connected without a model name', async () => {
    reply = (_s, res) => {
      res.end('{}')
    }
    expect(await drawThingsStatus(base)).toEqual({ connected: true, url: base })
  })
  it('reports a clean error for non-200, foreign and offline servers', async () => {
    reply = (_s, res) => {
      res.statusCode = 404
      res.end('x')
    }
    expect(await drawThingsStatus(base)).toMatchObject({ connected: false, error: 'Draw Things responded with HTTP 404.' })
    reply = (_s, res) => {
      res.end('<html>')
    }
    expect(await drawThingsStatus(base)).toMatchObject({ connected: false, error: expect.stringContaining('did not answer') })
    server.closeAllConnections()
    await new Promise((accept) => server.close(accept))
    const offline = await drawThingsStatus(base)
    expect(offline).toMatchObject({ connected: false, url: base, error: 'Draw Things is not reachable.' })
    expect(offline.hint).toContain('API Server')
    expect(await drawThingsStatus('ftp://x')).toMatchObject({ connected: false })
  })
  it('gives up quickly on a server that never answers', async () => {
    reply = () => {
      /* hang */
    }
    const started = Date.now()
    expect(await drawThingsStatus(base)).toMatchObject({ connected: false })
    expect(Date.now() - started).toBeLessThan(4000)
  })
})
