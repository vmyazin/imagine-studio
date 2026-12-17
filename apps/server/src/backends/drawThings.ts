import { randomInt } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import http from 'node:http'
import https from 'node:https'
import { PhotonImage, SamplingFilter, crop, resize } from '@cf-wasm/photon/node'
import { defaultDrawThingsUrl } from '@imagine-studio/shared/defaults'
import type { DrawThingsStatus, ImageAction } from '@imagine-studio/shared/types'
import { BackendError, type ImageBackend, type ImageRequest, type ImageSize } from './index.ts'
import { saveImage } from './output.ts'

// Draw Things' built-in HTTP API server mimics the AUTOMATIC1111 / sd-webui
// routes: GET /sdapi/v1/options (and GET /) return the app's current settings,
// POST /sdapi/v1/txt2img and /sdapi/v1/img2img run one synchronous generation and
// answer { images: [base64 PNG] }. The server rejects keys it does not know with
// HTTP 422, so this adapter only ever sends the handful of fields below. Anything
// else (model, sampler, steps, guidance, LoRAs) is inherited from the app's
// currently selected configuration.
const OPTIONS_PATH = '/sdapi/v1/options'

export const DRAW_THINGS_HINT =
  'In Draw Things, open Settings → Advanced → API Server. Select HTTP, enable the server and check the port.'

// Denoising strength per operation. txt2img always runs at full strength.
export const drawThingsStrength: Record<ImageAction | 'subject', number> = {
  'vary-subtle': 0.35,
  'vary-strong': 0.65,
  'upscale-subtle': 0.28,
  'upscale-creative': 0.48,
  subject: 0.55,
}

export function normalizeDrawThingsUrl(input: string): string | undefined {
  let url: URL
  try {
    url = new URL(input.trim())
  } catch {
    return undefined
  }
  if (url.protocol === 'grpc:') {
    if (!['localhost', '127.0.0.1'].includes(url.hostname) || url.username || url.password ||
        url.search || url.hash || (url.pathname && url.pathname !== '/')) return undefined
    return 'grpc://' + url.hostname + ':' + (url.port || '7859')
  }
  if (!['http:', 'https:'].includes(url.protocol) || !url.hostname || url.username || url.password)
    return undefined
  return (url.origin + url.pathname).replace(/\/+$/, '')
}

// Environment variable first, then the saved setting, then the default.
export function rawDrawThingsUrl(stored?: string) {
  return process.env.DRAW_THINGS_URL?.trim() || stored || defaultDrawThingsUrl
}

// Draw Things only accepts sizes that are multiples of 64 (128 to 8192).
export const snap64 = (n: number) => Math.min(8192, Math.max(128, Math.round(n / 64) * 64))

const candidates = Array.from({ length: 31 }, (_, i) => 128 + i * 64)
function fit(ratio: number, tolerance: number, pick: (a: ImageSize, b: ImageSize) => number): ImageSize {
  const all = candidates.flatMap((width) => candidates.map((height) => ({ width, height })))
  const error = (s: ImageSize) => Math.abs(Math.log(s.width / s.height / ratio))
  const close = all.filter((s) => error(s) <= tolerance)
  if (close.length) return close.reduce((a, b) => (pick(a, b) <= 0 ? a : b))
  return all.reduce((a, b) => (error(a) <= error(b) ? a : b))
}

// About one megapixel, the sweet spot for SDXL/FLUX-class models on Apple GPUs.
export function drawThingsSize(ratio: number): ImageSize {
  const distance = (s: ImageSize) => Math.abs(Math.log((s.width * s.height) / 1048576))
  return fit(ratio, 0.02, (a, b) => distance(a) - distance(b))
}

// Largest size within 2048 px per edge and about 3.2 megapixels so local memory holds.
export function drawThingsUpscaleSize(ratio: number): ImageSize {
  const limit = (s: ImageSize) => s.width <= 2048 && s.height <= 2048 && s.width * s.height <= 3200000
  const allowed = candidates.flatMap((width) =>
    candidates.map((height) => ({ width, height })).filter(limit),
  )
  const error = (s: ImageSize) => Math.abs(Math.log(s.width / s.height / ratio))
  const close = allowed.filter((s) => error(s) <= 0.02)
  if (close.length) return close.reduce((a, b) => (a.width * a.height >= b.width * b.height ? a : b))
  return allowed.reduce((a, b) => (error(a) <= error(b) ? a : b))
}

interface Reply {
  status: number
  text: string
}

function request(
  base: string,
  path: string,
  { method, body, signal, maxBytes }: { method: 'GET' | 'POST'; body?: string; signal: AbortSignal; maxBytes: number },
) {
  signal.throwIfAborted()
  return new Promise<Reply>((accept, reject) => {
    const url = new URL(base + path)
    const send = url.protocol === 'https:' ? https.request : http.request
    const headers: Record<string, string | number> = { Accept: 'application/json' }
    if (body !== undefined) {
      headers['Content-Type'] = 'application/json'
      headers['Content-Length'] = Buffer.byteLength(body)
    }
    function fail(error: unknown) {
      reject(signal.aborted ? signal.reason : error)
    }
    // node:http has no 5 minute header timeout: Draw Things only answers once
    // the image is finished, which may take a long time on a busy Mac.
    const req = send(url, { method, headers, signal, agent: false }, (res) => {
      const chunks: Buffer[] = []
      let size = 0
      res.on('data', (chunk: Buffer) => {
        size += chunk.length
        if (size > maxBytes) req.destroy(new BackendError('Draw Things response exceeded the size limit.'))
        else chunks.push(chunk)
      })
      res.on('error', fail)
      res.on('end', () => accept({ status: res.statusCode ?? 0, text: Buffer.concat(chunks).toString('utf8') }))
    })
    req.on('error', fail)
    req.end(body)
  })
}

function unreachable(base: string) {
  return new BackendError(
    'Could not reach Draw Things at ' + base + '. In Draw Things, open Settings → Advanced → API Server and enable HTTP.',
  )
}

function oneLine(text: string, max = 200) {
  // eslint-disable-next-line no-control-regex
  return text.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, max)
}

// Cover-fit the reference to exactly the requested size: Draw Things rejects an
// img2img whose init image does not match the requested width and height.
async function initImage(file: string, size: ImageSize, signal: AbortSignal) {
  const bytes = await readFile(file, { signal })
  let source: PhotonImage
  try {
    source = PhotonImage.new_from_byteslice(bytes)
  } catch {
    throw new BackendError('Could not read the reference image.')
  }
  const made: PhotonImage[] = [source]
  try {
    let image = source
    const scale = Math.max(size.width / image.get_width(), size.height / image.get_height())
    const width = Math.max(size.width, Math.round(image.get_width() * scale))
    const height = Math.max(size.height, Math.round(image.get_height() * scale))
    if (width !== image.get_width() || height !== image.get_height()) {
      image = resize(image, width, height, SamplingFilter.Lanczos3)
      made.push(image)
    }
    if (width !== size.width || height !== size.height) {
      const left = Math.floor((width - size.width) / 2)
      const top = Math.floor((height - size.height) / 2)
      image = crop(image, left, top, left + size.width, top + size.height)
      made.push(image)
    }
    return Buffer.from(image.get_bytes()).toString('base64')
  } finally {
    for (const image of made) image.free()
  }
}

export interface DrawThingsPayload {
  prompt: string
  negative_prompt?: string
  width: number
  height: number
  seed: number
  init_images?: string[]
  denoising_strength?: number
}

export function drawThingsPayload(req: ImageRequest, seed: number, init?: string): DrawThingsPayload {
  const payload: DrawThingsPayload = {
    prompt: req.prompt,
    width: snap64(req.size.width),
    height: snap64(req.size.height),
    seed,
  }
  if (req.negativePrompt?.trim()) payload.negative_prompt = req.negativePrompt.trim()
  if (init) {
    payload.init_images = [init]
    payload.denoising_strength = drawThingsStrength[req.action ?? 'subject']
  }
  return payload
}

export function drawThingsBackend(rawUrl: string): ImageBackend {
  return {
    name: 'draw-things',
    async generateOne(req) {
      const base = normalizeDrawThingsUrl(rawUrl)
      if (!base) throw new BackendError('Draw Things URL must use http://, https:// or local grpc://.')
      const { signal } = req
      // Each slot gets its own seed so a batch yields different images.
      const seed = randomInt(1, 2 ** 31 - 1)
      const size = { width: snap64(req.size.width), height: snap64(req.size.height) }
      // Only subject references (and the image being varied or upscaled) can feed
      // img2img. Style references are not supported by Draw Things' HTTP API.
      const subject = (req.subjectReferenceCount ?? req.referenceFiles.length) > 0 ? req.referenceFiles[0] : undefined
      req.onProgress?.({ stage: 'preparing' })
      const init = subject ? await initImage(subject, size, signal) : undefined
      const payload = drawThingsPayload(req, seed, init)
      if (base.startsWith('grpc://')) {
        const { generateGrpc } = await import('./drawThingsGrpc.ts')
        const bytes = await generateGrpc(base, payload, req)
        return saveImage(bytes, req, { fit: true })
      }
      req.onProgress?.({ stage: 'rendering' })
      const body = JSON.stringify(payload)
      let reply: Reply
      try {
        reply = await request(base, init ? '/sdapi/v1/img2img' : '/sdapi/v1/txt2img', {
          method: 'POST',
          body,
          signal,
          maxBytes: 256 * 1024 * 1024,
        })
      } catch (e) {
        if (signal.aborted || e instanceof BackendError) throw e
        throw unreachable(base)
      }
      if (reply.status !== 200) {
        let detail = ''
        try {
          const parsed = JSON.parse(reply.text) as { detail?: unknown; error?: unknown }
          const value = typeof parsed.detail === 'string' && parsed.detail ? parsed.detail : parsed.error
          if (typeof value === 'string') detail = oneLine(value)
        } catch {
          /* not JSON */
        }
        throw new BackendError('Draw Things returned HTTP ' + reply.status + (detail ? ': ' + detail : '.'))
      }
      let images: unknown
      try {
        images = (JSON.parse(reply.text) as { images?: unknown }).images
      } catch {
        throw new BackendError('Draw Things returned an unreadable response.')
      }
      const first = Array.isArray(images) ? images[0] : undefined
      const bytes = typeof first === 'string' ? Buffer.from(first.replace(/^data:image\/[\w+.-]+;base64,/, ''), 'base64') : undefined
      if (!bytes?.length) throw new BackendError('Draw Things returned no image.')
      try {
        req.onProgress?.({ stage: 'saving' })
        return await saveImage(bytes, req, { fit: true })
      } catch (e) {
        if (signal.aborted) throw e
        throw new BackendError('Draw Things returned an image the studio could not read.')
      }
    },
  }
}

export async function drawThingsStatus(rawUrl: string): Promise<DrawThingsStatus> {
  const base = normalizeDrawThingsUrl(rawUrl)
  if (!base)
    return {
      connected: false,
      url: oneLine(rawUrl, 120),
      error: 'The Draw Things URL must use http://, https:// or local grpc://.',
    }
  if (base.startsWith('grpc://')) {
    try {
      const { grpcModel } = await import('./drawThingsGrpc.ts')
      return { connected: true, url: base, model: await grpcModel(base) }
    } catch (err) {
      return {
        connected: false, url: base,
        error: err instanceof BackendError ? err.message : 'Could not connect to Draw Things via gRPC.',
        hint: 'In Draw Things, open Settings → Advanced → API Server and enable gRPC.',
      }
    }
  }
  const offline = (error: string): DrawThingsStatus => ({ connected: false, url: base, error, hint: DRAW_THINGS_HINT })
  try {
    // A fast, non-blocking probe: Settings must stay responsive when the app is closed.
    const reply = await request(base, OPTIONS_PATH, {
      method: 'GET',
      signal: AbortSignal.timeout(1800),
      maxBytes: 1024 * 1024,
    })
    if (reply.status !== 200) return offline('Draw Things responded with HTTP ' + reply.status + '.')
    let model: string | undefined
    try {
      const options = JSON.parse(reply.text) as { model?: unknown; sd_model_checkpoint?: unknown }
      const name = typeof options.model === 'string' ? options.model : options.sd_model_checkpoint
      if (typeof name === 'string' && name.trim()) model = oneLine(name, 128)
    } catch {
      return offline('The server did not answer like Draw Things.')
    }
    return { connected: true, url: base, ...(model && { model }) }
  } catch {
    return offline('Draw Things is not reachable.')
  }
}
