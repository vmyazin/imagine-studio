import { randomUUID } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { copyFileSync, existsSync, mkdirSync, rmSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { basename, resolve } from 'node:path'
import type {
  Generation,
  GenerationParams,
  GeneratedImage,
  ImageAction,
  ReferenceImage,
  RenderProgress,
} from '@imagine-studio/shared/types'
import { mergeStyles, ratioValue } from '@imagine-studio/shared/defaults'
import { BackendError, type ImageBackend } from './backends/index.ts'
import { codexBackend } from './backends/codex.ts'
import { mockBackend } from './backends/mock.ts'
import { openaiBackend } from './backends/openai.ts'
import {
  drawThingsBackend,
  drawThingsSize,
  drawThingsUpscaleSize,
  rawDrawThingsUrl,
} from './backends/drawThings.ts'
import type { Repository, StoredSettings } from './db.ts'
import { compileDiffusionPrompt, compilePrompt, mapSize, upscaleSize } from './promptCompiler.ts'
import { smartImageFilename } from '@imagine-studio/shared/imageName'

function selectBackend(settings: StoredSettings) {
  if (process.env.MOCK_IMAGE_GEN === '1' || settings.backend === 'mock') return mockBackend
  if (settings.backend === 'codex') return codexBackend(settings.codexModel)
  if (settings.backend === 'draw-things') return drawThingsBackend(rawDrawThingsUrl(settings.drawThingsUrl))
  return openaiBackend(process.env.OPENAI_API_KEY?.trim() || settings.openaiApiKey)
}

function finalize(g: Generation) {
  if (g.images.some((i) => i.status === 'pending')) return
  const successes = g.images.filter((i) => i.status === 'done').length
  g.status = successes === g.images.length ? 'done' : successes ? 'partial' : 'error'
  if (!successes) g.error = g.images[0]?.error
}

function positiveInt(value: string | undefined, fallback: number) {
  const n = Number(value)
  return Number.isSafeInteger(n) && n > 0 ? n : fallback
}

export class InvalidInput extends Error {}

export class GenerationService {
  readonly events = new EventEmitter().setMaxListeners(0)
  private progress = new Map<string, Map<number, RenderProgress>>()
  private jobs = new Map<string, { controller: AbortController; finished: Promise<void> }>()
  private repo: Repository
  private backend: typeof selectBackend

  constructor(repo: Repository, backend: typeof selectBackend = selectBackend) {
    this.repo = repo
    this.backend = backend
    // A previous process may have stopped mid-batch. Never retry paid work on startup.
    const unfinished = (g: Generation) => g.status === 'running' || g.status === 'pending'
    if (repo.read().generations.some(unfinished)) {
      repo.update((db) => {
        for (const g of db.generations.filter(unfinished)) {
          for (const image of g.images) {
            if (image.status === 'pending')
              Object.assign(image, { status: 'error', error: 'Server restarted.' })
          }
          finalize(g)
        }
      })
    }
  }

  // Keep a durable copy for editing, retries and reuse after the parent is deleted.
  reference(parent: Generation, index: number, kind: ReferenceImage['kind']) {
    const image = parent.images.find((i) => i.index === index)
    if (!image?.file) throw new InvalidInput('Choose a completed image.')
    const directory = resolve(this.repo.directory, 'references')
    const previous = this.repo.read().references.find((r) => r.source === image.file && r.kind === kind)
    if (previous && existsSync(resolve(directory, previous.file))) return previous
    const id = randomUUID()
    const ref = { id, kind, file: id + '.png', createdAt: new Date().toISOString(), source: image.file }
    mkdirSync(directory, { recursive: true })
    copyFileSync(this.imagePath(parent, image), resolve(directory, ref.file))
    this.repo.update((db) => {
      db.references.push(ref)
    })
    return ref
  }

  derive(
    parent: Generation,
    index: number,
    action: ImageAction,
    batchSize: GenerationParams['batchSize'] = 4,
  ) {
    const image = parent.images.find((i) => i.index === index)
    if (!image?.width || !image.height) throw new InvalidInput('Choose a completed image.')
    const upscale = action.startsWith('upscale')
    if (
      upscale &&
      this.backend(this.repo.read().settings).name === 'mock' &&
      image.width * image.height > 4194304
    )
      throw new InvalidInput('Mock upscales are limited to 16 megapixels.')
    const ref = this.reference(parent, index, 'image')
    const params: GenerationParams = {
      ...parent.params,
      referenceImageIds: [ref.id],
      variety: upscale ? 0 : action === 'vary-subtle' ? 15 : 85,
      batchSize: upscale ? 1 : batchSize,
      speed: upscale ? 'quality' : parent.params.speed,
    }
    return this.start(params, parent, { action, width: image.width, height: image.height }, index)
  }

  private files(params: GenerationParams) {
    const { references } = this.repo.read()
    const ids = [...params.referenceImageIds, ...params.styleReferenceIds]
    if (ids.length > 16) throw new InvalidInput('Use at most 16 references.')
    return ids.map((id) => {
      const ref = references.find((r) => r.id === id)
      if (!ref) throw new InvalidInput('Unknown reference.')
      return resolve(this.repo.directory, 'references', ref.file)
    })
  }

  start(
    input: GenerationParams,
    parent?: Generation,
    transform?: Generation['transform'],
    parentIndex?: number,
  ) {
    const { settings, presets } = this.repo.read()
    const preset = parent?.preset ?? presets.find((p) => p.id === input.stylePresetId)
    if (input.stylePresetId && !preset) throw new InvalidInput('Unknown preset.')
    const params = { ...input, styleReferenceIds: mergeStyles(input, preset?.styleReferenceIds) }
    const files = this.files(params)
    const engine = this.backend(settings)
    const g: Generation = {
      id: randomUUID(),
      createdAt: new Date().toISOString(),
      backend: engine.name,
      params,
      preset,
      status: 'running',
      images: Array.from({ length: params.batchSize }, (_, index) => ({ index, status: 'pending' })),
      ...(parent && {
        parentId: parent.id,
        parentIndex,
        action: transform?.action ?? 'rerun',
        transform: transform ?? parent.transform,
      }),
    }
    mkdirSync(resolve(this.repo.directory, 'images', g.id), { recursive: true })
    this.repo.update((db) => {
      db.generations.unshift(g)
    })
    this.publish(g)
    this.enqueue(g, engine, files)
    return g
  }

  retry(id: string, index: number) {
    const { generations, settings } = this.repo.read()
    const g = generations.find((g) => g.id === id)
    if (!g || g.images.find((i) => i.index === index)?.status !== 'error')
      throw new InvalidInput('Choose a failed image.')
    if (this.jobs.has(id)) throw new InvalidInput('Wait for the batch to finish.')
    const engine = this.backend(settings)
    if (engine.name !== g.backend) throw new InvalidInput('Switch to ' + g.backend + ' to retry this image.')
    const files = this.files(g.params)
    const current = this.change(id, (draft) => {
      draft.status = 'running'
      delete draft.error
      draft.images = draft.images.map((i) => (i.index === index ? { index, status: 'pending' } : i))
    })!
    this.enqueue(current, engine, files)
    return current
  }

  // Abort external processes on quit. The next launch finalizes interrupted slots.
  stop() {
    for (const job of this.jobs.values()) job.controller.abort()
  }

  async cancel(id: string) {
    const job = this.jobs.get(id)
    if (!job) throw new InvalidInput('This batch has finished.')
    job.controller.abort()
    await job.finished
    return this.change(id, (g) => {
      for (const i of g.images) {
        if (i.status === 'pending') {
          for (const file of this.imagePaths(id, i)) rmSync(file, { force: true })
          Object.assign(i, { status: 'error', error: 'Cancelled.' })
        }
      }
      finalize(g)
    })
  }

  async removeImage(id: string, index: number) {
    const g = this.repo.read().generations.find((g) => g.id === id)
    if (!g?.images.some((i) => i.index === index && i.status === 'done')) return false
    if (g.images.length === 1) return this.remove(id)
    for (const file of this.imagePaths(id, g.images.find((i) => i.index === index)!))
      rmSync(file, { force: true })
    this.change(id, (draft) => {
      draft.images = draft.images.filter((i) => i.index !== index)
      finalize(draft)
    })
    return true
  }

  // Candidate disk paths for an image: its stored file (legacy "<index>.png" or a
  // smart name), plus both naming schemes so nothing is orphaned by deletion.
  private imagePaths(id: string, image: GeneratedImage) {
    const dir = resolve(this.repo.directory, 'images', id)
    const names = new Set([image.index + '.png'])
    const g = this.repo.read().generations.find((g) => g.id === id)
    if (g) names.add(smartImageFilename(g.params.prompt, id, image.index))
    const stored = this.storedName(id, image)
    if (stored) names.add(stored)
    return [...names].map((name) => resolve(dir, name))
  }

  private storedName(id: string, image: GeneratedImage) {
    const prefix = '/images/' + id + '/'
    if (!image.file?.startsWith(prefix)) return undefined
    let stored: string
    try {
      stored = basename(decodeURIComponent(image.file.slice(prefix.length)))
    } catch {
      return undefined
    }
    return stored && stored !== '.' && stored !== '..' ? stored : undefined
  }

  private imagePath(g: Generation, image: GeneratedImage) {
    const candidates = this.imagePaths(g.id, image)
    const stored = this.storedName(g.id, image)
    if (stored) {
      const file = resolve(this.repo.directory, 'images', g.id, stored)
      if (existsSync(file)) return file
    }
    return candidates.find((file) => existsSync(file)) ?? candidates[0]!
  }

  private enqueue(g: Generation, engine: ImageBackend, files: string[]) {
    const dir = resolve(this.repo.directory, 'images', g.id)
    const { params } = g
    const controller = new AbortController()
    // One local GPU runs one image at a time, so Draw Things defaults to sequential batches.
    const concurrency = Math.min(
      params.batchSize,
      positiveInt(process.env.IMAGE_CONCURRENCY, engine.name === 'draw-things' ? 1 : params.batchSize),
    )
    const timeout = positiveInt(process.env.IMAGE_TIMEOUT_MS, engine.name === 'draw-things' ? 900000 : 300000)
    if (engine.name === 'draw-things') this.progress.set(g.id, new Map())
    const queue = g.images.filter((i) => i.status === 'pending')
    const worker = async () => {
      while (!controller.signal.aborted) {
        const image = queue.shift()
        if (!image) return
        const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(timeout)])
        const update = await this.generate(g, image.index, dir, engine, files, signal)
        this.progress.get(g.id)?.delete(image.index)
        if (controller.signal.aborted) return
        this.change(g.id, (current) => {
          current.images = current.images.map((i) => (i.index === image.index ? update : i))
          finalize(current)
        })
      }
    }
    const finished = Promise.all(Array.from({ length: concurrency }, worker))
      .then(() => {})
      .catch(() => {
        controller.abort()
        console.error('Could not persist generation progress.')
      })
      .finally(() => {
        this.progress.delete(g.id)
        this.jobs.delete(g.id)
      })
    this.jobs.set(g.id, { controller, finished })
  }

  private async generate(
    g: Generation,
    index: number,
    dir: string,
    engine: ImageBackend,
    referenceFiles: string[],
    signal: AbortSignal,
  ): Promise<GeneratedImage> {
    const p = g.params
    const drawThings = engine.name === 'draw-things'
    const size = drawThings ? drawThingsSize(ratioValue(p.aspectRatio)) : mapSize(p.aspectRatio)
    if (engine.name === 'mock') {
      const ratio = ratioValue(p.aspectRatio)
      if (ratio > 1) size.height = Math.round(size.width / ratio)
      if (ratio < 1) size.width = Math.round(size.height * ratio)
    }
    const transform = g.transform
    const name = smartImageFilename(p.prompt, g.id, index)
    if (transform?.action.startsWith('upscale')) {
      Object.assign(
        size,
        engine.name === 'mock'
          ? { width: transform.width * 2, height: transform.height * 2 }
          : drawThings
            ? drawThingsUpscaleSize(ratioValue(p.aspectRatio))
            : upscaleSize(p.aspectRatio),
      )
    }
    const diffusion = drawThings ? compileDiffusionPrompt(p, g.preset) : undefined
    try {
      if (engine.name === 'mock' && size.width * size.height > 16777216)
        throw new BackendError('Mock upscales are limited to 16 megapixels.')
      const dimensions = await engine.generateOne({
        prompt: diffusion?.prompt ?? compilePrompt(p, g.preset, index, transform?.action),
        negativePrompt: diffusion?.negative,
        subjectReferenceCount: p.referenceImageIds.length,
        action: transform?.action,
        size,
        ratio: ratioValue(p.aspectRatio),
        quality: p.speed === 'fast' ? 'low' : 'high',
        referenceFiles,
        onProgress: drawThings ? (progress) => {
          const slots = this.progress.get(g.id)
          if (!slots || signal.aborted) return
          const current = this.repo.read().generations.find((item) => item.id === g.id)
          if (!current || current.status !== 'running') return
          slots.set(index, progress)
          this.publish(current)
        } : undefined,
        signal,
        index,
        outFile: resolve(dir, name),
      })
      signal.throwIfAborted()
      return { index, status: 'done', file: '/images/' + g.id + '/' + encodeURIComponent(name), ...dimensions }
    } catch (e) {
      const error = signal.aborted
        ? 'Generation timed out.'
        : e instanceof BackendError
          ? e.message
          : 'Image generation failed.'
      return { index, status: 'error', error }
    }
  }

  // Step updates are transient. Overlay them for SSE and reconnects without
  // rewriting the entire on-disk library for each diffusion step.
  snapshot(g: Generation): Generation {
    const slots = this.progress.get(g.id)
    if (!slots?.size) return g
    return { ...g, images: g.images.map((image) => {
      const progress = slots.get(image.index)
      return progress && image.status === 'pending' ? { ...image, progress } : image
    }) }
  }

  private publish(g: Generation) {
    this.events.emit('update', this.snapshot(g))
  }

  change(id: string, edit: (g: Generation) => void) {
    const db = this.repo.update((db) => {
      const g = db.generations.find((g) => g.id === id)
      if (g) edit(g)
    })
    const g = db.generations.find((g) => g.id === id)
    if (g) this.publish(g)
    return g
  }

  async remove(id: string) {
    if (!this.repo.read().generations.some((g) => g.id === id)) return false
    const job = this.jobs.get(id)
    job?.controller.abort()
    this.repo.update((db) => {
      db.generations = db.generations.filter((g) => g.id !== id)
    })
    this.events.emit('deleted', id)
    await job?.finished
    await rm(resolve(this.repo.directory, 'images', id), { recursive: true, force: true })
    return true
  }
}
