import { searchParamOf } from '@/lib/navigation';

import type { ItemFocus } from './shared.types';

/** A measure's page slug as E-REC-03 accepts it. */
const MEASURE_SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const MEASURE_SLUG_MAX = 160; // E-REC-03

/** True when the slug is one E-REC-03 would look up; any other is not found, with no request. */
export function isMeasureSlug(s: string): boolean {
  return s.length <= MEASURE_SLUG_MAX && MEASURE_SLUG.test(s);
}

/** The page's own path. */
export function measurePath(slug: string): string {
  return `/measures/${slug}`;
}

/** Where SCR-measures-slug lands: its labels when `label=1`, else nowhere in particular. */
export function measureFocus(params: { label?: string | readonly string[] }): ItemFocus {
  return searchParamOf(params.label) === '1' ? { param: 'label', value: '1' } : null;
}
