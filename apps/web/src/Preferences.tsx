import { useState } from 'react'
import { Check, ExternalLink, KeyRound, Monitor, RefreshCw, SquareTerminal, X } from 'lucide-react'
import { defaultDrawThingsUrl } from '@imagine-studio/shared/defaults'
import type { Settings, StudioStatus } from '@imagine-studio/shared/types'

const backends = [
  {
    id: 'codex',
    name: 'Codex subscription',
    icon: SquareTerminal,
    detail: 'Use your ChatGPT plan through the Codex CLI.',
  },
  {
    id: 'openai',
    name: 'OpenAI API key',
    icon: KeyRound,
    detail: 'Pay per image through your OpenAI API account.',
  },
  {
    id: 'draw-things',
    name: 'Draw Things',
    icon: Monitor,
    detail: 'Run a local model on your Mac with Draw Things.',
  },
] as const

function DrawThingsSetup({ connected, live }: { connected: boolean; live: boolean }) {
  return (
    <details className="draw-setup" open={!connected}>
      <summary>How to start Draw Things</summary>
      <ol>
        <li>
          <strong>Open Draw Things on your Mac.</strong> If you need the app,{' '}
          <a href="https://drawthings.ai/downloads/" target="_blank" rel="noopener noreferrer">
            download Draw Things <ExternalLink aria-hidden="true" />
          </a>{' '}
          and open it from Applications.
        </li>
        <li>
          <strong>Choose a local model.</strong> On first launch, select “Download a model via
          Draw Things” and wait for the download to finish.
        </li>
        <li>
          <strong>Start the server.</strong> In Draw Things, go to Settings → Advanced → API Server.
          Turn off Enable before switching protocols. Select {live ? 'gRPC' : 'HTTP'} and turn Enable back on.
        </li>
        <li>
          <strong>Check the address.</strong> For this Mac, select 127.0.0.1 (localhost only)
          and match the port below. {live && 'Reselect the address after switching protocols. '}The default {live ? 'gRPC port is 7859' : 'HTTP port is 7860'}.
        </li>
        {live && (
          <li>
            <strong>Keep TLS enabled.</strong> Turn on Model Browsing or set <code>DRAW_THINGS_MODEL</code> to
            the model filename in <code>.env.local</code>.
          </li>
        )}
        <li>
          <strong>Keep Draw Things open.</strong> Click Check connection here to confirm the model.
        </li>
      </ol>
    </details>
  )
}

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
  const [draftUrl, setDraftUrl] = useState<string>()
  const [checking, setChecking] = useState(false)
  const drawThings = status?.drawThings
  const savedUrl = settings.drawThingsUrl ?? defaultDrawThingsUrl
  const url = settings.drawThingsUrlFromEnv ? savedUrl : draftUrl ?? savedUrl
  const live = url.trim().toLowerCase().startsWith('grpc://')
  const edited = url.trim() !== savedUrl
  function backendRadio(id: Settings['backend'], name: string) {
    return (
      <input
        type="radio"
        name="backend"
        value={id}
        checked={settings.backend === id}
        aria-disabled={busy || checking}
        aria-describedby={id === 'mock' ? undefined : 'backend-' + id}
        aria-label={name}
        onChange={() => {
          if (!busy && !checking) void save({ backend: id })
        }}
      />
    )
  }

  return (
    <section className="settings">
      <h1>Settings</h1>
      {status?.forcedMock && (
        <p className="notice">
          Mock mode is forced by MOCK_IMAGE_GEN=1. Your backend selection is saved for normal runs.
        </p>
      )}
      <fieldset className="backend-picker">
        <legend>Image backend</legend>
        <div className="backend-options">
          {backends.map(({ id, name, icon: Icon, detail }) => (
            <label className="backend-card" key={id}>
              {backendRadio(id, name)}
              <Icon aria-hidden="true" />
              <span className="backend-mark" aria-hidden="true">
                <Check />
              </span>
              <strong>{name}</strong>
              <span id={'backend-' + id}>{detail}</span>
            </label>
          ))}
          <label className="mock-link" title="Test with sample images without using credits">
            {backendRadio('mock', settings.backend === 'mock' ? 'Mock active' : 'Use mock images')}
            {settings.backend === 'mock' && <Check aria-hidden="true" />}
            {settings.backend === 'mock' ? 'Mock active' : 'Use mock images'}
          </label>
        </div>
      </fieldset>
      {settings.backend === 'codex' && (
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
      )}
      {settings.backend === 'draw-things' && (
        <div className="backend-section">
          <div className="login draw-status" role="status">
            Draw Things server{' '}
            <span className={drawThings && !drawThings.connected ? 'offline' : undefined}>
              {checking || !drawThings ? (
                'Checking…'
              ) : drawThings.connected ? (
                <>
                  <Check />
                  Connected{drawThings.model ? ' · ' + drawThings.model : ''}
                </>
              ) : (
                <>
                  <X />
                  {drawThings.error || 'Not reachable'}
                </>
              )}
            </span>
          </div>
          {drawThings?.connected && !drawThings.model && (
            <p>Choose a local model in Draw Things before generating an image.</p>
          )}
          {!settings.drawThingsUrlFromEnv && (
            <div className="draw-protocol" role="group" aria-label="Draw Things protocol">
              <button
                aria-pressed={!live}
                disabled={busy || checking}
                onClick={() => live && setDraftUrl(savedUrl.startsWith('http') ? savedUrl : defaultDrawThingsUrl)}
              >
                HTTP
              </button>
              <button
                aria-pressed={live}
                disabled={busy || checking}
                onClick={() => !live && setDraftUrl(savedUrl.startsWith('grpc:') ? savedUrl : 'grpc://127.0.0.1:7859')}
              >
                gRPC · Live progress
              </button>
            </div>
          )}
          <p>
            {live
              ? 'See each sampling step as it happens. Use the local gRPC server in Draw Things.'
              : 'HTTP uses the model and settings in Draw Things. Switch to gRPC for live step counts.'}
          </p>
          {drawThings && <DrawThingsSetup connected={!edited && drawThings.connected} live={live} />}
          <h3>Server URL</h3>
          <form
            className="inline draw-connection"
            onSubmit={async (e) => {
              e.preventDefault()
              setChecking(true)
              try {
                if (edited && !(await save({ drawThingsUrl: url.trim() }))) return
                setDraftUrl(undefined)
                await refreshStatus()
              } finally {
                setChecking(false)
              }
            }}
          >
            <input
              type="url"
              aria-label="Draw Things server URL"
              placeholder={live ? 'grpc://127.0.0.1:7859' : defaultDrawThingsUrl}
              disabled={busy || checking || settings.drawThingsUrlFromEnv}
              value={url}
              onChange={(e) => setDraftUrl(e.target.value)}
            />
            <button className={drawThings?.connected && !edited ? 'soft' : 'primary'} disabled={busy || checking}>
              <RefreshCw aria-hidden="true" />
              {checking ? 'Checking…' : edited ? 'Save and check' : 'Check connection'}
            </button>
          </form>
          {settings.drawThingsUrlFromEnv && <p>The URL is set by DRAW_THINGS_URL on the server.</p>}
        </div>
      )}
      {settings.backend === 'openai' && (
        <div className="backend-section">
          <h3>OpenAI API key</h3>
          <p>Saved in plain text in your local library. An environment key takes precedence.</p>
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
        </div>
      )}
    </section>
  )
}
