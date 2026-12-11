import { useEffect, useRef, useState } from 'react'
import {
  ArrowUp, Dice5, ImagePlus, Images, Moon, PaintbrushVertical,
  Settings as SettingsIcon, Sun, SwatchBook,
} from 'lucide-react'
import type { Settings } from '../shared/types.ts'

const navigation = {
  Create: PaintbrushVertical,
  Organize: Images,
  Personalize: SwatchBook,
  Settings: SettingsIcon,
}
type Page = keyof typeof navigation

const samples = [
  'A vermilion sun above snowcapped peaks and a winding river, vintage woodblock print',
  'A tiny lighthouse on a floating island, pastel clouds, soft morning light',
  'Wild poppies in a blue ceramic vase, loose gouache brushstrokes on textured paper',
]

async function requestSettings(patch?: Partial<Settings>): Promise<Settings> {
  const response = await fetch('/api/settings', patch && {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(patch),
  })
  if (!response.ok) throw new Error('Settings unavailable')
  return response.json()
}

export default function App() {
  const [page, setPage] = useState<Page>('Create')
  const [settings, setSettings] = useState<Settings>()
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const [prompt, setPrompt] = useState('')
  const input = useRef<HTMLInputElement>(null)
  const dark = settings?.theme === 'dark'

  useEffect(() => {
    let active = true
    requestSettings().then(
      data => { if (active) setSettings(data) },
      () => { if (active) setError('Could not load settings. Check the local server.') },
    )
    return () => { active = false }
  }, [])

  async function save(patch: Partial<Settings>) {
    setSaving(true)
    setError('')
    try {
      setSettings(await requestSettings(patch))
    } catch {
      setError('Could not save settings. Check the local server.')
    } finally {
      setSaving(false)
    }
  }

  function suggestPrompt() {
    const next = (samples.indexOf(prompt) + 1) % samples.length
    setPrompt(samples[next]!)
    input.current?.focus()
  }

  return (
    <div className="studio" data-theme={settings?.theme}>
      <aside>
        <div className="brand">
          <img width="29" height="29" src="/mark.svg" alt="" />
          Imagine Studio
        </div>
        <nav aria-label="Studio">
          {Object.entries(navigation).map(([label, Icon]) => (
            <button
              key={label}
              aria-current={page === label ? 'page' : undefined}
              onClick={() => setPage(label as Page)}
            >
              <Icon />{label}
            </button>
          ))}
        </nav>
        <button
          className="theme"
          disabled={!settings || saving}
          onClick={() => save({ theme: dark ? 'light' : 'dark' })}
        >
          {dark ? <Sun /> : <Moon />}{dark ? 'Light mode' : 'Dark mode'}
        </button>
      </aside>

      <main>
        <header>
          <div className="prompt">
            <ImagePlus aria-hidden="true" />
            <input
              ref={input}
              aria-label="Image prompt"
              placeholder="What will you imagine?"
              value={prompt}
              onChange={event => setPrompt(event.target.value)}
            />
            <button disabled aria-label="Generate image" title="Generation is not available yet">
              <ArrowUp />
            </button>
          </div>
          {prompt && <small role="status">Draft only. Image generation is not available yet.</small>}
          {error && <small role="alert">{error}</small>}
        </header>

        {page === 'Create' && (
          <section className="empty">
            <img className="prints" src="/prints.svg" alt="" />
            <h1>No creations yet</h1>
            <p>Your generated images will appear here.</p>
            <button className="suggest" onClick={suggestPrompt}>
              <Dice5 />Try a sample prompt
            </button>
          </section>
        )}

        {(page === 'Organize' || page === 'Personalize') && (
          <section className="empty">
            {page === 'Organize' ? <Images /> : <SwatchBook />}
            <h1>{page}</h1>
            <p>{page === 'Organize' ? 'Your image library will appear here.' : 'Your style presets will appear here.'}</p>
          </section>
        )}

        {page === 'Settings' && settings && (
          <section className="settings">
            <h1>Settings</h1>
            <label>
              Image backend
              <select
                disabled={saving}
                value={settings.backend}
                onChange={event => save({ backend: event.target.value as Settings['backend'] })}
              >
                <option value="codex">Codex</option>
                <option value="openai">OpenAI</option>
                <option value="mock">Mock</option>
              </select>
            </label>
            <p>Image generation is not available yet.</p>
          </section>
        )}
      </main>
    </div>
  )
}
