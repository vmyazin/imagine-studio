import { join } from 'node:path'
import multer from 'multer'
import { studioRoutes } from './routes.ts'
import { InvalidInput } from './generations.ts'
import express, { type ErrorRequestHandler } from 'express'
import type { Settings, StudioStatus } from '@imagine-studio/shared/types'
import { settingsSchema, type Repository, type StoredSettings } from './db.ts'
import { codexLoginStatus } from './status.ts'
import { drawThingsStatus, normalizeDrawThingsUrl, rawDrawThingsUrl } from './backends/drawThings.ts'

const updateSchema = settingsSchema.partial()

function publicSettings({ backend, theme, codexModel, openaiApiKey, drawThingsUrl }: StoredSettings): Settings {
  const key = process.env.OPENAI_API_KEY?.trim() || openaiApiKey
  const result: Settings = { backend, theme, codexModel }
  if (key) result.openaiApiKeyHint = '••••' + (key.length > 8 ? key.slice(-4) : '')
  const env = process.env.DRAW_THINGS_URL?.trim()
  if (env) Object.assign(result, { drawThingsUrl: normalizeDrawThingsUrl(env) ?? env, drawThingsUrlFromEnv: true })
  else if (drawThingsUrl) result.drawThingsUrl = drawThingsUrl
  return result
}

export function createApp(
  repo: Repository,
  loginStatus = codexLoginStatus,
  { dist = join(import.meta.dirname, '../../web/dist'), shutdown }: { dist?: string; shutdown?: AbortSignal } = {},
) {
  const app = express()
  app.disable('x-powered-by')
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff')
    const origin = req.headers.origin
    if (
      !['localhost', '127.0.0.1', '::1', '[::1]'].includes(req.hostname) ||
      (origin && !/^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(origin))
    ) {
      return res.sendStatus(403)
    }
    next()
  })
  app.use('/api', express.json({ limit: '64kb' }), studioRoutes(repo, shutdown))

  app.get('/api/status', async (req, res) => {
    const { backend, drawThingsUrl } = repo.read().settings
    // Probe Draw Things only when it matters. A closed app must never stall or fail this route.
    const probe = backend === 'draw-things' || req.query.probe === 'draw-things'
    const [codex, drawThings] = await Promise.all([
      loginStatus(),
      probe ? drawThingsStatus(rawDrawThingsUrl(drawThingsUrl)) : undefined,
    ])
    const mock = process.env.MOCK_IMAGE_GEN === '1' || backend === 'mock'
    res.json({
      backend: mock ? 'mock' : backend,
      mock,
      codex,
      ...(drawThings && { drawThings }),
      forcedMock: process.env.MOCK_IMAGE_GEN === '1' || undefined,
    } satisfies StudioStatus)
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
      if (!settings.drawThingsUrl) delete settings.drawThingsUrl
    })
    res.json(publicSettings(settings))
  })

  app.use('/api', (_req, res) => res.status(404).json({ error: 'Unknown endpoint' }))
  app.use('/images', express.static(join(repo.directory, 'images')))
  app.use(express.static(dist))

  // Do not log or echo request bodies, filesystem paths, or parser messages.
  const handleError: ErrorRequestHandler = (error, _req, res, next) => {
    if (res.headersSent) return next(error)
    if (error instanceof InvalidInput) return res.status(400).json({ error: error.message })
    if (error instanceof multer.MulterError)
      return res.status(400).json({ error: 'Invalid upload. Limit 16 MB.' })
    const status = error.status === 400 || error.status === 413 ? error.status : 500
    res.status(status).json({ error: status === 500 ? 'Server error' : 'Invalid request' })
  }
  app.use(handleError)
  return app
}
