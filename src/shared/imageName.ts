import { sha256 } from './sha256.ts'

// Smart image names: up to four descriptive words from the prompt plus a
// deterministic 8-digit number, e.g. "vending-machine-apples-83839874".
export const MAX_SLUG_WORDS = 4
const MAX_WORD_LENGTH = 32

const STOPWORDS = new Set([
  'a', 'an', 'the', 'of', 'in', 'on', 'at', 'to', 'for', 'with', 'and', 'or', 'by', 'from', 'into', 'onto',
  'is', 'are', 'was', 'were', 'be', 'been', 'that', 'this', 'these', 'those', 'as', 'it', 'its', 'very',
  'really', 'just', 'some', 'photo', 'image', 'picture',
])

export function slugifyPrompt(prompt: string): string {
  const words =
    prompt
      .normalize('NFKD')
      .replace(/\p{M}+/gu, '')
      .toLowerCase()
      .replace(/['\u2019`]/g, '')
      .normalize('NFKC')
      .match(/[\p{L}\p{N}]+/gu) ?? []
  const meaningful = words.filter((w) => !STOPWORDS.has(w))
  // Short or filler-only prompts keep their words instead of collapsing to nothing.
  const kept = meaningful.length ? meaningful : words
  const deduped = kept.filter((w, i) => w !== kept[i - 1]).map((w) => w.slice(0, MAX_WORD_LENGTH))
  return deduped.slice(0, MAX_SLUG_WORDS).join('-') || 'image'
}

// Seed that uniquely identifies one image slot, stable across retries.
export function imageSeed(generationId: string, index: number) {
  return generationId + ':' + index
}

// First 32 bits of SHA-256, reduced to exactly 8 decimal digits.
export function imageHash(seed: string) {
  const d = sha256(seed)
  const value = ((d[0]! << 24) | (d[1]! << 16) | (d[2]! << 8) | d[3]!) >>> 0
  return String(value % 100000000).padStart(8, '0')
}

export function smartImageFilename(prompt: string, generationId: string, index: number) {
  return slugifyPrompt(prompt) + '-' + imageHash(imageSeed(generationId, index)) + '.png'
}

// Download names for a set of images (single or bulk ZIP). Names come from each
// image's own prompt and seed, so legacy images get smart names too. If two
// entries would share a name, later ones get "-2", "-3", ... before ".png".
export function uniqueDownloadNames(items: { prompt: string; generationId: string; index: number }[]) {
  const used = new Set<string>()
  return items.map((item) => {
    const base = smartImageFilename(item.prompt, item.generationId, item.index).slice(0, -4)
    let name = base
    for (let n = 2; used.has(name); n++) name = base + '-' + n
    used.add(name)
    return name + '.png'
  })
}
