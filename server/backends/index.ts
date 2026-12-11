import type { BackendName } from '../../src/shared/types.ts'

export interface ImageSize {
  width: number
  height: number
}

export interface ImageRequest {
  prompt: string
  size: ImageSize
  quality: 'low' | 'medium' | 'high'
  referenceFiles: string[]
  outFile: string
  signal: AbortSignal
}

export interface ImageBackend {
  name: BackendName
  generateOne(req: ImageRequest): Promise<ImageSize>
}

function stub(name: BackendName): ImageBackend {
  return {
    name,
    async generateOne() {
      throw new Error('not implemented')
    },
  }
}

// CLI help confirms JSONL. The skill documents $CODEX_HOME/generated_images.
// No live run has verified event fields or copying to a requested output.png.
export const backends: Record<BackendName, ImageBackend> = {
  codex: stub('codex'),
  openai: stub('openai'),
  mock: stub('mock'),
}
