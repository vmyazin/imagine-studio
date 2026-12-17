// Extract files synchronously while the paste event has access to the clipboard.
// A browser can expose the same image through both files and items.
export function pastedImages(data: DataTransfer | null): File[] {
  if (!data) return []
  const files = Array.from(data.files).filter((file) => file.type.startsWith('image/'))
  if (files.length) return files
  for (const item of Array.from(data.items)) {
    if (item.kind !== 'file' || !item.type.startsWith('image/')) continue
    const image = item.getAsFile()
    if (image) files.push(image)
  }
  return files
}

/**
 * Copy text to the system clipboard. Prefers the async Clipboard API and falls
 * back to a hidden textarea + document.execCommand('copy') when it is missing
 * (non-secure contexts such as http:// on a LAN address) or rejects.
 */
export async function copyTextToClipboard(text: string): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText && window.isSecureContext !== false) {
    try {
      await navigator.clipboard.writeText(text)
      return true
    } catch {
      // Permission denied or unsupported: try the legacy path below.
    }
  }
  return legacyCopy(text)
}

function legacyCopy(text: string): boolean {
  if (typeof document === 'undefined' || !document.body) return false
  const active = document.activeElement
  const area = document.createElement('textarea')
  area.value = text
  area.setAttribute('readonly', '')
  area.setAttribute('aria-hidden', 'true')
  area.style.position = 'fixed'
  area.style.top = '0'
  area.style.left = '-9999px'
  area.style.opacity = '0'
  document.body.appendChild(area)
  let ok: boolean
  try {
    area.focus({ preventScroll: true })
    area.select()
    area.setSelectionRange(0, text.length)
    ok = document.execCommand('copy')
  } catch {
    ok = false
  } finally {
    area.remove()
    if (active && 'focus' in active && typeof active.focus === 'function') active.focus({ preventScroll: true })
  }
  return ok
}
