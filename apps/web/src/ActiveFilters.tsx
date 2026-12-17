import { Fragment } from 'react'
import type { GenerationParams } from '@imagine-studio/shared/types'
import { activeFilters, activeFiltersSummary } from './activeFilters.ts'

// Quiet summary of the current generation settings under the prompt input.
// Clicking it opens the settings popover for quick edits.
export default function ActiveFilters({
  params,
  open,
  toggle,
}: {
  params: GenerationParams
  open: boolean
  toggle: () => void
}) {
  const filters = activeFilters(params)
  return (
    <button
      type="button"
      className="active-filters"
      aria-label={'Generation settings: ' + activeFiltersSummary(filters) + '. Edit settings'}
      aria-expanded={open}
      title="Edit generation settings"
      onClick={toggle}
    >
      {filters.map((f, i) => (
        <Fragment key={f.key}>
          {i > 0 && (
            <span className="sep" aria-hidden="true">
              ·
            </span>
          )}
          <span className={'filter' + (f.modified ? ' modified' : '')}>
            <span className="filter-label">{f.label}</span> {f.value}
          </span>
        </Fragment>
      ))}
    </button>
  )
}
