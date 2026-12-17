import { useEffect, useEffectEvent, useRef, useState } from 'react'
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
} from '@imagine-studio/shared/types'
import { defaults, mergeStyles } from '@imagine-studio/shared/defaults'
import Personalize from './Personalize.tsx'
import Organize from './Organize.tsx'
import { Preferences } from './Preferences.tsx'
import Controls, { applyPreset } from './Controls.tsx'
import ActiveFilters from './ActiveFilters.tsx'
import { Gallery, Lightbox, type Actions, type Selection } from './Gallery.tsx'
import { api, upload, useFeed } from './api.ts'
import { pastedImages } from './clipboard.ts'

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
  const theme = settings?.theme ?? document.documentElement.dataset.theme
  const dark = theme === 'dark'
  const preset = presets.find((p) => p.id === params.stylePresetId)
  const styles = mergeStyles(params, preset?.styleReferenceIds)
  const subjects = params.referenceImageIds
  const current = items.find((g) => g.id === selection?.id)
  const image = current?.images.find((i) => i.index === selection?.index)
  const viewing = !!(current && image?.file)
  const filtered = items.filter((g) => g.params.prompt.toLowerCase().includes(query.trim().toLowerCase()))

  useEffect(() => {
    let active = true
    Promise.all([api<Settings>('settings'), api<StylePreset[]>('presets')])
      .then(([data, list]) => {
        if (!active) return
        setSettings(data)
        setPresets(list)
        const initial = list.find((s) => s.isDefault)
        setParams((p) =>
          initial || !list.some((s) => s.id === p.stylePresetId) ? { ...p, ...applyPreset(initial) } : p,
        )
      })
      .catch(() => setError('Could not load settings. Check the local server.'))
    return () => {
      active = false
    }
  }, [])
  useEffect(() => {
    if (!settings) return
    document.documentElement.dataset.theme = settings.theme
    try {
      localStorage.setItem('imagine.theme', settings.theme)
      localStorage.setItem(storage, JSON.stringify({ ...params, prompt: undefined }))
    } catch {
      /* Storage can be disabled in private browsing. */
    }
  }, [params, settings])
  useEffect(() => {
    let active = true
    if (page !== 'Settings') return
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
    const element = header.current!
    const observer = new ResizeObserver(() => {
      element.parentElement?.style.setProperty('--header-height', element.offsetHeight + 'px')
    })
    observer.observe(element)
    return () => observer.disconnect()
  }, [])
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
  function generate(parent?: string, batchSize?: GenerationParams['batchSize']) {
    return run(async () => {
      if (parent)
        await api(
          'generations/' + parent + '/rerun',
          'POST',
          batchSize === undefined ? undefined : { batchSize },
        )
      else {
        await api('generations', 'POST', params)
        change({ prompt: '' })
      }
      navigate('Create')
      await refresh()
    })
  }
  async function attach(files: File[]) {
    if (subjects.length + styles.length + files.length > 16) throw new Error('Use up to 16 references.')
    const ids = await upload(files, 'image')
    setParams((p) => ({ ...p, referenceImageIds: [...p.referenceImageIds, ...ids] }))
    navigate('Create')
    input.current?.focus()
  }
  const pasteReference = useEffectEvent((event: ClipboardEvent) => {
    if (event.defaultPrevented || viewing || busy) return
    const target = event.target
    if (target !== input.current) {
      if (page !== 'Create') return
      if (target instanceof HTMLElement && (target.isContentEditable || target.closest('input, textarea, select'))) return
    }
    const images = pastedImages(event.clipboardData)
    if (!images.length) return
    event.preventDefault()
    void run(() => attach(images))
  })
  useEffect(() => {
    document.addEventListener('paste', pasteReference)
    return () => document.removeEventListener('paste', pasteReference)
  }, [])

  function editReference(id: string, role?: 'image' | 'style') {
    const without = (ids: string[] = []) => ids.filter((x) => x !== id)
    const excluded = without(params.excludedStyleReferenceIds)
    if (role !== 'style' && preset?.styleReferenceIds.includes(id)) excluded.push(id)
    change({
      referenceImageIds: role === 'image' ? [...without(subjects), id] : without(subjects),
      styleReferenceIds:
        role === 'style' ? [...without(params.styleReferenceIds), id] : without(params.styleReferenceIds),
      excludedStyleReferenceIds: excluded,
    })
  }

  function savePreset(name: string) {
    return run(async () => {
      const { stylize, weird, variety, aspectRatio, mode } = params
      const preset = await api<StylePreset>('presets', 'POST', {
        name,
        stylize,
        weird,
        variety,
        aspectRatio,
        mode,
        styleReferenceIds: styles,
      })
      setPresets([preset, ...presets])
      change({ ...applyPreset(preset), styleReferenceIds: [] })
    })
  }
  function request(path: string, data?: unknown, show = false) {
    return run(async () => {
      await api('generations/' + path, 'POST', data)
      if (show) navigate('Create')
      await refresh()
    })
  }
  const actions: Actions = {
    select,
    busy,
    retry: (g, index) => request(g.id + '/images/' + index + '/retry'),
    cancel: (g) => request(g.id + '/cancel'),
    derive: (g, index, action, batchSize = params.batchSize) =>
      request(g.id + '/images/' + index + '/actions', { action, batchSize }, true),
    parent: (g) => {
      const source = items.find((x) => x.id === g.parentId)
      if (!source) return setError('The parent batch was deleted.')
      const target = source.images.find((i) => i.index === g.parentIndex && i.file)
      if (target) select({ id: source.id, index: target.index })
      else {
        navigate('Create')
        requestAnimationFrame(() =>
          document.getElementById('batch-' + source.id)?.scrollIntoView({ block: 'center' }),
        )
      }
    },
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
    rerun: (g, batchSize) => generate(g.id, batchSize),
    usePrompt: (g) => {
      navigate('Create')
      const currentPreset = presets.find((p) => p.id === g.params.stylePresetId)
      const pins = currentPreset?.styleReferenceIds ?? []
      // Keep the original set even if the preset has since gained new pins.
      setParams({
        ...g.params,
        stylePresetId: currentPreset?.id,
        styleReferenceIds: g.params.styleReferenceIds.filter((id) => !pins.includes(id)),
        excludedStyleReferenceIds: pins.filter((id) => !g.params.styleReferenceIds.includes(id)),
      })
      input.current?.focus()
    },
    useImage: (g, index, kind) =>
      run(async () => {
        const { stylize, weird, variety, mode, stylePresetId } = g.params
        const next = presets.find((p) => p.id === stylePresetId)
        const draft =
          kind === 'style'
            ? {
                ...params,
                stylize,
                weird,
                variety,
                mode,
                stylePresetId: next?.id,
                excludedStyleReferenceIds: [],
              }
            : params
        const ref = await api<ReferenceImage>(
          'generations/' + g.id + '/images/' + index + '/reference',
          'POST',
          { kind },
        )
        const key = kind === 'style' ? 'styleReferenceIds' : 'referenceImageIds'
        const other = kind === 'style' ? 'referenceImageIds' : 'styleReferenceIds'
        const updated = {
          ...draft,
          [key]: Array.from(new Set([...draft[key], ref.id])),
          [other]: draft[other].filter((id) => id !== ref.id),
        }
        if (
          updated.referenceImageIds.length +
            mergeStyles(updated, (kind === 'style' ? next : preset)?.styleReferenceIds).length >
          16
        )
          throw new Error('Use up to 16 references.')
        setParams(updated)
        navigate('Create')
        input.current?.focus()
      }),
  }

  return (
    <div className={'studio' + (viewing ? ' viewing' : '')} data-theme={theme}>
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
      {(error || offline) && (
        <button className="alert" role="alert" onClick={() => setError('')}>
          {error || 'Local server unavailable. Reconnecting…'} <X />
        </button>
      )}
      <main>
        <header ref={header}>
          <div className="compose">
            <form
              className="prompt"
              onSubmit={(e) => {
                e.preventDefault()
                if (settings && params.prompt.trim() && !busy) void generate()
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
                title="Upload a reference image or paste one into the prompt"
                disabled={busy}
                onClick={() => file.current?.click()}
              >
                <ImagePlus />
              </button>
              <input
                ref={input}
                aria-label="Image prompt"
                aria-description="Paste an image to attach it as a subject reference."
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
            <ActiveFilters params={params} open={open} toggle={() => setOpen(!open)} />
            {(preset || subjects.length + styles.length > 0) && (
              <div className="attachments">
                {preset && (
                  <button className="badge" title="Remove preset" onClick={() => change(applyPreset())}>
                    <SwatchBook />
                    {preset.name}
                    <X />
                  </button>
                )}
                {[...subjects, ...styles].map((id) => {
                  const subject = subjects.includes(id)
                  return (
                    <div key={id}>
                      <button
                        title={'Switch to ' + (subject ? 'Style' : 'Subject')}
                        onClick={() => editReference(id, subject ? 'style' : 'image')}
                      >
                        <img src={'/api/references/' + id} alt="" />
                        {subject ? 'Subject' : 'Style'}
                      </button>
                      <button aria-label="Remove reference" onClick={() => editReference(id)}>
                        <X />
                      </button>
                    </div>
                  )
                })}
              </div>
            )}
            {open && <Controls params={params} presets={presets} change={change} save={savePreset} />}
          </div>
          <label className={'search' + (page === 'Organize' ? ' visible' : '')}>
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
        </header>
        {viewing && <Lightbox g={current} image={image} actions={actions} batchSize={params.batchSize} />}
        {page === 'Organize' && (
          <Organize
            items={items}
            query={query}
            clear={() => setQuery('')}
            run={run}
            refresh={refresh}
            actions={actions}
          />
        )}
        {page === 'Create' &&
          (filtered.length ? (
            <Gallery
              items={filtered}
              actions={actions}
              openSettings={() => navigate('Settings')}
            />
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
          <Personalize
            presets={presets}
            busy={busy}
            run={run}
            params={{ ...params, styleReferenceIds: styles }}
            reload={(list, updated) => {
              setPresets(list)
              if (preset && !list.some((s) => s.id === preset.id)) change(applyPreset())
              else if (updated && updated.id === preset?.id) change(applyPreset(updated))
            }}
            choose={(s) => {
              change(applyPreset(s))
              navigate('Create')
            }}
          />
        )}
        {page === 'Settings' && settings && (
          <Preferences
            settings={settings}
            status={status}
            busy={busy}
            save={save}
            refreshStatus={() =>
              api<StudioStatus>('status?probe=draw-things')
                .then(setStatus)
                .catch(() => setError('Could not check backend status.'))
            }
          />
        )}
      </main>
    </div>
  )
}
