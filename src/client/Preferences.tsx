import { useState } from 'react'
import { Check, Star, Trash2 } from 'lucide-react'
import type { Settings, StudioStatus, StylePreset } from '../shared/types.ts'

export function PresetList({
  presets,
  updatePreset,
  choose,
}: {
  presets: StylePreset[]
  updatePreset: (preset: StylePreset, remove: boolean) => void
  choose: (preset: StylePreset) => void
}) {
  return (
    <section className="settings">
      <h1>Style presets</h1>
      {!presets.length && <p>Open generation settings to save your first preset.</p>}
      {presets.map((s) => (
        <div className="preset" key={s.id}>
          <button onClick={() => choose(s)}>{s.name}</button>
          <button onClick={() => updatePreset(s, false)}>
            <Star fill={s.isDefault ? 'currentColor' : 'none'} />
            {s.isDefault ? 'Default' : 'Set default'}
          </button>
          <button aria-label="Delete preset" onClick={() => updatePreset(s, true)}>
            <Trash2 />
          </button>
        </div>
      ))}
    </section>
  )
}

export function Preferences({
  settings,
  status,
  busy,
  save,
}: {
  settings: Settings
  status?: StudioStatus
  busy: boolean
  save: (patch: Partial<Settings> & { openaiApiKey?: string }) => Promise<boolean>
}) {
  const [key, setKey] = useState('')
  return (
    <section className="settings">
      <h1>Settings</h1>
      {status?.forcedMock && (
        <p className="notice">
          Mock mode is forced by MOCK_IMAGE_GEN=1. Your backend selection is saved for normal runs.
        </p>
      )}
      <label>
        Image backend
        <select
          disabled={busy}
          value={settings.backend}
          onChange={(e) => save({ backend: e.target.value as Settings['backend'] })}
        >
          <option value="codex">Codex subscription</option>
          <option value="openai">OpenAI API key</option>
          <option value="mock">Mock</option>
        </select>
      </label>
      <div className="login">
        Codex login{' '}
        <span>
          {!status ? (
            'Checking…'
          ) : status.codex.loggedIn ? (
            <>
              <Check />
              Logged in {status.codex.method}
            </>
          ) : (
            'Unavailable or signed out'
          )}
        </span>
      </div>
      <h3>OpenAI API key</h3>
      <p>Saved on this computer in data/db.json. An environment key takes precedence.</p>
      <form
        className="inline"
        onSubmit={(e) => {
          e.preventDefault()
          void save({ openaiApiKey: key }).then((saved) => {
            if (saved) setKey('')
          })
        }}
      >
        <input
          type="password"
          aria-label="OpenAI API key"
          autoComplete="off"
          placeholder={settings.openaiApiKeyHint || 'Enter API key'}
          value={key}
          onChange={(e) => setKey(e.target.value)}
        />
        <button className="primary" disabled={busy || !key.trim()}>
          Save
        </button>
        {settings.openaiApiKeyHint && (
          <button type="button" onClick={() => save({ openaiApiKey: '' })}>
            Clear local key
          </button>
        )}
      </form>
    </section>
  )
}
