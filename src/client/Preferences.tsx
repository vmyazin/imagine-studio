import { useState } from 'react'
import { Check, RefreshCw, X } from 'lucide-react'
import { defaultDrawThingsUrl } from '../shared/defaults.ts'
import type { Settings, StudioStatus } from '../shared/types.ts'

export function Preferences({
  settings,
  status,
  busy,
  save,
  refreshStatus,
}: {
  settings: Settings
  status?: StudioStatus
  busy: boolean
  save: (patch: Partial<Settings> & { openaiApiKey?: string }) => Promise<boolean>
  refreshStatus: () => Promise<void>
}) {
  const [key, setKey] = useState('')
  const [url, setUrl] = useState(settings.drawThingsUrl ?? defaultDrawThingsUrl)
  const [checking, setChecking] = useState(false)
  const drawThings = status?.drawThings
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
          <option value="draw-things">Draw Things (local)</option>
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
      {settings.backend === 'draw-things' && (
        <div className="backend-section">
          <div className="login" aria-live="polite">
            Draw Things server{' '}
            <span className={drawThings && !drawThings.connected ? 'offline' : undefined}>
              {!drawThings ? (
                'Checking…'
              ) : drawThings.connected ? (
                <>
                  <Check />
                  Connected{drawThings.model ? ' · ' + drawThings.model : ''}
                </>
              ) : (
                <>
                  <X />
                  Not reachable
                </>
              )}
            </span>
          </div>
          <h3>Draw Things (local)</h3>
          <p>
            {drawThings && !drawThings.connected
              ? (drawThings.hint ?? drawThings.error)
              : 'Uses the model and settings currently loaded in the Draw Things app.'}
          </p>
          <form
            className="inline"
            onSubmit={(e) => {
              e.preventDefault()
              void save({ drawThingsUrl: url }).then((saved) => {
                if (saved && !url.trim()) setUrl(defaultDrawThingsUrl)
              })
            }}
          >
            <input
              type="url"
              aria-label="Draw Things server URL"
              placeholder={defaultDrawThingsUrl}
              disabled={settings.drawThingsUrlFromEnv}
              value={settings.drawThingsUrlFromEnv ? (settings.drawThingsUrl ?? '') : url}
              onChange={(e) => setUrl(e.target.value)}
            />
            <button
              className="primary"
              disabled={busy || settings.drawThingsUrlFromEnv || url.trim() === (settings.drawThingsUrl ?? defaultDrawThingsUrl)}
            >
              Save
            </button>
            <button
              type="button"
              aria-label="Check Draw Things connection"
              disabled={checking}
              onClick={() => {
                setChecking(true)
                void refreshStatus().finally(() => setChecking(false))
              }}
            >
              <RefreshCw /> Refresh
            </button>
          </form>
          {settings.drawThingsUrlFromEnv && <p>The URL is set by DRAW_THINGS_URL on the server.</p>}
        </div>
      )}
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
