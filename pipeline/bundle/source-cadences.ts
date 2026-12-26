// The sources of data/sources.yaml whose rhythm a value's proof may name, by their address.
import { CHECK_CADENCES } from '@citizenrun/shared';
import type { CheckCadence } from '@citizenrun/shared';
import { isReadSource } from '../lib/data-files.ts';
import type { Cadence, SourceEntry } from '../lib/data-files.ts';
import { scheduleBelowTarget } from '../lib/freshness.ts';

export type SourceCadences = Readonly<Record<CheckCadence, readonly string[]>>;

/** Each cadence as a rhythm of days: never more often than it is; null where it names none. */
const RHYTHM: Readonly<Record<Cadence, CheckCadence | null>> = {
  intraday: 'daily',
  nightly: 'daily',
  hourly_in_filing_window: 'daily',
  daily: 'daily',
  weekly: 'weekly',
  monthly: 'monthly',
  yearly: 'yearly',
  on_publication: null,
};

/** The rhythm a scheduled job of ours keeps an entry on; null for one read by hand or not often enough. */
function rhythmOf(entry: SourceEntry): CheckCadence | null {
  const scheduled =
    entry.cadence !== undefined &&
    entry.schedule !== undefined &&
    'cron' in entry.schedule &&
    (entry.mode === 'http' || entry.mode === 'browser') &&
    entry.mirror === undefined &&
    isReadSource(entry) &&
    !scheduleBelowTarget(entry);
  return scheduled && entry.cadence !== undefined ? RHYTHM[entry.cadence] : null;
}

/** The addresses of each rhythm, sorted. An address whose entries do not all agree is in none. */
export function sourceCadences(sources: readonly SourceEntry[]): SourceCadences {
  const found = new Map<string, Set<CheckCadence | null>>();
  for (const entry of sources) {
    const rhythms = found.get(entry.url) ?? new Set();
    found.set(entry.url, rhythms.add(rhythmOf(entry)));
  }
  const cadences = Object.fromEntries(
    CHECK_CADENCES.map((cadence) => [
      cadence,
      [...found]
        .filter(([, rhythms]) => rhythms.size === 1 && rhythms.has(cadence))
        .map(([url]) => url)
        .sort(),
    ]),
  );
  return cadences as Record<CheckCadence, string[]>;
}
