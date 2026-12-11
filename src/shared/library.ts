import type { Generation } from './types.ts'

export interface ImageFilters {
  q?: string
  favorite?: string
  stylePresetId?: string
  aspectRatio?: string
  backend?: string
  action?: string
  sort?: string
}

export function filterImages(generations: Generation[], filters: ImageFilters = {}) {
  const { q, favorite, stylePresetId, aspectRatio, backend, action, sort } = filters
  const search = q?.trim().toLowerCase()
  return generations
    .flatMap((g) => {
      const p = g.params
      const type = g.action?.split('-')[0] ?? 'imagine'
      if (
        (search && !p.prompt.toLowerCase().includes(search)) ||
        (stylePresetId && p.stylePresetId !== stylePresetId) ||
        (aspectRatio && p.aspectRatio !== aspectRatio) ||
        (backend && g.backend !== backend) ||
        (action && action !== type && !(action === 'imagine' && type === 'rerun'))
      )
        return []
      return g.images
        .filter((i) => i.status === 'done' && i.file && (favorite !== 'true' || i.favorite))
        .map((i) => ({
          ...i,
          generationId: g.id,
          createdAt: g.createdAt,
          prompt: p.prompt,
          aspectRatio: p.aspectRatio,
          stylePresetId: p.stylePresetId,
          backend: g.backend,
          action: g.action,
        }))
    })
    .sort((a, b) => (sort === 'oldest' ? 1 : -1) * a.createdAt.localeCompare(b.createdAt))
}
