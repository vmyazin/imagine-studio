import { useCallback, useEffect, useRef, useState } from 'react'
import type { Generation } from '../shared/types.ts'

export async function api<T>(path: string, method = 'GET', data?: unknown): Promise<T> {
  const form = data instanceof FormData
  const res = await fetch('/api/' + path, {
    method,
    headers: data && !form ? { 'Content-Type': 'application/json' } : undefined,
    body: form ? data : JSON.stringify(data),
  })
  if (!res.ok) throw new Error((await res.json().catch(() => null))?.error || 'Studio unavailable.')
  return res.status === 204 ? (undefined as T) : res.json()
}

export function useFeed() {
  const [items, setItems] = useState<Generation[]>([])
  const [offline, setOffline] = useState(false)
  const revision = useRef(0)
  const refresh = useCallback(async () => {
    const version = ++revision.current
    try {
      const result = await api<Generation[]>('generations')
      if (version === revision.current) {
        setItems(result)
        setOffline(false)
      }
    } catch {
      if (version === revision.current) setOffline(true)
    }
  }, [])
  useEffect(() => {
    if (typeof EventSource === 'undefined') {
      const timer = setInterval(refresh, 2000)
      return () => clearInterval(timer)
    }
    const stream = new EventSource('/api/events')
    stream.onopen = refresh
    stream.onmessage = (event) => {
      revision.current++
      const next: Generation = JSON.parse(event.data)
      setItems((old) =>
        old.some((g) => g.id === next.id) ? old.map((g) => (g.id === next.id ? next : g)) : [next, ...old],
      )
      setOffline(false)
    }
    stream.addEventListener('deleted', (e) => {
      revision.current++
      setItems((old) => old.filter((g) => g.id !== e.data))
    })
    const timer = setInterval(() => {
      if (stream.readyState !== EventSource.OPEN) void refresh()
    }, 2000)
    return () => {
      clearInterval(timer)
      stream.close()
    }
  }, [refresh])
  useEffect(() => {
    if (!items.some((g) => g.status === 'running')) return
    const timer = setInterval(refresh, 4000)
    return () => clearInterval(timer)
  }, [items, refresh])
  return { items, refresh, offline }
}
