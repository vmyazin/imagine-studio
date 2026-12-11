import { expect, it } from 'vitest'
import { defaults } from '../src/shared/defaults.ts'
import { compilePrompt, mapSize } from './promptCompiler.ts'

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
