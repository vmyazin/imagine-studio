import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import { buildConfig, buildConfigBuffer, SamplerType } from '@tomsons/dt-grpc-ts/web'
import {
  DeviceType,
  EchoRequest,
  ImageGenerationRequest,
  ImageGenerationServiceClient,
  type EchoReply,
  type ImageGenerationResponse,
} from '@tomsons/dt-grpc-ts/grpc'
import { BackendError, type ImageRequest } from './index.ts'
import type { DrawThingsPayload } from './drawThings.ts'

// The tensor decoder locates its bundled fpzip_wasm.wasm relative to CommonJS __dirname.
const { getCredentials, ImageBuffer } =
  createRequire(import.meta.url)('@tomsons/dt-grpc-ts') as typeof import('@tomsons/dt-grpc-ts')

function connect(url: string) {
  return new ImageGenerationServiceClient('localhost:' + new URL(url).port, getCredentials(), {
    'grpc.max_receive_message_length': 128 * 1024 * 1024,
  })
}

async function modelFor(client: ImageGenerationServiceClient) {
  const response = await new Promise<EchoReply>((resolve, reject) => {
    client.Echo(new EchoRequest({ name: 'Imagine Studio' }), { deadline: Date.now() + 2000 }, (err, value) => {
      if (err || !value) reject(new BackendError('Could not reach the Draw Things gRPC server.'))
      else resolve(value)
    })
  })
  if (response.sharedSecretMissing) throw new BackendError('This server requires a shared secret.')
  const models = JSON.parse(Buffer.from(response.override?.models ?? []).toString() || '[]') as { file: string }[]
  const selected = process.env.DRAW_THINGS_MODEL?.trim()
  // Model browsing is off by default. A named model can still be rendered.
  if (!response.files.length) {
    if (selected) return selected
    throw new BackendError('Enable Model Browsing in Draw Things or set DRAW_THINGS_MODEL.')
  }
  const model = selected || models.find((m) => response.files.includes(m.file))?.file
  if (!model || !response.files.includes(model)) throw new BackendError('No matching model is installed in Draw Things.')
  return model
}

export async function grpcModel(url: string) {
  const client = connect(url)
  try {
    return await modelFor(client)
  } finally {
    client.close()
  }
}

export async function generateGrpc(url: string, payload: DrawThingsPayload, req: ImageRequest) {
  const client = connect(url)
  try {
    const model = await modelFor(client)
    const steps = req.quality === 'low' ? 12 : 30
    const { width, height, seed, init_images } = payload
    const configuration = buildConfigBuffer(buildConfig({
      model, width, height, seed, steps,
      sampler: SamplerType.DDIMTrailing,
      guidanceScale: 4,
      strength: payload.denoising_strength ?? 1,
    }))
    let tensor: Uint8Array | undefined
    if (init_images?.[0]) {
      const input = await ImageBuffer.fromBase64(init_images[0])
      const rgb = await input.sharp((pipeline) => pipeline.removeAlpha().toColourspace('srgb'))
      tensor = rgb.toDTTensor()
    }
    const message = ImageGenerationRequest.fromObject({
      user: 'Imagine Studio',
      device: DeviceType.LAPTOP,
      scaleFactor: 1,
      configuration,
      prompt: payload.prompt,
      negativePrompt: payload.negative_prompt ?? '',
      ...(tensor && { image: createHash('sha256').update(tensor).digest(), contents: [tensor] }),
    })
    req.signal.throwIfAborted()
    const stream = client.GenerateImage(message)
    const cancel = () => stream.cancel()
    req.signal.addEventListener('abort', cancel, { once: true })
    try {
      let result: Uint8Array | undefined
      for await (const response of stream as AsyncIterable<ImageGenerationResponse>) {
        req.signal.throwIfAborted()
        const post = response.currentSignpost
        if (post?.has_sampling) {
          const total = response.signposts.find((s) => s.has_sampling)?.sampling.step || steps
          // Draw Things numbers sampling passes from zero.
          const step = Math.min(total, post.sampling.step + 1)
          req.onProgress?.({ stage: 'sampling', step, total })
        } else if (post?.has_textEncoded) {
          req.onProgress?.({ stage: 'rendering' })
        }
        if (response.generatedImages.length) result = response.generatedImages[0]
      }
      if (!result?.length) throw new BackendError('Draw Things returned no image.')
      req.onProgress?.({ stage: 'saving' })
      const image = await ImageBuffer.fromDTTensor(Uint8Array.from(result))
      return Buffer.from(await image.toBase64Png(), 'base64')
    } finally {
      req.signal.removeEventListener('abort', cancel)
    }
  } catch (err) {
    if (req.signal.aborted || err instanceof BackendError) throw err
    throw new BackendError('Draw Things gRPC generation failed. Check the model and server settings.')
  } finally {
    client.close()
  }
}
