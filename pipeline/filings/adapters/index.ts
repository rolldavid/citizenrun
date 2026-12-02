// The registered filing adapters, sorted by id. A source is registered once its adapter has been
// built and tested on a real list.
import type { FilingAdapter } from '../types.ts';

export const FILING_ADAPTERS: readonly FilingAdapter[] = [];

/** The registered adapter with this id, or null. */
export function adapterById(id: string): FilingAdapter | null {
  return FILING_ADAPTERS.find((adapter) => adapter.id === id) ?? null;
}
