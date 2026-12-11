import { ratioValue } from '../src/shared/defaults.ts'
import type { GenerationParams, StylePreset } from '../src/shared/types.ts'

const sizes = [
  { width: 1024, height: 1024 },
  { width: 1536, height: 1024 },
  { width: 1024, height: 1536 },
]

export function mapSize(ratio: string) {
  const target = ratioValue(ratio)
  const distance = (s: (typeof sizes)[number]) => Math.abs(Math.log(s.width / s.height / target))
  return { ...sizes.reduce((a, b) => (distance(a) <= distance(b) ? a : b)) }
}

const variations = [
  'emphasize a clear focal point and balanced framing',
  'explore an asymmetrical composition and directional light',
  'try an intimate viewpoint and tactile detail',
  'explore negative space and a different angle',
]

export function compilePrompt(p: GenerationParams, preset?: StylePreset, index = 0) {
  const ratio = ratioValue(p.aspectRatio)
  return [
    p.prompt.trim(),
    preset?.promptModifiers.trim(),
    `Compose for a ${ratio === 1 ? 'square' : ratio > 1 ? 'landscape' : 'portrait'} ${p.aspectRatio} aspect ratio.`,
    p.mode === 'raw' &&
      'Keep the treatment raw and faithful to the description, with minimal automatic embellishment.',
    p.stylize === 0
      ? 'Use a literal rendering.'
      : p.stylize < 300
        ? 'Use subtle styling.'
        : p.stylize < 700
          ? 'Use expressive styling and deliberate color harmony.'
          : 'Use bold, highly stylized art direction.',
    p.weird > 0 &&
      (p.weird < 300
        ? 'Include a subtly unexpected detail.'
        : p.weird < 700
          ? 'Experiment with unconventional forms.'
          : 'Embrace surreal, dreamlike juxtapositions.'),
    p.variety > 0 &&
      `For this interpretation (${p.variety < 40 ? 'gentle' : p.variety < 75 ? 'distinct' : 'radical'} variation), ${variations[index % variations.length]}.`,
    p.referenceImageIds.length > 0 &&
      `Use the first ${p.referenceImageIds.length} attached image(s) as subject and composition references.`,
    p.styleReferenceIds.length > 0 &&
      `Use the last ${p.styleReferenceIds.length} attached image(s) for style only.`,
    preset?.negative.trim() && 'Avoid: ' + preset.negative.trim(),
  ]
    .filter(Boolean)
    .join('\n')
}
