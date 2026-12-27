// New Jersey Election Law Enforcement Commission (ELEC) municipal nonpartisan calendar reader.
// Queries ELEC's public entity CSV export (`www.njelecefilesearch.com/api/VWEntity/DownloadDataCSV`)
// per election year and classifies New Jersey municipalities that hold nonpartisan municipal
// elections under the Uniform Nonpartisan Elections Law (N.J.S.A. 40:45-5 et seq.) into May
// (40:45-7, term start July 1) and November (40:45-7.1, term start January 15) calendars.
// Only office, party, location, election year, and election type columns are read; individual
// candidate name columns are ignored and never stored.
import type { Readable } from 'node:stream';
import type { SourceEntry } from '../lib/data-files.ts';
import { loadSources } from '../lib/data-files.ts';
import type { RunContext } from '../lib/runner.ts';
import {
  NJ_DATASET_ID,
  NJ_ENTITY_CSV_URL,
  NJ_FILE_HOST,
  NJ_MAX_BYTES,
  NJ_STATE_CODE,
  NJ_URL_MAX_BYTES,
  NjExportFailed,
  NjFieldsChanged,
  NjSourceNotCleared,
  NjSourceRefused,
  columnsOf,
  readNjCsv,
} from './states/nj-elec.ts';
import type { Columns, CsvCounts } from './states/nj-elec.ts';

export const SOURCE_IDS = [NJ_DATASET_ID] as const;

/** Required columns read from ELEC's entity CSV export (candidate name columns are ignored). */
export const NJ_MUNI_ENTITY_COLUMNS = [
  'OFFICE',
  'PARTY',
  'LOCATION',
  'ELECTIONYEAR',
  'ELECTIONTYPE',
] as const;

/** ELEC `OFFICE` values representing municipal governing bodies and mayors. */
export const NJ_MUNICIPAL_OFFICE_NAMES: ReadonlySet<string> = new Set([
  'MAYOR',
  'MUNICIPAL OFFICE',
]);

/**
 * Township base names shared by multiple New Jersey counties. Because ELEC's entity export omits
 * county names, bare township locations matching one of these names are held until matched with
 * a county key.
 */
export const NJ_AMBIGUOUS_TOWNSHIP_NAMES: ReadonlySet<string> = new Set([
  'FAIRFIELD',
  'FRANKLIN',
  'GREENWICH',
  'HAMILTON',
  'HOPEWELL',
  'LAWRENCE',
  'MANSFIELD',
  'MONROE',
  'OCEAN',
  'SPRINGFIELD',
  'UNION',
  'WASHINGTON',
]);

export type NjElecMunicipalRow = {
  readonly office: string;
  readonly party: string;
  readonly location: string;
  readonly electionYear: number;
  readonly electionType: string;
};

export type NjNonpartisanStatus =
  'may' | 'november' | 'held_primary' | 'held_possible_vacancy' | 'held_ambiguous_county';

export type NjNonpartisanTownClassification = {
  readonly location: string;
  readonly status: NjNonpartisanStatus;
  readonly mayYears: readonly number[];
  readonly novemberYears: readonly number[];
  readonly primaryYears: readonly number[];
  readonly votedNov2026: boolean;
  readonly hasMayorContest: boolean;
};

export type NjNonpartisanCalendarResult = {
  readonly asOfYear: number;
  readonly may: readonly NjNonpartisanTownClassification[];
  readonly november: readonly NjNonpartisanTownClassification[];
  readonly held: readonly NjNonpartisanTownClassification[];
  readonly nov2026Towns: readonly NjNonpartisanTownClassification[];
};

function oneSpace(text: string): string {
  return text.replace(/\s+/gu, ' ').trim();
}

function cell(record: readonly string[], index: number): string {
  return index < 0 ? '' : (record[index] ?? '').trim();
}

/**
 * True when an ELEC location string refers to a bare township whose base name exists in more than
 * one New Jersey county (e.g. `OCEAN TOWNSHIP`, `FRANKLIN TOWNSHIP`). Incorporated cities such as
 * `OCEAN CITY` or `UNION CITY`, and disambiguated entries such as `ROBBINSVILLE (WASHINGTON TWP)`,
 * are not ambiguous.
 */
export function isAmbiguousNjTownshipLocation(location: string): boolean {
  const upper = oneSpace(location).toUpperCase();
  if (!upper.endsWith(' TOWNSHIP')) {
    return false;
  }
  const base = upper.slice(0, -' TOWNSHIP'.length).trim();
  return NJ_AMBIGUOUS_TOWNSHIP_NAMES.has(base);
}

/**
 * Streams one ELEC entity CSV and extracts municipal (`MAYOR`, `MUNICIPAL OFFICE`) metadata rows
 * without retaining any personal candidate name columns.
 */
export async function parseNjElecEntityCsv(
  body: Readable,
  counts: CsvCounts = { malformed: 0, csvErrors: 0 },
): Promise<NjElecMunicipalRow[]> {
  const rows: NjElecMunicipalRow[] = [];
  let cols: Columns | null = null;
  const missing = await readNjCsv(
    body,
    counts,
    (header) => {
      cols = columnsOf(header, NJ_MUNI_ENTITY_COLUMNS);
      return cols.missing;
    },
    (record) => {
      if (cols === null) return;
      const office = oneSpace(cell(record, cols.at('OFFICE'))).toUpperCase();
      if (!NJ_MUNICIPAL_OFFICE_NAMES.has(office)) return;
      const location = oneSpace(cell(record, cols.at('LOCATION'))).toUpperCase();
      if (location === '') return;
      const electionYear = Number(cell(record, cols.at('ELECTIONYEAR')));
      if (!Number.isInteger(electionYear) || electionYear < 1990 || electionYear > 2100) return;
      const party = oneSpace(cell(record, cols.at('PARTY'))).toUpperCase();
      const electionType = oneSpace(cell(record, cols.at('ELECTIONTYPE'))).toUpperCase();
      rows.push({ office, party, location, electionYear, electionType });
    },
  );
  if (missing !== null) {
    throw new NjFieldsChanged(NJ_DATASET_ID, missing);
  }
  return rows;
}

type TownAccumulator = {
  readonly mayYears: Set<number>;
  readonly novYears: Set<number>;
  readonly primaryYears: Set<number>;
  readonly partisanGenYears: Set<number>;
  hasMayorContest: boolean;
};

function sortNumbers(values: Iterable<number>): number[] {
  return [...values].sort((a, b) => a - b);
}

/**
 * Classifies New Jersey municipalities from multi-year ELEC entity rows (e.g. 2023-2027).
 *
 * Rules:
 * - Only locations with at least one `PARTY = NONPARTISAN` row in `GENERAL` or `MUNICIPAL - MAY`
 *   are considered.
 * - Locations with a municipal `PRIMARY` row are held as `held_primary` unless they cleanly
 *   transitioned after a single primary year (zero partisan `GENERAL` rows and at least two
 *   subsequent nonpartisan election years, e.g. Red Bank after 2023).
 * - Multi-county duplicate township names without a county key are held as `held_ambiguous_county`.
 * - Among regular nonpartisan elections up to `asOfYear`, the latest regular vote determines May vs
 *   November; a place that voted in May and then shows only a single November nonpartisan election
 *   (which may be a vacancy vote) is held as `held_possible_vacancy`.
 */
export function classifyNjNonpartisanMunicipalities(
  rows: readonly NjElecMunicipalRow[],
  asOfYear = 2026,
): NjNonpartisanCalendarResult {
  const byLocation = new Map<string, TownAccumulator>();
  for (const row of rows) {
    if (!NJ_MUNICIPAL_OFFICE_NAMES.has(row.office)) continue;
    const location = oneSpace(row.location).toUpperCase();
    if (location === '') continue;
    let acc = byLocation.get(location);
    if (acc === undefined) {
      acc = {
        mayYears: new Set(),
        novYears: new Set(),
        primaryYears: new Set(),
        partisanGenYears: new Set(),
        hasMayorContest: false,
      };
      byLocation.set(location, acc);
    }
    if (row.electionType === 'PRIMARY') {
      acc.primaryYears.add(row.electionYear);
    }
    if (
      row.electionType === 'GENERAL' &&
      (row.party === 'DEMOCRAT' || row.party === 'REPUBLICAN')
    ) {
      acc.partisanGenYears.add(row.electionYear);
    }
    if (row.party === 'NONPARTISAN' && row.electionType === 'MUNICIPAL - MAY') {
      acc.mayYears.add(row.electionYear);
      if (row.office === 'MAYOR') acc.hasMayorContest = true;
    }
    if (row.party === 'NONPARTISAN' && row.electionType === 'GENERAL') {
      acc.novYears.add(row.electionYear);
      if (row.office === 'MAYOR') acc.hasMayorContest = true;
    }
  }

  const may: NjNonpartisanTownClassification[] = [];
  const november: NjNonpartisanTownClassification[] = [];
  const held: NjNonpartisanTownClassification[] = [];
  const nov2026Towns: NjNonpartisanTownClassification[] = [];

  for (const location of [...byLocation.keys()].sort()) {
    const acc = byLocation.get(location);
    if (acc === undefined) continue;
    const mayYears = sortNumbers(acc.mayYears);
    const novemberYears = sortNumbers(acc.novYears);
    const primaryYears = sortNumbers(acc.primaryYears);
    if (mayYears.length === 0 && novemberYears.length === 0) continue;

    const makeEntry = (status: NjNonpartisanStatus): NjNonpartisanTownClassification => ({
      location,
      status,
      mayYears,
      novemberYears,
      primaryYears,
      votedNov2026: status === 'november' && acc.novYears.has(2026),
      hasMayorContest: acc.hasMayorContest,
    });

    if (isAmbiguousNjTownshipLocation(location)) {
      held.push(makeEntry('held_ambiguous_county'));
      continue;
    }

    if (primaryYears.length > 0) {
      const maxPrimary = primaryYears.at(-1) ?? -1;
      const postNonpartisanYears = new Set(
        [...mayYears, ...novemberYears].filter((y) => y > maxPrimary),
      );
      const cleanTransition =
        primaryYears.length === 1 &&
        acc.partisanGenYears.size === 0 &&
        postNonpartisanYears.size >= 2;
      if (!cleanTransition) {
        held.push(makeEntry('held_primary'));
        continue;
      }
    }

    const mayHeld = mayYears.filter((y) => y <= asOfYear);
    const novHeld = novemberYears.filter((y) => y <= asOfYear);
    if (mayHeld.length === 0 && novHeld.length === 0) continue;

    const maxMay = mayHeld.at(-1) ?? -1;
    const maxNov = novHeld.at(-1) ?? -1;
    if (maxMay >= maxNov) {
      may.push(makeEntry('may'));
    } else if (maxMay === -1 || novHeld.filter((y) => y > maxMay).length >= 2) {
      const entry = makeEntry('november');
      november.push(entry);
      if (entry.votedNov2026) {
        nov2026Towns.push(entry);
      }
    } else {
      held.push(makeEntry('held_possible_vacancy'));
    }
  }

  return { asOfYear, may, november, held, nov2026Towns };
}

export type FetchNjNonpartisanOptions = {
  readonly years?: readonly number[];
  readonly asOfYear?: number;
  readonly sources?: () => Promise<readonly SourceEntry[]>;
};

const DEFAULT_YEARS = [2023, 2024, 2025, 2026, 2027] as const;

async function ensureCleared(
  loadRegister: () => Promise<readonly SourceEntry[]>,
): Promise<SourceEntry> {
  const entry = (await loadRegister()).find((item) => item.id === NJ_DATASET_ID);
  if (entry === undefined) {
    throw new NjSourceNotCleared('not_registered');
  }
  if (entry.forbidden || entry.link_only === true) {
    throw new NjSourceNotCleared('forbidden');
  }
  return entry;
}

async function streamElec(
  ctx: RunContext,
  request: { readonly url: string; readonly form?: string },
  maxBytes: number,
  consume: (body: Readable) => Promise<void>,
): Promise<void> {
  const result = await ctx.fetcher.stream(
    {
      url: request.url,
      class: 'dataset',
      state: NJ_STATE_CODE,
      maxBytes,
      ...(request.form === undefined
        ? {}
        : {
            method: 'POST' as const,
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: new TextEncoder().encode(request.form),
          }),
    },
    async (body) => {
      await consume(body);
      return 'done';
    },
  );
  switch (result.kind) {
    case 'streamed':
      return;
    case 'challenge':
      throw new NjSourceRefused(NJ_DATASET_ID, 'challenge');
    case 'disallowed':
      throw new NjSourceRefused(NJ_DATASET_ID, result.reason);
    case 'not_modified':
      throw new NjExportFailed('not_modified');
    case 'error':
      throw new NjExportFailed(result.reason);
  }
}

async function requestEntityCsvUrl(ctx: RunContext, year: number): Promise<string> {
  let raw = '';
  await streamElec(
    ctx,
    { url: NJ_ENTITY_CSV_URL, form: `ElectionYears=${String(year)}` },
    NJ_URL_MAX_BYTES,
    async (body) => {
      const chunks: Buffer[] = [];
      for await (const chunk of body as AsyncIterable<Buffer | string>) {
        chunks.push(typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : chunk);
      }
      raw = Buffer.concat(chunks).toString('utf8');
    },
  );
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    throw new NjFieldsChanged(NJ_DATASET_ID, 'download url');
  }
  if (typeof value !== 'string') {
    throw new NjFieldsChanged(NJ_DATASET_ID, 'download url');
  }
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new NjFieldsChanged(NJ_DATASET_ID, 'download url');
  }
  if (url.protocol !== 'https:' || url.hostname !== NJ_FILE_HOST) {
    throw new NjFieldsChanged(NJ_DATASET_ID, 'download host');
  }
  return url.toString();
}

/**
 * Fetches ELEC's yearly entity exports for `years` (default 2023-2027) and classifies New Jersey
 * nonpartisan municipalities into May, November, and held buckets.
 */
export async function fetchNjNonpartisanCalendar(
  ctx: RunContext,
  options: FetchNjNonpartisanOptions = {},
): Promise<NjNonpartisanCalendarResult> {
  const loadRegister = options.sources ?? (() => loadSources());
  await ensureCleared(loadRegister);
  const years = options.years ?? DEFAULT_YEARS;
  const asOfYear = options.asOfYear ?? 2026;
  const rows: NjElecMunicipalRow[] = [];
  const counts: CsvCounts = { malformed: 0, csvErrors: 0 };

  for (const year of years) {
    const csvUrl = await requestEntityCsvUrl(ctx, year);
    await streamElec(ctx, { url: csvUrl }, NJ_MAX_BYTES, async (body) => {
      const yearRows = await parseNjElecEntityCsv(body, counts);
      rows.push(...yearRows);
    });
  }
  return classifyNjNonpartisanMunicipalities(rows, asOfYear);
}
