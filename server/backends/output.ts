import { writeFile } from 'node:fs/promises'
import { PhotonImage } from '@cf-wasm/photon/node'
import type { ImageRequest } from './index.ts'

export async function saveImage(bytes: Buffer, { outFile, signal }: ImageRequest) {
  signal.throwIfAborted()
  const image = PhotonImage.new_from_byteslice(bytes)
  try {
    const png = bytes.toString('ascii', 1, 4) === 'PNG' ? bytes : image.get_bytes()
    await writeFile(outFile, png, { signal })
    return { width: image.get_width(), height: image.get_height() }
  } finally {
    image.free()
  }
}
