import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { once } from 'node:events'
import { PNG } from 'pngjs'
import { unzipSync, zipSync } from 'fflate'
import { beforeEach, expect, it, vi } from 'vitest'
import { defaults } from '@imagine-studio/shared/defaults'
import {
  imageHash,
  imageSeed,
  slugifyPrompt,
  smartImageFilename,
  uniqueDownloadNames,
} from '@imagine-studio/shared/imageName'
import { sha256 } from '@imagine-studio/shared/sha256'
import type { Generation } from '@imagine-studio/shared/types'
import { createApp } from './app.ts'
import { openRepository, type Repository } from './db.ts'
import { GenerationService } from './generations.ts'

it('caps slugs at four words and drops filler words', () => {
  expect(slugifyPrompt('a photo of a vending machine full of apples')).toBe('vending-machine-full-apples')
  expect(slugifyPrompt('a beautiful sunset over the mountains with a lake and trees')).toBe(
    'beautiful-sunset-over-mountains',
  )
  expect(slugifyPrompt('one two three four five six').split('-')).toHaveLength(4)
})

it('keeps short prompts intact', () => {
  expect(slugifyPrompt('red apple')).toBe('red-apple')
  expect(slugifyPrompt('a red apple')).toBe('red-apple')
  expect(slugifyPrompt('the photo')).toBe('the-photo')
})

it('normalizes punctuation, Unicode and emoji', () => {
  expect(slugifyPrompt('Café crème brûlée!!')).toBe('cafe-creme-brulee')
  expect(slugifyPrompt('Don’t stop, neon-lit street / rain')).toBe('dont-stop-neon-lit')
  expect(slugifyPrompt('東京 tower at night ✨')).toBe('東京-tower-night')
  expect(slugifyPrompt('apple, apple; APPLE tree')).toBe('apple-tree')
})

it('falls back to "image" when no words remain', () => {
  expect(slugifyPrompt('')).toBe('image')
  expect(slugifyPrompt('!!! ??? ...')).toBe('image')
  expect(slugifyPrompt('🍎✨🚀')).toBe('image')
})

it('produces an exact 8-digit zero-padded hash from SHA-256', () => {
  for (let i = 0; i < 200; i++) expect(imageHash('seed-' + i)).toMatch(/^\d{8}$/)
  const seed = imageSeed('gen', 2)
  const digest = createHash('sha256').update(seed).digest()
  expect(Buffer.from(sha256(seed))).toEqual(digest)
  expect(imageHash(seed)).toBe(String(digest.readUInt32BE(0) % 100000000).padStart(8, '0'))
  // Leading zeros are kept.
  let small = ''
  for (let i = 0; !small && i < 100000; i++) if (imageHash('s' + i) < '10000000') small = imageHash('s' + i)
  expect(small).toMatch(/^0\d{7}$/)
  expect(imageHash(seed)).toBe(imageHash(seed))
})

it('gives every image in a batch a distinct hash and the expected format', () => {
  const names = [0, 1, 2, 3].map((i) => smartImageFilename('a photo of a vending machine full of apples', 'g1', i))
  expect(new Set(names).size).toBe(4)
  for (const name of names) expect(name).toMatch(/^vending-machine-full-apples-\d{8}\.png$/)
})

it('avoids duplicate ZIP entry names', () => {
  const item = { prompt: 'red apple', generationId: 'same', index: 0 }
  expect(uniqueDownloadNames([item, item, item])).toEqual([
    smartImageFilename('red apple', 'same', 0),
    smartImageFilename('red apple', 'same', 0).replace('.png', '-2.png'),
    smartImageFilename('red apple', 'same', 0).replace('.png', '-3.png'),
  ])
})

let repo: Repository
beforeEach(() => {
  vi.stubEnv('MOCK_IMAGE_GEN', '1')
  vi.stubEnv('IMAGE_CONCURRENCY', '4')
  const directory = mkdtempSync(join(tmpdir(), 'studio-names-'))
  repo = openRepository(directory)
  return () => rmSync(directory, { recursive: true, force: true })
})

const png = () => PNG.sync.write(new PNG({ width: 8, height: 4 }))

async function serve() {
  const server = createApp(repo, async () => ({ loggedIn: false, method: null })).listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('Missing address')
  return { url: 'http://127.0.0.1:' + address.port, close: () => server.close() }
}

it('saves new images on disk and in db.json under smart names', async () => {
  const service = new GenerationService(repo, () => ({
    name: 'mock',
    async generateOne(req) {
      writeFileSync(req.outFile, png())
      return req.size
    },
  }))
  const job = service.start({ ...defaults, prompt: 'a photo of a vending machine full of apples', batchSize: 4 })
  await vi.waitFor(() => expect(repo.read().generations[0]?.status).toBe('done'))
  const g = repo.read().generations[0]!
  const expected = [0, 1, 2, 3].map((i) => smartImageFilename(g.params.prompt, job.id, i))
  expect(readdirSync(join(repo.directory, 'images', job.id)).sort()).toEqual([...expected].sort())
  expect(g.images.map((i) => i.file).sort()).toEqual(expected.map((n) => '/images/' + job.id + '/' + n).sort())
  expect(new Set(expected).size).toBe(4)

  const { url, close } = await serve()
  try {
    for (const image of g.images) {
      const res = await fetch(url + image.file)
      expect(res.status).toBe(200)
      expect(res.headers.get('content-type')).toBe('image/png')
    }
  } finally {
    close()
  }
})

it('names single downloads from the Lightbox and Organize with the smart filename', async () => {
  const { readFileSync } = await import('node:fs')
  const gallery = readFileSync('apps/web/src/Gallery.tsx', 'utf8')
  const organize = readFileSync('apps/web/src/Organize.tsx', 'utf8')
  expect(gallery).toContain('download={smartImageFilename(g.params.prompt, g.id, image.index)}')
  expect(organize).toContain('download={smartImageFilename(i.prompt, i.generationId, i.index)}')
  expect(gallery + organize).not.toContain("'imagine-'")
  // Legacy records get smart download names without touching their disk file.
  expect(smartImageFilename('red apple', 'legacy-id', 1)).toMatch(/^red-apple-\d{8}\.png$/)
})

it('packages bulk ZIP downloads with smart, unique entry names', () => {
  const items = [
    { prompt: 'a photo of a vending machine full of apples', generationId: 'a', index: 0 },
    { prompt: 'a photo of a vending machine full of apples', generationId: 'a', index: 1 },
    { prompt: 'red apple', generationId: 'legacy', index: 3 },
    { prompt: 'red apple', generationId: 'legacy', index: 3 },
  ]
  const names = uniqueDownloadNames(items)
  expect(new Set(names).size).toBe(4)
  expect(names[0]).toMatch(/^vending-machine-full-apples-\d{8}\.png$/)
  expect(names[2]).toMatch(/^red-apple-\d{8}\.png$/)
  expect(names[3]).toBe(names[2]!.replace('.png', '-2.png'))
  const files: Record<string, Uint8Array> = {}
  names.forEach((n, i) => (files[n] = new Uint8Array([i])))
  const entries = unzipSync(zipSync(files, { level: 0 }))
  expect(Object.keys(entries).sort()).toEqual([...names].sort())
})

it('keeps legacy "<index>.png" records working for serving, references, vary and deletion', async () => {
  const id = 'legacy-generation'
  const dir = join(repo.directory, 'images', id)
  mkdirSync(dir, { recursive: true })
  for (const i of [0, 1]) writeFileSync(join(dir, i + '.png'), png())
  const legacy: Generation = {
    id,
    createdAt: new Date().toISOString(),
    backend: 'mock',
    params: { ...defaults, prompt: 'red apple', batchSize: 2 },
    status: 'done',
    images: [0, 1].map((index) => ({
      index,
      status: 'done' as const,
      file: '/images/' + id + '/' + index + '.png',
      width: 8,
      height: 4,
    })),
  }
  repo.update((db) => {
    db.generations.push(legacy)
  })
  const { url, close } = await serve()
  try {
    expect((await fetch(url + legacy.images[0]!.file)).status).toBe(200)
  } finally {
    close()
  }
  const calls: string[] = []
  const service = new GenerationService(repo, () => ({
    name: 'mock',
    async generateOne(req) {
      calls.push(...req.referenceFiles)
      writeFileSync(req.outFile, png())
      return req.size
    },
  }))
  const child = service.derive(legacy, 0, 'vary-subtle', 1)
  await vi.waitFor(() => expect(repo.read().generations.find((g) => g.id === child.id)?.status).toBe('done'))
  expect(calls).toHaveLength(1)
  // The derived batch uses smart names.
  const saved = repo.read().generations.find((g) => g.id === child.id)!
  expect(saved.images[0]!.file).toBe(
    '/images/' + child.id + '/' + smartImageFilename('red apple', child.id, 0),
  )
  expect(await service.removeImage(id, 0)).toBe(true)
  expect(readdirSync(dir)).toEqual(['1.png'])
  expect(await service.removeImage(id, 1)).toBe(true)
  expect(existsSync(dir)).toBe(false)
})
