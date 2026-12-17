import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, expect, it } from 'vitest'
import { openRepository } from './db.ts'

let directory: string
beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), 'imagine-repo-'))
  return () => rmSync(directory, { recursive: true, force: true })
})

it('creates a fresh local database and isolates uncommitted edits', () => {
  const repo = openRepository(join(directory, 'data'))
  const draft = repo.read()
  draft.settings.theme = 'dark'
  expect(repo.read()).toEqual({
    settings: { backend: 'codex', theme: 'light' },
    references: [],
    generations: [],
    presets: [],
  })
})

it('replaces the file and persists successive changes across reopens', () => {
  const repo = openRepository(directory)
  const file = join(directory, 'db.json')
  const original = statSync(file)
  const ref = { id: 'one', kind: 'style' as const, file: 'one.png', createdAt: new Date().toISOString() }
  repo.update(db => { db.references.push(ref) })
  expect(statSync(file).ino).not.toBe(original.ino)
  repo.update(db => { db.settings.backend = 'mock' })
  expect(openRepository(directory).read()).toMatchObject({
    references: [ref], settings: { backend: 'mock', theme: 'light' },
  })
  expect(readdirSync(directory)).toEqual(['db.json'])
})

it('preserves the last commit if a change throws', () => {
  const repo = openRepository(directory)
  expect(() => repo.update(db => {
    db.settings.theme = 'dark'
    throw new Error('aborted')
  })).toThrow('aborted')
  expect(repo.read().settings.theme).toBe('light')
})

it.each(['{', '{}'])('refuses to overwrite a broken database (%s)', contents => {
  const file = join(directory, 'db.json')
  writeFileSync(file, contents)
  const repo = openRepository(directory)
  expect(() => repo.update(() => {})).toThrow()
  expect(readFileSync(file, 'utf8')).toBe(contents)
})
