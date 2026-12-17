import { defaults } from '@imagine-studio/shared/defaults'
import type { GenerationParams } from '@imagine-studio/shared/types'

export interface ActiveFilter {
  key: 'aspectRatio' | 'stylize' | 'weird' | 'variety' | 'mode' | 'speed' | 'batchSize'
  label: string
  value: string
  // False when the setting still matches its default value.
  modified: boolean
}

const capitalize = (value: string) => value.charAt(0).toUpperCase() + value.slice(1)

// Every generation setting from the settings popover, in popover order, with the
// popover's own labels. The style preset and references are left out because they
// already render as chips below the prompt input.
export function activeFilters(params: GenerationParams): ActiveFilter[] {
  const item = (
    key: ActiveFilter['key'],
    label: string,
    value: string | number,
  ): ActiveFilter => ({ key, label, value: String(value), modified: params[key] !== defaults[key] })
  return [
    item('aspectRatio', 'Aspect ratio', params.aspectRatio),
    item('stylize', 'Stylization', params.stylize),
    item('weird', 'Weirdness', params.weird),
    item('variety', 'Variety', params.variety),
    item('mode', 'Mode', capitalize(params.mode)),
    item('speed', 'Speed', capitalize(params.speed)),
    item('batchSize', 'Batch size', params.batchSize),
  ]
}

export function activeFiltersSummary(filters: ActiveFilter[]) {
  return filters.map((f) => f.label + ' ' + f.value).join(', ')
}
