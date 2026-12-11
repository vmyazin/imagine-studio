import type { BackendName, ImageAction } from '../../src/shared/types.ts'

export interface ImageSize {
  width: number
  height: number
}

export interface ImageRequest {
  action?: ImageAction
  prompt: string
  size: ImageSize
  // True requested ratio (width / height); size is only the nearest supported size.
  ratio?: number
  quality: 'low' | 'medium' | 'high'
  referenceFiles: string[]
  outFile: string
  // Position of this image within its batch (mock rendering varies siblings by it).
  index?: number
  signal: AbortSignal
}

export interface ImageBackend {
  name: BackendName
  generateOne(req: ImageRequest): Promise<ImageSize>
}

// Only messages authored by the studio can be sent to the browser.
export class BackendError extends Error {}
