import { useEffect, useRef, useState } from 'react'
import {
  Dice5,
  ImagePlus,
  Images,
  Moon,
  PaintbrushVertical,
  Search,
  SlidersHorizontal,
  Settings as SettingsIcon,
  Sparkles,
  Sun,
  SwatchBook,
  X,
} from 'lucide-react'
import type {
  GenerationParams,
  ReferenceImage,
  Settings,
  StudioStatus,
  StylePreset,
} from '../shared/types.ts'
import { defaults } from '../shared/defaults.ts'
import { Preferences, PresetList } from './Preferences.tsx'
import Controls, { applyPreset } from './Controls.tsx'
import { Gallery, Lightbox, type Actions, type Selection } from './Gallery.tsx'
import { api, useFeed } from './api.ts'

const navigation = {
  Create: PaintbrushVertical,
  Organize: Images,
  Personalize: SwatchBook,
  Settings: SettingsIcon,
}
type Page = keyof typeof navigation
const samples = [
  'A vermilion sun above distant mountains and a shimmering lake, vintage woodblock print',
  'Abstract silk ribbons, alternating bold colors and delicate lines, printed on textured paper',
  'A pine forest on the edge of an alpine lake, soft morning light',
]
const storage = 'imagine.params.v1'
function readDraft(): GenerationParams {
  try {
    return { ...defaults, ...JSON.parse(localStorage.getItem(storage) || '{}'), prompt: '' }
  } catch {
    return defaults
  }
}

export default function App() {
  const [page, setPage] = useState<Page>('Create')
  const [settings, setSettings] = useState<Settings>()
  const [status, setStatus] = useState<StudioStatus>()
  const [presets, setPresets] = useState<StylePreset[]>([])
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [params, setParams] = useState(readDraft)
  const [query, setQuery] = useState('')
  const [open, setOpen] = useState(false)
  const [selection, select] = useState<Selection>()
  const { items, refresh, offline } = useFeed()
  const input = useRef<HTMLInputElement>(null)
  const file = useRef<HTMLInputElement>(null)
  const header = useRef<HTMLElement>(null)
  const dark = settings?.theme === 'dark'
  const current = items.find((g) => g.id === selection?.id)
  const image = current?.images[selection?.index ?? -1]
  const viewing = !!(current && image?.file)
  const filtered = items.filter((g) => g.params.prompt.toLowerCase().includes(query.trim().toLowerCase()))

  useEffect(() => {
    let active = true
    Promise.all([api<Settings>('settings'), api<StylePreset[]>('presets')])
      .then(([data, list]) => {
        if (!active) return
        setSettings(data)
        setPresets(list)
        const draft = readDraft()
        if (
          !localStorage.getItem(storage) ||
          (draft.stylePresetId && !list.some((s) => s.id === draft.stylePresetId))
        ) {
          setParams((p) => ({ ...p, ...applyPreset(list.find((s) => s.isDefault)) }))
        }
      })
      .catch(() => setError('Could not load settings. Check the local server.'))
    return () => {
      active = false
    }
  }, [])
  useEffect(() => {
    if (settings) localStorage.setItem(storage, JSON.stringify({ ...params, prompt: undefined }))
  }, [params, settings])
  useEffect(() => {
    let active = true
    api<StudioStatus>('status')
      .then((data) => {
        if (active) setStatus(data)
      })
      .catch(() => setError('Could not check backend status.'))
    return () => {
      active = false
    }
  }, [settings?.backend, page])
  useEffect(() => {
    if (!open) return
    const outside = (e: PointerEvent) => {
      if (!header.current?.contains(e.target as Node)) setOpen(false)
    }
    const escape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false)
    }
    window.addEventListener('pointerdown', outside)
    window.addEventListener('keydown', escape)
    return () => {
      window.removeEventListener('pointerdown', outside)
      window.removeEventListener('keydown', escape)
    }
  }, [open])

  function change(patch: Partial<GenerationParams>) {
    setParams((p) => ({ ...p, ...patch }))
  }
  function navigate(target: Page) {
    setPage(target)
    setQuery('')
    select(undefined)
    setOpen(false)
    window.scrollTo(0, 0)
  }
  async function run(work: () => Promise<void>) {
    setBusy(true)
    setError('')
    try {
      await work()
      return true
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Request failed.')
      return false
    } finally {
      setBusy(false)
    }
  }
  function save(patch: Partial<Settings> & { openaiApiKey?: string }) {
    return run(async () => {
      setSettings(await api('settings', 'PUT', patch))
    })
  }
  function generate(parent?: string) {
    return run(async () => {
      if (parent) await api('generations/' + parent + '/rerun', 'POST')
      else {
        await api('generations', 'POST', params)
        change({ prompt: '' })
      }
      navigate('Create')
      await refresh()
    })
  }
  async function attach(blobs: Blob[]) {
    if (params.referenceImageIds.length + params.styleReferenceIds.length + blobs.length > 16)
      throw new Error('Use up to 16 references.')
    const ids = []
    for (const blob of blobs) {
      const form = new FormData()
      form.append('file', blob)
      ids.push((await api<ReferenceImage>('references', 'POST', form)).id)
    }
    change({ referenceImageIds: [...params.referenceImageIds, ...ids] })
    navigate('Create')
    input.current?.focus()
  }
  function savePreset(name: string) {
    return run(async () => {
      const { stylize, weird, variety, aspectRatio, mode, styleReferenceIds } = params
      const preset = await api<StylePreset>('presets', 'POST', {
        name,
        stylize,
        weird,
        variety,
        aspectRatio,
        mode,
        styleReferenceIds,
      })
      setPresets([preset, ...presets])
      change({ stylePresetId: preset.id })
    })
  }
  function updatePreset(preset: StylePreset, remove: boolean) {
    void run(async () => {
      await api(
        'presets/' + preset.id,
        remove ? 'DELETE' : 'PUT',
        remove ? undefined : { isDefault: !preset.isDefault },
      )
      setPresets(await api('presets'))
      if (remove && preset.id === params.stylePresetId) change(applyPreset())
      if (!remove && !preset.isDefault) change(applyPreset(preset))
    })
  }
  const actions: Actions = {
    select,
    favorite: (g, i) =>
      run(async () => {
        await api('generations/' + g.id + '/images/' + i.index, 'PUT', { favorite: !i.favorite })
        await refresh()
      }),
    remove: (g) => {
      if (window.confirm('Delete this batch and its images?'))
        void run(async () => {
          await api('generations/' + g.id, 'DELETE')
          await refresh()
        })
    },
    rerun: (g) => generate(g.id),
    usePrompt: (g) => {
      navigate('Create')
      setParams({ ...g.params, stylePresetId: presets.find((p) => p.id === g.params.stylePresetId)?.id })
      input.current?.focus()
    },
    useImage: (url) => run(async () => attach([await (await fetch(url)).blob()])),
  }

  return (
    <div className={'studio' + (viewing ? ' viewing' : '')} data-theme={settings?.theme}>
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
              onClick={() => navigate(label as Page)}
            >
              <Icon />
              {label}
            </button>
          ))}
        </nav>
        <button
          className="theme"
          disabled={!settings || busy}
          onClick={() => save({ theme: dark ? 'light' : 'dark' })}
        >
          {dark ? <Sun /> : <Moon />}
          {dark ? 'Light mode' : 'Dark mode'}
        </button>
      </aside>
      <main>
        <header ref={header}>
          <div className="compose">
            <form
              className="prompt"
              onSubmit={(e) => {
                e.preventDefault()
                if (params.prompt.trim() && !busy) void generate()
              }}
            >
              <input
                ref={file}
                hidden
                type="file"
                multiple
                accept="image/png,image/jpeg,image/webp"
                onChange={(e) => {
                  const uploads = Array.from(e.target.files || [])
                  if (uploads.length) void run(() => attach(uploads))
                  e.target.value = ''
                }}
              />
              <button
                type="button"
                aria-label="Upload reference image"
                title="Upload reference image"
                disabled={busy}
                onClick={() => file.current?.click()}
              >
                <ImagePlus />
              </button>
              <input
                ref={input}
                aria-label="Image prompt"
                placeholder="What will you imagine?"
                maxLength={4000}
                value={params.prompt}
                onChange={(e) => change({ prompt: e.target.value })}
              />
              <button
                type="button"
                aria-label="Generation settings"
                title="Generation settings"
                aria-expanded={open}
                onClick={() => setOpen(!open)}
              >
                <SlidersHorizontal />
              </button>
              <button
                className="primary"
                aria-label="Generate"
                disabled={busy || !params.prompt.trim() || !settings}
              >
                <Sparkles />
                <span>Generate</span>
              </button>
            </form>
            {params.referenceImageIds.length > 0 && (
              <div className="refs">
                {params.referenceImageIds.map((id) => (
                  <button
                    title="Remove reference"
                    key={id}
                    onClick={() =>
                      change({ referenceImageIds: params.referenceImageIds.filter((x) => x !== id) })
                    }
                  >
                    <img src={'/api/references/' + id} alt="Reference" />
                    <X />
                  </button>
                ))}
              </div>
            )}
            {open && <Controls params={params} presets={presets} change={change} save={savePreset} />}
          </div>
          <label className="search">
            <Search />
            <input
              type="search"
              aria-label="Search creations"
              placeholder="Search"
              value={query}
              onChange={(e) => {
                if (page !== 'Organize') setPage('Create')
                select(undefined)
                setOpen(false)
                setQuery(e.target.value)
              }}
            />
          </label>
          {(error || offline) && (
            <button className="alert" role="alert" onClick={() => setError('')}>
              {error || 'Local server unavailable. Reconnecting…'} <X />
            </button>
          )}
        </header>
        {viewing && <Lightbox g={current} image={image} actions={actions} />}
        {(page === 'Create' || page === 'Organize') &&
          (filtered.length ? (
            <Gallery items={filtered} actions={actions} organized={page === 'Organize'} />
          ) : (
            <section className="empty">
              <img className="prints" src="/prints.svg" alt="" />
              <h1>{query ? 'No matching creations' : 'No creations yet'}</h1>
              <p>{query ? 'Try a different search.' : 'Your generated images will appear here.'}</p>
              {!query && (
                <button
                  className="suggest"
                  onClick={() => {
                    change({ prompt: samples[(samples.indexOf(params.prompt) + 1) % samples.length] })
                    input.current?.focus()
                  }}
                >
                  <Dice5 />
                  Try a sample prompt
                </button>
              )}
            </section>
          ))}
        {page === 'Personalize' && (
          <PresetList
            presets={presets}
            updatePreset={updatePreset}
            choose={(s) => {
              change(applyPreset(s))
              navigate('Create')
            }}
          />
        )}
        {page === 'Settings' && settings && (
          <Preferences settings={settings} status={status} busy={busy} save={save} />
        )}
      </main>
    </div>
  )
}
