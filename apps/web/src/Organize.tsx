import { useState } from 'react'
import { ArrowDownToLine, Check, Heart, Trash2, ListChecks, X } from 'lucide-react'
import { zipSync } from 'fflate'
import type { Generation } from '@imagine-studio/shared/types'
import { ratios } from '@imagine-studio/shared/defaults'
import { filterImages, type ImageFilters } from '@imagine-studio/shared/library'
import { smartImageFilename, uniqueDownloadNames } from '@imagine-studio/shared/imageName'
import { api, type Run } from './api.ts'
import { Favorite, type Actions } from './Gallery.tsx'

type Item = ReturnType<typeof filterImages>[number]
function path(i: Item) {
  return 'generations/' + i.generationId + '/images/' + i.index
}
async function download(items: Item[]) {
  const files: Record<string, Uint8Array> = {}
  const names = uniqueDownloadNames(items)
  for (const [n, i] of items.entries()) {
    const res = await fetch(i.file!)
    if (!res.ok) throw new Error('Could not download a selected image.')
    files[names[n]!] = new Uint8Array(await res.arrayBuffer())
  }
  const link = document.createElement('a')
  link.href = URL.createObjectURL(
    new Blob([Uint8Array.from(zipSync(files, { level: 0 }))], { type: 'application/zip' }),
  )
  link.download = 'imagine-studio.zip'
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 30000)
}

export default function Organize({
  items,
  actions,
  query,
  run,
  refresh,
  clear,
}: {
  items: Generation[]
  actions: Actions
  query: string
  run: Run
  refresh: () => Promise<void>
  clear: () => void
}) {
  const [filters, setFilters] = useState<ImageFilters>({})
  const [selected, setSelected] = useState<string[]>()
  // Use the same pure selector as GET /api/images on the live SSE snapshot.
  const results = filterImages(items, { ...filters, q: query })
  const chosen = results.filter((i) => selected?.includes(i.file!))
  const starred = chosen.every((i) => i.favorite)
  const byId = new Map(items.map((g) => [g.id, g]))
  const presets = new Map<string, string>()
  for (const g of items) if (g.preset && !presets.has(g.preset.id)) presets.set(g.preset.id, g.preset.name)

  function update(patch: ImageFilters) {
    setFilters({ ...filters, ...patch })
    setSelected(undefined)
  }
  function modify(images: Item[], operation: 'favorite' | 'delete') {
    if (operation === 'delete' && !confirm('Permanently delete ' + images.length + ' image(s)?')) return
    void run(async () => {
      try {
        for (const i of images) {
          if (operation === 'delete') await api(path(i), 'DELETE')
          else await api(path(i), 'PUT', { favorite: !starred })
        }
        setSelected(undefined)
      } finally {
        await refresh()
      }
    })
  }
  const options = [
    ['stylePresetId', 'Style preset', Array.from(presets)],
    ['aspectRatio', 'Aspect ratio', ratios.map((r) => [r, r])],
    [
      'backend',
      'Backend',
      [
        ['mock', 'Mock'],
        ['codex', 'Codex'],
        ['openai', 'OpenAI'],
        ['draw-things', 'Draw Things'],
      ],
    ],
    [
      'action',
      'Action',
      [
        ['imagine', 'Imagine'],
        ['vary', 'Vary'],
        ['upscale', 'Upscale'],
      ],
    ],
    [
      'sort',
      'Sort',
      [
        ['newest', 'Newest first'],
        ['oldest', 'Oldest first'],
      ],
    ],
  ] as const
  return (
    <section className="collection">
      <div className="titlebar">
        <h1>
          Organize{' '}
          <small>
            {results.length} {results.length === 1 ? 'image' : 'images'}
          </small>
        </h1>
        <button
          className="soft"
          aria-pressed={!!selected}
          onClick={() => setSelected(selected ? undefined : [])}
        >
          {selected ? <X /> : <ListChecks />}
          {selected ? 'Cancel' : 'Select'}
        </button>
      </div>
      <div className="filters">
        <button
          className="soft"
          aria-pressed={filters.favorite === 'true'}
          onClick={() => update({ favorite: filters.favorite ? '' : 'true' })}
        >
          <Heart /> Favorites
        </button>
        {options.map(([key, label, choices]) => (
          <select
            key={key}
            aria-label={label}
            value={filters[key] ?? ''}
            onChange={(e) => update({ [key]: e.target.value })}
          >
            {key !== 'sort' && <option value="">{label}</option>}
            {choices.map(([value, name]) => (
              <option key={value} value={value}>
                {name}
              </option>
            ))}
          </select>
        ))}
      </div>
      {selected && (
        <div className="bulk">
          <strong>{chosen.length} selected</strong>
          <button
            onClick={() => setSelected(chosen.length === results.length ? [] : results.map((i) => i.file!))}
          >
            {chosen.length === results.length ? 'Clear' : 'Select all'}
          </button>
          <button disabled={!chosen.length || actions.busy} onClick={() => modify(chosen, 'favorite')}>
            <Heart />
            {chosen.length && starred ? 'Unfavorite' : 'Favorite'}
          </button>
          <button disabled={!chosen.length || actions.busy} onClick={() => run(() => download(chosen))}>
            <ArrowDownToLine /> Download ZIP
          </button>
          <button disabled={!chosen.length || actions.busy} onClick={() => modify(chosen, 'delete')}>
            <Trash2 />
            Delete
          </button>
        </div>
      )}
      {!results.length && (
        <div className="empty">
          <h2>{items.length ? 'No matching images' : 'Your library is empty'}</h2>
          {items.length ? (
            <button
              className="soft"
              onClick={() => {
                setFilters({})
                clear()
              }}
            >
              Clear filters
            </button>
          ) : (
            <p>Finished images will appear here.</p>
          )}
        </div>
      )}
      <div className="library">
        {results.map((i) => {
          const checked = selected?.includes(i.file!)
          const g = byId.get(i.generationId)!
          return (
            <div className={'tile' + (checked ? ' picked' : '')} key={i.file}>
              <button
                className="open"
                aria-checked={checked}
                role={selected ? 'checkbox' : undefined}
                onClick={() =>
                  selected
                    ? setSelected(checked ? selected.filter((x) => x !== i.file) : [...selected, i.file!])
                    : actions.select({ id: g.id, index: i.index })
                }
              >
                <img src={i.file} alt={i.prompt} loading="lazy" />
              </button>
              {selected ? (
                <span className="tick">{checked && <Check />}</span>
              ) : (
                <>
                  <Favorite image={i} toggle={() => actions.favorite(g, i)} />
                  <div className="quick">
                    <a href={i.file} download={smartImageFilename(i.prompt, i.generationId, i.index)} title="Download" aria-label="Download">
                      <ArrowDownToLine />
                    </a>
                    <button
                      title="Delete image"
                      aria-label="Delete image"
                      onClick={() => modify([i], 'delete')}
                    >
                      <Trash2 />
                    </button>
                  </div>
                </>
              )}
            </div>
          )
        })}
      </div>
    </section>
  )
}
