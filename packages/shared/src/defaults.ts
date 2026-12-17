import type { GenerationParams } from './types.ts'

export const defaultDrawThingsUrl = 'http://127.0.0.1:7860'
export const ratios = ['9:16', '2:3', '3:4', '1:1', '4:3', '3:2', '16:9'] as const
export const defaults: GenerationParams = {
  prompt: '',
  aspectRatio: '1:1',
  stylize: 100,
  weird: 0,
  variety: 0,
  mode: 'standard',
  speed: 'fast',
  batchSize: 4,
  referenceImageIds: [],
  styleReferenceIds: [],
}

export function ratioValue(ratio: string) {
  const [w, h] = ratio.split(':').map(Number)
  return w! / h!
}

// Explicit subjects and per-prompt removals take priority over preset pins.
export function mergeStyles(p: GenerationParams, pins: string[] = []) {
  const excluded = new Set([...p.referenceImageIds, ...(p.excludedStyleReferenceIds ?? [])])
  return Array.from(new Set([...p.styleReferenceIds, ...pins])).filter((id) => !excluded.has(id))
}
