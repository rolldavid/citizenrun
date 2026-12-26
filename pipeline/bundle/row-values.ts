// Two values the bundle's schemas let through and the database refuses, put right in the writer so
// that one row does not stop an edition: a day that does not exist, and an https address whose scheme
// is not written in lower case. The schemas stay as they are, so a stored stage file stays readable.
import { campaignLinkSourceKey } from '@citizenrun/shared';
import type { CampaignLinkKind } from '@citizenrun/shared';
import { addCut, withoutPersonalData } from './row-repair.ts';
import type { RowCuts } from './row-repair.ts';

type Fields = Record<string, unknown>;

/** The rule of a row left out for a day that does not exist. */
export const NO_SUCH_DAY_RULE = 'no_such_day';

/**
 * The days a row can do without, each with the fields that say nothing without it: an empty one is
 * read as "not known yet" and as nothing else. Every other day of a row is needed: an election's own, a
 * report's due day, the day of a count and the day a value was checked. So is every day whose absence
 * says something: a holder with no last day is in office and a unit with none is live, and a filing
 * window with no first day is open, one with no last day leaves a later one to stand for its election.
 */
const OPTIONAL_DAYS: Readonly<Record<string, Readonly<Record<string, readonly string[]>>>> = {
  results: { takes_office_on: ['takes_office_basis'] },
  filing_tracks: { petition_opens: [] },
  ballot_tracks: { petition_opens: [] },
  officeholders: {
    since: [],
    term_end: [],
    cash_as_of: ['cash_on_hand_cents', 'cash_source_url'],
  },
  finance_report_deadlines: { period_start: [], period_end: [] },
  filings: { filed_on: [] },
};

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
/** The keys of the bundle's days and instants. */
const DAY_KEY =
  /(?:_on|_at|_date|^as_of|_as_of|^since|^until|^term_end|^petition_(?:opens|due)|^period_(?:start|end))$/;
const ADDRESS_KEY = /(?:_url|^url|^website)$/;
const HTTPS = /^\s*https:\/\//i;

/** False for a day or an instant in the bundle's form that no calendar has (31 February, year 0). */
function exists(value: string): boolean {
  if (!DAY.test(value) && !INSTANT.test(value)) return true;
  const full = DAY.test(value) ? `${value}T00:00:00.000Z` : value;
  const at = new Date(full);
  return !full.startsWith('0000') && !Number.isNaN(at.getTime()) && at.toISOString() === full;
}

function isFields(value: unknown): value is Fields {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** True when `row` or anything in it is a day or an address to put right: most rows have none. */
function needsRepair(value: unknown, key = ''): boolean {
  if (typeof value === 'string') {
    if (DAY_KEY.test(key)) return !exists(value);
    return ADDRESS_KEY.test(key) && HTTPS.test(value) && !value.startsWith('https://');
  }
  if (Array.isArray(value)) return value.some((item) => needsRepair(item, key));
  return isFields(value) && Object.entries(value).some(([name, item]) => needsRepair(item, name));
}

function repairAddresses(value: unknown, key = ''): unknown {
  if (typeof value === 'string') {
    return ADDRESS_KEY.test(key) ? value.replace(HTTPS, 'https://') : value;
  }
  if (Array.isArray(value)) return value.map((item) => repairAddresses(item, key));
  if (!isFields(value)) return value;
  return Object.fromEntries(
    Object.entries(value).map(([name, item]) => [name, repairAddresses(item, name)]),
  );
}

/** Clears each optional day of `fields` that does not exist, its companions and their proofs. */
function clearDays(file: string, fields: Fields): number {
  let cleared = 0;
  for (const [day, companions] of Object.entries(OPTIONAL_DAYS[file] ?? {})) {
    const value = fields[day];
    if (typeof value !== 'string' || exists(value)) continue;
    cleared += 1;
    const gone = [day, ...companions];
    for (const field of gone) {
      if (field in fields) fields[field] = null;
    }
    if (isFields(fields['field_meta'])) {
      const proofs = Object.entries(fields['field_meta']);
      fields['field_meta'] = Object.fromEntries(proofs.filter(([field]) => !gone.includes(field)));
    }
  }
  return cleared;
}

/**
 * `row` with every address's scheme in lower case and no day that does not exist: an optional day is
 * cleared, and a row that needs the day is left out (null). The same row when nothing was wrong.
 */
export function withRealValues<T extends object>(file: string, row: T, cuts: RowCuts): T | null {
  if (!needsRepair(row)) return row;
  const next = repairAddresses(row) as Fields;
  let cleared = clearDays(file, next);
  if (file === 'filings' && isFields(next['raw'])) cleared += clearDays(file, next['raw']);
  if (Array.isArray(next['ballot_tracks'])) {
    for (const track of next['ballot_tracks'] as unknown[]) {
      if (isFields(track)) cleared += clearDays('ballot_tracks', track);
    }
    // One track is as much as the contest: without its days the others would stand for all.
    if (needsRepair(next['ballot_tracks'])) {
      next['ballot_tracks'] = null;
      cleared += 1;
    }
  }
  if (file === 'campaign_links' && typeof next['url'] === 'string') {
    // The key is made from the address (B-campaign_links).
    next['source_key'] = campaignLinkSourceKey(
      String(next['subject_key']),
      next['kind'] as CampaignLinkKind,
      next['url'],
    );
  }
  if (needsRepair(next)) return null;
  addCut(cuts, file, 'day that does not exist', cleared);
  return next as T;
}

/** The rows of a file no state holds, put right and scanned; one that cannot be is left out and counted. */
export function soundRows<T extends object>(file: string, rows: readonly T[], cuts: RowCuts): T[] {
  return rows.flatMap((row) => {
    const real = withRealValues(file, row, cuts);
    if (real === null) {
      addCut(cuts, file, 'row whose day does not exist');
      return [];
    }
    const scanned = withoutPersonalData(file, real, cuts);
    if (scanned === null) addCut(cuts, file, 'row with personal data');
    return scanned === null ? [] : [scanned];
  });
}
