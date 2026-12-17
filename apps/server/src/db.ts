import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { z } from 'zod'
import { normalizeDrawThingsUrl } from './backends/drawThings.ts'
import type { Generation, ReferenceImage, Settings, StylePreset } from '@imagine-studio/shared/types'

export type StoredSettings = Omit<Settings, 'openaiApiKeyHint' | 'drawThingsUrlFromEnv'> & { openaiApiKey?: string }

export const settingsSchema = z.strictObject({
  backend: z.enum(['codex', 'openai', 'draw-things', 'mock']),
  theme: z.enum(['light', 'dark']),
  codexModel: z.string().trim().max(128).optional(),
  openaiApiKey: z.string().trim().max(1024).optional(),
  // An empty string clears the setting. Anything else must be an HTTP(S) or local gRPC URL.
  drawThingsUrl: z
    .string()
    .max(512)
    .transform((value, ctx) => {
      if (!value.trim()) return ''
      const url = normalizeDrawThingsUrl(value)
      if (!url) ctx.addIssue({ code: 'custom', message: 'Use HTTP, HTTPS or local gRPC.' })
      return url ?? ''
    })
    .optional(),
})

interface Database {
  generations: Generation[]
  presets: StylePreset[]
  references: ReferenceImage[]
  settings: StoredSettings
}

export function openRepository(directory = 'data') {
  mkdirSync(directory, { recursive: true, mode: 0o700 })
  const file = join(directory, 'db.json')

  function save(state: Database) {
    const temp = join(directory, `db-${randomUUID()}.tmp`)
    try {
      writeFileSync(temp, JSON.stringify(state, null, 2) + '\n', { mode: 0o600, flag: 'wx' })
      renameSync(temp, file)
    } finally {
      rmSync(temp, { force: true })
    }
  }

  if (!existsSync(file)) {
    save({
      generations: [],
      presets: [],
      references: [],
      settings: { backend: 'codex', theme: 'light' },
    })
  }

  function read(): Database {
    const state: Database = JSON.parse(readFileSync(file, 'utf8'))
    if (![state.generations, state.presets, state.references].every(Array.isArray)
      || !settingsSchema.safeParse(state.settings).success) {
      throw new Error('Invalid database format')
    }
    return state
  }

  // Keep each read-modify-rename synchronous for a single local server process.
  // Image generation and other asynchronous work must happen outside update().
  function update(change: (draft: Database) => undefined) {
    const draft = read()
    change(draft)
    save(draft)
    return draft
  }

  return { directory, read, update }
}

export type Repository = ReturnType<typeof openRepository>
