import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import type { DrawThingsStatus, Settings } from '@imagine-studio/shared/types'
import { Preferences } from './Preferences.tsx'

function renderSettings(drawThings: DrawThingsStatus, backend: Settings['backend'] = 'draw-things') {
  return renderToStaticMarkup(
    <Preferences
      settings={{ backend, theme: 'light', drawThingsUrl: drawThings.url }}
      status={{ backend, mock: false, codex: { loggedIn: false, method: null }, drawThings }}
      busy={false}
      save={async () => true}
      refreshStatus={async () => {}}
    />,
  )
}

const url = 'http://127.0.0.1:7860'

it('shows installation, startup and connection steps when Draw Things is offline', () => {
  const html = renderSettings({ connected: false, url, error: 'Draw Things responded with HTTP 404.' })
  expect(html).toMatch(/<details[^>]* open/)
  expect(html).toContain('HTTP 404')
  expect(html).toContain('https://drawthings.ai/downloads/')
  expect(html).toContain('Settings → Advanced → API Server')
  expect(html).toContain('localhost only')
  expect(html).toContain('Check connection')
})

it('keeps the instructions collapsed when a model is connected', () => {
  const html = renderSettings({ connected: true, url, model: 'Local model' })
  expect(html).toContain('Connected · Local model')
  expect(html).toContain('How to start Draw Things')
  expect(html).not.toMatch(/<details[^>]* open/)
})

it('hides the Draw Things guide for other backends', () => {
  expect(renderSettings({ connected: false, url }, 'codex')).not.toContain('How to start Draw Things')
})

it('shows three backend cards and offers Mock as a separate text option', () => {
  const html = renderSettings({ connected: false, url }, 'codex')
  expect(html.match(/class="backend-card"/g)).toHaveLength(3)
  expect(html.match(/type="radio"/g)).toHaveLength(4)
  expect(html).toContain('Codex subscription')
  expect(html).toContain('OpenAI API key')
  expect(html).toContain('Draw Things')
  expect(html).toContain('Use mock images')
  expect(html).not.toContain('<select')
  expect(renderSettings({ connected: false, url }, 'mock')).toContain('Mock active')
})

it('explains how to enable the streaming gRPC server', () => {
  const html = renderSettings({ connected: false, url: 'grpc://127.0.0.1:7859' })
  expect(html).toContain('gRPC · Live progress')
  expect(html).toContain('gRPC port is 7859')
  expect(html).toContain('sampling step')
})
