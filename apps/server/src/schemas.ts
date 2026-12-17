import { z } from 'zod'
import { defaults, ratios } from '@imagine-studio/shared/defaults'

const ids = z.array(z.uuid()).max(16)
const style = {
  stylize: z.int().min(0).max(1000).default(defaults.stylize),
  weird: z.int().min(0).max(1000).default(0),
  variety: z.int().min(0).max(100).default(0),
  aspectRatio: z.enum(ratios).default('1:1'),
  mode: z.enum(['standard', 'raw']).default('standard'),
  styleReferenceIds: ids.default([]),
}
export const presetSchema = z.strictObject({
  ...style,
  name: z.string().trim().min(1).max(80),
  description: z.string().trim().max(500).default(''),
  promptModifiers: z.string().trim().max(1500).default(''),
  negative: z.string().trim().max(1500).default(''),
  isDefault: z.boolean().optional(),
})
export const paramsSchema = z.strictObject({
  ...style,
  prompt: z.string().trim().min(1).max(4000),
  excludedStyleReferenceIds: ids.optional(),
  stylePresetId: z.uuid().optional(),
  speed: z.enum(['fast', 'quality']).default('fast'),
  batchSize: z.union([z.literal(1), z.literal(2), z.literal(4)]).default(4),
  referenceImageIds: ids.default([]),
})
