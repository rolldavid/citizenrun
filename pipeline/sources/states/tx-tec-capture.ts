// The `tx-tec` capture tool, run by hand on the owner's machine:
//   pnpm --filter @citizenrun/pipeline exec tsx sources/states/tx-tec-capture.ts <mode> ...
// Modes: `fixtures --out <dir> [--only filers.csv|statewide]` (the adapter's saved samples, or
// only filers.csv, or only the statewide files), `check-sum --checks <path>` (the
// filed dollars and rows of organisation spellings) and `check-site` (the status of the TX scope's
// search page). Test and capture code only: no command imports it. Every request goes through the
// pipeline's fetcher (`stream`), with the project's user agent and every rule of the crawl policy.
// The commission's zip is requested once per mode and held in memory, never written to disk, the
// cache or the bucket; rows are redacted in memory and only the redacted copy is written. The tool never uses the pipeline's home bucket.
import { createHash } from 'node:crypto';
import type { Hash } from 'node:crypto';
import { realpathSync } from 'node:fs';
import { mkdir, readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import { parse } from 'csv-parse';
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
  TX_CONTRIBS_ENTRY,
  TX_CONTRIBS_RECORDED,
  TX_FILERS_ENTRY,
  TX_FILER_COLUMNS,
  TX_TEC_ZIP,
  TX_ZIP_MAX_BYTES,
  cleanAmount,
  parseSourceDate,
  readTxZip,
  txCandidateName,
  txTecEntry,
  txTecProfile,
} from './tx-tec.ts';

export const SOURCE_IDS = ['tx-tec-cf'] as const;

/** The pipeline's home bucket, which this tool never uses. */
const HOME_BUCKET = 'data';
const FILERS_MAX = 20;
const CONTRIBS_MAX = 20;
const SPAC_MAX = 6;
const ROW_FLOOR_CENTS = 100_000;
/** The seats whose officeholder accounts the fixture keeps: office code and district number. */
const FIXTURE_SEATS: readonly (readonly [string, string])[] = [
  ['STATEREP', '1'],
  ['STATEREP', '2'],
  ['STATESEN', '1'],
];

/** The words that mark a name as an organisation's; a row whose name holds none is never kept by name. */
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
  'TRIBE',
  'NATION',
  'GROUP',
  'FOUNDATION',
  'CLUB',
  'LEAGUE',
  'SOCIETY',
  'BANK',
  'CREDIT',
  'CAMPAIGN',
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
]);

/** The values the redaction writes; never scanned for as originals. */
const FIXTURE_WORDS: ReadonlySet<string> = new Set([
  'FIXTURE',
  'PERSON',
  'ORGANISATION',
  'TESTVILLE',
  'ST',
  'ZZ',
  'EXAMPLE',
  'TEST',
]);

/** The fixture files `fixtures` writes, each with its sidecar. */
export const TX_FIXTURE_NAMES = [
  'zip-entries.json',
  'filers.csv',
  'contribs.csv',
  'codes.json',
  'office-codes.json',
  'statewide-filers.csv',
] as const;

/** The office columns of filers.csv `office-codes.json` counts, each with its description column. */
const OFFICE_COLUMNS = [
  ['filerHoldOfficeCd', 'filerHoldOfficeDescr'],
  ['ctaSeekOfficeCd', 'ctaSeekOfficeDescr'],
] as const;
/** The statewide campaign the fixture keeps: the accounts holding or seeking the governor's office. */
const STATEWIDE_TYPE = 'governor';
const STATEWIDE_MAX = 6;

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

function upperTokens(value: string): string[] {
  return value
    .toUpperCase()
    .split(/[^A-Z0-9]+/u)
    .filter((token) => token !== '');
}

/** True when a name holds one of the organisation words as a whole token. */
export function hasOrganisationWord(name: string): boolean {
  return upperTokens(name).some((token) => ORGANISATION_WORDS.has(token));
}

/**
 * The last complete two-year period before the one holding `today`: the even year before the
 * current period and the year before it.
 */
export function lastCompletePeriod(today: string): { from: string; to: string } {
  const year = Number.parseInt(today.slice(0, 4), 10);
  const currentEnd = year % 2 === 0 ? year : year + 1;
  const end = currentEnd - 2;
  return { from: `${String(end - 1)}-01-01`, to: `${String(end)}-12-31` };
}

/** A district as a number's text with leading zeros dropped; empty stays empty. */
function districtText(value: string): string {
  const trimmed = value.trim();
  return trimmed.replace(/^0+(?=\d)/u, '');
}

/** The family name and the first given name of two or more letters of a `Last, First Middle` filer name, upper-cased. */
export function filerNameParts(filerName: string): { family: string[]; given: string | null } {
  const name = txCandidateName(filerName);
  const comma = name.indexOf(',');
  if (comma < 0) {
    return { family: upperTokens(name), given: null };
  }
  const family = upperTokens(name.slice(0, comma));
  const given = upperTokens(name.slice(comma + 1)).find((token) => token.length >= 2) ?? null;
  return { family, given };
}

// ---------------------------------------------------------------------------------------------
// Reading the zip

/** A row as the tool holds it: the file's header and the values, as Latin-1 text. */
type Row = { readonly values: Readonly<Record<string, string>>; readonly order: number };

/** Passes bytes on unchanged and hashes them. */
function hashing(hash: Hash): Transform {
  return new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      hash.update(chunk);
      callback(null, chunk);
    },
  });
}

/** Byte-preserving Latin-1: each byte is one character, so writing back as Latin-1 gives the same bytes. */
function latin1(): Transform {
  return new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      callback(null, Buffer.from(chunk.toString('latin1'), 'utf8'));
    },
  });
}

/** Every record of one entry, header first; the entry's bytes go through `hash`. */
async function readRecords(
  entry: Readable,
  hash: Hash,
  onHeader: (header: readonly string[]) => void,
  onRecord: (values: readonly string[]) => void,
): Promise<void> {
  const parser = parse({
    bom: true,
    skip_empty_lines: true,
    relax_column_count: true,
    skip_records_with_error: true,
  });
  const piping = pipeline(entry, hashing(hash), latin1(), parser);
  piping.catch(() => undefined);
  let first = true;
  for await (const record of parser as AsyncIterable<string[]>) {
    if (first) {
      first = false;
      onHeader(record);
      continue;
    }
    onRecord(record);
  }
  await piping;
}

function recordOf(header: readonly string[], values: readonly string[]): Record<string, string> {
  const out: Record<string, string> = {};
  header.forEach((column, i) => {
    out[column] = values[i] ?? '';
  });
  return out;
}

/**
 * The zip's bytes, held in memory only. Parsing while streaming falls behind the network on a busy
 * machine, and a host closes a connection its reader leaves waiting; so the tool reads the body
 * once at the network's pace and parses the copy in memory as often as it needs. Nothing is written
 * to disk, the cache or the bucket.
 */
async function downloadZip(ctx: RunContext): Promise<Buffer[]> {
  const chunks: Buffer[] = [];
  const got = { bytes: 0, tooLarge: false };
  const result = await ctx.fetcher.stream(
    { url: TX_TEC_ZIP, class: 'dataset', maxBytes: TX_ZIP_MAX_BYTES },
    async (body) => {
      for await (const chunk of body) {
        const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array);
        got.bytes += buffer.length;
        if (got.bytes > TX_ZIP_MAX_BYTES) {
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
  return chunks;
}

/** One read of the zip held in memory, front to back. */
async function readZip(
  zip: readonly Buffer[],
  onEntry: (name: string, open: () => Readable) => Promise<'consume' | 'skip' | 'stop'>,
): Promise<void> {
  const progress = { entry: '', entries: 0 };
  const beat = setInterval(() => {
    fail(`progress: ${String(progress.entries)} entries, at ${progress.entry}`);
  }, 60_000);
  beat.unref();
  try {
    await readTxZip(Readable.from(zip, { objectMode: false }), (name, open) => {
      progress.entry = name;
      progress.entries += 1;
      return onEntry(name, open);
    });
  } finally {
    clearInterval(beat);
  }
}

// ---------------------------------------------------------------------------------------------
// Choosing the filers

type FilerRow = Row & { readonly id: string; readonly type: string };

function value(row: Row, column: string): string {
  return (row.values[column] ?? '').trim();
}

function preferActive(a: FilerRow, b: FilerRow): number {
  const activeA = value(a, 'committeeStatusCd') === 'ACTIVE' ? 0 : 1;
  const activeB = value(b, 'committeeStatusCd') === 'ACTIVE' ? 0 : 1;
  return activeA - activeB || b.id.length - a.id.length || byteOrder(b.id, a.id);
}

type Named = { readonly family: readonly string[]; readonly given: string | null };

/** Whether a committee's name holds a member's family name, and their given name too, as whole words. */
function namedFor(row: FilerRow, name: Named): { family: boolean; given: boolean } {
  const tokens = new Set(upperTokens(value(row, 'filerName')));
  const family = name.family.length > 0 && name.family.every((token) => tokens.has(token));
  return { family, given: family && name.given !== null && tokens.has(name.given) };
}

function seatOrder(row: FilerRow): number {
  const district = Number.parseInt(districtText(value(row, 'filerHoldOfficeDistrict')), 10);
  const office = value(row, 'filerHoldOfficeCd') === 'STATESEN' ? 0 : 1000;
  return office + (Number.isNaN(district) ? 999 : district);
}

/**
 * The fixture filers: the officeholder accounts of the fixture seats (active first, newest
 * first), the specific-purpose committees whose name holds one of their family names as whole
 * words (those also holding the first given name first) and one row of another role of the same
 * ids. When no committee holds a fixture member's family and given names, the current officeholder
 * of the lowest Senate, then House, seat whose full name a committee's name holds is added with
 * those committees, so the fixture has a committee the full_name tier can reach.
 */
export function chooseFilers(rows: readonly FilerRow[]): {
  rows: FilerRow[];
  extra: FilerRow | null;
} {
  const holders: FilerRow[] = [];
  for (const [office, district] of FIXTURE_SEATS) {
    holders.push(
      ...rows
        .filter(
          (row) =>
            row.type === 'COH' &&
            value(row, 'filerHoldOfficeCd') === office &&
            districtText(value(row, 'filerHoldOfficeDistrict')) === district,
        )
        .sort(preferActive),
    );
  }
  const committeesAll = rows.filter((row) => row.type === 'SPAC');
  const names = holders.map((row) => filerNameParts(value(row, 'filerName')));
  const scored = committeesAll
    .map((row) => {
      const hits = names.map((name) => namedFor(row, name));
      return {
        row,
        family: hits.some((hit) => hit.family),
        given: hits.some((hit) => hit.given),
      };
    })
    .filter((item) => item.family)
    .sort((a, b) => Number(b.given) - Number(a.given) || preferActive(a.row, b.row));
  let extra: FilerRow | null = null;
  let extraCommittees: FilerRow[] = [];
  if (!scored.some((item) => item.given)) {
    const current = rows
      .filter(
        (row) =>
          row.type === 'COH' &&
          value(row, 'filerFilerpersStatusCd') === 'CURRENT_OFFICEHOLDER' &&
          ['STATEREP', 'STATESEN'].includes(value(row, 'filerHoldOfficeCd')),
      )
      .sort((a, b) => seatOrder(a) - seatOrder(b) || a.order - b.order);
    for (const holder of current) {
      const name = filerNameParts(value(holder, 'filerName'));
      const found = committeesAll.filter((row) => namedFor(row, name).given);
      if (found.length > 0) {
        extra = holder;
        extraCommittees = found.sort(preferActive).slice(0, 2);
        break;
      }
    }
  }
  const committees = [...extraCommittees, ...scored.slice(0, SPAC_MAX).map((item) => item.row)];
  const others = extra === null ? [] : [extra];
  const room = FILERS_MAX - committees.length - others.length - 1;
  const chosen = [...holders.slice(0, Math.max(room, 3)), ...others, ...committees];
  const ids = new Set(chosen.map((row) => row.id));
  const other = rows.find(
    (row) =>
      ids.has(row.id) && !chosen.some((kept) => kept.id === row.id && kept.type === row.type),
  );
  if (other !== undefined) {
    chosen.push(other);
  }
  return { rows: chosen.slice(0, FILERS_MAX).sort((a, b) => a.order - b.order), extra };
}

// ---------------------------------------------------------------------------------------------
// Redaction

type Redaction = { readonly replaced: Set<string>; readonly emptied: Set<string> };

/** The fixture value of a filers.csv column not read by the adapter; null empties it. */
function filerFixtureValue(column: string): string | null {
  if (column.includes('Phone')) return '555-0100';
  if (column.includes('Email')) return 'fixture@example.test';
  if (column.includes('StreetAddr')) return '123 Fixture St';
  if (column.includes('City')) return 'Testville';
  if (column.includes('StateCd')) return 'ZZ';
  if (column.includes('PostalCode')) return '00000';
  if (column.includes('Name') && column !== 'filerName') return 'Fixture Person';
  return null;
}

const FILER_KEPT: ReadonlySet<string> = new Set([...TX_FILER_COLUMNS, 'filerFilerpersStatusCd']);

function redactFilerRow(header: readonly string[], row: Row, redaction: Redaction): string[] {
  return header.map((column) => {
    const original = row.values[column] ?? '';
    if (FILER_KEPT.has(column)) {
      return original;
    }
    if (original === '') {
      return '';
    }
    const fixture = filerFixtureValue(column);
    if (fixture === null) {
      redaction.emptied.add(column);
      return '';
    }
    redaction.replaced.add(column);
    return fixture;
  });
}

/** The contributor columns kept as filed. */
const CONTRIB_KEPT_CONTRIBUTOR: ReadonlySet<string> = new Set([
  'contributorPersentTypeCd',
  'contributorOosPacFlag',
]);

/** The fixture value of a contributor column, by kind. */
function contributorFixtureValue(column: string): string {
  if (column.startsWith('contributorName')) {
    if (column.includes('First')) return 'Fixture';
    if (column.includes('Last')) return 'Person';
    return '';
  }
  if (column.includes('City')) return 'Testville';
  if (column.includes('StateCd')) return 'ZZ';
  if (column.includes('PostalCode')) return '00000';
  if (column.includes('Street')) return '123 Fixture St';
  return 'Fixture';
}

function redactContribRow(
  header: readonly string[],
  row: Row,
  fixtureId: string,
  redaction: Redaction,
): string[] {
  return header.map((column) => {
    const original = row.values[column] ?? '';
    if (column === 'contributionInfoId') {
      return fixtureId;
    }
    if (column === 'contributorNameOrganization') {
      if (original.trim() === '' || hasOrganisationWord(original)) {
        return original;
      }
      redaction.replaced.add(column);
      return 'Fixture Organisation';
    }
    if (column === 'contributionDescr') {
      if (original.trim() === '') return original;
      redaction.replaced.add(column);
      return 'Fixture';
    }
    if (!column.startsWith('contributor') || CONTRIB_KEPT_CONTRIBUTOR.has(column)) {
      return original;
    }
    if (original.trim() === '') {
      return original;
    }
    const fixture = contributorFixtureValue(column);
    if (fixture === '') {
      redaction.emptied.add(column);
    } else {
      redaction.replaced.add(column);
    }
    return fixture;
  });
}

function csvField(text: string): string {
  return /[",\r\n]/u.test(text) ? `"${text.replace(/"/gu, '""')}"` : text;
}

/** CSV text in Latin-1 bytes, as the commission writes its files. */
function encodeCsv(header: readonly string[], rows: readonly (readonly string[])[]): Buffer {
  const lines = [header, ...rows].map((fields) => fields.map(csvField).join(','));
  return Buffer.from(`${lines.join('\n')}\n`, 'latin1');
}

/**
 * The original personal values a written file still holds, outside its public columns: every
 * token (two or more letters or digits) of an individual's name and every address, ZIP code,
 * phone and email value, each as a whole word.
 */
function remaining(
  rows: readonly (readonly string[])[],
  publicColumns: readonly number[],
  tokens: ReadonlySet<string>,
  values: ReadonlySet<string>,
): number {
  const text = rows
    .map((fields) => fields.filter((_, i) => !publicColumns.includes(i)).join(' '))
    .join('\n')
    .toUpperCase();
  const words = new Set(upperTokens(text));
  let hits = [...tokens].filter((token) => words.has(token)).length;
  for (const original of values) {
    const escaped = original.toUpperCase().replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
    if (new RegExp(`(?<![A-Z0-9])${escaped}(?![A-Z0-9])`, 'u').test(text)) {
      hits += 1;
    }
  }
  return hits;
}

function personTokens(text: string): string[] {
  return upperTokens(text).filter((token) => token.length >= 2 && !FIXTURE_WORDS.has(token));
}

/** Columns grouped as one note, wrapped into entries of at most 200 characters. */
function noteLines(head: string, parts: readonly string[]): string[] {
  const words = `${head}${parts.join('; ')}`.split(' ');
  const lines: string[] = [];
  let line = '';
  for (const word of words) {
    const next = line === '' ? word : `${line} ${word}`;
    if (next.length > 200) {
      lines.push(line);
      line = `and ${word}`;
    } else {
      line = next;
    }
  }
  lines.push(line);
  return lines;
}

function redactedLines(redaction: Redaction): string[] {
  const parts = [`${[...redaction.replaced].sort().join(', ')} replaced by fixture values`];
  if (redaction.emptied.size > 0) {
    parts.push(`${[...redaction.emptied].sort().join(', ')} emptied`);
  }
  return noteLines('redacted: ', parts);
}

// ---------------------------------------------------------------------------------------------
// Choosing the contribution rows

type ContribRow = Row & {
  readonly filerId: string;
  readonly date: string | null;
  readonly cents: number | null;
  readonly info: boolean;
  readonly kind: string;
  readonly organisation: string;
};

function contribRow(values: Record<string, string>, order: number): ContribRow {
  let date: string | null = null;
  try {
    date = parseSourceDate(values['contributionDt'] ?? '');
  } catch {
    date = null;
  }
  let cents: number | null = null;
  try {
    cents = parseCents(cleanAmount(values['contributionAmount'] ?? ''));
  } catch (error) {
    if (!(error instanceof AmountFormatError)) throw error;
  }
  return {
    values,
    order,
    filerId: (values['filerIdent'] ?? '').trim(),
    date,
    cents,
    info: (values['infoOnlyFlag'] ?? '').trim() === 'Y',
    kind: (values['contributorPersentTypeCd'] ?? '').trim(),
    organisation: (values['contributorNameOrganization'] ?? '').trim(),
  };
}

/** Two spellings compare equal when their tokens, legal-form words dropped, are the same. */
function spellingFamily(name: string): string {
  return upperTokens(name)
    .filter((token) => !FORM_WORDS.has(token))
    .join(' ');
}

function spellingKey(name: string): string {
  return name.normalize('NFC').trim().replace(/\s+/gu, ' ').toUpperCase();
}

/** What the chosen rows hold, for the run notes and the cut note. */
export type ContribChoice = { rows: ContribRow[]; unmet: string[] };

/**
 * At most 20 rows of the fixture filers: an organisation's row of $1,000 or more, one
 * organisation under two spellings, an out-of-state PAC row, four individuals' rows of one filer
 * and one of another, an information-only row, one row before the period and one after it, then
 * organisations' rows of filers not yet present.
 */
export function chooseContributions(
  pool: readonly ContribRow[],
  period: { from: string; to: string },
  holders: ReadonlySet<string>,
): ContribChoice {
  const picked: ContribRow[] = [];
  const unmet: string[] = [];
  const has = (row: ContribRow): boolean => picked.includes(row);
  const add = (row: ContribRow | undefined, need: string): void => {
    if (row === undefined) {
      unmet.push(need);
    } else if (!has(row)) {
      picked.push(row);
    }
  };
  const inPeriod = (row: ContribRow): boolean =>
    row.date !== null && row.date >= period.from && row.date <= period.to && row.cents !== null;
  const orgRow = (row: ContribRow): boolean =>
    row.kind === 'ENTITY' && inPeriod(row) && !row.info && hasOrganisationWord(row.organisation);
  const ordered = [...pool].sort(
    (a, b) => Number(holders.has(b.filerId)) - Number(holders.has(a.filerId)) || a.order - b.order,
  );

  add(
    ordered.find((row) => orgRow(row) && (row.cents ?? 0) >= ROW_FLOOR_CENTS),
    'an organisation row of $1,000 or more',
  );

  const families = new Map<string, Map<string, ContribRow>>();
  for (const row of ordered.filter(orgRow)) {
    const family = spellingFamily(row.organisation);
    const spellings = families.get(family) ?? new Map<string, ContribRow>();
    if (!spellings.has(spellingKey(row.organisation))) {
      spellings.set(spellingKey(row.organisation), row);
    }
    families.set(family, spellings);
  }
  const twoSpellings = [...families.entries()]
    .filter(([family, spellings]) => family !== '' && spellings.size >= 2)
    .sort(([a], [b]) => byteOrder(a, b))[0];
  if (twoSpellings === undefined) {
    unmet.push('one organisation under two spellings');
  } else {
    for (const row of [...twoSpellings[1].values()].slice(0, 2)) add(row, 'a spelling');
  }

  add(
    ordered.find(
      (row) =>
        row.kind === 'ENTITY' &&
        inPeriod(row) &&
        !row.info &&
        (row.values['contributorOosPacFlag'] ?? '').trim() === 'Y',
    ),
    'an out-of-state PAC row',
  );

  const individuals = ordered.filter(
    (row) => row.kind === 'INDIVIDUAL' && inPeriod(row) && !row.info,
  );
  const byFiler = new Map<string, ContribRow[]>();
  for (const row of individuals) {
    byFiler.set(row.filerId, [...(byFiler.get(row.filerId) ?? []), row]);
  }
  const four = [...byFiler.entries()].find(([, rows]) => rows.length >= 4);
  if (four === undefined) {
    unmet.push("four individuals' rows of one filer");
  } else {
    for (const row of four[1].slice(0, 4)) add(row, 'an individual row');
    add(
      [...byFiler.entries()].find(([filerId]) => filerId !== four[0])?.[1][0],
      "an individual's row of another filer",
    );
  }

  add(
    ordered.find((row) => row.info && inPeriod(row)),
    'an information-only row',
  );
  add(
    ordered.find((row) => row.date !== null && row.date < period.from && row.cents !== null),
    'a row before the period',
  );
  add(
    ordered.find((row) => row.date !== null && row.date > period.to && row.cents !== null),
    'a row after the period',
  );

  for (const row of ordered) {
    if (picked.length >= CONTRIBS_MAX) break;
    if (orgRow(row) && !picked.some((kept) => kept.filerId === row.filerId)) {
      add(row, 'a further organisation row');
    }
  }
  return { rows: picked.slice(0, CONTRIBS_MAX).sort((a, b) => a.order - b.order), unmet };
}

/** Writes the redacted filers.csv; refuses when an original personal value remains. */
async function writeFilers(
  out: string,
  fetchedAt: string,
  filerHeader: readonly string[],
  chosen: { rows: FilerRow[]; extra: FilerRow | null },
  filersSha: string,
): Promise<void> {
  const extraNote =
    chosen.extra === null
      ? ''
      : `, the current ${value(chosen.extra, 'filerHoldOfficeCd')} ${districtText(value(chosen.extra, 'filerHoldOfficeDistrict'))} account with the SPACs named with that member's full name (none named so for the fixture seats)`;
  const filerColumns: readonly string[] = filerHeader;
  const chosenFilers: readonly FilerRow[] = chosen.rows;
  const filerRedaction: Redaction = { replaced: new Set(), emptied: new Set() };
  const filerOut = chosenFilers.map((row) => redactFilerRow(filerColumns, row, filerRedaction));
  const personColumns = filerColumns.filter(
    (column) => column.includes('Name') && !column.startsWith('filer') && !column.startsWith('cta'),
  );
  const contactColumns = filerColumns.filter((column) =>
    /(StreetAddr|MailingAddr|City|PostalCode|Phone|Email)/u.test(column),
  );
  const filerTokens = new Set(
    chosenFilers.flatMap((row) =>
      personColumns.flatMap((column) => personTokens(row.values[column] ?? '')),
    ),
  );
  const filerValues = new Set(
    chosenFilers.flatMap((row) =>
      contactColumns
        .map((column) => (row.values[column] ?? '').trim())
        .filter((text) => text.length >= 3),
    ),
  );
  const filerPublic = [filerColumns.indexOf('filerName')];
  if (remaining(filerOut, filerPublic, filerTokens, filerValues) > 0) {
    throw new CaptureUsageError('filers.csv: an original value remains; nothing written');
  }
  await writeFixture(join(out, 'filers.csv'), encodeCsv(filerColumns, filerOut), {
    url: TX_TEC_ZIP,
    fetchedAt,
    contentType: 'text/csv',
    originalSha256: filersSha,
    transformations: [
      ...noteLines('', [
        `cut to ${String(chosenFilers.length)} rows: the COH accounts holding STATEREP districts 1 and 2 and STATESEN district 1, the SPACs named for them${extraNote}, and one other role of the same ids`,
      ]),
      ...redactedLines(filerRedaction),
    ],
  });
}

// ---------------------------------------------------------------------------------------------
// The statewide files

type OfficeCodes = {
  readonly counts: Record<string, Record<string, number>>;
  readonly descriptions: Record<string, Record<string, number>>;
};

function countOffices(codes: OfficeCodes, row: FilerRow): void {
  for (const [codeColumn, descrColumn] of OFFICE_COLUMNS) {
    const code = value(row, codeColumn);
    if (code === '') continue;
    const counts = (codes.counts[codeColumn] ??= {});
    counts[code] = (counts[code] ?? 0) + 1;
    const descr = value(row, descrColumn);
    if (descr !== '') {
      const seen = (codes.descriptions[code] ??= {});
      seen[descr] = (seen[descr] ?? 0) + 1;
    }
  }
}

/** Each office column's codes with their row counts, and each code's most frequent description. */
function officeCodesJson(codes: OfficeCodes): Buffer {
  const sortCounts = (counts: Record<string, number>): Record<string, number> =>
    Object.fromEntries(Object.entries(counts).sort(([a], [b]) => byteOrder(a, b)));
  const described = Object.entries(codes.descriptions)
    .sort(([a], [b]) => byteOrder(a, b))
    .map(([code, seen]) => {
      const top = Object.entries(seen).sort((a, b) => b[1] - a[1] || byteOrder(a[0], b[0]))[0];
      return [code, top?.[0] ?? ''] as const;
    });
  return Buffer.from(
    `${JSON.stringify(
      {
        ...Object.fromEntries(
          OFFICE_COLUMNS.map(([column]) => [column, sortCounts(codes.counts[column] ?? {})]),
        ),
        descriptions: Object.fromEntries(described),
      },
      null,
      2,
    )}\n`,
    'utf8',
  );
}

/**
 * The statewide campaign's accounts: officeholder and speaker accounts whose held or sought office
 * the adapter resolves to the governor's office type, current officeholders first, then active
 * committees, the newest first.
 */
export function chooseStatewideFilers(rows: readonly FilerRow[]): FilerRow[] {
  const statewideOf = txTecProfile.statewideOfficeOf?.bind(txTecProfile);
  if (statewideOf === undefined) return [];
  const current = (row: FilerRow): number =>
    value(row, 'filerFilerpersStatusCd') === 'CURRENT_OFFICEHOLDER' ? 0 : 1;
  return rows
    .filter(
      (row) =>
        (row.type === 'COH' || row.type === 'SPK') &&
        OFFICE_COLUMNS.some(([column]) => statewideOf(value(row, column)) === STATEWIDE_TYPE),
    )
    .sort((a, b) => current(a) - current(b) || preferActive(a, b))
    .slice(0, STATEWIDE_MAX)
    .sort((a, b) => a.order - b.order);
}

/** Writes office-codes.json and the redacted statewide-filers.csv; refuses when an original personal value remains. */
async function writeStatewide(
  out: string,
  fetchedAt: string,
  filerHeader: readonly string[],
  rows: readonly FilerRow[],
  filersSha: string,
): Promise<void> {
  const codes: OfficeCodes = { counts: {}, descriptions: {} };
  for (const row of rows) countOffices(codes, row);
  await writeFixture(join(out, 'office-codes.json'), officeCodesJson(codes), {
    url: TX_TEC_ZIP,
    fetchedAt,
    contentType: 'application/json',
  });
  const chosen = chooseStatewideFilers(rows);
  if (chosen.length === 0) {
    throw new CaptureUsageError(
      `statewide-filers.csv: no account holds or seeks an office the adapter resolves to ${STATEWIDE_TYPE}; see office-codes.json`,
    );
  }
  const redaction: Redaction = { replaced: new Set(), emptied: new Set() };
  const filerOut = chosen.map((row) => redactFilerRow(filerHeader, row, redaction));
  const personColumns = filerHeader.filter(
    (column) => column.includes('Name') && !column.startsWith('filer') && !column.startsWith('cta'),
  );
  const contactColumns = filerHeader.filter((column) =>
    /(StreetAddr|MailingAddr|City|PostalCode|Phone|Email)/u.test(column),
  );
  const tokens = new Set(
    chosen.flatMap((row) =>
      personColumns.flatMap((column) => personTokens(row.values[column] ?? '')),
    ),
  );
  const values = new Set(
    chosen.flatMap((row) =>
      contactColumns
        .map((column) => (row.values[column] ?? '').trim())
        .filter((text) => text.length >= 3),
    ),
  );
  if (remaining(filerOut, [filerHeader.indexOf('filerName')], tokens, values) > 0) {
    throw new CaptureUsageError('statewide-filers.csv: an original value remains; nothing written');
  }
  await writeFixture(join(out, 'statewide-filers.csv'), encodeCsv(filerHeader, filerOut), {
    url: TX_TEC_ZIP,
    fetchedAt,
    contentType: 'text/csv',
    originalSha256: filersSha,
    transformations: [
      ...noteLines('', [
        `cut to ${String(chosen.length)} rows: the COH and SPK accounts holding or seeking the office the adapter resolves to ${STATEWIDE_TYPE}, current officeholders first, then active, the newest first`,
      ]),
      ...redactedLines(redaction),
    ],
  });
}

// ---------------------------------------------------------------------------------------------
// The fixtures mode

async function captureFixtures(ctx: RunContext, args: CaptureArgs): Promise<void> {
  const out = resolve(need(args, 'out'));
  const only = args.flags.get('only') ?? null;
  if (only !== null && only !== TX_FILERS_ENTRY && only !== 'statewide') {
    throw new CaptureUsageError('--only names filers.csv or statewide, or is left out');
  }
  await mkdir(out, { recursive: true });
  const period = lastCompletePeriod(ctx.today);

  const entryNames: string[] = [];
  const filerTypes: Record<string, number> = {};
  const contributorTypes: Record<string, number> = {};
  const filerRows: FilerRow[] = [];
  const contribHash = createHash('sha256');
  const pool: ContribRow[] = [];
  const got: {
    filerHeader: readonly string[] | null;
    filersSha: string | null;
    chosen: { rows: FilerRow[]; extra: FilerRow | null } | null;
    contribHeader: readonly string[] | null;
    contribEntries: number;
    rowOrder: number;
  } = {
    filerHeader: null,
    filersSha: null,
    chosen: null,
    contribHeader: null,
    contribEntries: 0,
    rowOrder: 0,
  };

  const readFilersEntry = async (open: () => Readable): Promise<void> => {
    const hash = createHash('sha256');
    let header: readonly string[] = [];
    await readRecords(
      open(),
      hash,
      (h) => {
        header = h;
        got.filerHeader = h;
      },
      (values) => {
        const record = recordOf(header, values);
        const type = (record['filerTypeCd'] ?? '').trim();
        filerTypes[type] = (filerTypes[type] ?? 0) + 1;
        filerRows.push({
          values: record,
          order: filerRows.length,
          id: (record['filerIdent'] ?? '').trim(),
          type,
        });
      },
    );
    got.filersSha = hash.digest('hex');
    got.chosen = chooseFilers(filerRows);
  };

  const readContribEntry = async (name: string, open: () => Readable): Promise<void> => {
    got.contribEntries += 1;
    const ids = new Set((got.chosen?.rows ?? []).map((row) => row.id));
    let header: readonly string[] = [];
    let filerAt = -1;
    let typeAt = -1;
    await readRecords(
      open(),
      contribHash,
      (h) => {
        header = h;
        if (name === TX_CONTRIBS_RECORDED || got.contribHeader === null) {
          got.contribHeader = h;
        }
        filerAt = h.indexOf('filerIdent');
        typeAt = h.indexOf('contributorPersentTypeCd');
      },
      (values) => {
        const type = (values[typeAt] ?? '').trim();
        contributorTypes[type] = (contributorTypes[type] ?? 0) + 1;
        if (ids.has((values[filerAt] ?? '').trim())) {
          pool.push(contribRow(recordOf(header, values), got.rowOrder));
          got.rowOrder += 1;
        }
      },
    );
  };

  // One request; the first read takes filers.csv, and the contributions too when filers.csv comes first.
  const zip = await downloadZip(ctx);
  await readZip(zip, async (name, open) => {
    entryNames.push(name);
    if (name === TX_FILERS_ENTRY) {
      await readFilersEntry(open);
      return 'consume';
    }
    if (TX_CONTRIBS_ENTRY.test(name) && got.chosen !== null && only === null) {
      await readContribEntry(name, open);
      return 'consume';
    }
    return 'skip';
  });
  const { chosen, filerHeader, filersSha } = got;
  if (chosen === null || filerHeader === null || filersSha === null) {
    throw new CaptureUsageError('the zip holds no filers.csv');
  }
  const fetchedAt = ctx.now.toISOString();
  const chosenFilers: readonly FilerRow[] = chosen.rows;
  if (only !== 'filers.csv') {
    await writeStatewide(out, fetchedAt, filerHeader, filerRows, filersSha);
  }
  if (only === 'statewide') {
    print('wrote office-codes.json and statewide-filers.csv');
    return;
  }
  await writeFilers(out, fetchedAt, filerHeader, chosen, filersSha);
  if (only !== null) {
    print(`wrote filers.csv: ${String(chosenFilers.length)} filers`);
    return;
  }
  const filersFirst =
    entryNames.findIndex((name) => TX_CONTRIBS_ENTRY.test(name)) >
    entryNames.indexOf(TX_FILERS_ENTRY);
  if (!filersFirst) {
    await readZip(zip, async (name, open) => {
      if (TX_CONTRIBS_ENTRY.test(name)) {
        await readContribEntry(name, open);
        return 'consume';
      }
      return 'skip';
    });
  }
  const contribHeader = got.contribHeader;
  if (contribHeader === null) {
    throw new CaptureUsageError('the zip holds no contribs_##.csv');
  }

  // zip-entries.json
  await writeFixture(
    join(out, 'zip-entries.json'),
    Buffer.from(`${JSON.stringify({ entries: entryNames }, null, 2)}\n`, 'utf8'),
    { url: TX_TEC_ZIP, fetchedAt, contentType: 'application/json' },
  );

  // contribs.csv
  const holders = new Set(chosenFilers.filter((row) => row.type === 'COH').map((row) => row.id));
  const choice = chooseContributions(pool, period, holders);
  for (const need of choice.unmet) {
    fail(`contribs.csv: no row found for ${need}`);
  }
  const header: readonly string[] = contribHeader;
  const contribRedaction: Redaction = { replaced: new Set(), emptied: new Set() };
  const contribOut = choice.rows.map((row, i) =>
    redactContribRow(header, row, `FIXTURE-${String(i + 1)}`, contribRedaction),
  );
  const contribTokens = new Set(
    choice.rows.flatMap((row) =>
      header
        .filter(
          (column) =>
            column.startsWith('contributorName') && column !== 'contributorNameOrganization',
        )
        .flatMap((column) => personTokens(row.values[column] ?? '')),
    ),
  );
  const contribValues = new Set(
    choice.rows.flatMap((row) =>
      header
        .filter((column) => column.startsWith('contributor') && /(City|PostalCode)/u.test(column))
        .map((column) => (row.values[column] ?? '').trim())
        .filter((text) => text.length >= 3),
    ),
  );
  const contribPublic = ['filerName', 'contributorNameOrganization'].map((column) =>
    header.indexOf(column),
  );
  if (remaining(contribOut, contribPublic, contribTokens, contribValues) > 0) {
    throw new CaptureUsageError('contribs.csv: an original value remains; nothing written');
  }
  const kept = [...new Set(choice.rows.map((row) => row.filerId))].sort();
  await writeFixture(join(out, 'contribs.csv'), encodeCsv(header, contribOut), {
    url: TX_TEC_ZIP,
    fetchedAt,
    contentType: 'text/csv',
    originalSha256: contribHash.digest('hex'),
    transformations: [
      ...noteLines('', [
        `cut to ${String(choice.rows.length)} rows of filers ${kept.join(', ')}, dated ${period.from} to ${period.to} but one row before and one after, from ${String(got.contribEntries)} contribs entries (originalSha256 over them in archive order)`,
      ]),
      ...redactedLines(contribRedaction),
      'ids replaced by FIXTURE-<n>',
    ],
  });

  // codes.json
  const sortCounts = (counts: Record<string, number>): Record<string, number> =>
    Object.fromEntries(Object.entries(counts).sort(([a], [b]) => byteOrder(a, b)));
  await writeFixture(
    join(out, 'codes.json'),
    Buffer.from(
      `${JSON.stringify(
        {
          contributorPersentTypeCd: sortCounts(contributorTypes),
          filerTypeCd: sortCounts(filerTypes),
        },
        null,
        2,
      )}\n`,
      'utf8',
    ),
    { url: TX_TEC_ZIP, fetchedAt, contentType: 'application/json' },
  );
  print(
    `wrote ${String(TX_FIXTURE_NAMES.length)} fixtures: ${String(chosenFilers.length)} filers, ${String(choice.rows.length)} contributions, ${String(choice.unmet.length)} unmet`,
  );
}

// ---------------------------------------------------------------------------------------------
// The check-sum mode

type SumCheck = { spelling: string; filers: string[]; from: string; to: string };

function parseChecks(json: unknown): SumCheck[] {
  if (!Array.isArray(json)) {
    throw new CaptureUsageError('--checks holds an array');
  }
  return json.map((item: unknown) => {
    const check = item as Partial<SumCheck> | null;
    if (
      check === null ||
      typeof check.spelling !== 'string' ||
      !Array.isArray(check.filers) ||
      !check.filers.every((id) => typeof id === 'string') ||
      typeof check.from !== 'string' ||
      typeof check.to !== 'string' ||
      !/^\d{4}-\d{2}-\d{2}$/u.test(check.from) ||
      !/^\d{4}-\d{2}-\d{2}$/u.test(check.to)
    ) {
      throw new CaptureUsageError('a check is { spelling, filers: [id], from, to }');
    }
    return { spelling: check.spelling, filers: check.filers, from: check.from, to: check.to };
  });
}

async function checkSum(ctx: RunContext, args: CaptureArgs): Promise<void> {
  const checks = parseChecks(JSON.parse(await readFile(resolve(need(args, 'checks')), 'utf8')));
  const sums = checks.map(() => ({ cents: 0, rows: 0 }));
  const wanted = new Set(checks.flatMap((check) => check.filers));
  await readZip(await downloadZip(ctx), async (name, open) => {
    if (!TX_CONTRIBS_ENTRY.test(name)) {
      return 'skip';
    }
    let header: readonly string[] = [];
    await readRecords(
      open(),
      createHash('sha256'),
      (h) => {
        header = h;
      },
      (values) => {
        const filerAt = header.indexOf('filerIdent');
        const filerId = (values[filerAt] ?? '').trim();
        if (!wanted.has(filerId)) {
          return;
        }
        const row = contribRow(recordOf(header, values), 0);
        if (row.kind !== 'ENTITY' || row.info || row.date === null || row.cents === null) {
          return;
        }
        checks.forEach((check, i) => {
          const sum = sums[i];
          if (
            sum !== undefined &&
            row.organisation === check.spelling &&
            check.filers.includes(filerId) &&
            row.date !== null &&
            row.date >= check.from &&
            row.date <= check.to
          ) {
            sum.cents += row.cents ?? 0;
            sum.rows += 1;
          }
        });
      },
    );
    return 'consume';
  });
  sums.forEach((sum, i) => {
    print(`${String(i)} ${String(sum.cents)} ${String(sum.rows)}`);
  });
}

// ---------------------------------------------------------------------------------------------
// The check-site mode

/** The TX scope's search page: its status and final host; `no_scope_entry` with no request when the entry is absent. */
async function checkSite(ctx: RunContext): Promise<void> {
  const entry = loadFundingFiles(repoRoot()).scopes.find(
    (scope) => scope.scope === txTecEntry.state,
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

/** check-site found no TX scope entry; the tool exits 2 having made no request. */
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
    throw new CaptureUsageError('usage: tx-tec-capture.ts <fixtures|check-sum|check-site> ...');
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
  'check-sum': checkSum,
  'check-site': checkSite,
};

/** Runs one mode; 2 on a usage error, a refused capture, no TX scope entry, or the pipeline's home bucket. */
export async function runTxTecCapture(argv: readonly string[]): Promise<number> {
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
    args.mode === 'check-site' &&
    !loadFundingFiles(repoRoot()).scopes.some((scope) => scope.scope === txTecEntry.state)
  ) {
    print('no_scope_entry');
    return 2;
  }
  const env = loadEnv();
  if (env.DATA_BUCKET === HOME_BUCKET) {
    fail("tx-tec-capture never uses the pipeline's home");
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
  process.exitCode = await runTxTecCapture(process.argv.slice(2));
}
