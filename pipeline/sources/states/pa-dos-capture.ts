// The `pa-dos` capture tool, run by hand on the owner's machine:
//   pnpm --filter @citizenrun/pipeline exec tsx sources/states/pa-dos-capture.ts <mode> ...
// Modes: `fixtures --out <dir>` (the adapter's saved samples, the export's codes and the totals
// check counts), `statewide --out <dir>` (one statewide campaign's saved rows and reports beside
// them, and the statewide office codes' counts), `check-sum` (the totals check counts alone), `check-headers --from <year> --to
// <year>` (each year's two headers against the columns the adapter reads) and `check-links` (the
// status of the PA scope's search page; the adapter links no report page). Test and capture code
// only: no command imports it. Every request goes through the pipeline's fetcher (`stream`), with
// the project's user agent and every rule of the crawl policy. A year's zip is requested once per
// mode and held in memory, never written to disk, the cache or the bucket; rows are redacted in
// memory and only the redacted copy is written. The tool never uses the pipeline's home bucket.
import { createHash } from 'node:crypto';
import type { Hash } from 'node:crypto';
import { realpathSync } from 'node:fs';
import { mkdir, readdir, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { Readable, Transform } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { createLogger } from '@citizenrun/shared';
import { createS3Client, ensureBucket } from '@citizenrun/shared/storage';
import { defaultCliDeps } from '../../cli.ts';
import { loadEnv } from '../../env.ts';
import { createDataBucket, dataBucketConfig } from '../../lib/bucket.ts';
import { loadFundingFiles } from '../../lib/data-files.ts';
import { repoRoot } from '../../lib/paths.ts';
import { createRunContext } from '../../lib/runner.ts';
import type { RunContext } from '../../lib/runner.ts';
import { AmountFormatError, parseCents } from '../../money/amounts.ts';
import { writeFixture } from '../../testing/money-fixtures.ts';
import {
  PA_CHAMBER_OFFICES,
  PA_CONTRIB_COLUMNS,
  PA_COUNT_COLUMNS,
  PA_DATE_PAIRS,
  PA_FILER_COLUMNS,
  PA_IN_KIND_SECTIONS,
  PA_STATEWIDE_OFFICES,
  PA_TEXT_COLUMNS,
  PA_ZIP_MAX_BYTES,
  cleanAmount,
  columnsOf,
  memberFile,
  paContribMember,
  paDosEntry,
  paDosProfile,
  paFilerMember,
  paFilersOf,
  paZipUrl,
  parsePaDate,
  parsePaReport,
  readPaCsv,
  readPaZip,
  reportIndex,
  reportSlot,
} from './pa-dos.ts';
import type { Columns, CsvCounts, PaIndexed, PaReport } from './pa-dos.ts';

export const SOURCE_IDS = ['pa-dos-cf'] as const;

/** The pipeline's home bucket, which this tool never uses. */
const HOME_BUCKET = 'data';
const ROWS_MAX = 20;
/** The chamber filers per chamber whose contributions the fixture choice looks at. */
const POOL_PER_CHAMBER = 15;
/** The statewide filers whose contributions the statewide fixture choice looks at. */
const POOL_STATEWIDE = 15;
/** The statewide fixture's rows: organisations' and individuals'. */
const STATEWIDE_ROWS_MAX = 8;

/** The fixture files `statewide` writes beside the fixtures mode's, each with its sidecar. */
export const PA_STATEWIDE_FIXTURE_NAMES = [
  'statewide-codes.json',
  'statewide-contrib_2023.txt',
  'statewide-contrib_2024.txt',
  'statewide-filer_2023.txt',
  'statewide-filer_2024.txt',
] as const;

/** The words that mark a name as an organisation's; a committee row whose name holds none is not kept by name. */
export const ORGANISATION_WORDS: ReadonlySet<string> = new Set([
  'INC',
  'LLC',
  'LLP',
  'PAC',
  'ASSN',
  'ASSOCIATION',
  'COMMITTEE',
  'UNION',
  'COUNCIL',
  'CORP',
  'CORPORATION',
  'COMPANY',
  'FUND',
  'PARTY',
  'CAUCUS',
  'GROUP',
  'FOUNDATION',
  'CLUB',
  'LEAGUE',
  'SOCIETY',
  'BANK',
  'FEDERATION',
  'FIREFIGHTERS',
  'LOCAL',
  'ALLIANCE',
  'COALITION',
  'POLITICAL',
]);

/** The legal-form words dropped when two spellings of one organisation are compared. */
const FORM_WORDS: ReadonlySet<string> = new Set([
  'INC',
  'INCORPORATED',
  'LLC',
  'LLP',
  'CORP',
  'CORPORATION',
  'CO',
  'COMPANY',
  'THE',
  'OF',
  'AND',
  'PAC',
]);

/** The values the redaction writes; never scanned for as originals. */
const FIXTURE_WORDS: ReadonlySet<string> = new Set([
  'FIXTURE',
  'PERSON',
  'ORGANISATION',
  'TESTVILLE',
  'ZZ',
  '123',
  'ST',
  '00000',
  '919',
  '555',
  '0100',
]);

/** The contributions columns kept as filed on every row: ids, codes, dates and amounts. */
const CONTRIB_KEPT: ReadonlySet<string> = new Set([
  'CampaignFinanceID',
  'FilerID',
  'EYEAR',
  'SubmittedDate',
  'CYCLE',
  'Section',
  ...PA_DATE_PAIRS.flat(),
]);

/** The filer columns kept as filed: ids, codes, dates, the filer's name, seat and totals. */
const FILER_KEPT: ReadonlySet<string> = new Set([
  ...PA_FILER_COLUMNS,
  'AMMEND',
  'TERMINATE',
  'FILERTYPE',
  'PARTY',
  'BEGINNING',
  'MONETARY',
  'INKIND',
]);

/** The fixture value of a contact or personal column; '' empties it. */
function fixtureValue(column: string, contributorName: string): string {
  if (column === PA_COUNT_COLUMNS.name) return contributorName;
  if (/^E?ADDRESS1$/u.test(column)) return '123 Fixture St';
  if (/^E?CITY$/u.test(column)) return 'Testville';
  if (/^E?STATE$/u.test(column)) return 'ZZ';
  if (/^E?ZIPCODE$/u.test(column)) return '00000';
  if (column === 'PHONE') return '919-555-0100';
  if (column === 'COUNTY') return 'Fixture';
  if (column === PA_TEXT_COLUMNS.employer || column === PA_TEXT_COLUMNS.occupation) {
    return 'Fixture';
  }
  return '';
}

/** A command line the tool cannot run, or a capture it refuses to write. */
export class CaptureUsageError extends Error {
  override readonly name = 'CaptureUsageError';
}

function fail(message: string): void {
  process.stderr.write(`${message}\n`);
}

function print(line: string): void {
  process.stdout.write(`${line}\n`);
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function idOrder(a: string, b: string): number {
  return a.length - b.length || byteOrder(a, b);
}

function upperTokens(value: string): string[] {
  return value
    .toUpperCase()
    .split(/[^A-Z0-9]+/u)
    .filter((token) => token !== '');
}

export function hasOrganisationWord(name: string): boolean {
  return upperTokens(name).some((token) => ORGANISATION_WORDS.has(token));
}

/** The last complete two-year period before the one `today` is in: the fixture's window. */
export function lastCompletePeriod(today: string): { from: string; to: string; cycle: number } {
  const year = Number.parseInt(today.slice(0, 4), 10);
  const end = (year % 2 === 0 ? year : year + 1) - 2;
  return { from: `${String(end - 1)}-01-01`, to: `${String(end)}-12-31`, cycle: end };
}

function hashing(hash: Hash): Transform {
  return new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      hash.update(chunk);
      callback(null, chunk);
    },
  });
}

function count(counts: Record<string, number>, key: string, by = 1): void {
  counts[key] = (counts[key] ?? 0) + by;
}

function sorted(counts: Record<string, number>): Record<string, number> {
  return Object.fromEntries(Object.entries(counts).sort(([a], [b]) => byteOrder(a, b)));
}

function centsOf(text: string): number | null {
  try {
    return parseCents(cleanAmount(text));
  } catch (error) {
    if (error instanceof AmountFormatError) return null;
    throw error;
  }
}

/**
 * A year's zip, held in memory only: the tool reads the body once at the network's pace and
 * parses the copy in memory as often as it needs. Nothing is written to disk, the cache or the
 * bucket.
 */
async function downloadZip(ctx: RunContext, year: number): Promise<Buffer[]> {
  const chunks: Buffer[] = [];
  const got = { bytes: 0, tooLarge: false };
  const result = await ctx.fetcher.stream(
    { url: paZipUrl(year), class: 'dataset', maxBytes: PA_ZIP_MAX_BYTES },
    async (body) => {
      for await (const chunk of body) {
        const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array);
        got.bytes += buffer.length;
        if (got.bytes > PA_ZIP_MAX_BYTES) {
          got.tooLarge = true;
          return 'abort';
        }
        chunks.push(buffer);
      }
      return 'done';
    },
  );
  if (got.tooLarge) {
    throw new CaptureUsageError('the zip is larger than the adapter reads');
  }
  if (result.kind !== 'streamed') {
    throw new CaptureUsageError(`the request was not answered: ${result.kind}`);
  }
  if (result.status !== 200 || result.aborted) {
    throw new CaptureUsageError(`the request failed with status ${String(result.status)}`);
  }
  fail(`${String(year)}: downloaded ${String(got.bytes)} bytes`);
  return chunks;
}

type Member = { readonly header: readonly string[]; readonly sha256: string };

/**
 * One read of a zip held in memory: each member `readers` names (by file name) is read record by
 * record; the others are skipped. Returns every member name in zip order and each read member's
 * header and hash.
 */
async function readZip(
  zip: readonly Buffer[],
  readers: ReadonlyMap<
    string,
    { onHeader: (header: readonly string[]) => void; onRecord: (record: readonly string[]) => void }
  >,
): Promise<{ names: string[]; members: Map<string, Member>; counts: CsvCounts }> {
  const names: string[] = [];
  const members = new Map<string, Member>();
  const counts: CsvCounts = { malformed: 0, csvErrors: 0 };
  await readPaZip(Readable.from(zip, { objectMode: false }), async (name, open) => {
    names.push(name);
    const file = memberFile(name);
    const reader = readers.get(file);
    if (reader === undefined) {
      return 'skip';
    }
    const hash = createHash('sha256');
    let header: readonly string[] = [];
    await readPaCsv(
      open().pipe(hashing(hash)),
      counts,
      (columns) => {
        header = columns;
        reader.onHeader(columns);
        return null;
      },
      reader.onRecord,
    );
    members.set(file, { header, sha256: hash.digest('hex') });
    return 'consume';
  });
  return { names, members, counts };
}

// ---------------------------------------------------------------------------------------------
// One year read in memory

type YearRead = {
  readonly year: number;
  readonly names: string[];
  readonly reports: PaReport[];
  readonly index: Map<string, PaIndexed>;
  /** Every filer row by report id, as filed. */
  readonly filerRows: Map<string, string[]>;
  readonly filerHeader: readonly string[];
  readonly filerSha: string;
  readonly codes: Record<string, Record<string, number>>;
};

async function readYearFilers(zip: readonly Buffer[], year: number): Promise<YearRead> {
  const reports: PaReport[] = [];
  const filerRows = new Map<string, string[]>();
  const codes: Record<string, Record<string, number>> = {
    filerOffice: {},
    filerCycle: {},
    filerAmmend: {},
  };
  let cols: Columns | null = null;
  const file = paFilerMember(year);
  const read = await readZip(
    zip,
    new Map([
      [
        file,
        {
          onHeader: (header: readonly string[]) => {
            cols = columnsOf(header, PA_FILER_COLUMNS);
            if (cols.missing !== null) {
              throw new CaptureUsageError(`${file} lacks ${cols.missing}`);
            }
          },
          onRecord: (record: readonly string[]) => {
            if (cols === null) return;
            const at = (column: string): string => (record[cols?.at(column) ?? -1] ?? '').trim();
            count(codes.filerOffice ?? {}, at('OFFICE'));
            count(codes.filerCycle ?? {}, at('CYCLE'));
            count(codes.filerAmmend ?? {}, at('AMMEND'));
            const parsed = parsePaReport(record, cols);
            if (parsed.kind === 'report') {
              reports.push(parsed.report);
              filerRows.set(parsed.report.reportId, [...record]);
            }
          },
        },
      ],
    ]),
  );
  const member = read.members.get(file);
  if (member === undefined) {
    throw new CaptureUsageError(`the ${String(year)} zip holds no ${file}`);
  }
  return {
    year,
    names: read.names,
    reports,
    index: reportIndex(reports),
    filerRows,
    filerHeader: member.header,
    filerSha: member.sha256,
    codes,
  };
}

type Contribution = {
  readonly year: number;
  readonly values: string[];
  readonly reportId: string;
  readonly filerId: string;
  readonly section: string;
  readonly date: string | null;
  readonly cents: number | null;
  readonly name: string;
};

type ContribRead = {
  /** The rows of the pool's reports, as filed. */
  readonly rows: Contribution[];
  readonly header: readonly string[];
  readonly sha256: string;
  readonly codes: Record<string, Record<string, number>>;
  /** Per report: the itemised Schedule I and Schedule II cents, every section. */
  readonly sums: Map<string, { monetary: number; inKind: number }>;
  readonly malformed: number;
};

async function readYearContribs(
  zip: readonly Buffer[],
  year: Pick<YearRead, 'year' | 'reports'>,
  chamberFilers: ReadonlySet<string>,
  poolFilers: ReadonlySet<string>,
): Promise<ContribRead> {
  const filerOf = new Map(year.reports.map((report) => [report.reportId, report.filerId]));
  const rows: Contribution[] = [];
  const sums = new Map<string, { monetary: number; inKind: number }>();
  const codes: Record<string, Record<string, number>> = {
    contribSection: {},
    contribSectionChamber: {},
  };
  let cols: Columns | null = null;
  const file = paContribMember(year.year);
  const read = await readZip(
    zip,
    new Map([
      [
        file,
        {
          onHeader: (header: readonly string[]) => {
            cols = columnsOf(header, PA_CONTRIB_COLUMNS);
            if (cols.missing !== null) {
              throw new CaptureUsageError(`${file} lacks ${cols.missing}`);
            }
          },
          onRecord: (record: readonly string[]) => {
            if (cols === null) return;
            const at = (column: string): string => (record[cols?.at(column) ?? -1] ?? '').trim();
            const reportId = at('CampaignFinanceID');
            const section = at('Section').toUpperCase();
            count(codes.contribSection ?? {}, section);
            const filerId = filerOf.get(reportId) ?? at('FilerID');
            let cents = 0;
            for (const [, amount] of PA_DATE_PAIRS) cents += centsOf(at(amount)) ?? 0;
            const sum = sums.get(reportId) ?? { monetary: 0, inKind: 0 };
            if (PA_IN_KIND_SECTIONS.includes(section)) sum.inKind += cents;
            else sum.monetary += cents;
            sums.set(reportId, sum);
            if (chamberFilers.has(filerId)) count(codes.contribSectionChamber ?? {}, section);
            if (!poolFilers.has(filerId)) return;
            rows.push({
              year: year.year,
              values: [...record],
              reportId,
              filerId,
              section,
              date: parsePaDate(at('CONTDATE1')),
              cents: centsOf(at('CONTAMT1')),
              name: at(PA_COUNT_COLUMNS.name),
            });
          },
        },
      ],
    ]),
  );
  const member = read.members.get(file);
  if (member === undefined) {
    throw new CaptureUsageError(`the ${String(year.year)} zip holds no ${file}`);
  }
  return {
    rows,
    header: member.header,
    sha256: member.sha256,
    codes,
    sums,
    malformed: read.counts.malformed + read.counts.csvErrors,
  };
}

// ---------------------------------------------------------------------------------------------
// The totals check counts (D-944)

/** Whether two cent figures agree within 0.1% of the second (money_gate_03's rule). */
function agrees(a: number, b: number): boolean {
  return (a === 0 && b === 0) || Math.abs(a - b) * 1000 <= Math.max(b, 0);
}

/**
 * Over the period's reports with itemised rows: how the itemised Schedule I sum compares with the
 * filer file's MONETARY and the itemised Schedule II sum with its INKIND. Counts only.
 */
function totalsCounts(
  years: readonly YearRead[],
  sums: ReadonlyMap<string, { monetary: number; inKind: number }>,
  chamberFilers: ReadonlySet<string>,
): string[] {
  const tally: Record<string, number> = {};
  for (const year of years) {
    const cols = columnsOf(year.filerHeader, ['MONETARY', 'INKIND']);
    for (const report of year.reports) {
      const sum = sums.get(report.reportId);
      const row = year.filerRows.get(report.reportId);
      if (sum === undefined || row === undefined) continue;
      const scope = chamberFilers.has(report.filerId) ? 'chamber' : 'other';
      const monetary = centsOf(row[cols.at('MONETARY')] ?? '');
      const inKind = centsOf(row[cols.at('INKIND')] ?? '');
      count(tally, `${scope}_reports`);
      if (monetary !== null) {
        const key = agrees(sum.monetary, monetary)
          ? 'agrees'
          : sum.monetary < monetary
            ? 'below'
            : 'above';
        count(tally, `${scope}_itemised_vs_monetary_${key}`);
      }
      if (inKind !== null) {
        count(
          tally,
          `${scope}_in_kind_vs_inkind_${agrees(sum.inKind, inKind) ? 'agrees' : 'differs'}`,
        );
      }
    }
  }
  return Object.entries(sorted(tally)).map(([key, value]) => `totals ${key} ${String(value)}`);
}

/**
 * The slots (filer, year, report cycle) that hold more than one report: by whether the reports bring
 * forward the same beginning balance (one period filed twice) or not, and whether more than one of
 * them has itemised rows. Counts only.
 */
function slotCounts(
  years: readonly YearRead[],
  sums: ReadonlyMap<string, { monetary: number; inKind: number }>,
): string[] {
  const tally: Record<string, number> = {};
  for (const year of years) {
    const cols = columnsOf(year.filerHeader, ['BEGINNING']);
    const slots = new Map<string, PaReport[]>();
    for (const report of year.reports) {
      const slot = reportSlot(report);
      slots.set(slot, [...(slots.get(slot) ?? []), report]);
    }
    for (const reports of slots.values()) {
      if (reports.length < 2) continue;
      const beginnings = new Set(
        reports.map((r) => (year.filerRows.get(r.reportId) ?? [])[cols.at('BEGINNING')] ?? ''),
      );
      const withRows = reports.filter((r) => sums.has(r.reportId)).length;
      const kind = /^[1-7]$/u.test(reports[0]?.cycle ?? '') ? 'regular' : 'other';
      count(tally, `${kind}_${beginnings.size === 1 ? 'same' : 'different'}_beginning`);
      if (withRows > 1) count(tally, `${kind}_rows_in_more_than_one`);
    }
  }
  return Object.entries(sorted(tally)).map(([key, value]) => `slots ${key} ${String(value)}`);
}

// ---------------------------------------------------------------------------------------------
// Choosing and redacting the fixture rows

function spellingFamily(name: string): string {
  return upperTokens(name)
    .filter((token) => !FORM_WORDS.has(token))
    .join(' ');
}

function spellingKey(name: string): string {
  return name.normalize('NFC').trim().replace(/\s+/gu, ' ').toUpperCase();
}

type Choice = {
  readonly filers: readonly string[];
  readonly rows: Contribution[];
  readonly unmet: string[];
};

/**
 * The fixture's two filers (a House and a Senate campaign) and at most 20 of their rows: one
 * organisation under two spellings when the pool holds one, another organisation's row of each,
 * three individuals' rows of each, a row of a superseded report, an in-kind row and a row dated
 * outside the period.
 */
export function chooseRows(
  pool: readonly Contribution[],
  latest: (row: Contribution) => boolean,
  chambers: ReadonlyMap<string, string>,
  period: { from: string; to: string },
  classes: Readonly<Record<string, string>>,
): Choice {
  const byFiler = new Map<string, Contribution[]>();
  for (const row of pool) {
    byFiler.set(row.filerId, [...(byFiler.get(row.filerId) ?? []), row]);
  }
  const usable = (row: Contribution): boolean =>
    latest(row) &&
    row.cents !== null &&
    row.date !== null &&
    row.date >= period.from &&
    row.date <= period.to;
  const orgRow = (row: Contribution): boolean =>
    usable(row) && classes[row.section] === 'organisation' && hasOrganisationWord(row.name);
  const house = [...byFiler.keys()].filter((id) => chambers.get(id) === 'STH').sort();
  const senate = [...byFiler.keys()].filter((id) => chambers.get(id) === 'STS').sort();
  let pair: { a: string; b: string; spellings: [Contribution, Contribution] | null } | null = null;
  for (const a of house) {
    for (const b of senate) {
      const families = new Map<string, Contribution>();
      for (const row of (byFiler.get(a) ?? []).filter(orgRow)) {
        families.set(spellingFamily(row.name), row);
      }
      const other = (byFiler.get(b) ?? []).filter(orgRow).find((row) => {
        const first = families.get(spellingFamily(row.name));
        return first !== undefined && spellingKey(first.name) !== spellingKey(row.name);
      });
      if (other !== undefined) {
        const first = families.get(spellingFamily(other.name));
        if (first !== undefined) {
          pair = { a, b, spellings: [first, other] };
          break;
        }
      }
      pair ??= { a, b, spellings: null };
    }
    if (pair?.spellings !== null && pair !== null) break;
  }
  if (pair === null) {
    throw new CaptureUsageError('no House and Senate filer with contributions in the period');
  }
  const picked: Contribution[] = [];
  const unmet: string[] = [];
  const add = (row: Contribution | undefined, need: string): void => {
    if (row === undefined) unmet.push(need);
    else if (!picked.includes(row)) picked.push(row);
  };
  if (pair.spellings === null) unmet.push('one organisation under two spellings');
  else {
    for (const row of pair.spellings) add(row, 'spelling');
  }
  for (const filerId of [pair.a, pair.b]) {
    const rows = byFiler.get(filerId) ?? [];
    add(
      rows.find((row) => orgRow(row) && !picked.includes(row)),
      `an organisation's row of ${filerId}`,
    );
    rows
      .filter((row) => usable(row) && classes[row.section] === 'individual')
      .slice(0, 3)
      .forEach((row) => {
        add(row, 'individual');
      });
  }
  const both = [...(byFiler.get(pair.a) ?? []), ...(byFiler.get(pair.b) ?? [])];
  add(
    both.find((row) => !latest(row)),
    'a row of a superseded report',
  );
  add(
    both.find((row) => usable(row) && PA_IN_KIND_SECTIONS.includes(row.section)),
    'an in-kind row',
  );
  add(
    both.find(
      (row) =>
        latest(row) &&
        row.date !== null &&
        (row.date < period.from || row.date > period.to) &&
        !PA_IN_KIND_SECTIONS.includes(row.section),
    ),
    'a row dated outside the period',
  );
  return { filers: [pair.a, pair.b], rows: picked.slice(0, ROWS_MAX), unmet };
}

type Redaction = { readonly replaced: Set<string>; readonly emptied: Set<string> };

function redactCells(
  header: readonly string[],
  values: readonly string[],
  kept: (column: string) => boolean,
  contributorName: string,
  redaction: Redaction,
): string[] {
  return header.map((column, i) => {
    const original = values[i] ?? '';
    if (kept(column) || original.trim() === '') {
      return original;
    }
    const fixture = fixtureValue(column, contributorName);
    (fixture === '' ? redaction.emptied : redaction.replaced).add(column);
    return fixture;
  });
}

function csvField(value: string): string {
  return /[",\r\n]/u.test(value) ? `"${value.replaceAll('"', '""')}"` : value;
}

function csv(header: readonly string[], rows: readonly (readonly string[])[]): Buffer {
  return Buffer.from(
    `${[header, ...rows].map((row) => row.map(csvField).join(',')).join('\n')}\n`,
    'utf8',
  );
}

/** The original values the written rows still hold outside their public columns. */
function remaining(
  rows: readonly (readonly string[])[],
  isPublic: (row: number, column: number) => boolean,
  originals: ReadonlySet<string>,
): number {
  const words = new Set<string>();
  rows.forEach((row, r) => {
    row.forEach((value, c) => {
      if (!isPublic(r, c)) upperTokens(value).forEach((token) => words.add(token));
    });
  });
  return [...originals].filter((token) => words.has(token)).length;
}

function originalTokens(
  header: readonly string[],
  rows: readonly (readonly string[])[],
  kept: (row: number, column: string) => boolean,
): Set<string> {
  const tokens = new Set<string>();
  rows.forEach((row, r) => {
    header.forEach((column, c) => {
      if (kept(r, column)) return;
      for (const token of upperTokens(row[c] ?? '')) {
        if (token.length >= 3 && !FIXTURE_WORDS.has(token)) tokens.add(token);
      }
    });
  });
  return tokens;
}

function redactedLines(redaction: Redaction): string[] {
  const lines: string[] = [];
  const wrap = (head: string, columns: readonly string[]): void => {
    if (columns.length === 0) return;
    let line = head;
    for (const column of columns) {
      const next = line.endsWith(': ') ? `${line}${column}` : `${line}, ${column}`;
      if (next.length > 190) {
        lines.push(line);
        line = `redacted: ${column}`;
      } else {
        line = next;
      }
    }
    lines.push(line);
  };
  wrap('redacted: replaced by fixture values: ', [...redaction.replaced].sort());
  wrap('redacted: emptied: ', [...redaction.emptied].sort());
  return lines;
}

// ---------------------------------------------------------------------------------------------
// The fixtures mode

/**
 * Both years of the period, read in memory: the filers, the pool and the codes. The pool is the
 * chamber filers' (the fixtures mode), the statewide filers' (the statewide mode) or none.
 */
async function readPeriod(ctx: RunContext, pool: 'chamber' | 'statewide' | null) {
  const period = lastCompletePeriod(ctx.today);
  const yearNumbers = [period.cycle - 1, period.cycle];
  const zips = new Map<number, Buffer[]>();
  const years: YearRead[] = [];
  for (const year of yearNumbers) {
    const zip = await downloadZip(ctx, year);
    zips.set(year, zip);
    years.push(await readYearFilers(zip, year));
  }
  const built = paFilersOf(years.flatMap((year) => year.reports));
  const chamberOf = new Map(
    built.filers
      .filter((filer) => paDosProfile.chamberOf(filer.officeText) !== null)
      .map((filer) => [filer.filerId, filer.officeText ?? '']),
  );
  const chamberFilers = new Set(chamberOf.keys());
  const statewideOf = new Map(
    built.filers
      .filter((filer) => (paDosProfile.statewideOfficeOf?.(filer.officeText) ?? null) !== null)
      .map((filer) => [filer.filerId, filer.officeText ?? '']),
  );
  // The pool: per chamber (or of the statewide filers), the filers with most reports in the period.
  const reportsPer = new Map<string, number>();
  for (const year of years) {
    for (const report of year.reports) {
      if (chamberFilers.has(report.filerId) || statewideOf.has(report.filerId)) {
        reportsPer.set(report.filerId, (reportsPer.get(report.filerId) ?? 0) + 1);
      }
    }
  }
  const poolFilers = new Set<string>();
  if (pool === 'statewide') {
    [...reportsPer]
      .filter(([filerId]) => statewideOf.has(filerId))
      .sort(([a, x], [b, y]) => y - x || byteOrder(a, b))
      .slice(0, POOL_STATEWIDE)
      .forEach(([filerId]) => poolFilers.add(filerId));
  }
  if (pool === 'chamber') {
    for (const office of Object.keys(PA_CHAMBER_OFFICES)) {
      [...reportsPer]
        .filter(([filerId]) => chamberOf.get(filerId) === office)
        .sort(([a, x], [b, y]) => y - x || byteOrder(a, b))
        .slice(0, POOL_PER_CHAMBER)
        .forEach(([filerId]) => poolFilers.add(filerId));
    }
  }
  const contribs = new Map<number, ContribRead>();
  for (const year of years) {
    contribs.set(
      year.year,
      await readYearContribs(zips.get(year.year) ?? [], year, chamberFilers, poolFilers),
    );
  }
  return { period, years, contribs, chamberOf, chamberFilers, statewideOf, poolFilers, built };
}

async function captureFixtures(ctx: RunContext, args: CaptureArgs): Promise<void> {
  const out = resolve(need(args, 'out'));
  await mkdir(out, { recursive: true });
  const { period, years, contribs, chamberOf, chamberFilers } = await readPeriod(ctx, 'chamber');
  const sums = new Map<string, { monetary: number; inKind: number }>();
  for (const read of contribs.values()) for (const [id, sum] of read.sums) sums.set(id, sum);
  for (const line of totalsCounts(years, sums, chamberFilers)) print(line);
  for (const line of slotCounts(years, sums)) print(line);
  const malformed = [...contribs.values()].reduce((sum, read) => sum + read.malformed, 0);
  print(`malformed_lines ${String(malformed)}`);
  const classes = paDosEntry.profile.classes;
  const indexOf = new Map(years.map((year) => [year.year, year.index]));
  const latest = (row: Contribution): boolean =>
    indexOf.get(row.year)?.get(row.reportId)?.latest === true;
  const pool = [...contribs.values()].flatMap((read) => read.rows);
  const choice = chooseRows(pool, latest, chamberOf, period, classes);
  for (const unmet of choice.unmet) fail(`contributions: no row found for ${unmet}`);
  const fetchedAt = ctx.now.toISOString();

  // Clear made-up files the capture replaces.
  for (const name of await readdir(out)) {
    if (name.startsWith('zz-')) await rm(join(out, name));
  }

  // zip-entries.json: every member of both years' zips, in zip order.
  await writeFixture(
    join(out, 'zip-entries.json'),
    Buffer.from(
      `${JSON.stringify(Object.fromEntries(years.map((y) => [String(y.year), y.names])), null, 2)}\n`,
      'utf8',
    ),
    { url: paZipUrl(period.cycle), fetchedAt, contentType: 'application/json' },
  );

  let written = 1;
  for (const year of years) {
    const read = contribs.get(year.year);
    if (read === undefined) continue;
    const url = paZipUrl(year.year);

    // contrib_<year>.txt
    const rows = choice.rows.filter((row) => row.year === year.year);
    const redaction: Redaction = { replaced: new Set(), emptied: new Set() };
    const keptName = (row: Contribution): boolean =>
      classes[row.section] === 'organisation' && hasOrganisationWord(row.name);
    const kept =
      (row: Contribution) =>
      (column: string): boolean =>
        CONTRIB_KEPT.has(column) || (column === PA_COUNT_COLUMNS.name && keptName(row));
    const nameFor = (row: Contribution): string =>
      classes[row.section] === 'organisation' ? 'Fixture Organisation' : 'Fixture Person';
    const outRows = rows.map((row) =>
      redactCells(read.header, row.values, kept(row), nameFor(row), redaction),
    );
    const originals = originalTokens(
      read.header,
      rows.map((row) => row.values),
      (r, column) => {
        const row = rows[r];
        return row !== undefined && kept(row)(column);
      },
    );
    const isPublic = (r: number, c: number): boolean => {
      const row = rows[r];
      return row !== undefined && kept(row)(read.header[c] ?? '');
    };
    if (remaining(outRows, isPublic, originals) > 0) {
      throw new CaptureUsageError(
        `contributions ${String(year.year)}: an original value remains; nothing written`,
      );
    }
    await writeFixture(join(out, paContribMember(year.year)), csv(read.header, outRows), {
      url,
      fetchedAt,
      contentType: 'text/csv',
      originalSha256: read.sha256,
      transformations: [
        `cut to ${String(outRows.length)} rows of filers ${choice.filers.join(', ')} (period ${period.from} to ${period.to})`,
        ...redactedLines(redaction),
        'committee names with an organisation word, ids, sections, dates and amounts are as filed',
      ],
    });
    written += 1;

    // filer_<year>.txt: the chosen rows' reports, the other reports of their slots, and the two
    // filers' other reports of the year, in file order.
    const chosenReports = new Set(rows.map((row) => row.reportId));
    const slots = new Set(
      year.reports.filter((r) => chosenReports.has(r.reportId)).map((r) => reportSlot(r)),
    );
    const filerOut = year.reports
      .filter(
        (report) =>
          chosenReports.has(report.reportId) ||
          slots.has(reportSlot(report)) ||
          choice.filers.includes(report.filerId),
      )
      .sort(
        (a, b) => Number(!chosenReports.has(a.reportId)) - Number(!chosenReports.has(b.reportId)),
      )
      .slice(0, ROWS_MAX)
      .sort((a, b) => idOrder(a.reportId, b.reportId))
      .map((report) => year.filerRows.get(report.reportId) ?? []);
    const filerRedaction: Redaction = { replaced: new Set(), emptied: new Set() };
    const filerKept = (column: string): boolean => FILER_KEPT.has(column);
    const filerRedacted = filerOut.map((row) =>
      redactCells(year.filerHeader, row, filerKept, 'Fixture Person', filerRedaction),
    );
    const filerOriginals = originalTokens(year.filerHeader, filerOut, (_, c) => filerKept(c));
    if (
      remaining(filerRedacted, (_, c) => filerKept(year.filerHeader[c] ?? ''), filerOriginals) > 0
    ) {
      throw new CaptureUsageError(
        `filers ${String(year.year)}: an original value remains; nothing written`,
      );
    }
    await writeFixture(join(out, paFilerMember(year.year)), csv(year.filerHeader, filerRedacted), {
      url,
      fetchedAt,
      contentType: 'text/csv',
      originalSha256: year.filerSha,
      transformations: [
        `cut to the ${String(filerRedacted.length)} reports of the fixture rows, their slots and their filers in ${String(year.year)}`,
        ...redactedLines(filerRedaction),
        'filer names, offices, districts, codes, dates and totals are as filed',
      ],
    });
    written += 1;
  }

  // codes.json
  const codes: Record<string, Record<string, number>> = {};
  for (const source of [
    ...years.map((y) => y.codes),
    ...[...contribs.values()].map((c) => c.codes),
  ]) {
    for (const [key, counts] of Object.entries(source)) {
      const into = (codes[key] ??= {});
      for (const [code, n] of Object.entries(counts)) count(into, code, n);
    }
  }
  await writeFixture(
    join(out, 'codes.json'),
    Buffer.from(
      `${JSON.stringify(
        {
          years: years.map((y) => y.year),
          ...Object.fromEntries(Object.entries(codes).map(([key, c]) => [key, sorted(c)])),
        },
        null,
        2,
      )}\n`,
      'utf8',
    ),
    { url: paZipUrl(period.cycle), fetchedAt, contentType: 'application/json' },
  );
  written += 1;
  print(
    `wrote ${String(written)} fixtures: ${String(choice.rows.length)} contributions of filers ${String(choice.filers.length)}, ${String(choice.unmet.length)} unmet`,
  );
}

// ---------------------------------------------------------------------------------------------
// The statewide mode

/**
 * The statewide fixture's filer and at most STATEWIDE_ROWS_MAX of its rows of the period's latest
 * reports: organisations' rows by an organisation word and individuals' rows. The filer is the
 * pool's one with most such organisations' rows (then the lowest id).
 */
export function chooseStatewideRows(
  pool: readonly Contribution[],
  latest: (row: Contribution) => boolean,
  statewide: ReadonlyMap<string, string>,
  period: { from: string; to: string },
  classes: Readonly<Record<string, string>>,
): { filer: string; rows: Contribution[]; unmet: string[] } {
  const usable = (row: Contribution): boolean =>
    latest(row) &&
    row.cents !== null &&
    row.date !== null &&
    row.date >= period.from &&
    row.date <= period.to;
  const orgRow = (row: Contribution): boolean =>
    usable(row) && classes[row.section] === 'organisation' && hasOrganisationWord(row.name);
  const byFiler = new Map<string, Contribution[]>();
  for (const row of pool) {
    if (!statewide.has(row.filerId)) continue;
    byFiler.set(row.filerId, [...(byFiler.get(row.filerId) ?? []), row]);
  }
  const best = [...byFiler]
    .map(([filerId, own]) => ({ filerId, own, orgs: own.filter(orgRow).length }))
    .sort((a, b) => b.orgs - a.orgs || idOrder(a.filerId, b.filerId))[0];
  if (best === undefined) {
    throw new CaptureUsageError('no statewide filer with contributions in the period');
  }
  const unmet: string[] = [];
  const orgs = best.own.filter(orgRow).slice(0, 4);
  if (orgs.length === 0) unmet.push("an organisation's row");
  const people = best.own
    .filter((row) => usable(row) && classes[row.section] === 'individual')
    .slice(0, 4);
  if (people.length === 0) unmet.push("an individual's row");
  return {
    filer: best.filerId,
    rows: [...orgs, ...people].slice(0, STATEWIDE_ROWS_MAX),
    unmet,
  };
}

/**
 * One statewide campaign's rows and reports, redacted as the fixtures mode's, in files of their own
 * beside them (`statewide-contrib_<year>.txt`, `statewide-filer_<year>.txt`), and the counts of the
 * filer file's statewide office codes.
 */
async function captureStatewide(ctx: RunContext, args: CaptureArgs): Promise<void> {
  const out = resolve(need(args, 'out'));
  await mkdir(out, { recursive: true });
  const { period, years, contribs, statewideOf } = await readPeriod(ctx, 'statewide');
  const classes = paDosEntry.profile.classes;
  const indexOf = new Map(years.map((year) => [year.year, year.index]));
  const latest = (row: Contribution): boolean =>
    indexOf.get(row.year)?.get(row.reportId)?.latest === true;
  const pool = [...contribs.values()].flatMap((read) => read.rows);
  const choice = chooseStatewideRows(pool, latest, statewideOf, period, classes);
  for (const unmet of choice.unmet) fail(`statewide contributions: no row found for ${unmet}`);
  const fetchedAt = ctx.now.toISOString();
  const keptName = (row: Contribution): boolean =>
    classes[row.section] === 'organisation' && hasOrganisationWord(row.name);
  const kept =
    (row: Contribution) =>
    (column: string): boolean =>
      CONTRIB_KEPT.has(column) || (column === PA_COUNT_COLUMNS.name && keptName(row));
  const nameFor = (row: Contribution): string =>
    classes[row.section] === 'organisation' ? 'Fixture Organisation' : 'Fixture Person';
  let written = 0;
  for (const year of years) {
    const read = contribs.get(year.year);
    if (read === undefined) continue;
    const url = paZipUrl(year.year);
    const rows = choice.rows.filter((row) => row.year === year.year);
    const redaction: Redaction = { replaced: new Set(), emptied: new Set() };
    const outRows = rows.map((row) =>
      redactCells(read.header, row.values, kept(row), nameFor(row), redaction),
    );
    const originals = originalTokens(
      read.header,
      rows.map((row) => row.values),
      (r, column) => {
        const row = rows[r];
        return row !== undefined && kept(row)(column);
      },
    );
    const isPublic = (r: number, c: number): boolean => {
      const row = rows[r];
      return row !== undefined && kept(row)(read.header[c] ?? '');
    };
    if (remaining(outRows, isPublic, originals) > 0) {
      throw new CaptureUsageError(
        `statewide contributions ${String(year.year)}: an original value remains; nothing written`,
      );
    }
    const contribLines = redactedLines(redaction);
    await writeFixture(
      join(out, `statewide-${paContribMember(year.year)}`),
      csv(read.header, outRows),
      {
        url,
        fetchedAt,
        contentType: 'text/csv',
        originalSha256: read.sha256,
        transformations: [
          `cut to ${String(outRows.length)} rows of statewide filer ${choice.filer} (period ${period.from} to ${period.to})`,
          ...(contribLines.length > 0 ? contribLines : ['redacted: no row of this year']),
          'committee names with an organisation word, ids, sections, dates and amounts are as filed',
        ],
      },
    );
    written += 1;

    // The filer's reports of the year: the chosen rows' first, then its others, in id order.
    const chosenReports = new Set(rows.map((row) => row.reportId));
    const filerOut = year.reports
      .filter((report) => report.filerId === choice.filer)
      .sort(
        (a, b) => Number(!chosenReports.has(a.reportId)) - Number(!chosenReports.has(b.reportId)),
      )
      .slice(0, ROWS_MAX)
      .sort((a, b) => idOrder(a.reportId, b.reportId))
      .map((report) => year.filerRows.get(report.reportId) ?? []);
    const filerRedaction: Redaction = { replaced: new Set(), emptied: new Set() };
    const filerKept = (column: string): boolean => FILER_KEPT.has(column);
    const filerRedacted = filerOut.map((row) =>
      redactCells(year.filerHeader, row, filerKept, 'Fixture Person', filerRedaction),
    );
    const filerOriginals = originalTokens(year.filerHeader, filerOut, (_, c) => filerKept(c));
    if (
      remaining(filerRedacted, (_, c) => filerKept(year.filerHeader[c] ?? ''), filerOriginals) > 0
    ) {
      throw new CaptureUsageError(
        `statewide filers ${String(year.year)}: an original value remains; nothing written`,
      );
    }
    const filerLines = redactedLines(filerRedaction);
    await writeFixture(
      join(out, `statewide-${paFilerMember(year.year)}`),
      csv(year.filerHeader, filerRedacted),
      {
        url,
        fetchedAt,
        contentType: 'text/csv',
        originalSha256: year.filerSha,
        transformations: [
          `cut to the ${String(filerRedacted.length)} reports of statewide filer ${choice.filer} in ${String(year.year)}`,
          ...(filerLines.length > 0 ? filerLines : ['redacted: no report of this year']),
          'filer names, offices, districts, codes, dates and totals are as filed',
        ],
      },
    );
    written += 1;
  }
  // The statewide office codes' reports in the filer files, and the statewide filers per code.
  const offices: Record<string, number> = {};
  for (const year of years) {
    for (const code of Object.keys(PA_STATEWIDE_OFFICES)) {
      const n = year.codes.filerOffice?.[code];
      if (n !== undefined) count(offices, code, n);
    }
  }
  const filers: Record<string, number> = {};
  for (const office of statewideOf.values()) count(filers, office);
  await writeFixture(
    join(out, 'statewide-codes.json'),
    Buffer.from(
      `${JSON.stringify(
        {
          years: years.map((y) => y.year),
          statewideOfficeReports: sorted(offices),
          statewideFilers: sorted(filers),
        },
        null,
        2,
      )}\n`,
      'utf8',
    ),
    { url: paZipUrl(period.cycle), fetchedAt, contentType: 'application/json' },
  );
  written += 1;
  print(
    `wrote ${String(written)} fixtures: ${String(choice.rows.length)} rows of statewide filer ${choice.filer}, ${String(choice.unmet.length)} unmet`,
  );
}

// ---------------------------------------------------------------------------------------------
// The check-sum mode

async function checkSum(ctx: RunContext): Promise<void> {
  const { years, contribs, chamberFilers } = await readPeriod(ctx, null);
  const sums = new Map<string, { monetary: number; inKind: number }>();
  for (const read of contribs.values()) for (const [id, sum] of read.sums) sums.set(id, sum);
  for (const line of totalsCounts(years, sums, chamberFilers)) print(line);
  for (const line of slotCounts(years, sums)) print(line);
  const malformed = [...contribs.values()].reduce((sum, read) => sum + read.malformed, 0);
  print(`malformed_lines ${String(malformed)}`);
}

// ---------------------------------------------------------------------------------------------
// The check-headers mode

/** A member's first line as its columns; the rest of the member is left to drain unread. */
function headerLine(entry: Readable): Promise<readonly string[]> {
  return new Promise((resolve, reject) => {
    let text = '';
    let settled = false;
    const settle = (): void => {
      if (settled) return;
      settled = true;
      const line = text.replace(/^\uFEFF/u, '').split(/\r?\n/u)[0] ?? '';
      resolve(line.split(',').map((column) => column.trim().replace(/^"|"$/gu, '')));
    };
    entry.on('data', (chunk: Buffer | string) => {
      if (settled) return;
      text += Buffer.isBuffer(chunk) ? chunk.toString('utf8') : chunk;
      if (text.includes('\n')) settle();
    });
    entry.once('end', settle);
    entry.once('error', (error) => {
      if (!settled) reject(error);
    });
  });
}

/** Each year's contributions and filer headers against the columns the adapter reads; counts only. */
async function checkHeaders(ctx: RunContext, args: CaptureArgs): Promise<void> {
  const from = Number.parseInt(need(args, 'from'), 10);
  const to = Number.parseInt(need(args, 'to'), 10);
  if (!Number.isSafeInteger(from) || !Number.isSafeInteger(to) || from > to) {
    throw new CaptureUsageError('--from and --to are years, from no later than to');
  }
  const wanted: Record<string, readonly string[]> = {
    contrib: [
      ...PA_CONTRIB_COLUMNS,
      PA_COUNT_COLUMNS.zip,
      PA_TEXT_COLUMNS.employer,
      PA_TEXT_COLUMNS.occupation,
    ],
    filer: PA_FILER_COLUMNS,
  };
  for (let year = from; year <= to; year += 1) {
    const files = new Map([
      [paContribMember(year), 'contrib'],
      [paFilerMember(year), 'filer'],
    ]);
    const headers = new Map<string, readonly string[]>();
    const result = await ctx.fetcher.stream(
      { url: paZipUrl(year), class: 'dataset', maxBytes: PA_ZIP_MAX_BYTES },
      async (body, meta) => {
        print(`edition ${String(year)} ${meta.lastModified ?? 'none'}`);
        const outcome = await readPaZip(body, async (name, open) => {
          const kind = files.get(memberFile(name));
          if (kind === undefined) return 'skip';
          headers.set(kind, await headerLine(open()));
          return headers.size === files.size ? 'stop' : 'consume';
        });
        return outcome.stopped ? 'abort' : 'done';
      },
    );
    if (result.kind !== 'streamed') {
      print(`header ${String(year)} ${result.kind}`);
      continue;
    }
    for (const [kind, columns] of Object.entries(wanted)) {
      const header = headers.get(kind);
      if (header === undefined) {
        print(`header ${String(year)} ${kind} absent`);
        continue;
      }
      const missing = columns.filter((column) => !header.includes(column));
      print(
        `header ${String(year)} ${kind} ${missing.length === 0 ? 'ok' : `missing ${missing.join(' ')}`}`,
      );
    }
  }
}

// ---------------------------------------------------------------------------------------------
// The check-links mode

/** The PA scope's search page: its status and final host; `no_scope_entry` with no request when the entry is absent. */
async function checkLinks(ctx: RunContext): Promise<void> {
  const entry = loadFundingFiles(repoRoot()).scopes.find(
    (scope) => scope.scope === paDosEntry.state,
  );
  if (entry === undefined || entry.scope === 'federal') {
    print('no_scope_entry');
    throw new NoScopeEntry();
  }
  const result = await ctx.fetcher.stream({ url: entry.state_site_url, class: 'crawl' }, () =>
    Promise.resolve('abort'),
  );
  if (result.kind !== 'streamed') {
    print(`${result.kind} ${new URL(entry.state_site_url).host}`);
    return;
  }
  print(`${String(result.status)} ${new URL(result.finalUrl).host}`);
}

/** check-links found no PA scope entry; the tool exits 2 having made no request. */
class NoScopeEntry extends Error {
  override readonly name = 'NoScopeEntry';
}

// ---------------------------------------------------------------------------------------------
// The command line

export type CaptureArgs = { mode: string; flags: ReadonlyMap<string, string> };

/** `<mode> --name value ...`; every flag takes a value. */
export function parseCaptureArgs(argv: readonly string[]): CaptureArgs {
  const [mode, ...rest] = argv;
  if (mode === undefined) {
    throw new CaptureUsageError(
      'usage: pa-dos-capture.ts <fixtures|statewide|check-sum|check-headers|check-links> ...',
    );
  }
  const flags = new Map<string, string>();
  for (let i = 0; i < rest.length; i += 2) {
    const name = rest[i] ?? '';
    const flagValue = rest[i + 1];
    if (!name.startsWith('--') || flagValue === undefined) {
      throw new CaptureUsageError(`a flag needs a value: ${name}`);
    }
    flags.set(name.slice(2), flagValue);
  }
  return { mode, flags };
}

function need(args: CaptureArgs, name: string): string {
  const flagValue = args.flags.get(name);
  if (flagValue === undefined || flagValue === '') {
    throw new CaptureUsageError(`missing --${name}`);
  }
  return flagValue;
}

const MODES: Readonly<Record<string, (ctx: RunContext, args: CaptureArgs) => Promise<void>>> = {
  fixtures: captureFixtures,
  statewide: captureStatewide,
  'check-sum': checkSum,
  'check-headers': checkHeaders,
  'check-links': checkLinks,
};

/** Runs one mode; 2 on a usage error, a refused capture, no PA scope entry, or the pipeline's home bucket. */
export async function runPaDosCapture(argv: readonly string[]): Promise<number> {
  let args: CaptureArgs;
  try {
    args = parseCaptureArgs(argv);
  } catch (error) {
    fail(error instanceof Error ? error.message : 'bad arguments');
    return 2;
  }
  const mode = MODES[args.mode];
  if (mode === undefined) {
    fail(`unknown mode: ${args.mode}`);
    return 2;
  }
  if (
    args.mode === 'check-links' &&
    !loadFundingFiles(repoRoot()).scopes.some((scope) => scope.scope === paDosEntry.state)
  ) {
    print('no_scope_entry');
    return 2;
  }
  const env = loadEnv();
  if (env.DATA_BUCKET === HOME_BUCKET) {
    fail("pa-dos-capture never uses the pipeline's home");
    return 2;
  }
  const config = dataBucketConfig(env);
  const client = createS3Client(config);
  try {
    await ensureBucket(client, config.bucket);
  } finally {
    client.destroy();
  }
  const log = createLogger({ service: 'pipeline', level: env.LOG_LEVEL });
  const bucket = createDataBucket(config, { dryRun: false, log });
  const fetcher = await defaultCliDeps().makeFetcher(env, bucket, log);
  if (fetcher === null) {
    fail('the fetcher refused to start');
    return 2;
  }
  const ctx = createRunContext({ env, now: new Date(), bucket, fetcher, log });
  try {
    await mode(ctx, args);
  } catch (error) {
    if (error instanceof CaptureUsageError) {
      fail(error.message);
      return 2;
    }
    if (error instanceof NoScopeEntry) {
      return 2;
    }
    throw error;
  }
  return 0;
}

const entryPoint = process.argv[1];
if (entryPoint !== undefined && realpathSync(entryPoint) === fileURLToPath(import.meta.url)) {
  process.exitCode = await runPaDosCapture(process.argv.slice(2));
}
