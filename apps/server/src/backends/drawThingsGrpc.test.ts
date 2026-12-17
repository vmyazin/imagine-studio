import { PNG } from 'pngjs'
import { afterEach, expect, it, vi } from 'vitest'
import { ImageBuffer } from '@tomsons/dt-grpc-ts'
import { EchoReply, ImageGenerationResponse } from '@tomsons/dt-grpc-ts/grpc'
import { generateGrpc, grpcModel } from './drawThingsGrpc.ts'
import type { ImageRequest } from './index.ts'

const { stream, close, cancel } = vi.hoisted(() => ({ stream: vi.fn(), close: vi.fn(), cancel: vi.fn() }))
vi.mock('@tomsons/dt-grpc-ts/grpc', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@tomsons/dt-grpc-ts/grpc')>()
  return {
    ...actual,
    ImageGenerationServiceClient: class {
      close = close
      GenerateImage = stream
      Echo(_: unknown, _options: unknown, callback: (err: null, reply: EchoReply) => void) {
        callback(null, actual.EchoReply.fromObject({
          files: ['test.ckpt'],
          override: { models: Buffer.from('[{"file":"test.ckpt"}]') },
        }))
      }
    },
  }
})

const url = 'grpc://127.0.0.1:7859'
const payload = { prompt: 'a bird', width: 128, height: 128, seed: 42 }
function request(signal: AbortSignal): ImageRequest {
  return { prompt: payload.prompt, signal, size: payload, quality: 'low', referenceFiles: [], outFile: '', onProgress: vi.fn() }
}

afterEach(() => {
  vi.unstubAllEnvs()
  vi.clearAllMocks()
})

it('streams actual sampling steps and decodes the result tensor', async () => {
  vi.stubEnv('DRAW_THINGS_MODEL', '')
  const tensor = new ImageBuffer({ width: 128, height: 128, channels: 3, data: new Uint8Array(128 * 128 * 3) }).toDTTensor()
  const req = request(new AbortController().signal)
  stream.mockReturnValue({
    cancel,
    async *[Symbol.asyncIterator]() {
      yield ImageGenerationResponse.fromObject({
        currentSignpost: { sampling: { step: 3 } }, signposts: [{ sampling: { step: 10 } }],
      })
      yield ImageGenerationResponse.fromObject({ generatedImages: [tensor] })
    },
  })
  const reference = PNG.sync.write(new PNG({ width: 128, height: 128 })).toString('base64')
  const png = await generateGrpc(url, { ...payload, init_images: [reference], denoising_strength: 0.55 }, req)
  const message = stream.mock.calls[0]![0]
  expect(message.image).toHaveLength(32)
  expect(message.contents[0]).toHaveLength(68 + 128 * 128 * 3 * 2)
  expect(PNG.sync.read(png).width).toBe(128)
  expect(req.onProgress).toHaveBeenCalledWith({ stage: 'sampling', step: 4, total: 10 })
  expect(req.onProgress).toHaveBeenLastCalledWith({ stage: 'saving' })
  expect(close).toHaveBeenCalledOnce()
})

it('cancels only the active stream and closes the client', async () => {
  vi.stubEnv('DRAW_THINGS_MODEL', '')
  const controller = new AbortController()
  stream.mockReturnValue({
    cancel,
    async *[Symbol.asyncIterator]() {
      controller.abort()
      yield ImageGenerationResponse.fromObject({})
    },
  })
  await expect(generateGrpc(url, payload, request(controller.signal))).rejects.toThrow()
  expect(cancel).toHaveBeenCalledOnce()
  expect(close).toHaveBeenCalledOnce()
})

it('rejects a model that is not installed', async () => {
  vi.stubEnv('DRAW_THINGS_MODEL', 'missing.ckpt')
  await expect(grpcModel(url)).rejects.toThrow(/model/)
  expect(close).toHaveBeenCalledOnce()
})
