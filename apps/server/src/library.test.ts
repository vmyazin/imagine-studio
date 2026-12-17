import { expect, it } from 'vitest'
import { filterImages } from '@imagine-studio/shared/library'
import { defaults } from '@imagine-studio/shared/defaults'
import type { Generation } from '@imagine-studio/shared/types'

const g: Generation = {
  id: '1',
  createdAt: '2026-01-01',
  backend: 'mock',
  status: 'partial',
  params: { ...defaults, prompt: 'Blue Moon' },
  images: [
    { status: 'error', index: 0 },
    { status: 'done', index: 1, file: 'a.png', favorite: true },
  ],
}
const items: Generation[] = [
  g,
  {
    ...g,
    id: '2',
    createdAt: '2026-01-03',
    action: 'vary-strong',
    backend: 'openai',
    params: { ...defaults, aspectRatio: '16:9', stylePresetId: 'ink', prompt: 'New moon' },
    images: [{ index: 0, status: 'done', file: 'b.png' }],
  },
  { ...g, id: '3', action: 'upscale-subtle', createdAt: '2026-01-02' },
]

it('returns finished images by date and keeps stable indexes without mutating history', () => {
  expect(filterImages(items).map((i) => i.generationId)).toEqual(['2', '3', '1'])
  expect(filterImages(items, { sort: 'oldest' }).map((i) => i.index)).toEqual([1, 1, 0])
  expect(items.map((g) => g.id)).toEqual(['1', '2', '3'])
})
it('composes case-insensitive prompt search with favorites, action, ratio, backend and preset', () => {
  expect(filterImages(items, { q: ' BLUE ', favorite: 'true', action: 'imagine' })).toMatchObject([
    { generationId: '1' },
  ])
  expect(
    filterImages(items, {
      q: 'moon',
      backend: 'openai',
      aspectRatio: '16:9',
      stylePresetId: 'ink',
      action: 'vary',
    }),
  ).toMatchObject([{ generationId: '2' }])
  expect(filterImages(items, { action: 'upscale' })).toMatchObject([{ generationId: '3' }])
  for (const filters of [
    { backend: 'codex' },
    { aspectRatio: '1:2' },
    { stylePresetId: 'other' },
    { q: 'tree' },
    { favorite: 'true', action: 'vary' },
  ])
    expect(filterImages(items, filters)).toEqual([])
})
