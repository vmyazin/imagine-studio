import { describe, expect, it } from 'vitest'
import { defaults } from '@imagine-studio/shared/defaults'
import type { GenerationParams } from '@imagine-studio/shared/types'
import { activeFilters, activeFiltersSummary } from './activeFilters.ts'

const params = (patch: Partial<GenerationParams> = {}): GenerationParams => ({ ...defaults, ...patch })

describe('activeFilters', () => {
  it('lists every settings popover field in popover order', () => {
    expect(activeFilters(params()).map((f) => [f.label, f.value])).toEqual([
      ['Aspect ratio', '1:1'],
      ['Stylization', '100'],
      ['Weirdness', '0'],
      ['Variety', '0'],
      ['Mode', 'Standard'],
      ['Speed', 'Fast'],
      ['Batch size', '4'],
    ])
  })

  it('marks every default setting as unmodified', () => {
    expect(activeFilters(params()).every((f) => !f.modified)).toBe(true)
  })

  it('marks only customized settings as modified', () => {
    const filters = activeFilters(
      params({ aspectRatio: '16:9', weird: 250, speed: 'quality', batchSize: 2 }),
    )
    expect(Object.fromEntries(filters.map((f) => [f.key, f.modified]))).toEqual({
      aspectRatio: true,
      stylize: false,
      weird: true,
      variety: false,
      mode: false,
      speed: true,
      batchSize: true,
    })
  })

  it('reflects all supported fields when everything is customized', () => {
    const filters = activeFilters(
      params({
        aspectRatio: '2:3',
        stylize: 700,
        weird: 180,
        variety: 55,
        mode: 'raw',
        speed: 'quality',
        batchSize: 1,
      }),
    )
    expect(filters.every((f) => f.modified)).toBe(true)
    expect(activeFiltersSummary(filters)).toBe(
      'Aspect ratio 2:3, Stylization 700, Weirdness 180, Variety 55, Mode Raw, Speed Quality, Batch size 1',
    )
  })

  it('ignores the prompt, preset and references, which are shown elsewhere', () => {
    const filters = activeFilters(
      params({ prompt: 'a lake', stylePresetId: 'p1', referenceImageIds: ['r1'], styleReferenceIds: ['s1'] }),
    )
    expect(filters.map((f) => f.key)).toEqual([
      'aspectRatio',
      'stylize',
      'weird',
      'variety',
      'mode',
      'speed',
      'batchSize',
    ])
    expect(filters.every((f) => !f.modified)).toBe(true)
  })
})
