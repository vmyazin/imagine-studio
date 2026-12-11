import { writeFile } from 'node:fs/promises'
import { PhotonImage, crop } from '@cf-wasm/photon/node'
import type { ImageRequest } from './index.ts'

interface SaveOptions {
  // Center-crop to the requested aspect ratio. Codex's built-in image tool
  // sometimes ignores the requested size (live test: 1536x1024 for a 16:9
  // request), which breaks the uniform grid. Pure crop, never a resize.
  fit?: boolean
}

export async function saveImage(
  bytes: Buffer,
  { outFile, size, ratio, signal }: ImageRequest,
  { fit = false }: SaveOptions = {},
) {
  signal.throwIfAborted()
  let image = PhotonImage.new_from_byteslice(bytes)
  try {
    let png = bytes.toString('ascii', 1, 4) === 'PNG' ? bytes : image.get_bytes()
    const width = image.get_width()
    const height = image.get_height()
    const want = ratio ?? size.width / size.height
    if (fit && Math.abs(width / height / want - 1) > 0.02) {
      const cropWidth = Math.min(width, Math.round(height * want))
      const cropHeight = Math.min(height, Math.round(width / want))
      const left = Math.floor((width - cropWidth) / 2)
      const top = Math.floor((height - cropHeight) / 2)
      const cropped = crop(image, left, top, left + cropWidth, top + cropHeight)
      image.free()
      image = cropped
      png = Buffer.from(image.get_bytes())
    }
    await writeFile(outFile, png, { signal })
    return { width: image.get_width(), height: image.get_height() }
  } finally {
    image.free()
  }
}
