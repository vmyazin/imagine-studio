import { createHash } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import { basename } from 'node:path'
import { setImmediate, setTimeout as delay } from 'node:timers/promises'
import { PNG } from 'pngjs'
import type { ImageBackend, ImageSize, ImageRequest } from './index.ts'

// Small procedural landscape prints. Heights and reflections share the same
// seeded terrain, so a rerun is reproducible but siblings get different views.
const palettes = [
  '506b9a ffaa83 ffe7a5 db7871 924765 583759 302845 191931',
  '385878 83c5c7 ffe5ac 649ca8 3d7188 27516d 143554 10233b',
  '765d99 ef957f ffd794 da6355 993554 643655 34284d 151936',
  '326387 ef9e72 ffce79 ca6440 963a3e 532c41 222b40 111e32',
]

async function render(size: ImageSize, prompt: string, index: number, signal: AbortSignal) {
  const { width: w, height: h } = size
  const png = new PNG({ width: w, height: h })
  const pixels = png.data
  let seed = createHash('sha256')
    .update(prompt + index)
    .digest()
    .readUInt32LE()
  function random() {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0
    return seed / 4294967296
  }
  const phase = random() * 10
  const abstract = /abstract|ribbon/i.test(prompt)
  const colors = palettes[index % palettes.length]!.split(' ').map((s) => parseInt(s, 16))
  const clamp = (n: number) => Math.max(0, Math.min(255, n))
  function paint(x: number, y: number, a: number, b: number, t: number, light = 0) {
    const offset = (y * w + x) * 4
    const grain = light + (random() + random() - 1) * 15
    pixels[offset] = clamp((a >> 16) * (1 - t) + (b >> 16) * t + grain)
    pixels[offset + 1] = clamp(((a >> 8) & 255) * (1 - t) + ((b >> 8) & 255) * t + grain)
    pixels[offset + 2] = clamp((a & 255) * (1 - t) + (b & 255) * t + grain)
    pixels[offset + 3] = 255
  }
  if (abstract) {
    const inks = [0xff502d, 0x183381, 0xfb9e18, 0x0a766c, 0x161732, 0xffb5b0, 0xffecd6]
    for (let x = 0; x < w; x++) {
      if (x % 96 === 0) await setImmediate(undefined, { signal })
      const u = x / w
      for (let y = 0; y < h; y++) {
        const v = y / h
        const z = 12 + 3 * v + 1.1 * Math.sin(4 * u + phase + 2 * v) + 0.6 * Math.sin(5 * v - 3 * u + phase)
        const band = Math.floor(z)
        const f = z - band
        const c = inks[(band + index * 2) % inks.length]!
        paint(x, y, c, 0xffefdb, Math.pow(f, 4) * 0.67, Math.sin(f * 250) * 6 - 45 * Math.exp(-f * 8))
      }
    }
    return png
  }

  // One-dimensional fractal noise for crags and soft, wind-swept clouds.
  const noise = Float32Array.from({ length: 4096 }, () => random() - 0.5)
  function terrain(x: number, octaves: number) {
    let result = 0
    for (let i = 0; i < octaves; i++) {
      const n = Math.floor(x)
      const f = x - n
      result += (noise[n & 4095]! * (1 - f) + noise[(n + 1) & 4095]! * f) * 0.57 ** i
      x *= 2.07
    }
    return result
  }
  const sun = [0.68, 0.34, 0.48, 0.6][index % 4]! + random() * 0.08 - 0.04
  const elevation = 0.22 + random() * 0.12
  const radius = (0.073 + random() * 0.06) * Math.min(w, h)
  const shore = Math.floor(0.68 * h)
  const ridges = Array.from({ length: 5 }, (_, layer) =>
    Array.from({ length: w }, (_, x) => {
      const u = x / w
      const n = terrain(phase + u * (4 + layer) + 50 * layer, 10)
      const slope = Math.abs(u - sun)
      return Math.min(
        shore,
        Math.floor(h * (0.48 + layer * 0.05 - slope * (0.38 - 0.033 * layer) + n * (0.18 - 0.022 * layer))),
      )
    }),
  )
  for (let x = 0; x < w; x++) {
    // Keep the event loop free to flush earlier siblings and respond to cancellation.
    if (x % 64 === 0) await setImmediate(undefined, { signal })
    const dx = x - sun * w
    const warp = terrain((x / w) * 3, 6)
    for (let y = 0; y < shore; y++) {
      const v = y / h
      const d = Math.hypot(dx, y - elevation * h) / radius
      const clouds = Math.max(0, terrain(phase + v * 18 + warp * 0.32 + (x / w) * 1.1, 7) - 0.09)
      const t = Math.min(1, v * 2.45 + 0.09 * warp + 0.45 * clouds)
      const glow = 65 * Math.exp(-d * 0.83) + clouds * 38
      if (d < 1) paint(x, y, 0xfffbd1, 0xffe9a4, v * 2, 8)
      else if (t < 0.54) paint(x, y, colors[0]!, colors[1]!, t / 0.54, glow)
      else paint(x, y, colors[1]!, colors[2]!, (t - 0.54) / 0.46, glow)
    }
    for (let l = 0; l < ridges.length; l++) {
      const ridge = ridges[l]!
      const top = ridge[x]!
      const slope = (ridge[Math.max(0, x - 6)]! - top) / 10
      for (let y = top; y < shore; y++) {
        const mist = (y - top) / (shore - top)
        const light = Math.max(-12, Math.min(22, slope * (sun - x / w) * 45)) * (1 - mist)
        paint(x, y, colors[l + 3]!, colors[l + 1]!, mist * 0.48, light)
      }
    }
  }

  // Mirror the shoreline with ripples and broken glints of sun.
  for (let y = shore; y < h; y++) {
    if (y % 48 === 0) await setImmediate(undefined, { signal })
    const depth = (y - shore) / (h - shore)
    const shift = (random() - 0.5) * depth * 0.13
    for (let x = 0; x < w; x++) {
      const wave = terrain((x / w) * 25 + y * 1.27, 4)
      const rx = Math.max(0, Math.min(w - 1, Math.floor(x + w * (shift + wave * 0.1) * depth)))
      const ry = Math.max(0, Math.floor(shore - 1 - (y - shore) * (1 + wave * 0.43)))
      const k = (rx + ry * w) * 4
      const mirror = (pixels[k]! << 16) + (pixels[k + 1]! << 8) + pixels[k + 2]!
      const shine = Math.exp(-Math.abs(x / w - sun + shift + wave * 0.075) * 22)
      if (shine + wave > 0.78) paint(x, y, 0xffab53, 0xfffac2, shine)
      else paint(x, y, mirror, colors[1]!, 0.3, wave * 32 + shine * 100 - depth * 22)
    }
  }
  // Pine-covered headlands frame the water.
  for (const side of [1, -1]) {
    const width = (0.22 + random() * 0.4) * w
    for (let i = 0; i < width; i++) {
      const x = side === 1 ? i : w - i - 1
      const edge = 1 - i / width
      const ground = Math.floor(h * (1 - edge * (0.22 + terrain((i / w) * 9, 7) * 0.16)))
      const tree = random() < 0.12 ? h * edge * (0.02 + 0.19 * random() ** 4) : 0
      for (let y = Math.floor(ground - tree); y < h; y++) {
        const branch = y >= ground ? 0 : Math.floor((y - ground + tree) * (0.02 + random() * 0.17))
        for (let j = Math.max(0, x - branch); j <= Math.min(w - 1, x + branch); j++)
          paint(j, y, colors[7]!, 0x020e1a, (y / h) * 0.46)
      }
    }
  }
  return png
}

// Bilinear resampling keeps the selected composition recognizable. Strong
// variations also change the crop and channel balance for each sibling.
async function transform({ referenceFiles, signal, size, action }: ImageRequest, index: number) {
  const src = PNG.sync.read(await readFile(referenceFiles[0]!, { signal }))
  const dst = new PNG(size)
  const strength = action === 'vary-strong' ? 1 : action === 'vary-subtle' ? 0.32 : 0
  const tint = [
    [35, 5, -40],
    [-45, 8, 36],
    [12, -25, 45],
    [-10, 30, -20],
  ][index % 4]!
  const zoom = 1 - strength * (0.07 + index * 0.055)
  const contrast = action === 'upscale-creative' ? 1.13 : 1
  for (let y = 0; y < size.height; y++) {
    if (y % 64 === 0) await setImmediate(undefined, { signal })
    const v = ((y / size.height) * zoom + (1 - zoom) * 0.5) * (src.height - 1)
    for (let x = 0; x < size.width; x++) {
      const u = ((x / size.width) * zoom + (1 - zoom) * (index % 2)) * (src.width - 1)
      const i = (Math.floor(v) * src.width + Math.floor(u)) * 4
      const j = (y * size.width + x) * 4
      const a = u % 1,
        b = v % 1
      const dx = src.width > 1 ? 4 : 0
      const dy = src.height > 1 ? 4 * src.width : 0
      for (let c = 0; c < 4; c++) {
        const top = src.data[i + c]! * (1 - a) + src.data[i + c + dx]! * a
        const bottom = src.data[i + c + dy]! * (1 - a) + src.data[i + c + dy + dx]! * a
        const value = top * (1 - b) + bottom * b
        dst.data[j + c] =
          c === 3 ? value : Math.max(0, Math.min(255, 128 + (value - 128) * contrast + tint[c]! * strength))
      }
    }
  }
  return dst
}

export const mockBackend: ImageBackend = {
  name: 'mock',
  async generateOne(request) {
    const { size, outFile, signal, prompt } = request
    const index = request.index ?? (Number(basename(outFile, '.png')) || 0)
    await delay(300 + index * 560, undefined, { signal })
    const image = request.action ? await transform(request, index) : await render(size, prompt, index, signal)
    const data = PNG.sync.write(image, { deflateLevel: 2 })
    await writeFile(outFile, data, { signal })
    return size
  },
}
