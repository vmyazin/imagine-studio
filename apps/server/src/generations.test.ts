import { mkdirSync, writeFileSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PNG } from 'pngjs'
import type { ImageRequest } from './backends/index.ts'
import { beforeEach, expect, it, vi } from 'vitest'
import { defaults } from '@imagine-studio/shared/defaults'
import type { Generation } from '@imagine-studio/shared/types'
import { mockBackend } from './backends/mock.ts'
import { openRepository, type Repository } from './db.ts'
import { GenerationService } from './generations.ts'
import { smartImageFilename } from '@imagine-studio/shared/imageName'

let repo: Repository
beforeEach(() => {
  vi.stubEnv('MOCK_IMAGE_GEN', '1')
  vi.stubEnv('IMAGE_CONCURRENCY', '4')
  vi.stubEnv('IMAGE_TIMEOUT_MS', '30000')
  const directory = mkdtempSync(join(tmpdir(), 'studio-'))
  repo = openRepository(directory)
  return () => rmSync(directory, { recursive: true, force: true })
})

const params = { ...defaults, prompt: 'A quiet lake', aspectRatio: '16:9' }

it('streams progressive updates and persists four real PNGs', async () => {
  const service = new GenerationService(repo)
  const progress: number[] = []
  service.events.on('update', (g: Generation) => progress.push(g.images.filter((i) => i.file).length))
  const job = service.start(params)
  expect(job.status).toBe('running')
  await vi.waitFor(() => expect(repo.read().generations[0]?.status).toBe('done'), { timeout: 15000 })
  expect(progress).toEqual([0, 1, 2, 3, 4])
  const dir = join(repo.directory, 'images', job.id)
  const saved = repo.read().generations[0]!
  expect(readdirSync(dir).sort()).toEqual(
    [0, 1, 2, 3].map((i) => smartImageFilename(params.prompt, job.id, i)).sort(),
  )
  expect(saved.images.map((i) => i.file).sort()).toEqual(
    [0, 1, 2, 3].map((i) => '/images/' + job.id + '/' + smartImageFilename(params.prompt, job.id, i)).sort(),
  )
  for (const file of readdirSync(dir)) {
    const png = readFileSync(join(dir, file))
    expect(png.toString('ascii', 1, 4)).toBe('PNG')
    expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([1536, 864])
  }
}, 20000)

it('keeps successful siblings and limits concurrent work', async () => {
  vi.stubEnv('IMAGE_CONCURRENCY', '2')
  let active = 0,
    peak = 0
  const service = new GenerationService(repo, () => ({
    name: 'mock',
    async generateOne(request) {
      peak = Math.max(peak, ++active)
      try {
        if (request.index === 1) throw new Error('private diagnostic')
        return await mockBackend.generateOne({ ...request, size: { width: 64, height: 64 } })
      } finally {
        active--
      }
    },
  }))
  service.start(params)
  await vi.waitFor(() => expect(repo.read().generations[0]?.status).toBe('partial'), { timeout: 4000 })
  expect(peak).toBe(2)
  expect(repo.read().generations[0]?.images.map((i) => i.status)).toEqual(['done', 'error', 'done', 'done'])
  expect(JSON.stringify(repo.read())).not.toContain('private diagnostic')
})

it('cancels pending work and deletes the batch', async () => {
  const service = new GenerationService(repo)
  const g = service.start(params)
  expect(await service.remove(g.id)).toBe(true)
  expect(repo.read().generations).toEqual([])
  expect(readdirSync(join(repo.directory, 'images'))).toEqual([])
})

it('finishes as error after all images time out', async () => {
  vi.stubEnv('IMAGE_TIMEOUT_MS', '10')
  new GenerationService(repo).start(params)
  await vi.waitFor(() =>
    expect(repo.read().generations[0]).toMatchObject({
      status: 'error',
      error: 'Generation timed out.',
    }),
  )
})

function recorder(name: 'mock' | 'openai' = 'mock') {
  const calls: ImageRequest[] = []
  const service = new GenerationService(repo, () => ({
    name,
    async generateOne(req) {
      calls.push(req)
      writeFileSync(req.outFile, PNG.sync.write(new PNG({ width: 8, height: 4 })))
      return req.size
    },
  }))
  return { service, calls }
}
async function completed(id: string) {
  const get = () => repo.read().generations.find((g) => g.id === id)!
  await vi.waitFor(() => expect(get().status).toBe('done'))
  return get()
}

it.each(['vary-subtle', 'vary-strong'] as const)(
  'anchors %s to the selected slot and uses the requested batch size',
  async (action) => {
    const { service, calls } = recorder()
    const parent = await completed(service.start(params).id)
    calls.length = 0
    const child = await completed(service.derive(parent, 2, action, 2).id)
    expect(child).toMatchObject({
      parentId: parent.id,
      parentIndex: 2,
      action,
      params: { batchSize: 2, variety: action === 'vary-strong' ? 85 : 15 },
    })
    expect(calls).toHaveLength(2)
    expect(calls[0]!.prompt).toMatch(action === 'vary-subtle' ? /subtle variations/ : /strong variation/)
    expect(calls[0]!.prompt).not.toBe(calls[1]!.prompt)
    const ref = repo.read().references[0]!
    expect(ref.source).toBe(parent.images[2]!.file)
    expect(calls[0]!.referenceFiles).toEqual([join(repo.directory, 'references', ref.file)])
    await service.remove(parent.id)
    expect(readFileSync(calls[0]!.referenceFiles[0]!)).toEqual(
      PNG.sync.write(new PNG({ width: 8, height: 4 })),
    )
    expect(service.derive(child, 0, action).images).toHaveLength(4)
    await completed(repo.read().generations[0]!.id)
  },
)

it.each(['mock', 'openai'] as const)(
  'upscales with one high quality reference edit using %s sizing',
  async (name) => {
    const { service, calls } = recorder(name)
    const parent = await completed(service.start({ ...params, batchSize: 1 }).id)
    const child = await completed(service.derive(parent, 0, 'upscale-creative').id)
    expect(child).toMatchObject({
      parentId: parent.id,
      action: 'upscale-creative',
      params: { batchSize: 1, speed: 'quality' },
    })
    expect(calls).toHaveLength(2)
    expect(calls[1]!.referenceFiles).toHaveLength(1)
    expect(calls[1]!.quality).toBe('high')
    expect(calls[1]!.prompt).toContain('fine detail')
    expect(calls[1]!.size).toEqual(
      name === 'mock' ? { width: 3072, height: 1728 } : { width: 3840, height: 2160 },
    )
    await completed(service.start(child.params, child).id)
    expect(calls[2]!.prompt).toBe(calls[1]!.prompt)
    expect(calls[2]!.size).toEqual(calls[1]!.size)
  },
)

it('merges pinned and user styles after subjects, respecting role changes and per-prompt removals', async () => {
  const { service, calls } = recorder()
  const ids = ['a', 'b', 'c', 'd']
  mkdirSync(join(repo.directory, 'references'))
  repo.update((db) => {
    db.references = ids.map((id) => ({
      id,
      file: id + '.png',
      kind: id === 'a' ? 'image' : 'style',
      createdAt: '',
    }))
    db.presets.push({
      ...defaults,
      name: 'Sun',
      createdAt: '',
      id: 'sun',
      promptModifiers: 'glow',
      negative: 'type',
      styleReferenceIds: ['a', 'b', 'c', 'd'],
    })
  })
  const g = await completed(
    service.start({
      ...params,
      batchSize: 1,
      stylePresetId: 'sun',
      referenceImageIds: ['a'],
      styleReferenceIds: ['c'],
      excludedStyleReferenceIds: ['d'],
    }).id,
  )
  expect(g.params.styleReferenceIds).toEqual(['c', 'b'])
  expect(calls[0]!.referenceFiles).toEqual(
    ['a', 'c', 'b'].map((id) => join(repo.directory, 'references', id + '.png')),
  )
  expect(calls[0]!.prompt).toContain('first 1 attached image(s) as subject')
  expect(calls[0]!.prompt).toContain('last 2 attached image(s) for style only')
})

it('retries just one failed index and preserves completed sibling files and favorites', async () => {
  const calls: string[] = []
  const service = new GenerationService(repo, () => ({
    name: 'mock',
    async generateOne(req) {
      calls.push(req.outFile)
      if (calls.length === 2) throw new Error()
      return req.size
    },
  }))
  const { id } = service.start({ ...params, batchSize: 2 })
  await vi.waitFor(() => expect(repo.read().generations[0]?.status).toBe('partial'))
  service.change(id, (g) => {
    g.images[0]!.favorite = true
  })
  expect(() => service.retry(id, 0)).toThrow()
  expect(service.retry(id, 1).status).toBe('running')
  const g = await completed(id)
  expect(calls).toHaveLength(3)
  expect(calls[2]).toBe(calls[1])
  expect(g.images[0]?.favorite).toBe(true)
  expect(g.error).toBeUndefined()
})

it('removes one file without renumbering the remaining images', async () => {
  const { service } = recorder()
  const g = await completed(service.start({ ...params, batchSize: 2 }).id)
  await service.removeImage(g.id, 0)
  expect(readdirSync(join(repo.directory, 'images', g.id))).toEqual([smartImageFilename(params.prompt, g.id, 1)])
  expect(repo.read().generations[0]?.images.map((i) => i.index)).toEqual([1])
  await service.removeImage(g.id, 1)
  expect(repo.read().generations).toEqual([])
})

it('streams per-image progress, restores snapshots and discards steps on cancel', async () => {
  vi.stubEnv('IMAGE_CONCURRENCY', '2')
  const pending: ImageRequest[] = []
  const service = new GenerationService(repo, () => ({
    name: 'draw-things',
    generateOne(req) {
      pending.push(req)
      return new Promise((_, reject) => req.signal.addEventListener('abort', () => reject(req.signal.reason)))
    },
  }))
  const updates: Generation[] = []
  service.events.on('update', (g) => updates.push(g))
  const job = service.start(params)
  const first = { stage: 'sampling', step: 4, total: 12 } as const
  pending[0]!.onProgress!(first)
  pending[1]!.onProgress!({ stage: 'preparing' })
  const current = service.snapshot(job)
  expect(current.images.map((i) => i.progress)).toEqual([first, { stage: 'preparing' }, undefined, undefined])
  expect(updates.at(-1)).toEqual(current)
  expect(repo.read().generations[0]!.images[0]).not.toHaveProperty('progress')
  await service.cancel(job.id)
  pending[0]!.onProgress!(first)
  expect(updates.at(-1)?.status).toBe('error')
  expect(updates.at(-1)?.images.every((i) => !i.progress)).toBe(true)
  expect(service.snapshot(job)).toEqual(job)
})
