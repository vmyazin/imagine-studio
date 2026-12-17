import type { BackendName, ImageAction, RenderProgress } from '@imagine-studio/shared/types'

export interface ImageSize {
  width: number
  height: number
}

export interface ImageRequest {
  action?: ImageAction
  prompt: string
  // Negative prompt for diffusion backends that take one (Draw Things).
  negativePrompt?: string
  size: ImageSize
  // True requested ratio (width / height); size is only the nearest supported size.
  ratio?: number
  quality: 'low' | 'medium' | 'high'
  referenceFiles: string[]
  // How many leading referenceFiles are subject images; the rest are style references.
  subjectReferenceCount?: number
  outFile: string
  // Position of this image within its batch (mock rendering varies siblings by it).
  index?: number
  onProgress?: (progress: RenderProgress) => void
  signal: AbortSignal
}

export interface ImageBackend {
  name: BackendName
  generateOne(req: ImageRequest): Promise<ImageSize>
}

// Only messages authored by the studio can be sent to the browser.
export class BackendError extends Error {}
