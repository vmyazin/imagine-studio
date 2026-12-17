import { useEffect, useRef, useState } from 'react'
import { Check, Copy, Pencil, Plus, Star, SwatchBook, Trash2, Upload, X } from 'lucide-react'
import type { GenerationParams, ReferenceImage, StylePreset } from '@imagine-studio/shared/types'
import { ratios } from '@imagine-studio/shared/defaults'
import { Slider } from './Controls.tsx'
import { api, upload, type Run } from './api.ts'

type Draft = Omit<StylePreset, 'id' | 'createdAt'>
function fields(s: StylePreset): Draft {
  const {
    name,
    description = '',
    promptModifiers,
    negative,
    stylize,
    weird,
    variety,
    mode,
    aspectRatio,
    styleReferenceIds,
    isDefault,
  } = s
  return {
    name,
    description,
    promptModifiers,
    negative,
    stylize,
    weird,
    variety,
    mode,
    aspectRatio,
    styleReferenceIds,
    isDefault,
  }
}

interface Props {
  presets: StylePreset[]
  params: GenerationParams
  run: Run
  busy: boolean
  choose: (preset: StylePreset) => void
  reload: (list: StylePreset[], updated?: StylePreset) => void
}
export default function Personalize({ presets, params, run, busy, choose, reload }: Props) {
  const [editing, setEditing] = useState<{ id?: string; draft: Draft }>()
  const { stylize, weird, variety, mode, aspectRatio, styleReferenceIds } = params
  function save(body: Partial<Draft>, id?: string) {
    return run(async () => {
      const saved = await api<StylePreset>(id ? 'presets/' + id : 'presets', id ? 'PUT' : 'POST', body)
      reload(await api('presets'), saved)
      setEditing(undefined)
    })
  }
  function remove(s: StylePreset) {
    if (confirm('Delete “' + s.name + '”? Existing creations will keep their settings.'))
      void run(async () => {
        await api('presets/' + s.id, 'DELETE')
        reload(await api('presets'))
      })
  }
  if (editing)
    return (
      <Editor
        initial={editing.draft}
        title={editing.id ? 'Edit preset' : 'New preset'}
        busy={busy}
        save={(draft) => save(draft, editing.id)}
        close={() => setEditing(undefined)}
        run={run}
      />
    )
  return (
    <section className="collection">
      <div className="titlebar">
        <h1>Style presets</h1>
        <button
          className="primary"
          onClick={() =>
            setEditing({
              draft: {
                name: '',
                description: '',
                promptModifiers: '',
                negative: '',
                stylize,
                weird,
                variety,
                mode,
                aspectRatio,
                styleReferenceIds,
              },
            })
          }
        >
          <Plus />
          New preset
        </button>
      </div>
      <p>
        Save your favorite settings and style references. The default preset applies when you open the studio.
      </p>
      {!presets.length && (
        <div className="empty">
          <SwatchBook />
          <h2>No presets yet</h2>
          <p>Start with your current prompt settings using New preset.</p>
        </div>
      )}
      <div className="presets">
        {presets.map((s) => (
          <section className="preset" key={s.id}>
            <div className="covers">
              {s.styleReferenceIds.length ? (
                s.styleReferenceIds
                  .slice(0, 3)
                  .map((id) => <img key={id} src={'/api/references/' + id} alt="Pinned style" />)
              ) : (
                <SwatchBook />
              )}
            </div>
            <div className="preset-body">
              <div className="titlebar">
                <h3>{s.name}</h3>
                <button
                  disabled={busy}
                  aria-pressed={!!s.isDefault}
                  title={s.isDefault ? 'Unset default' : 'Set default'}
                  onClick={() => save({ isDefault: !s.isDefault }, s.id)}
                >
                  <Star fill={s.isDefault ? 'currentColor' : 'none'} />
                  {s.isDefault ? 'Default' : 'Set default'}
                </button>
              </div>
              <p>{s.description || s.promptModifiers}</p>
              <div className="tags">
                {[
                  s.aspectRatio,
                  s.mode,
                  'stylize ' + s.stylize,
                  'weird ' + s.weird,
                  'variety ' + s.variety,
                ].map((tag) => (
                  <span key={tag}>{tag}</span>
                ))}
              </div>
              <div className="preset-tools">
                <button className="soft" onClick={() => choose(s)}>
                  Apply
                </button>
                <button title="Edit preset" onClick={() => setEditing({ id: s.id, draft: fields(s) })}>
                  <Pencil />
                  Edit
                </button>
                <button
                  title="Duplicate preset"
                  aria-label="Duplicate preset"
                  disabled={busy}
                  onClick={() =>
                    save({ ...fields(s), name: s.name.slice(0, 75) + ' copy', isDefault: false })
                  }
                >
                  <Copy />
                </button>
                <button
                  title="Delete preset"
                  aria-label="Delete preset"
                  disabled={busy}
                  onClick={() => remove(s)}
                >
                  <Trash2 />
                </button>
              </div>
            </div>
          </section>
        ))}
      </div>
    </section>
  )
}

function Editor({
  initial,
  title,
  busy,
  save,
  close,
  run,
}: {
  initial: Draft
  title: string
  busy: boolean
  save: (draft: Draft) => void
  close: () => void
  run: Run
}) {
  const [draft, set] = useState(initial)
  const [refs, setRefs] = useState<ReferenceImage[]>([])
  const [error, setError] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => {
    api<ReferenceImage[]>('references')
      .then(setRefs)
      .catch(() => setError(true))
  }, [])
  const pins = draft.styleReferenceIds
  function toggle(id: string) {
    set({ ...draft, styleReferenceIds: pins.includes(id) ? pins.filter((p) => p !== id) : [...pins, id] })
  }
  function add(files: File[]) {
    void run(async () => {
      if (pins.length + files.length > 16) throw new Error('Choose up to 16 references.')
      const ids = await upload(files, 'style')
      set((d) => ({ ...d, styleReferenceIds: [...d.styleReferenceIds, ...ids] }))
      setRefs(await api('references'))
      setError(false)
    })
  }
  return (
    <section className="collection editor">
      <div className="titlebar">
        <h1>{title}</h1>
        <button className="soft" onClick={close}>
          <X />
          Cancel
        </button>
      </div>
      <div className="edit-grid">
        <div className="fields">
          <label>
            Name
            <input
              autoFocus
              maxLength={80}
              value={draft.name}
              onChange={(e) => set({ ...draft, name: e.target.value })}
            />
          </label>
          {(
            [
              ['description', 'Description'],
              ['promptModifiers', 'Prompt modifiers'],
              ['negative', 'Negative prompt'],
            ] as const
          ).map(([key, label]) => (
            <label key={key}>
              {label}
              <textarea
                rows={3}
                maxLength={key === 'description' ? 500 : 1500}
                value={draft[key]}
                onChange={(e) => set({ ...draft, [key]: e.target.value })}
              />
            </label>
          ))}
        </div>
        <div>
          <div className="card">
            {(['stylize', 'weird', 'variety'] as const).map((k) => (
              <label key={k}>
                {k}
                <Slider
                  name={k}
                  value={draft[k]}
                  max={k === 'variety' ? 100 : 1000}
                  change={(v) => set({ ...draft, [k]: v })}
                />
                <output>{draft[k]}</output>
              </label>
            ))}
            <div className="option">
              Mode
              <select
                aria-label="Mode"
                value={draft.mode}
                onChange={(e) => set({ ...draft, mode: e.target.value as Draft['mode'] })}
              >
                <option value="standard">Standard</option>
                <option value="raw">Raw</option>
              </select>
            </div>
            <div className="option">
              Aspect ratio
              <select
                aria-label="Aspect ratio"
                value={draft.aspectRatio}
                onChange={(e) => set({ ...draft, aspectRatio: e.target.value })}
              >
                {ratios.map((r) => (
                  <option key={r}>{r}</option>
                ))}
              </select>
            </div>
          </div>
          <div className="titlebar pins">
            <h3>Pinned style references</h3>
            <button className="soft" disabled={busy} onClick={() => input.current?.click()}>
              <Upload />
              Upload
            </button>
          </div>
          <input
            hidden
            type="file"
            multiple
            ref={input}
            accept="image/png,image/jpeg,image/webp"
            onChange={(e) => {
              add(Array.from(e.target.files ?? []))
              e.target.value = ''
            }}
          />
          {error && <p role="alert">Could not load references. Reopen the editor to try again.</p>}
          <div className="picker">
            {[...new Set([...pins, ...refs.map((r) => r.id)])].map((id) => (
              <button
                key={id}
                disabled={busy || (pins.length >= 16 && !pins.includes(id))}
                aria-pressed={pins.includes(id)}
                onClick={() => toggle(id)}
              >
                <img src={'/api/references/' + id} alt="Style reference" />
                {pins.includes(id) && <Check />}
              </button>
            ))}
          </div>
        </div>
      </div>
      <div className="titlebar">
        <label>
          <input
            type="checkbox"
            checked={!!draft.isDefault}
            onChange={(e) => set({ ...draft, isDefault: e.target.checked })}
          />{' '}
          Set as default
        </label>
        <button className="primary" disabled={busy || !draft.name.trim()} onClick={() => save(draft)}>
          Save preset
        </button>
      </div>
    </section>
  )
}
