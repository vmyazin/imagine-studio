import { useState } from 'react'
import { Plus, RotateCcw } from 'lucide-react'
import { ratios, ratioValue } from '@imagine-studio/shared/defaults'
import type { GenerationParams, StylePreset } from '@imagine-studio/shared/types'

export function applyPreset(preset?: StylePreset): Partial<GenerationParams> {
  if (!preset) return { stylePresetId: undefined, excludedStyleReferenceIds: [] }
  const { stylize, weird, variety, aspectRatio, mode } = preset
  return {
    stylize,
    weird,
    variety,
    aspectRatio,
    mode,
    excludedStyleReferenceIds: [],
    stylePresetId: preset.id,
  }
}

function Segments<T extends string | number>({
  options,
  value,
  choose,
  label,
}: {
  options: readonly T[]
  value: T
  choose: (option: T) => void
  label: string
}) {
  return (
    <div className="segments" role="group" aria-label={label}>
      {options.map((x) => (
        <button key={x} aria-pressed={x === value} onClick={() => choose(x)}>
          {x}
        </button>
      ))}
    </div>
  )
}

export function Slider({
  name,
  value,
  max,
  change,
  text,
}: {
  name: string
  value: number
  max: number
  change: (n: number) => void
  text?: string
}) {
  return (
    <input
      type="range"
      aria-label={name}
      aria-valuetext={text}
      value={value}
      min={0}
      max={max}
      style={{ backgroundSize: (100 * value) / max + '% 100%' }}
      onChange={(e) => change(e.target.valueAsNumber)}
    />
  )
}

interface Props {
  params: GenerationParams
  change: (params: Partial<GenerationParams>) => void
  presets: StylePreset[]
  save: (name: string) => Promise<boolean>
}
export default function Controls({ params: p, change, presets, save }: Props) {
  const [naming, setNaming] = useState(false)
  const [name, setName] = useState('')
  const ratio = ratioValue(p.aspectRatio)
  const shape = ratio > 1 ? 'Landscape' : ratio < 1 ? 'Portrait' : 'Square'
  const options = { Portrait: '2:3', Square: '1:1', Landscape: '3:2' }
  return (
    <section className="controls" aria-label="Generation settings">
      <div className="card">
        <h3>Image Size</h3>
        <button className="reset" onClick={() => change({ aspectRatio: '1:1' })}>
          <RotateCcw />
          Reset
        </button>
        <div className="size">
          <div className="preview">
            <b
              style={{
                width: Math.min(1, ratio) * 90,
                height: Math.min(1, 1 / ratio) * 90,
              }}
            >
              {p.aspectRatio}
            </b>
          </div>
          <div>
            <Segments
              label="Orientation"
              options={Object.keys(options) as (keyof typeof options)[]}
              value={shape}
              choose={(x) => change({ aspectRatio: options[x] })}
            />
            <Slider
              name="Aspect ratio"
              max={6}
              value={ratios.findIndex((x) => x === p.aspectRatio)}
              text={p.aspectRatio}
              change={(x) => change({ aspectRatio: ratios[x] })}
            />
          </div>
        </div>
      </div>
      <div className="card">
        <h3>Aesthetics</h3>
        {(
          [
            ['stylize', 'Stylization'],
            ['weird', 'Weirdness'],
            ['variety', 'Variety'],
          ] as const
        ).map(([key, label]) => (
          <label key={key}>
            {label}
            <Slider
              name={label}
              max={key === 'variety' ? 100 : 1000}
              value={p[key]}
              change={(n) => change({ [key]: n })}
            />
            <output>{p[key]}</output>
          </label>
        ))}
      </div>
      <div className="card">
        <h3>Model</h3>
        <div className="option">
          Mode
          <Segments
            label="Mode"
            options={['standard', 'raw'] as const}
            value={p.mode}
            choose={(mode) => change({ mode })}
          />
        </div>
        <div className="option">
          Speed
          <Segments
            label="Speed"
            options={['fast', 'quality'] as const}
            value={p.speed}
            choose={(speed) => change({ speed })}
          />
        </div>
        <div className="option">
          Batch size
          <Segments
            label="Batch size"
            options={[1, 2, 4] as const}
            value={p.batchSize}
            choose={(batchSize) => change({ batchSize })}
          />
        </div>
      </div>
      <div className="card">
        <h3>Style Preset</h3>
        <div className="choices">
          {[undefined, ...presets].map((s) => (
            <button
              key={s?.id ?? 'none'}
              aria-pressed={s?.id === p.stylePresetId}
              onClick={() => change(applyPreset(s))}
            >
              {s?.styleReferenceIds[0] && <img src={'/api/references/' + s.styleReferenceIds[0]} alt="" />}
              {s?.name ?? 'No preset'}
            </button>
          ))}
        </div>
        {naming ? (
          <form
            className="inline"
            onSubmit={async (e) => {
              e.preventDefault()
              if (await save(name)) {
                setNaming(false)
                setName('')
              }
            }}
          >
            <input
              autoFocus
              placeholder="Preset name"
              maxLength={80}
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
            <button className="primary" disabled={!name.trim()}>
              Save
            </button>
          </form>
        ) : (
          <button className="save" onClick={() => setNaming(true)}>
            <Plus />
            Save current settings as preset
          </button>
        )}
      </div>
    </section>
  )
}
