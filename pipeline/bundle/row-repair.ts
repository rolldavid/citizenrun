// What the bundle writer takes out of a row before the upload, so that no single row stops an
// edition: a quote that holds personal data (D-084). What cannot be taken out leaves the row out.
// Counts only: no value is ever returned beside the row.
import { personalHits } from '@citizenrun/shared';
import type { ManifestCheck } from './checks.ts';
import { quoteBeforeContact } from '../extract/holder-details.ts';

type Row = Readonly<Record<string, unknown>>;

/** The rule of a row left out for its personal data. */
export const PERSONAL_DATA_RULE = 'personal_data';

/** What the writer took out, as counts by `<file> <what>`: never a value or a key. */
export type RowCuts = Map<string, number>;

/** Adds `count` of `what` taken out of `file`. */
export function addCut(cuts: RowCuts, file: string, what: string, count = 1): void {
  if (count === 0) return;
  const name = `${file} ${what}`;
  cuts.set(name, (cuts.get(name) ?? 0) + count);
}

/** The manifest's non-blocking check of what was taken out, per file. */
export function rowCutsCheck(cuts: RowCuts): ManifestCheck {
  const detail = [...cuts]
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([name, count]) => `${name}: ${String(count)}`)
    .join('; ');
  return { name: 'rows_cut', passed: true, detail: detail.slice(0, 2000) };
}

/** The files whose quote is the row's whole proof and is never null: its part before the hit stays. */
const QUOTE_REQUIRED: ReadonlySet<string> = new Set(['office_pay_years']);

/** The object `path` leads to in `row`. */
function at(row: Row, path: readonly (string | number)[]): Record<string, unknown> {
  let value: unknown = row;
  for (const key of path) value = (value as Record<string | number, unknown>)[key];
  return value as Record<string, unknown>;
}

/**
 * `row` with no personal data in it, by the scan the loader runs (`personalHits`, the files of people
 * read whole). A quote with a hit is cut, and a proof without its quote is `low`, as its schema asks.
 * A hit anywhere else, or one that is still there after the cut, leaves the row out.
 */
export function withoutPersonalData<T extends object>(
  file: string,
  row: T,
  cuts: RowCuts,
): T | null {
  const hits = personalHits(file, row as Row, { everyString: true });
  if (hits.length === 0) return row;
  if (file === 'filings' || hits.some(({ path }) => path.at(-1) !== 'quote')) return null;
  const next = structuredClone(row);
  for (const { path } of hits) {
    const owner = at(next as Row, path.slice(0, -1));
    owner['quote'] = QUOTE_REQUIRED.has(file) ? quoteBeforeContact(String(owner['quote'])) : null;
    if (owner['quote'] === null && 'confidence' in owner) owner['confidence'] = 'low';
  }
  if (personalHits(file, next as Row, { everyString: true }).length > 0) return null;
  addCut(cuts, file, 'quote with personal data', hits.length);
  return next;
}
