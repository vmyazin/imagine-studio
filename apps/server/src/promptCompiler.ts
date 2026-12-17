import { ratioValue, mergeStyles } from '@imagine-studio/shared/defaults'
import type { GenerationParams, StylePreset, ImageAction } from '@imagine-studio/shared/types'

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

// gpt-image-2 accepts multiples of 16 up to 3840 per side and 8,294,400 pixels.
// Use the largest exact ratio within both bounds.
export function upscaleSize(ratio: string) {
  const [w, h] = ratio.split(':').map(Number) as [number, number]
  const step = 16 * Math.floor(Math.min(3840 / Math.max(w, h), Math.sqrt(8294400 / (w * h))) / 16)
  return { width: w * step, height: h * step }
}

// Diffusion models read tags and short phrases, not instructions. Keep the
// prompt clean and send the preset's avoid list as a real negative prompt.
export function compileDiffusionPrompt(p: GenerationParams, preset?: StylePreset) {
  return {
    prompt: [p.prompt.trim(), preset?.promptModifiers.trim()].filter(Boolean).join(', '),
    negative: preset?.negative.trim() ?? '',
  }
}

const directions: Record<ImageAction, string> = {
  'vary-subtle':
    'Keep the composition of the first image. Make subtle variations in color, texture and light.',
  'vary-strong':
    'Reimagine the first image with strong variation in framing, light and palette. Preserve the main subject.',
  'upscale-subtle': 'Upscale the first image faithfully. Preserve the exact composition, details and colors.',
  'upscale-creative':
    'Upscale the first image, creatively enhancing fine detail, intricate textures and edge definition. Preserve the composition.',
}

export function compilePrompt(p: GenerationParams, preset?: StylePreset, index = 0, action?: ImageAction) {
  const styles = mergeStyles(p, preset?.styleReferenceIds)
  const hint =
    action === 'vary-subtle' ? ['warm light', 'cool shadows', 'fine texture', 'soft contrast'] : variations
  const ratio = ratioValue(p.aspectRatio)
  return [
    p.prompt.trim(),
    preset?.promptModifiers.trim(),
    action && directions[action],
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
      !action?.startsWith('upscale') &&
      `For this interpretation (${p.variety < 40 ? 'gentle' : p.variety < 75 ? 'distinct' : 'radical'} variation), ${hint[index % hint.length]}.`,
    p.referenceImageIds.length > 0 &&
      `Use the first ${p.referenceImageIds.length} attached image(s) as subject and composition references.`,
    styles.length > 0 && `Use the last ${styles.length} attached image(s) for style only.`,
    preset?.negative.trim() && 'Avoid: ' + preset.negative.trim(),
  ]
    .filter(Boolean)
    .join('\n')
}
