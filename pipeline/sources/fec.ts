// The FEC all-candidates summary files, one per two-year cycle (PIPE-results-money, D-324): ending
// cash and its coverage date per candidate, and the candidate's party code (D-944). The bulk file
// needs no key. Only the columns named below are kept; the candidate's name and every other column
// are dropped as each line is parsed.
import { parse } from 'csv-parse/sync';
import type { RunContext } from '../lib/runner.ts';
import { listZip, openZipEntry } from '../lib/zip.ts';
import {
  DatasetUnavailableError,
  datasetEntry,
  datasetTempFile,
  requireDatasetFile,
} from './dataset.ts';
import { appendAll } from '../lib/arrays.ts';

export const SOURCE_IDS = ['fec-weball'] as const;

export const FEC_WEBALL_DATASET = 'fec-weball';

/** A line with another count fails the file. */
export const WEBALL_FIELDS = 30;

export type WeballRow = {
  candId: string;
  ici: string;
  /** CAND_PTY_AFFILIATION, the three-letter party code as printed (`DEM`, `UNK`); null when blank. */
  party: string | null;
  cohCopText: string;
  cohCopCents: number | null;
  officeState: string;
  officeDistrict: string;
  coverageEndText: string;
  coverageEnd: string | null;
  cycle: number;
};

/** The file's 30 columns in order, as the all-candidates file description names them. */
export const WEBALL_COLUMNS = [
  'CAND_ID',
  'CAND_NAME',
  'CAND_ICI',
  'PTY_CD',
  'CAND_PTY_AFFILIATION',
  'TTL_RECEIPTS',
  'TRANS_FROM_AUTH',
  'TTL_DISB',
  'TRANS_TO_AUTH',
  'COH_BOP',
  'COH_COP',
  'CAND_CONTRIB',
  'CAND_LOANS',
  'OTHER_LOANS',
  'CAND_LOAN_REPAY',
  'OTHER_LOAN_REPAY',
  'DEBTS_OWED_BY',
  'TTL_INDIV_CONTRIB',
  'CAND_OFFICE_ST',
  'CAND_OFFICE_DISTRICT',
  'SPEC_ELECTION',
  'PRIM_ELECTION',
  'RUN_ELECTION',
  'GEN_ELECTION',
  'GEN_ELECTION_PRECENT',
  'OTHER_POL_CMTE_CONTRIB',
  'POL_PTY_CONTRIB',
  'CVG_END_DT',
  'INDIV_REFUNDS',
  'CMTE_REFUNDS',
] as const;
export type WeballColumn = (typeof WEBALL_COLUMNS)[number];
export type WeballFullRow = Readonly<Record<WeballColumn, string>>;

/** Pipe-delimited, no header, exactly 30 fields (PIPE-results-money); each field as written. */
export function parseWeballFullLine(
  line: string,
):
  | { readonly ok: true; readonly row: WeballFullRow }
  | { readonly ok: false; readonly fields: number } {
  const fields = line.split('|');
  if (fields.length !== WEBALL_COLUMNS.length) {
    return { ok: false, fields: fields.length };
  }
  const row = Object.fromEntries(
    WEBALL_COLUMNS.map((column, index) => [column, fields[index] ?? '']),
  ) as Record<WeballColumn, string>;
  return { ok: true, row };
}

/** A line whose field count is not WEBALL_FIELDS: the file is wrong. */
export class WeballFormatError extends Error {
  override readonly name = 'WeballFormatError';
  readonly lineNumber: number;
  readonly fieldCount: number;

  constructor(lineNumber: number, fieldCount: number) {
    super('weball_format');
    this.lineNumber = lineNumber;
    this.fieldCount = fieldCount;
  }
}

/** An archive without exactly one `.txt` member. */
export class WeballArchiveError extends Error {
  override readonly name = 'WeballArchiveError';
  readonly members: number;

  constructor(members: number) {
    super('weball_archive');
    this.members = members;
  }
}

/** A legislators file whose header lacks `bioguide_id` or `fec_ids`. */
export class FecIdsHeaderError extends Error {
  override readonly name = 'FecIdsHeaderError';
}

// 0-based positions of the 1-based columns of the description.
const CAND_ID = 0;
const CAND_ICI = 2;
const CAND_PTY_AFFILIATION = 4;
const COH_COP = 10;
const CAND_OFFICE_ST = 18;
const CAND_OFFICE_DISTRICT = 19;
const CVG_END_DT = 27;

/**
 * Column 1 CAND_ID, 3 CAND_ICI, 5 CAND_PTY_AFFILIATION (D-944), 11 COH_COP, 19 CAND_OFFICE_ST,
 * 20 CAND_OFFICE_DISTRICT, 28 CVG_END_DT (1-based).
 */
export function parseWeballLine(line: string, lineNumber: number, cycle: number): WeballRow {
  const fields = line.split('|');
  if (fields.length !== WEBALL_FIELDS) {
    throw new WeballFormatError(lineNumber, fields.length);
  }
  const at = (index: number): string => (fields[index] ?? '').trim();
  const cohCopText = at(COH_COP);
  const coverageEndText = at(CVG_END_DT);
  return {
    candId: at(CAND_ID),
    ici: at(CAND_ICI),
    party: at(CAND_PTY_AFFILIATION) === '' ? null : at(CAND_PTY_AFFILIATION),
    cohCopText,
    cohCopCents: dollarsToCents(cohCopText),
    officeState: at(CAND_OFFICE_ST),
    officeDistrict: at(CAND_OFFICE_DISTRICT),
    coverageEndText,
    coverageEnd: fecDate(coverageEndText),
    cycle,
  };
}

const DOLLARS = /^(-)?(\d+)(?:\.(\d{1,2}))?$/;

/** "1234.56" -> 123456; "-5.00" -> -500; "" -> null; decimal arithmetic on the digits, never floating point. */
export function dollarsToCents(text: string): number | null {
  const match = DOLLARS.exec(text.trim());
  if (match === null) {
    return null;
  }
  const whole = match[2] ?? '0';
  const fraction = (match[3] ?? '').padEnd(2, '0');
  const cents = Number(`${whole}${fraction}`);
  if (!Number.isSafeInteger(cents)) {
    return null;
  }
  return match[1] === '-' && cents !== 0 ? -cents : cents;
}

const FEC_DATE = /^(\d{2})\/(\d{2})\/(\d{4})$/;

/** MM/DD/YYYY -> YYYY-MM-DD; anything else -> null. */
export function fecDate(text: string): string | null {
  const match = FEC_DATE.exec(text.trim());
  if (match === null) {
    return null;
  }
  const [, month = '', day = '', year = ''] = match;
  const iso = `${year}-${month}-${day}`;
  const date = new Date(`${iso}T00:00:00Z`);
  return Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== iso ? null : iso;
}

/** [current cycle, previous cycle]: the even year of today or the next even year, and two years before it. */
export function weballCycles(today: string): readonly [number, number] {
  const year = Number(today.slice(0, 4));
  const current = year % 2 === 0 ? year : year + 1;
  return [current, current - 2];
}

/** The file name and URL of a cycle's file. */
export function weballFile(cycle: number): { file: string; url: string } {
  const yy = String(cycle % 100).padStart(2, '0');
  return {
    file: `weball${yy}.zip`,
    url: `https://www.fec.gov/files/bulk-downloads/${String(cycle)}/weball${yy}.zip`,
  };
}

/** Every row of a file's text; throws WeballFormatError on the first line of another field count. */
export function parseWeballText(text: string, cycle: number): WeballRow[] {
  const rows: WeballRow[] = [];
  const lines = text.split('\n');
  for (let index = 0; index < lines.length; index += 1) {
    const line = (lines[index] ?? '').replace(/\r$/, '');
    if (line === '') {
      continue;
    }
    rows.push(parseWeballLine(line, index + 1, cycle));
  }
  return rows;
}

async function readCycle(ctx: RunContext, cycle: number): Promise<WeballRow[]> {
  const { file, url } = weballFile(cycle);
  const key = await requireDatasetFile(ctx, {
    dataset: FEC_WEBALL_DATASET,
    edition: ctx.today,
    file,
    url,
  });
  const temp = await datasetTempFile(ctx, key, '.zip');
  try {
    const members = (await listZip(temp.path)).filter((entry) =>
      entry.name.toLowerCase().endsWith('.txt'),
    );
    const member = members[0];
    if (members.length !== 1 || member === undefined) {
      throw new WeballArchiveError(members.length);
    }
    const chunks: Buffer[] = [];
    for await (const chunk of await openZipEntry(temp.path, member.name)) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array));
    }
    return parseWeballText(Buffer.concat(chunks).toString('utf8'), cycle);
  } finally {
    await temp.remove();
  }
}

type WeballLoad = {
  rows: readonly WeballRow[];
  datasets: Readonly<Record<string, ReturnType<typeof datasetEntry>>>;
};

// Keyed by the run's context, which holds one run id.
const loads = new WeakMap<RunContext, Promise<WeballLoad>>();

/**
 * Both cycles' files, memoised per run id; a WeballFormatError in either fails the money run
 * (blocking check weball_format). While the FEC has not yet posted an upcoming cycle's file
 * (HTTP 404), falls back to the previous cycle while keeping a hard stop when the previous cycle
 * is missing or on any non-404 error.
 */
export function loadWeball(ctx: RunContext): Promise<WeballLoad> {
  let load = loads.get(ctx);
  if (load === undefined) {
    load = (async () => {
      const [currentCycle, previousCycle] = weballCycles(ctx.today);
      const todayYear = Number(ctx.today.slice(0, 4));
      const rows: WeballRow[] = [];
      const datasets: Record<string, ReturnType<typeof datasetEntry>> = {};
      for (const cycle of [currentCycle, previousCycle]) {
        try {
          appendAll(rows, await readCycle(ctx, cycle));
        } catch (error) {
          if (
            cycle === currentCycle &&
            cycle > todayYear &&
            error instanceof DatasetUnavailableError &&
            error.status === 404
          ) {
            ctx.log.warn('fec.weball_cycle_not_posted', {
              cycle,
              fallback_cycle: previousCycle,
            });
            continue;
          }
          throw error;
        }
        // Both files share one edition record; each entry names its own file.
        datasets[`${FEC_WEBALL_DATASET}:${String(cycle)}`] = {
          ...datasetEntry(ctx, FEC_WEBALL_DATASET, ctx.today),
          source_url: weballFile(cycle).url,
        };
      }
      return { rows, datasets };
    })();
    // A failed load is not kept, so a later state of the run may try again.
    load.catch(() => loads.delete(ctx));
    loads.set(ctx, load);
  }
  return load;
}

/** CAND_ID -> bioguide id from the fec_ids column of legislators-current.csv; an id listed for two people is left out and counted. */
export function fecIdsToBioguide(csvText: string): {
  map: ReadonlyMap<string, string>;
  conflicts: number;
} {
  const records: string[][] = parse(csvText, {
    bom: true,
    relax_column_count: true,
    skip_empty_lines: true,
  });
  const header = (records[0] ?? []).map((name) => name.trim());
  const bioguideAt = header.indexOf('bioguide_id');
  const fecAt = header.indexOf('fec_ids');
  if (bioguideAt < 0 || fecAt < 0) {
    throw new FecIdsHeaderError('the legislators file has no bioguide_id or fec_ids column');
  }
  const owners = new Map<string, Set<string>>();
  for (const record of records.slice(1)) {
    const bioguide = (record[bioguideAt] ?? '').trim();
    if (bioguide === '') {
      continue;
    }
    for (const id of (record[fecAt] ?? '').split(',')) {
      const candId = id.trim();
      if (candId === '') {
        continue;
      }
      const set = owners.get(candId) ?? new Set<string>();
      set.add(bioguide);
      owners.set(candId, set);
    }
  }
  const map = new Map<string, string>();
  let conflicts = 0;
  for (const [candId, set] of owners) {
    if (set.size === 1) {
      map.set(candId, [...set][0] ?? '');
    } else {
      conflicts += 1;
    }
  }
  return { map, conflicts };
}
