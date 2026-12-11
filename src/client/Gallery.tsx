import { useEffect } from 'react'
import { ArrowDownToLine, Check, Copy, Heart, ImagePlus, RefreshCw, Trash2, X } from 'lucide-react'
import type { GeneratedImage, Generation } from '../shared/types.ts'

export interface Selection {
  id: string
  index: number
}
export interface Actions {
  select: (value?: Selection) => void
  favorite: (g: Generation, image: GeneratedImage) => void
  remove: (g: Generation) => void
  rerun: (g: Generation) => void
  usePrompt: (g: Generation) => void
  useImage: (file: string) => void
}

function Details({ g }: { g: Generation }) {
  const p = g.params
  const tags = [
    'ar ' + p.aspectRatio,
    'stylize ' + p.stylize,
    'weird ' + p.weird,
    'variety ' + p.variety,
    p.mode === 'raw' && 'raw',
    p.speed,
    g.preset?.name,
    g.backend,
  ]
  return (
    <>
      <p className="description">{p.prompt}</p>
      <div className="tags">{tags.map((x, i) => x && <span key={i}>{x}</span>)}</div>
      {!!(p.referenceImageIds.length + p.styleReferenceIds.length) && (
        <div className="refs">
          {[...p.referenceImageIds, ...p.styleReferenceIds].map((id, i) => (
            <img src={'/api/references/' + id} key={i} alt="Reference" />
          ))}
        </div>
      )}
    </>
  )
}

function Favorite({ image, toggle }: { image: GeneratedImage; toggle: () => void }) {
  return (
    <button aria-pressed={!!image.favorite} aria-label="Favorite" title="Favorite" onClick={toggle}>
      <Heart fill={image.favorite ? 'currentColor' : 'none'} />
    </button>
  )
}

function Tile({ g, image, actions }: { g: Generation; image: GeneratedImage; actions: Actions }) {
  if (!image.file)
    return (
      <div className={'tile ' + image.status}>
        {image.status === 'error' ? image.error : <span>Creating…</span>}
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
  organized,
}: {
  items: Generation[]
  actions: Actions
  organized: boolean
}) {
  if (organized)
    return (
      <section>
        <h2>Organize</h2>
        <div className="library">
          {items.flatMap((g) =>
            g.images
              .filter((i) => i.file)
              .map((i) => <Tile key={i.file} g={g} image={i} actions={actions} />),
          )}
        </div>
      </section>
    )
  return (
    <div className="feed">
      {items.map((g, i) => (
        <section key={g.id}>
          {(!i || day(items[i - 1]!.createdAt) !== day(g.createdAt)) && <h2>{day(g.createdAt)}</h2>}
          <article>
            <div className={'batch count-' + g.images.length}>
              {g.images.map((image) => (
                <div key={image.index} style={{ aspectRatio: g.params.aspectRatio.replace(':', '/') }}>
                  <Tile g={g} image={image} actions={actions} />
                </div>
              ))}
            </div>
            <div className="metadata">
              <Details g={g} />
              {g.status === 'running' && (
                <small>
                  {g.images.filter((i) => i.file).length} of {g.images.length} ready
                </small>
              )}
              <div className="row-actions">
                <button title="Rerun" onClick={() => actions.rerun(g)}>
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

export function Lightbox({ g, image, actions }: { g: Generation; image: GeneratedImage; actions: Actions }) {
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
            <strong>Imagine</strong>
            <time>
              {new Date(g.createdAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}
            </time>
            <Favorite image={image} toggle={() => actions.favorite(g, image)} />
          </div>
          <Details g={g} />
          <small>
            {image.width} × {image.height} px
          </small>
        </div>
        <div className="creation">
          <h3>Creation Actions</h3>
          <div>
            <a href={image.file} download={'imagine-' + g.id + '-' + image.index + '.png'}>
              <ArrowDownToLine />
              Download
            </a>
            <button onClick={() => actions.rerun(g)}>
              <RefreshCw />
              Rerun
            </button>
            <button onClick={() => actions.usePrompt(g)}>
              <Copy />
              Use Prompt
            </button>
            <button onClick={() => actions.useImage(image.file!)}>
              <ImagePlus />
              Use Image
            </button>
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
