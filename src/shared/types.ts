export type BackendName = 'codex' | 'openai' | 'mock'

export interface GenerationParams {
  prompt: string
  aspectRatio: string
  stylize: number // 0–1000
  weird: number // 0–1000
  variety: number // 0–100
  mode: 'standard' | 'raw'
  speed: 'fast' | 'quality'
  batchSize: 1 | 2 | 4
  stylePresetId?: string
  excludedStyleReferenceIds?: string[]
  referenceImageIds: string[]
  styleReferenceIds: string[]
}

export type ImageAction = 'vary-subtle' | 'vary-strong' | 'upscale-subtle' | 'upscale-creative'

export interface Generation {
  id: string
  createdAt: string
  params: GenerationParams
  backend: BackendName
  status: 'pending' | 'running' | 'done' | 'partial' | 'error'
  images: GeneratedImage[]
  error?: string
  parentId?: string
  preset?: StylePreset
  action?: 'rerun' | ImageAction
  parentIndex?: number
  // Preserve the operation across reruns even after the original batch is removed.
  transform?: { action: ImageAction; width: number; height: number }
}

export interface GeneratedImage {
  index: number
  status: 'pending' | 'done' | 'error'
  file?: string
  width?: number
  height?: number
  error?: string
  favorite?: boolean
}

export interface StylePreset {
  id: string
  name: string
  description?: string
  promptModifiers: string
  negative: string
  stylize: number
  weird: number
  variety: number
  aspectRatio: string
  mode: GenerationParams['mode']
  styleReferenceIds: string[]
  isDefault?: boolean
  createdAt: string
}

export interface ReferenceImage {
  id: string
  file: string
  kind: 'image' | 'style'
  source?: string
  createdAt: string
}

export interface Settings {
  backend: BackendName
  openaiApiKeyHint?: string
  codexModel?: string
  theme: 'light' | 'dark'
}

export interface StudioStatus {
  backend: BackendName
  mock: boolean
  forcedMock?: boolean
  codex: { loggedIn: boolean; method: string | null }
}
