import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, expect, it, vi } from 'vitest'
import { defaults } from '../src/shared/defaults.ts'
import type { Generation } from '../src/shared/types.ts'
import { mockBackend } from './backends/mock.ts'
import { openRepository, type Repository } from './db.ts'
import { GenerationService } from './generations.ts'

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
  expect(readdirSync(dir).sort()).toEqual(['0.png', '1.png', '2.png', '3.png'])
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
        if (request.outFile.endsWith('1.png')) throw new Error('private diagnostic')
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
