import { randomUUID } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { mkdirSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { resolve } from 'node:path'
import type { Generation, GenerationParams, GeneratedImage } from '../src/shared/types.ts'
import { ratioValue } from '../src/shared/defaults.ts'
import { BackendError, type ImageBackend } from './backends/index.ts'
import { codexBackend } from './backends/codex.ts'
import { mockBackend } from './backends/mock.ts'
import { openaiBackend } from './backends/openai.ts'
import type { Repository, StoredSettings } from './db.ts'
import { compilePrompt, mapSize } from './promptCompiler.ts'

function selectBackend(settings: StoredSettings) {
  if (process.env.MOCK_IMAGE_GEN === '1' || settings.backend === 'mock') return mockBackend
  if (settings.backend === 'codex') return codexBackend(settings.codexModel)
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

  start(input: GenerationParams, parent?: Generation) {
    const { settings, presets, references } = this.repo.read()
    const preset = parent?.preset ?? presets.find((p) => p.id === input.stylePresetId)
    if (input.stylePresetId && !preset) throw new InvalidInput('Unknown preset.')
    const params = {
      ...input,
      styleReferenceIds: [...new Set([...input.styleReferenceIds, ...(preset?.styleReferenceIds ?? [])])],
    }
    const ids = [...params.referenceImageIds, ...params.styleReferenceIds]
    if (ids.length > 16) throw new InvalidInput('Use at most 16 references.')
    const files = ids.map((id) => {
      const ref = references.find((r) => r.id === id)
      if (!ref) throw new InvalidInput('Unknown reference.')
      return resolve(this.repo.directory, 'references', ref.file)
    })
    const engine = this.backend(settings)
    const g: Generation = {
      id: randomUUID(),
      createdAt: new Date().toISOString(),
      backend: engine.name,
      params,
      preset,
      status: 'running',
      images: Array.from({ length: params.batchSize }, (_, index) => ({ index, status: 'pending' })),
      ...(parent && { parentId: parent.id, action: 'rerun' }),
    }
    const dir = resolve(this.repo.directory, 'images', g.id)
    mkdirSync(dir, { recursive: true })
    this.repo.update((db) => {
      db.generations.unshift(g)
    })
    this.publish(g)

    const controller = new AbortController()
    const concurrency = Math.min(
      params.batchSize,
      positiveInt(process.env.IMAGE_CONCURRENCY, params.batchSize),
    )
    const timeout = positiveInt(process.env.IMAGE_TIMEOUT_MS, 300000)
    const queue = [...g.images]
    const worker = async () => {
      while (!controller.signal.aborted) {
        const image = queue.shift()
        if (!image) return
        const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(timeout)])
        const update = await this.generate(g, image.index, dir, engine, files, signal)
        if (controller.signal.aborted) return
        this.change(g.id, (current) => {
          current.images[image.index] = update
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
        this.jobs.delete(g.id)
      })
    this.jobs.set(g.id, { controller, finished })
    return g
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
    const size = mapSize(p.aspectRatio)
    if (engine.name === 'mock') {
      const ratio = ratioValue(p.aspectRatio)
      if (ratio > 1) size.height = Math.round(size.width / ratio)
      if (ratio < 1) size.width = Math.round(size.height * ratio)
    }
    try {
      const dimensions = await engine.generateOne({
        prompt: compilePrompt(p, g.preset, index),
        size,
        quality: p.speed === 'fast' ? 'low' : 'high',
        referenceFiles,
        signal,
        outFile: resolve(dir, index + '.png'),
      })
      signal.throwIfAborted()
      return { index, status: 'done', file: `/images/${g.id}/${index}.png`, ...dimensions }
    } catch (e) {
      const error = signal.aborted
        ? 'Generation timed out.'
        : e instanceof BackendError
          ? e.message
          : 'Image generation failed.'
      return { index, status: 'error', error }
    }
  }

  private publish(g: Generation) {
    this.events.emit('update', g)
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
