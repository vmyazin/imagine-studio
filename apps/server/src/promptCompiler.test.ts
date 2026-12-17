import { expect, it } from 'vitest'
import { defaults, ratios } from '@imagine-studio/shared/defaults'
import { compilePrompt, mapSize, upscaleSize } from './promptCompiler.ts'

it.each([
  ['1:1', 1024, 1024],
  ['4:3', 1536, 1024],
  ['3:2', 1536, 1024],
  ['16:9', 1536, 1024],
  ['3:4', 1024, 1536],
  ['2:3', 1024, 1536],
  ['9:16', 1024, 1536],
] as const)('maps %s to the nearest supported size', (ratio, width, height) => {
  expect(mapSize(ratio)).toEqual({ width, height })
})

it('compiles style, subject, exclusions and references without changing inputs', () => {
  const p = {
    ...defaults,
    prompt: '  Valley  ',
    mode: 'raw' as const,
    stylize: 750,
    weird: 900,
    aspectRatio: '3:2',
    referenceImageIds: ['a'],
    styleReferenceIds: ['b'],
  }
  const result = compilePrompt(p, {
    ...defaults,
    name: 'Woodcut',
    id: 'one',
    createdAt: '',
    promptModifiers: 'Wood grain',
    negative: 'type',
  })
  for (const part of [
    'Valley\nWood grain',
    'landscape 3:2',
    'raw',
    'highly stylized',
    'surreal',
    'subject',
    'style only',
    'Avoid: type',
  ]) {
    expect(result).toContain(part)
  }
  expect(p.prompt).toBe('  Valley  ')
})

it('varies only when requested', () => {
  const hints = (variety: number) =>
    new Set([0, 1, 2, 3].map((i) => compilePrompt({ ...defaults, variety }, undefined, i)))
  expect(hints(0).size).toBe(1)
  expect(hints(30).size).toBe(4)
  expect(compilePrompt(defaults)).not.toMatch(/Avoid|variation|raw/)
})

it('combines distinct style pins and labels their positions after subject attachments', () => {
  const result = compilePrompt(
    { ...defaults, referenceImageIds: ['subject'], styleReferenceIds: ['blue', 'red'] },
    {
      ...defaults,
      name: 'Lake',
      id: 'one',
      createdAt: '',
      promptModifiers: 'grain',
      negative: 'text',
      styleReferenceIds: ['blue', 'green', 'subject'],
    },
  )
  expect(result).toContain('first 1 attached image(s) as subject')
  expect(result).toContain('last 3 attached image(s) for style only')
})

it.each(ratios)('maximizes the exact %s upscale within the model limits', (ratio) => {
  const [w, h] = ratio.split(':').map(Number) as [number, number]
  const { width, height } = upscaleSize(ratio)
  expect(width * h).toBe(height * w)
  expect(width % 16).toBe(0)
  expect(height % 16).toBe(0)
  const fits = (x: number, y: number) => Math.max(x, y) <= 3840 && x * y <= 8294400
  expect(fits(width, height)).toBe(true)
  expect(fits(width + w * 16, height + h * 16)).toBe(false)
})
