export type BackendName = 'codex' | 'openai' | 'draw-things' | 'mock'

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

export type RenderProgress =
  | { stage: 'preparing' | 'rendering' | 'saving' }
  | { stage: 'sampling'; step: number; total: number }

export interface GeneratedImage {
  progress?: RenderProgress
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
  // Draw Things server. Present once saved or when DRAW_THINGS_URL is set.
  drawThingsUrl?: string
  drawThingsUrlFromEnv?: boolean
  theme: 'light' | 'dark'
}

export interface DrawThingsStatus {
  connected: boolean
  url: string
  // Model currently loaded in the Draw Things app, when it reports one.
  model?: string
  error?: string
  hint?: string
}

export interface StudioStatus {
  backend: BackendName
  mock: boolean
  forcedMock?: boolean
  codex: { loggedIn: boolean; method: string | null }
  // Only probed while Draw Things is the selected backend (or on request).
  drawThings?: DrawThingsStatus
}
