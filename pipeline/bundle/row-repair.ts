// What the bundle writer takes out of a row before the upload, so that no single row stops an
// edition: a quote, a photo or a website that holds personal data (D-084), always whole. What cannot be
// taken out leaves the row out.
// Counts only: no value is ever returned beside the row.
import { personalHits } from '@citizenrun/shared';
import type { ManifestCheck } from './checks.ts';

type Row = Readonly<Record<string, unknown>>;

/** The rule of a row left out for its personal data. */
export const PERSONAL_DATA_RULE = 'personal_data';

/** What is counted of a quote taken out. */
export const QUOTE_CUT = 'quote with personal data';

/** What the writer took out, as counts by `<file> <what>`: never a value or a key. */
export type RowCuts = Map<string, number>;

/** Adds `count` of `what` taken out of `file`. */
export function addCut(cuts: RowCuts, file: string, what: string, count = 1): void {
  if (count === 0) return;
  const name = `${file} ${what}`;
  cuts.set(name, (cuts.get(name) ?? 0) + count);
}

/** Adds the counts of `more` to `cuts`. */
export function addCuts(cuts: RowCuts, more: RowCuts): void {
  for (const [name, count] of more) cuts.set(name, (cuts.get(name) ?? 0) + count);
}

/** The manifest's non-blocking check of what was taken out, per file. */
export function rowCutsCheck(cuts: RowCuts): ManifestCheck {
  const detail = [...cuts]
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([name, count]) => `${name}: ${String(count)}`)
    .join('; ');
  return { name: 'rows_cut', passed: true, detail: detail.slice(0, 2000) };
}

/** The files whose quote is the row's whole proof: a hit in it leaves the row out. */
const QUOTE_REQUIRED: ReadonlySet<string> = new Set(['office_pay_years']);

/** What a row can lose for a hit at `path`, and where it stands; null when it is the row itself. */
function removable(
  file: string,
  path: readonly (string | number)[],
): { readonly what: string; readonly path: readonly (string | number)[] } | null {
  if (file === 'filings') return null;
  if (path[0] === 'photo') return { what: 'photo', path: ['photo'] };
  if (path.length === 1 && path[0] === 'website') return { what: 'website', path };
  return path.at(-1) === 'quote' && !QUOTE_REQUIRED.has(file) ? { what: 'quote', path } : null;
}

/**
 * `row` with no personal data in it, by the scan the loader runs (`personalHits`, the files of people
 * read whole). A quote with a hit goes whole, never in part: what stands before a number may be a name
 * and a home. A proof without its quote is `low`, as its schema asks. A photo or a website with a hit
 * goes too. A hit anywhere else leaves the row out.
 */
export function withoutPersonalData<T extends object>(
  file: string,
  row: T,
  cuts: RowCuts,
): T | null {
  const hits = personalHits(file, row as Row, { everyString: true });
  if (hits.length === 0) return row;
  const next = structuredClone(row);
  const gone = new Map<string, string>();
  for (const hit of hits) {
    const part = removable(file, hit.path);
    if (part === null) return null;
    gone.set(part.path.join('.'), part.what);
    let owner = next as Record<string | number, unknown>;
    for (const key of part.path.slice(0, -1)) {
      owner = owner[key] as Record<string | number, unknown>;
    }
    owner[part.path.at(-1) ?? ''] = null;
    if (part.what === 'quote' && 'confidence' in owner) owner['confidence'] = 'low';
  }
  for (const what of gone.values()) addCut(cuts, file, `${what} with personal data`);
  return next;
}
