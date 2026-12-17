import { ratioValue } from '@imagine-studio/shared/defaults'
import { useEffect, useState, type CSSProperties } from 'react'
import { ArrowDownToLine, Check, Copy, Heart, CornerUpLeft, RefreshCw, Trash2, X } from 'lucide-react'
import type { GeneratedImage, Generation, GenerationParams, ImageAction } from '@imagine-studio/shared/types'
import { smartImageFilename } from '@imagine-studio/shared/imageName'
import { CopyPromptButton } from './CopyPromptButton.tsx'

export interface Selection {
  id: string
  index: number
}
export interface Actions {
  select: (value?: Selection) => void
  favorite: (g: Generation, image: GeneratedImage) => void
  remove: (g: Generation) => void
  rerun: (g: Generation, batchSize?: GenerationParams['batchSize']) => void
  usePrompt: (g: Generation) => void
  derive: (
    g: Generation,
    index: number,
    action: ImageAction,
    batchSize?: GenerationParams['batchSize'],
  ) => void
  useImage: (g: Generation, index: number, kind: 'style' | 'image') => void
  parent: (g: Generation) => void
  retry: (g: Generation, index: number) => void
  cancel: (g: Generation) => void
  busy: boolean
}

function Details({ g, actions }: { g: Generation; actions: Actions }) {
  const p = g.params
  const tags = [
    'ar ' + p.aspectRatio,
    'stylize ' + p.stylize,
    'weird ' + p.weird,
    'variety ' + p.variety,
    p.mode === 'raw' && 'raw',
    p.speed,

    g.backend,
  ]
  return (
    <>
      <div className="prompt-line">
        <p className="description">{p.prompt}</p>
        <CopyPromptButton text={p.prompt} />
      </div>
      <div className="tags">
        {g.action && (
          <button title="View parent" onClick={() => actions.parent(g)}>
            <CornerUpLeft />
            {g.action.startsWith('upscale')
              ? 'Upscaled · ' + g.action.split('-')[1]
              : g.action.replace('-', ' ')}
          </button>
        )}
        {g.preset && <span className="preset-tag">{g.preset.name}</span>}
        {tags.map((x, i) => x && <span key={i}>{x}</span>)}
      </div>
      {!!(p.referenceImageIds.length + p.styleReferenceIds.length) && (
        <div className="refs">
          {[...p.referenceImageIds, ...p.styleReferenceIds].map((id, i) => (
            <img
              src={'/api/references/' + id}
              key={i}
              alt={i < p.referenceImageIds.length ? 'Subject' : 'Style'}
              title={i < p.referenceImageIds.length ? 'Subject' : 'Style'}
            />
          ))}
        </div>
      )}
    </>
  )
}

export function Favorite({ image, toggle }: { image: GeneratedImage; toggle: () => void }) {
  return (
    <button aria-pressed={!!image.favorite} aria-label="Favorite" title="Favorite" onClick={toggle}>
      <Heart fill={image.favorite ? 'currentColor' : 'none'} />
    </button>
  )
}

function RenderStatus({ image }: { image: GeneratedImage }) {
  const progress = image.progress
  if (!progress) return <span>Queued</span>
  const sampling = progress.stage === 'sampling'
  const label = sampling
    ? 'Step ' + progress.step + ' of ' + progress.total
    : { preparing: 'Preparing…', rendering: 'Rendering…', saving: 'Saving…' }[progress.stage]
  return (
    <div className="render-progress">
      <span>{label}</span>
      <progress
        aria-label={'Draw Things image ' + (image.index + 1)}
        aria-valuetext={label}
        max={sampling ? progress.total : 1}
        value={sampling ? progress.step : undefined}
      />
    </div>
  )
}

function Tile({ g, image, actions }: { g: Generation; image: GeneratedImage; actions: Actions }) {
  if (!image.file)
    return (
      <div className={'tile ' + image.status}>
        {image.status === 'error' ? (
          <div>
            {image.error}
            <button
              disabled={actions.busy || g.status === 'running'}
              onClick={() => actions.retry(g, image.index)}
            >
              <RefreshCw />
              Retry
            </button>
          </div>
        ) : g.backend === 'draw-things' ? (
          <RenderStatus image={image} />
        ) : (
          <span>Creating…</span>
        )}
      </div>
    )
  return (
    <div className="tile">
      <button className="open" onClick={() => actions.select({ id: g.id, index: image.index })}>
        <img src={image.file} alt={g.params.prompt} loading="lazy" />
      </button>
      <Favorite image={image} toggle={() => actions.favorite(g, image)} />
    </div>
  )
}

function day(when: string) {
  const d = new Date(when)
  const now = new Date()
  if (d.toDateString() === now.toDateString()) return 'Today'
  now.setDate(now.getDate() - 1)
  if (d.toDateString() === now.toDateString()) return 'Yesterday'
  return d.toLocaleDateString(undefined, { month: 'long', day: 'numeric', year: 'numeric' })
}

export function Gallery({
  items,
  actions,
  openSettings,
}: {
  items: Generation[]
  actions: Actions
  openSettings: () => void
}) {
  return (
    <div className="feed">
      {items.map((g, i) => (
        <section key={g.id}>
          {(!i || day(items[i - 1]!.createdAt) !== day(g.createdAt)) && <h2>{day(g.createdAt)}</h2>}
          <article id={'batch-' + g.id}>
            <div className={'batch count-' + g.images.length}>
              {g.images.map((image) => (
                <div
                  key={image.index}
                  style={
                    {
                      '--ratio':
                        image.width && image.height
                          ? image.width / image.height
                          : ratioValue(g.params.aspectRatio),
                      aspectRatio: 'var(--ratio)',
                    } as CSSProperties
                  }
                >
                  <Tile g={g} image={image} actions={actions} />
                </div>
              ))}
            </div>
            <div className="metadata">
              <Details g={g} actions={actions} />
              {g.backend === 'draw-things' && g.images.some((image) => image.status === 'error') && (
                <button className="soft draw-help" onClick={openSettings}>
                  Draw Things settings
                </button>
              )}
              {g.status === 'running' && (
                <small>
                  {g.images.filter((i) => i.file).length} of {g.images.length} ready{' '}
                  <button className="cancel" disabled={actions.busy} onClick={() => actions.cancel(g)}>
                    Cancel
                  </button>
                </small>
              )}
              <div className="row-actions">
                <button disabled={actions.busy} title="Rerun" onClick={() => actions.rerun(g)}>
                  <RefreshCw />
                  Rerun
                </button>
                <button title="Use Prompt" onClick={() => actions.usePrompt(g)}>
                  <Copy />
                  Use Prompt
                </button>
                <button title="Delete batch" aria-label="Delete batch" onClick={() => actions.remove(g)}>
                  <Trash2 />
                </button>
              </div>
            </div>
          </article>
        </section>
      ))}
    </div>
  )
}

const batchSizes = [1, 2, 4] as const

export function Lightbox({
  g,
  image,
  actions,
  batchSize: initialBatchSize,
}: {
  g: Generation
  image: GeneratedImage
  actions: Actions
  batchSize: GenerationParams['batchSize']
}) {
  // Starts from the current settings batch size each time the viewer opens.
  const [batchSize, setBatchSize] = useState(initialBatchSize)
  const images = g.images.filter((i) => i.file)
  const index = images.indexOf(image)
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.target instanceof HTMLInputElement) return
      if (e.key === 'Escape') actions.select()
      if (['ArrowRight', 'ArrowLeft', 'ArrowUp', 'ArrowDown'].includes(e.key)) {
        e.preventDefault()
        const delta = ['ArrowRight', 'ArrowDown'].includes(e.key) ? 1 : -1
        actions.select({ id: g.id, index: images[(index + images.length + delta) % images.length]!.index })
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [actions, images, index, g.id])

  return (
    <div className="viewer" role="dialog" aria-label="Image viewer">
      <div className="stage" onClick={() => actions.select()}>
        <div className="blur" style={{ backgroundImage: 'url(' + image.file + ')' }} />
        <button aria-label="Close" autoFocus>
          <X />
        </button>
        <img className="large" src={image.file} alt={g.params.prompt} onClick={(e) => e.stopPropagation()} />
      </div>
      <div className="rail">
        <div className="info">
          <div className="heading">
            <strong>
              {g.action?.startsWith('upscale')
                ? 'Upscaled'
                : g.action?.startsWith('vary')
                  ? 'Variation'
                  : 'Imagine'}
            </strong>
            <time>
              {new Date(g.createdAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}
            </time>
            <Favorite image={image} toggle={() => actions.favorite(g, image)} />
          </div>
          <Details g={g} actions={actions} />
          <small>
            {image.width} × {image.height} px
          </small>
        </div>
        <div className="creation">
          <h3>Creation Actions</h3>
          <div role="group" aria-label="Batch size">
            <span>Batch</span>
            {batchSizes.map((size) => (
              <button key={size} aria-pressed={size === batchSize} onClick={() => setBatchSize(size)}>
                {size}
              </button>
            ))}
          </div>
          <div role="group" aria-label="Vary">
            <span>Vary</span>
            <button disabled={actions.busy} onClick={() => actions.derive(g, image.index, 'vary-subtle', batchSize)}>
              Subtle
            </button>
            <button disabled={actions.busy} onClick={() => actions.derive(g, image.index, 'vary-strong', batchSize)}>
              Strong
            </button>
          </div>
          <div role="group" aria-label="Upscale">
            <span>Upscale</span>
            <button disabled={actions.busy} onClick={() => actions.derive(g, image.index, 'upscale-subtle')}>
              Subtle
            </button>
            <button
              disabled={actions.busy}
              onClick={() => actions.derive(g, image.index, 'upscale-creative')}
            >
              Creative
            </button>
          </div>
          <div role="group" aria-label="Use">
            <span>Use</span>
            <button disabled={actions.busy} onClick={() => actions.useImage(g, image.index, 'image')}>
              Image
            </button>
            <button disabled={actions.busy} onClick={() => actions.useImage(g, image.index, 'style')}>
              Style
            </button>
            <button onClick={() => actions.usePrompt(g)}>Prompt</button>
          </div>
          <div role="group" aria-label="More">
            <span>More</span>
            <button disabled={actions.busy} onClick={() => actions.rerun(g, batchSize)}>
              Rerun
            </button>
            <a
              href={image.file}
              download={smartImageFilename(g.params.prompt, g.id, image.index)}
              title="Download"
              aria-label="Download"
            >
              <ArrowDownToLine />
            </a>
            <Favorite image={image} toggle={() => actions.favorite(g, image)} />
          </div>
        </div>
      </div>
      <div className="strip">
        {images.map((im, i) => (
          <button
            key={im.index}
            aria-label={'Image ' + (i + 1)}
            aria-current={image === im}
            onClick={() => actions.select({ id: g.id, index: im.index })}
          >
            <img src={im.file} alt="" />
            {im.favorite && <Check />}
          </button>
        ))}
      </div>
    </div>
  )
}
