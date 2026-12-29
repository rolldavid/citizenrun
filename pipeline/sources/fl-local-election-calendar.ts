// Florida Division of Elections Local Election Calendar reader (`fl-local-election-calendar`).
//
// Reads `https://dos.elections.myflorida.com/calendar/` via form POST (`county=ALL`,
// `year=<YYYY>`, `FormsButton1=List Election Dates`) for the current year and next year.
// Parses the four-column table (date, place/municipality, election kind, county), joins rows
// by city name and county to Florida municipal units, derives each city's verified next election
// date and most recent prior election date, holds runoff-only cities until a primary or general
// election date is published, ignores referendums, and logs added/removed rows across runs.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { IsoDateSchema, SafeUrlSchema, SourceKeySchema, looksPersonal } from '@citizenrun/shared';
import { load } from 'cheerio';
import { z } from 'zod';
import { readInMemory } from '../lib/fetch/recipes/json-export.ts';
import type { RunContext } from '../lib/runner.ts';
import { parseYamlWith } from '../lib/yaml.ts';
import { repoRoot } from '../stages/shared/repo.ts';

export const SOURCE_IDS = ['fl-local-election-calendar'] as const;

export const FL_LOCAL_ELECTION_CALENDAR_ID = 'fl-local-election-calendar';
export const FL_LOCAL_ELECTION_CALENDAR_URL = 'https://dos.elections.myflorida.com/calendar/';
export const FL_CITY_VOTE_DAYS_FILE = 'fl-city-vote-days.yaml';

const MAX_HTML_BYTES = 4_000_000;

export type FlCalendarRowCategory = 'election' | 'runoff' | 'referendum' | 'other';
export type FlCalendarElectionKind = 'general' | 'primary' | 'special';

export type FlLocalCalendarRow = {
  readonly date: string;
  readonly place: string;
  readonly kind: string;
  readonly county: string;
  readonly category: FlCalendarRowCategory;
  readonly electionKind: FlCalendarElectionKind | null;
};

export type FlCalendarCityRef = {
  readonly unitKey: string;
  readonly name: string;
  readonly county: string;
};

export type FlCityVoteDayRecord = {
  readonly unitKey: string;
  readonly name: string;
  readonly county: string;
  readonly lastVoteDate: string | null;
  readonly nextVoteDate: string | null;
  readonly nextElectionKind: FlCalendarElectionKind | null;
  readonly possibleRunoffDate: string | null;
  readonly heldRunoffOnly: boolean;
  readonly rows: readonly FlLocalCalendarRow[];
};

export type FlLocalCalendarDiff = {
  readonly added: readonly FlLocalCalendarRow[];
  readonly removed: readonly FlLocalCalendarRow[];
  readonly unchanged: number;
};

export type FlLocalCalendarReadResult =
  | {
      readonly kind: 'ok';
      readonly years: readonly number[];
      readonly rows: readonly FlLocalCalendarRow[];
      readonly cities: readonly FlCityVoteDayRecord[];
      readonly diff: FlLocalCalendarDiff | null;
      readonly unmatchedRows: readonly FlLocalCalendarRow[];
    }
  | {
      readonly kind: 'refused' | 'deferred' | 'fetch_error' | 'format';
      readonly url: string;
      readonly detail?: string;
    };

const FlCityVoteDayYamlRowSchema = z.strictObject({
  unit_key: SourceKeySchema,
  name: z.string().min(1).max(200),
  county: z.string().min(1).max(120),
  last_vote_date: IsoDateSchema.nullable(),
  next_vote_date: IsoDateSchema.nullable(),
  possible_runoff_date: IsoDateSchema.nullable(),
  held_runoff_only: z.boolean(),
});

export const FlCityVoteDaysFileSchema = z.strictObject({
  schema_version: z.literal(1),
  source_url: SafeUrlSchema,
  verified_on: IsoDateSchema,
  cities: z.array(FlCityVoteDayYamlRowSchema).max(1000),
});

export type FlCityVoteDaysFile = z.infer<typeof FlCityVoteDaysFileSchema>;

function cleanWords(raw: string): string {
  return raw.replace(/\s+/gu, ' ').trim();
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Builds the URL-encoded form POST body accepted by `dos.elections.myflorida.com/calendar/`. */
export function buildFlCalendarFormBody(year: number, county = 'ALL'): string {
  if (!Number.isInteger(year) || year < 2000 || year > 2100) {
    throw new RangeError(`Invalid Florida calendar year: ${String(year)}`);
  }
  const params = new URLSearchParams();
  params.set('county', county);
  params.set('year', String(year));
  params.set('FormsButton1', 'List Election Dates');
  return params.toString();
}

const MONTH_MAP: Readonly<Record<string, string>> = Object.freeze({
  jan: '01',
  january: '01',
  feb: '02',
  february: '02',
  mar: '03',
  march: '03',
  apr: '04',
  april: '04',
  may: '05',
  jun: '06',
  june: '06',
  jul: '07',
  july: '07',
  aug: '08',
  august: '08',
  sep: '09',
  sept: '09',
  september: '09',
  oct: '10',
  october: '10',
  nov: '11',
  november: '11',
  dec: '12',
  december: '12',
});

/** Parses `MM/DD/YYYY`, `YYYY-MM-DD`, or `Month D, YYYY` calendar cells into ISO `YYYY-MM-DD`. */
export function parseFlCalendarDate(raw: string): string | null {
  const cleaned = cleanWords(raw);
  if (IsoDateSchema.safeParse(cleaned).success) return cleaned;

  const slash = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/u.exec(cleaned);
  if (slash !== null) {
    const mm = (slash[1] ?? '').padStart(2, '0');
    const dd = (slash[2] ?? '').padStart(2, '0');
    const yyyy = slash[3] ?? '';
    const candidate = `${yyyy}-${mm}-${dd}`;
    return IsoDateSchema.safeParse(candidate).success ? candidate : null;
  }

  const named = /^([A-Za-z]+)\.?\s+(\d{1,2}),?\s+(\d{4})$/u.exec(cleaned);
  if (named !== null) {
    const mm = MONTH_MAP[(named[1] ?? '').toLowerCase()];
    if (mm === undefined) return null;
    const dd = (named[2] ?? '').padStart(2, '0');
    const yyyy = named[3] ?? '';
    const candidate = `${yyyy}-${mm}-${dd}`;
    return IsoDateSchema.safeParse(candidate).success ? candidate : null;
  }

  return null;
}

/**
 * Classifies a Florida Division of Elections calendar election kind:
 * - Referendum / Mail Ballot Referendum / Annexation -> `'referendum'` (no candidate vote day).
 * - Runoff -> `'runoff'` (possible only; never establishes a standalone next vote day).
 * - Special Election -> `'election'` with `electionKind: 'special'`.
 * - Primary Election -> `'election'` with `electionKind: 'primary'`.
 * - Municipal / General Election -> `'election'` with `electionKind: 'general'`.
 */
export function classifyFlCalendarKind(rawKind: string): {
  readonly category: FlCalendarRowCategory;
  readonly electionKind: FlCalendarElectionKind | null;
} {
  const low = cleanWords(rawKind).toLowerCase();
  if (/\b(?:referendum|annexation|bond|straw\s+ballot|charter\s+amendment)\b/u.test(low)) {
    return { category: 'referendum', electionKind: null };
  }
  if (/\brun-?off\b/u.test(low)) {
    return { category: 'runoff', electionKind: null };
  }
  if (/\bspecial\b/u.test(low)) {
    return { category: 'election', electionKind: 'special' };
  }
  if (/\bprimary\b/u.test(low)) {
    return { category: 'election', electionKind: 'primary' };
  }
  if (/\b(?:municipal|general)\b/u.test(low)) {
    return { category: 'election', electionKind: 'general' };
  }
  return { category: 'other', electionKind: null };
}

/**
 * Parses the four-column HTML table (`date`, `place`, `kind`, `county`) returned by
 * `https://dos.elections.myflorida.com/calendar/`. Drops header rows, blank rows, and any
 * accidental personal contact lines.
 */
export function parseFlLocalCalendarHtml(html: string): readonly FlLocalCalendarRow[] {
  const $ = load(html);
  $('script, style, noscript').remove();

  const rows: FlLocalCalendarRow[] = [];
  const seen = new Set<string>();

  for (const tr of $('tr').toArray()) {
    const cells = $(tr)
      .children('td')
      .toArray()
      .map((td) => cleanWords($(td).text()));
    if (cells.length < 4) continue;

    const date = parseFlCalendarDate(cells[0] ?? '');
    const place = cells[1] ?? '';
    const kind = cells[2] ?? '';
    const county = cells[3] ?? '';
    if (date === null || place === '' || kind === '' || county === '') continue;
    if (looksPersonal(place) || looksPersonal(kind) || looksPersonal(county)) continue;

    const { category, electionKind } = classifyFlCalendarKind(kind);
    const key = flCalendarRowKey({ date, place, kind, county, category, electionKind });
    if (seen.has(key)) continue;
    seen.add(key);

    rows.push({ date, place, kind, county, category, electionKind });
  }

  return rows.sort(
    (a, b) =>
      byteOrder(a.date, b.date) ||
      byteOrder(a.county.toLowerCase(), b.county.toLowerCase()) ||
      byteOrder(a.place.toLowerCase(), b.place.toLowerCase()) ||
      byteOrder(a.kind.toLowerCase(), b.kind.toLowerCase()),
  );
}

/** Canonical stable key for comparing Florida calendar snapshots across weekly reads. */
export function flCalendarRowKey(
  row: Pick<FlLocalCalendarRow, 'date' | 'place' | 'kind' | 'county'>,
): string {
  return [
    row.date,
    cleanWords(row.county)
      .toLowerCase()
      .replace(/\s+county$/u, ''),
    cleanWords(row.place).toLowerCase(),
    cleanWords(row.kind).toLowerCase(),
  ].join('|');
}

/** Computes added and removed rows between a previous and current Florida calendar read. */
export function diffFlLocalCalendar(
  previous: readonly FlLocalCalendarRow[],
  current: readonly FlLocalCalendarRow[],
): FlLocalCalendarDiff {
  const prevByKey = new Map(previous.map((r) => [flCalendarRowKey(r), r]));
  const currByKey = new Map(current.map((r) => [flCalendarRowKey(r), r]));

  const added: FlLocalCalendarRow[] = [];
  const removed: FlLocalCalendarRow[] = [];
  let unchanged = 0;

  for (const [key, row] of currByKey) {
    if (prevByKey.has(key)) {
      unchanged += 1;
    } else {
      added.push(row);
    }
  }
  for (const [key, row] of prevByKey) {
    if (!currByKey.has(key)) {
      removed.push(row);
    }
  }

  return { added, removed, unchanged };
}

/** Logs newly added and removed rows from a Florida local election calendar read. */
export function logFlLocalCalendarDiff(
  log: Pick<RunContext['log'], 'info'>,
  diff: FlLocalCalendarDiff,
): void {
  log.info('fl_local_calendar.diff', {
    added: diff.added.length,
    removed: diff.removed.length,
    unchanged: diff.unchanged,
    addedRows: diff.added.map((r) => `${r.date} | ${r.place} | ${r.kind} | ${r.county}`),
    removedRows: diff.removed.map((r) => `${r.date} | ${r.place} | ${r.kind} | ${r.county}`),
  });
}

function normalizeCityName(raw: string): string {
  return cleanWords(raw)
    .toLowerCase()
    .replace(/^(?:city|town|village)\s+of\s+/u, '')
    .replace(/\s+(?:city|town|village|municipality)$/u, '')
    .replace(/\bst\.\s*/gu, 'saint ')
    .replace(/\bft\.\s*/gu, 'fort ')
    .replace(/[^a-z0-9]+/gu, ' ')
    .trim();
}

function normalizeCountyName(raw: string): string {
  return cleanWords(raw)
    .toLowerCase()
    .replace(/\s+county$/u, '')
    .replace(/\bst\.\s*/gu, 'saint ')
    .replace(/[^a-z0-9]+/gu, '')
    .trim();
}

/**
 * Joins parsed Florida local election calendar rows to known Florida municipal units by
 * `(normalizedCityName, normalizedCountyName)`.
 *
 * Rules:
 * - Municipal, General, Primary, and Special Election rows on or after `today` establish a city's
 *   `nextVoteDate` (earliest upcoming date).
 * - Runoff rows on or after `today` populate `possibleRunoffDate` only; cities with only a future
 *   runoff row and no first vote (e.g. Belle Isle, Maitland, Ocoee) are marked `heldRunoffOnly`
 *   with `nextVoteDate: null`.
 * - Referendum rows produce neither `nextVoteDate` nor `lastVoteDate`.
 * - Candidate elections (including past runoffs) strictly before `today` populate `lastVoteDate`
 *   (latest prior date) so downstream readers know which cities recently voted.
 */
export function joinFlCalendarToCities(
  rows: readonly FlLocalCalendarRow[],
  cities: readonly FlCalendarCityRef[],
  today: string,
): {
  readonly matched: readonly FlCityVoteDayRecord[];
  readonly unmatchedRows: readonly FlLocalCalendarRow[];
} {
  if (!IsoDateSchema.safeParse(today).success) {
    throw new Error(`Invalid today date: ${today}`);
  }

  const cityByKey = new Map<string, FlCalendarCityRef>();
  for (const city of cities) {
    const key = `${normalizeCountyName(city.county)}|${normalizeCityName(city.name)}`;
    if (!cityByKey.has(key)) {
      cityByKey.set(key, city);
    }
  }

  const rowsByUnit = new Map<string, FlLocalCalendarRow[]>();
  const unmatchedRows: FlLocalCalendarRow[] = [];

  for (const row of rows) {
    const key = `${normalizeCountyName(row.county)}|${normalizeCityName(row.place)}`;
    const city = cityByKey.get(key);
    if (city === undefined) {
      unmatchedRows.push(row);
      continue;
    }
    const list = rowsByUnit.get(city.unitKey) ?? [];
    list.push(row);
    rowsByUnit.set(city.unitKey, list);
  }

  const matched: FlCityVoteDayRecord[] = [];
  for (const city of cities) {
    const cityRows = rowsByUnit.get(city.unitKey) ?? [];
    if (cityRows.length === 0) continue;

    const priorVotes = cityRows
      .filter((r) => r.date < today && (r.category === 'election' || r.category === 'runoff'))
      .sort((a, b) => byteOrder(a.date, b.date));
    const lastVoteDate = priorVotes[priorVotes.length - 1]?.date ?? null;

    const futureElections = cityRows
      .filter((r) => r.date >= today && r.category === 'election')
      .sort((a, b) => byteOrder(a.date, b.date));
    const futureRunoffs = cityRows
      .filter((r) => r.date >= today && r.category === 'runoff')
      .sort((a, b) => byteOrder(a.date, b.date));

    const nextElection = futureElections[0] ?? null;
    const nextVoteDate = nextElection?.date ?? null;
    const nextElectionKind = nextElection?.electionKind ?? null;
    const heldRunoffOnly = nextVoteDate === null && futureRunoffs.length > 0;
    const possibleRunoffDate =
      nextVoteDate !== null
        ? (futureRunoffs.find((r) => r.date >= nextVoteDate)?.date ?? null)
        : (futureRunoffs[0]?.date ?? null);

    matched.push({
      unitKey: city.unitKey,
      name: city.name,
      county: city.county,
      lastVoteDate,
      nextVoteDate,
      nextElectionKind,
      possibleRunoffDate,
      heldRunoffOnly,
      rows: cityRows,
    });
  }

  matched.sort((a, b) => byteOrder(a.name, b.name) || byteOrder(a.unitKey, b.unitKey));
  return { matched, unmatchedRows };
}

/** Loads the verified Florida city vote-days register (`data/fl-city-vote-days.yaml`). */
export async function loadFlCityVoteDays(root: string = repoRoot()): Promise<FlCityVoteDaysFile> {
  const path = join(root, 'data', FL_CITY_VOTE_DAYS_FILE);
  const text = await readFile(path, 'utf8');
  return parseYamlWith(text, `data/${FL_CITY_VOTE_DAYS_FILE}`, FlCityVoteDaysFileSchema);
}

/**
 * Fetches the Florida Division of Elections Local Election Calendar for the current year and next
 * year via form POST (`county=ALL`, `year=<YYYY>`, `FormsButton1=List Election Dates`), parses
 * all rows, joins them to Florida cities, and logs added/removed rows when a prior snapshot is
 * supplied.
 */
export async function readFlLocalElectionCalendar(
  ctx: RunContext,
  opts: {
    readonly years?: readonly number[];
    readonly cities?: readonly FlCalendarCityRef[];
    readonly previousRows?: readonly FlLocalCalendarRow[];
  } = {},
): Promise<FlLocalCalendarReadResult> {
  const currentYear = Number(ctx.today.slice(0, 4));
  const years = opts.years ?? [currentYear, currentYear + 1];
  const allRows: FlLocalCalendarRow[] = [];

  for (const year of years) {
    const answer = await readInMemory(
      ctx.fetcher,
      {
        url: FL_LOCAL_ELECTION_CALENDAR_URL,
        class: 'adapter',
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new TextEncoder().encode(buildFlCalendarFormBody(year)),
        state: 'FL',
        purpose: `${FL_LOCAL_ELECTION_CALENDAR_ID}:${String(year)}`,
      },
      MAX_HTML_BYTES,
    );
    if (answer.kind !== 'read') {
      if (answer.kind === 'refused') {
        return { kind: 'refused', url: FL_LOCAL_ELECTION_CALENDAR_URL };
      }
      if (answer.kind === 'deferred') {
        return { kind: 'deferred', url: FL_LOCAL_ELECTION_CALENDAR_URL };
      }
      return {
        kind: 'fetch_error',
        url: FL_LOCAL_ELECTION_CALENDAR_URL,
        detail: answer.kind,
      };
    }
    const html = Buffer.from(answer.bytes).toString('utf8');
    allRows.push(...parseFlLocalCalendarHtml(html));
  }

  if (allRows.length === 0) {
    return {
      kind: 'format',
      url: FL_LOCAL_ELECTION_CALENDAR_URL,
      detail: 'no calendar rows parsed',
    };
  }

  const deduped = [...new Map(allRows.map((r) => [flCalendarRowKey(r), r])).values()].sort(
    (a, b) =>
      byteOrder(a.date, b.date) ||
      byteOrder(a.county.toLowerCase(), b.county.toLowerCase()) ||
      byteOrder(a.place.toLowerCase(), b.place.toLowerCase()),
  );

  const diff =
    opts.previousRows !== undefined ? diffFlLocalCalendar(opts.previousRows, deduped) : null;
  if (diff !== null) {
    logFlLocalCalendarDiff(ctx.log, diff);
  }

  const cityRefs: readonly FlCalendarCityRef[] =
    opts.cities ??
    (await loadFlCityVoteDays()).cities.map((c) => ({
      unitKey: c.unit_key,
      name: c.name,
      county: c.county,
    }));

  const joined = joinFlCalendarToCities(deduped, cityRefs, ctx.today);
  return {
    kind: 'ok',
    years,
    rows: deduped,
    cities: joined.matched,
    diff,
    unmatchedRows: joined.unmatchedRows,
  };
}
