import { randomUUID } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { Router, type Response } from 'express'
import { z } from 'zod'
import { filterImages } from '@imagine-studio/shared/library'
import multer from 'multer'
import type { Generation, ReferenceImage, StylePreset } from '@imagine-studio/shared/types'
import type { Repository } from './db.ts'
import { GenerationService } from './generations.ts'
import { paramsSchema, presetSchema } from './schemas.ts'

const missing = (res: Response) => res.status(404).json({ error: 'Item not found.' })
const invalid = (res: Response) => res.status(400).json({ error: 'Invalid request.' })

function extension(bytes: Buffer) {
  if (bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) return 'png'
  if (bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) return 'jpg'
  if (bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP') return 'webp'
}

export function studioRoutes(repo: Repository, shutdown?: AbortSignal) {
  const api = Router()
  const service = new GenerationService(repo)
  shutdown?.addEventListener('abort', () => service.stop(), { once: true })
  const find = (id: string) => repo.read().generations.find((g) => g.id === id)
  api.get('/events', (_req, res) => {
    res.set({
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-transform',
      'X-Accel-Buffering': 'no',
    })
    res.flushHeaders()
    // Start the response body immediately, including through the Vite proxy.
    res.write(': connected\n\n')
    const update = (g: Generation) => res.write('data: ' + JSON.stringify(g) + '\n\n')
    const deleted = (id: string) => res.write('event: deleted\ndata: ' + id + '\n\n')
    const keepAlive = setInterval(() => res.write(': ping\n\n'), 15000)
    service.events.on('update', update).on('deleted', deleted)
    res.on('close', () => {
      clearInterval(keepAlive)
      service.events.off('update', update).off('deleted', deleted)
    })
  })
  api.get('/images', (req, res) => {
    const filters = z
      .strictObject({
        q: z.string().optional(),
        favorite: z.enum(['true', 'false']).optional(),
        stylePresetId: z.uuid().optional(),
        aspectRatio: z.string().optional(),
        backend: z.enum(['mock', 'openai', 'codex', 'draw-things']).optional(),
        action: z.enum(['imagine', 'vary', 'upscale', 'rerun']).optional(),
        sort: z.enum(['oldest', 'newest']).optional(),
      })
      .safeParse(req.query)
    if (!filters.success) return invalid(res)
    res.json(filterImages(repo.read().generations, filters.data))
  })
  api.get('/generations', (_req, res) => res.json(repo.read().generations.map((g) => service.snapshot(g))))
  api.post('/generations', (req, res) => {
    const result = paramsSchema.safeParse(req.body)
    if (!result.success) return invalid(res)
    res.status(202).json(service.start(result.data))
  })
  api.get('/generations/:id', (req, res) => {
    const g = find(req.params.id)
    return g ? res.json(service.snapshot(g)) : missing(res)
  })
  api.post('/generations/:id/rerun', (req, res) => {
    const parent = find(req.params.id)
    if (!parent) return missing(res)
    // An optional batchSize overrides the original batch size; otherwise keep it.
    const data = z
      .strictObject({ batchSize: paramsSchema.shape.batchSize.removeDefault().optional() })
      .safeParse(req.body ?? {})
    if (!data.success) return invalid(res)
    const params =
      data.data.batchSize === undefined ? parent.params : { ...parent.params, batchSize: data.data.batchSize }
    res.status(202).json(service.start(params, parent))
  })
  api.delete('/generations/:id', async (req, res) => {
    if (!(await service.remove(req.params.id))) return missing(res)
    res.sendStatus(204)
  })
  api.post('/generations/:id/cancel', async (req, res) => {
    if (!find(req.params.id)) return missing(res)
    res.json(await service.cancel(req.params.id))
  })
  api.post('/generations/:id/images/:index/actions', (req, res) => {
    const parent = find(req.params.id)
    if (!parent) return missing(res)
    const data = z
      .strictObject({
        action: z.enum(['vary-subtle', 'vary-strong', 'upscale-subtle', 'upscale-creative']),
        batchSize: paramsSchema.shape.batchSize,
      })
      .safeParse(req.body)
    if (!data.success) return invalid(res)
    res
      .status(202)
      .json(service.derive(parent, Number(req.params.index), data.data.action, data.data.batchSize))
  })
  api.post('/generations/:id/images/:index/reference', (req, res) => {
    const parent = find(req.params.id)
    if (!parent) return missing(res)
    const kind = req.body?.kind
    if (kind !== 'image' && kind !== 'style') return invalid(res)
    res.json(service.reference(parent, Number(req.params.index), kind))
  })
  api.post('/generations/:id/images/:index/retry', (req, res) => {
    res.status(202).json(service.retry(req.params.id, Number(req.params.index)))
  })
  api.delete('/generations/:id/images/:index', async (req, res) => {
    if (!(await service.removeImage(req.params.id, Number(req.params.index)))) return missing(res)
    res.sendStatus(204)
  })
  api.put('/generations/:id/images/:index', (req, res) => {
    const index = Number(req.params.index)
    if (typeof req.body?.favorite !== 'boolean') return invalid(res)
    if (find(req.params.id)?.images.find((i) => i.index === index)?.status !== 'done') return missing(res)
    res.json(
      service.change(req.params.id, (g) => {
        g.images.find((i) => i.index === index)!.favorite = req.body.favorite
      }),
    )
  })

  const upload = multer({ limits: { fileSize: 16 * 1024 * 1024, files: 1, fields: 1 } })
  const directory = join(repo.directory, 'references')
  mkdirSync(directory, { recursive: true })
  api.post('/references', upload.single('file'), (req, res) => {
    const kind = req.body?.kind ?? 'image'
    if (!req.file || !['image', 'style'].includes(kind)) return invalid(res)
    const ext = extension(req.file.buffer)
    if (!ext) return res.status(400).json({ error: 'Upload a PNG, JPEG or WebP image.' })
    const id = randomUUID()
    const ref: ReferenceImage = { id, file: id + '.' + ext, kind, createdAt: new Date().toISOString() }
    writeFileSync(join(directory, ref.file), req.file.buffer, { flag: 'wx', mode: 0o600 })
    repo.update((db) => {
      db.references.push(ref)
    })
    res.status(201).json(ref)
  })
  api.get('/references', (_req, res) => res.json(repo.read().references.reverse()))
  api.get('/references/:id', (req, res) => {
    const ref = repo.read().references.find((r) => r.id === req.params.id)
    if (!ref) return missing(res)
    res.sendFile(ref.file, { root: directory })
  })

  api.get('/presets', (_req, res) => res.json(repo.read().presets))
  api.get('/presets/:id', (req, res) => {
    const preset = repo.read().presets.find((p) => p.id === req.params.id)
    return preset ? res.json(preset) : missing(res)
  })
  function savePreset(res: Response, body: unknown, id?: string) {
    const db = repo.read()
    const previous = db.presets.find((p) => p.id === id)
    if (id && !previous) return missing(res)
    const fields = previous && presetSchema.strip().parse(previous)
    if (!body || typeof body !== 'object' || Array.isArray(body)) return invalid(res)
    const data = presetSchema.safeParse({ ...fields, ...body })
    if (!data.success || data.data.styleReferenceIds.some((key) => !db.references.some((r) => r.id === key)))
      return invalid(res)
    const preset: StylePreset = {
      ...data.data,
      id: id ?? randomUUID(),
      createdAt: previous?.createdAt ?? new Date().toISOString(),
    }
    repo.update((db) => {
      if (preset.isDefault)
        db.presets.forEach((p) => {
          p.isDefault = false
        })
      db.presets = [preset, ...db.presets.filter((p) => p.id !== id)]
    })
    res.status(id ? 200 : 201).json(preset)
  }
  api.post('/presets', (req, res) => savePreset(res, req.body))
  api.put('/presets/:id', (req, res) => savePreset(res, req.body, req.params.id))
  api.delete('/presets/:id', (req, res) => {
    if (!repo.read().presets.some((p) => p.id === req.params.id)) return missing(res)
    repo.update((db) => {
      db.presets = db.presets.filter((p) => p.id !== req.params.id)
    })
    res.sendStatus(204)
  })
  return api
}
