import { afterEach, describe, expect, it, vi } from 'vitest'
import { copyTextToClipboard, pastedImages } from './clipboard.ts'

describe('pastedImages', () => {
  const image = new File(['image'], 'screenshot.png', { type: 'image/png' })
  const text = new File(['notes'], 'notes.txt', { type: 'text/plain' })
  const item = { kind: 'file', type: image.type, getAsFile: () => image }

  it('keeps image order and does not duplicate files also exposed as items', () => {
    const photo = new File(['photo'], 'photo.jpg', { type: 'image/jpeg' })
    const data = { files: [image, text, photo], items: [item] } as unknown as DataTransfer
    expect(pastedImages(data)).toEqual([image, photo])
  })

  it('reads file items when the file list is empty and skips unavailable files', () => {
    const items = [{ ...item, getAsFile: () => null }, item]
    expect(pastedImages({ files: [], items } as unknown as DataTransfer)).toEqual([image])
  })

  it('leaves normal text and HTML pastes alone', () => {
    const items = [{ kind: 'string', type: 'text/plain' }, { kind: 'string', type: 'text/html' }]
    expect(pastedImages({ files: [], items } as unknown as DataTransfer)).toEqual([])
    expect(pastedImages(null)).toEqual([])
  })
})

interface FakeArea {
  value: string
  style: Record<string, string>
  attrs: Record<string, string>
  removed: boolean
  selected: boolean
  setAttribute(name: string, value: string): void
  focus(): void
  select(): void
  setSelectionRange(): void
  remove(): void
}

function fakeDocument(execResult: boolean | (() => boolean)) {
  const areas: FakeArea[] = []
  const previous = { focused: false, focus: () => (previous.focused = true) }
  const doc = {
    activeElement: previous,
    body: {
      appendChild(node: FakeArea) {
        areas.push(node)
      },
    },
    createElement: () => {
      const area: FakeArea = {
        value: '',
        style: {},
        attrs: {},
        removed: false,
        selected: false,
        setAttribute(name, value) {
          this.attrs[name] = value
        },
        focus() {},
        select() {
          this.selected = true
        },
        setSelectionRange() {},
        remove() {
          this.removed = true
        },
      }
      return area
    },
    execCommand: vi.fn(() => (typeof execResult === 'function' ? execResult() : execResult)),
  }
  vi.stubGlobal('document', doc)
  return { doc, areas, previous }
}

afterEach(() => vi.unstubAllGlobals())

describe('copyTextToClipboard', () => {
  it('uses navigator.clipboard.writeText in a secure context', async () => {
    const writeText = vi.fn(async () => {})
    vi.stubGlobal('navigator', { clipboard: { writeText } })
    vi.stubGlobal('window', { isSecureContext: true })
    const { doc } = fakeDocument(true)
    await expect(copyTextToClipboard('a red fox')).resolves.toBe(true)
    expect(writeText).toHaveBeenCalledWith('a red fox')
    expect(doc.execCommand).not.toHaveBeenCalled()
  })

  it('falls back to a hidden textarea when the Clipboard API rejects', async () => {
    const writeText = vi.fn(async () => {
      throw new Error('NotAllowedError')
    })
    vi.stubGlobal('navigator', { clipboard: { writeText } })
    vi.stubGlobal('window', { isSecureContext: true })
    const { doc, areas, previous } = fakeDocument(true)
    await expect(copyTextToClipboard('line one\nline two')).resolves.toBe(true)
    expect(doc.execCommand).toHaveBeenCalledWith('copy')
    expect(areas).toHaveLength(1)
    expect(areas[0]!.value).toBe('line one\nline two')
    expect(areas[0]!.selected).toBe(true)
    expect(areas[0]!.removed).toBe(true)
    expect(previous.focused).toBe(true)
  })

  it('falls back when navigator.clipboard is unavailable (non-secure context)', async () => {
    vi.stubGlobal('navigator', {})
    vi.stubGlobal('window', { isSecureContext: false })
    const { doc, areas } = fakeDocument(true)
    await expect(copyTextToClipboard('prompt')).resolves.toBe(true)
    expect(doc.execCommand).toHaveBeenCalledWith('copy')
    expect(areas[0]!.removed).toBe(true)
  })

  it('reports failure when the legacy copy fails or throws', async () => {
    vi.stubGlobal('navigator', {})
    vi.stubGlobal('window', {})
    fakeDocument(false)
    await expect(copyTextToClipboard('prompt')).resolves.toBe(false)
    const { areas } = fakeDocument(() => {
      throw new Error('unsupported')
    })
    await expect(copyTextToClipboard('prompt')).resolves.toBe(false)
    expect(areas[0]!.removed).toBe(true)
  })

  it('returns false outside a DOM', async () => {
    vi.stubGlobal('navigator', undefined)
    vi.stubGlobal('document', undefined)
    await expect(copyTextToClipboard('prompt')).resolves.toBe(false)
  })
})
