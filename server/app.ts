import express, { type ErrorRequestHandler } from 'express'
import type { Settings, StudioStatus } from '../src/shared/types.ts'
import { settingsSchema, type Repository, type StoredSettings } from './db.ts'
import { codexLoginStatus } from './status.ts'

const updateSchema = settingsSchema.partial()

function publicSettings({ backend, theme, codexModel, openaiApiKey }: StoredSettings): Settings {
  const key = process.env.OPENAI_API_KEY?.trim() || openaiApiKey
  const result: Settings = { backend, theme, codexModel }
  if (key) result.openaiApiKeyHint = '••••' + (key.length > 8 ? key.slice(-4) : '')
  return result
}

export function createApp(repo: Repository, loginStatus = codexLoginStatus) {
  const app = express()
  app.disable('x-powered-by')
  app.use('/api', express.json({ limit: '16kb' }))

  app.get('/api/status', async (_req, res) => {
    const codex = await loginStatus()
    const { backend } = repo.read().settings
    const mock = process.env.MOCK_IMAGE_GEN === '1' || backend === 'mock'
    res.json({ backend: mock ? 'mock' : backend, mock, codex } satisfies StudioStatus)
  })

  app.get('/api/settings', (_req, res) => {
    res.json(publicSettings(repo.read().settings))
  })

  app.put('/api/settings', (req, res) => {
    const patch = updateSchema.safeParse(req.body)
    if (!patch.success) {
      res.status(400).json({ error: 'Invalid settings' })
      return
    }
    const { settings } = repo.update(({ settings }) => {
      Object.assign(settings, patch.data)
      if (!settings.openaiApiKey) delete settings.openaiApiKey
      if (!settings.codexModel) delete settings.codexModel
    })
    res.json(publicSettings(settings))
  })

  app.use('/api', (_req, res) => res.status(404).json({ error: 'Unknown endpoint' }))
  app.use('/images', express.static('data/images'))
  app.use(express.static('dist'))

  // Do not log or echo request bodies, filesystem paths, or parser messages.
  const handleError: ErrorRequestHandler = (error, _req, res, next) => {
    if (res.headersSent) return next(error)
    const status = error.status === 400 || error.status === 413 ? error.status : 500
    res.status(status).json({ error: status === 500 ? 'Server error' : 'Invalid request' })
  }
  app.use(handleError)
  return app
}
