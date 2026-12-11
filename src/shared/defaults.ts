import type { GenerationParams } from './types.ts'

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
