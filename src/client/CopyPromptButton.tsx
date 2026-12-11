import { useEffect, useRef, useState } from 'react'
import { Check, Copy, X } from 'lucide-react'
import { copyTextToClipboard } from './clipboard.ts'

type Status = 'idle' | 'copied' | 'failed'
const RESET_MS = 1800

/** Small icon button that copies a prompt and briefly confirms with a checkmark. */
export function CopyPromptButton({ text }: { text: string }) {
  const [status, setStatus] = useState<Status>('idle')
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  useEffect(() => () => clearTimeout(timer.current), [])

  async function copy() {
    const ok = await copyTextToClipboard(text)
    setStatus(ok ? 'copied' : 'failed')
    clearTimeout(timer.current)
    timer.current = setTimeout(() => setStatus('idle'), RESET_MS)
  }

  const label = status === 'copied' ? 'Copied' : status === 'failed' ? 'Could not copy' : 'Copy prompt'
  return (
    <button
      type="button"
      className={'copy-prompt' + (status === 'copied' ? ' copied' : '')}
      data-status={status}
      aria-label={label}
      title={label}
      onClick={(e) => {
        e.stopPropagation()
        e.preventDefault()
        void copy()
      }}
    >
      {status === 'copied' ? <Check /> : status === 'failed' ? <X /> : <Copy />}
    </button>
  )
}
