// The `nc-sbe-cf` capture tool, run by hand on the owner's machine (after
// `pnpm --filter @citizenrun/pipeline exec playwright install chromium` if Chromium is missing):
//   pnpm --filter @citizenrun/pipeline exec tsx sources/states/nc-sbe-cf-capture.ts <mode> ...
// Modes: `policy` (the clearance, the robots.txt reading per path and the terms fields),
// `fixtures --out <dir>` (the adapter's saved samples: the two chambers' exports and one Council of
// State campaign's), `check-sum --checks <file>` (organisations' filed dollars and rows, over every
// office's export) and `check-links --committees <id,id,id>` (the filer pages' statuses).
// Test and capture code only: no command imports it. Every mode that makes a request first runs the
// adapter's clearance, and every request goes through the form session, with the project's user
// agent and every rule of the crawl policy. An export is redacted in memory and only the redacted
// cut is written; unredacted bytes never reach the disk. No agency is contacted (D-415 row 5).
import { createHash } from 'node:crypto';
import { readFileSync, realpathSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'csv-parse/sync';
import { createLogger } from '@citizenrun/shared';
import { createS3Client, ensureBucket } from '@citizenrun/shared/storage';
import { z } from 'zod';
import { defaultCliDeps } from '../../cli.ts';
import { loadEnv } from '../../env.ts';
import { createDataBucket, dataBucketConfig } from '../../lib/bucket.ts';
import { loadSources } from '../../lib/data-files.ts';
import type { PipelineFetcher } from '../../lib/fetch/fetcher.ts';
import { FormExportError, openFormSession } from '../../lib/fetch/form-export.ts';
import type { FormSession } from '../../lib/fetch/form-export.ts';
import { createRunContext } from '../../lib/runner.ts';
import type { RunContext } from '../../lib/runner.ts';
import { AmountFormatError, parseCents } from '../../money/amounts.ts';
import { cycleOfDate } from '../../money/period.ts';
import type { Chamber } from '../../money/state/types.ts';
import { writeFixture } from '../../testing/money-fixtures.ts';
import {
  NC_COLUMNS,
  NC_COMMITTEE_CACHE_KEY,
  NC_DOWNLOAD_TIMEOUT_MS,
  NC_EXPORT_MAX_BYTES,
  NC_EXPORT_URL,
  NC_EXPORT_VISIBLE_TIMEOUT_MS,
  NC_EXPORT_OFFICES,
  NC_LOOKUP_MAX_BYTES,
  NC_NOT_CONTRIBUTION,
  NC_POLICY_PATHS,
  NC_SEARCH_PAGE,
  NC_STATEWIDE_OFFICES,
  NcCommitteeCacheSchema,
  NcSourceNotCleared,
  NcSourceRefused,
  cleanAmount,
  dropSupersededOriginals,
  formStepsFor,
  ncClearance,
  ncFilerPageUrl,
  ncLookupUrl,
  ncSbeCfEntry,
  ncSbeCfProfile,
  parseCommitteeLookup,
  parseNcExport,
} from './nc-sbe-cf.ts';
import type { NcExportOffice, NcRow, NcStatewideOffice } from './nc-sbe-cf.ts';

export const SOURCE_IDS = ['nc-sbe-cf'] as const;

/** The words that mark a name as an organisation's; any other organisation name is replaced. */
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

const CUT_MAX_ROWS = 20;
const NAME_LOOKUP_TRIES = 15;
const ORG_FLOOR_CENTS = 100_000;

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

function sha256Hex(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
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

function categoryOf(type: string): string | undefined {
  return Object.hasOwn(ncSbeCfProfile.classes, type) ? ncSbeCfProfile.classes[type] : undefined;
}

function isOrganisationType(type: string): boolean {
  const category = categoryOf(type);
  return category === 'organisation' || category === 'party_caucus';
}

// ---------------------------------------------------------------------------------------------
// Raw exports, held in memory only

type Row = Record<string, string>;
type RawExport = { readonly bytes: Uint8Array; readonly header: string[]; readonly rows: Row[] };

function column(header: readonly string[], names: readonly string[]): string {
  const found = names.find((name) => header.includes(name));
  if (found === undefined) {
    throw new CaptureUsageError(`the export has no ${names[0] ?? 'column'} column`);
  }
  return found;
}

function readRaw(bytes: Uint8Array): RawExport {
  let header: string[] = [];
  const rows = parse<Row>(new TextDecoder('utf-8').decode(bytes), {
    columns: (names: string[]) => {
      header = names.map((name) => name.trim());
      return header;
    },
    bom: true,
    skip_empty_lines: true,
    relax_column_count: true,
    skip_records_with_error: true,
  });
  return { bytes, header, rows };
}

type Columns = Record<keyof typeof NC_COLUMNS, string>;

function columnsOf(header: readonly string[]): Columns {
  return {
    name: column(header, NC_COLUMNS.name),
    type: column(header, NC_COLUMNS.type),
    committeeName: column(header, NC_COLUMNS.committeeName),
    committeeId: column(header, NC_COLUMNS.committeeId),
    report: column(header, NC_COLUMNS.report),
    date: column(header, NC_COLUMNS.date),
    amount: column(header, NC_COLUMNS.amount),
  };
}

function cellOf(row: Row, name: string): string {
  return (row[name] ?? '').trim();
}

function centsOf(text: string): number {
  try {
    return parseCents(cleanAmount(text));
  } catch (error) {
    if (error instanceof AmountFormatError) {
      return 0;
    }
    throw error;
  }
}

/** One office's export of a window. A refusal ends the tool; nothing is retried (D-087). */
async function exportOffice(
  session: FormSession,
  window: { from: string; to: string },
  today: string,
  office: NcExportOffice,
): Promise<Uint8Array> {
  const { bytes } = await session.exportAfterForm({
    pageUrl: NC_SEARCH_PAGE,
    state: ncSbeCfEntry.state,
    steps: formStepsFor(window, office, today),
    exportSelector: '#btnExportResults',
    exportVisibleTimeoutMs: NC_EXPORT_VISIBLE_TIMEOUT_MS,
    downloadTimeoutMs: NC_DOWNLOAD_TIMEOUT_MS,
    maxBytes: NC_EXPORT_MAX_BYTES,
  });
  return bytes;
}

/** The two chambers' exports of a window, house first. */
async function exportWindow(
  session: FormSession,
  window: { from: string; to: string },
  today: string,
): Promise<Record<Chamber, Uint8Array>> {
  const house = await exportOffice(session, window, today, 'house');
  const senate = await exportOffice(session, window, today, 'senate');
  return { house, senate };
}

/** A Council of State office's saved sample: `export-<its label in kebab case>.csv`. */
export function statewideFixtureName(office: NcStatewideOffice): string {
  return `export-${office.text.toLowerCase().replace(/[^a-z0-9]+/gu, '-')}.csv`;
}

type LookupEntry = {
  OrgName: string;
  SBoEID: string;
  CandName: string | null;
  OrgGroupID: number | null;
};

/** The page's `Data` entry for `sboeId`, read as the adapter reads it, with the page's bytes. */
async function lookup(
  session: FormSession,
  committeeName: string,
  sboeId: string,
): Promise<{ entry: LookupEntry | null; url: string; page: Uint8Array }> {
  const url = ncLookupUrl(committeeName);
  const { html } = await session.readDocument({
    url,
    state: ncSbeCfEntry.state,
    maxBytes: NC_LOOKUP_MAX_BYTES,
  });
  const page = new TextEncoder().encode(html);
  // The adapter's parser gives the candidate and group id; the organisation name is the one asked.
  const found = parseCommitteeLookup(html, sboeId);
  return {
    entry:
      found === null
        ? null
        : {
            OrgName: committeeName,
            SBoEID: sboeId,
            CandName: found.candName,
            OrgGroupID: found.orgGroupId,
          },
    url,
    page,
  };
}

// ---------------------------------------------------------------------------------------------
// Redaction

type Redaction = { rows: Row[]; replaced: Set<string>; emptied: Set<string> };

/** The fixture value of an address, profession, employer or purpose column; null keeps it. */
function fixtureValue(name: string): string | null {
  if (/street/iu.test(name)) {
    return /2\s*$/u.test(name) ? '' : '123 Fixture St';
  }
  if (/city/iu.test(name)) return 'Testville';
  if (/\bstate\b/iu.test(name)) return 'ZZ';
  if (/zip/iu.test(name)) return '00000';
  if (/profession|employer|purpose/iu.test(name)) return 'Fixture';
  return null;
}

function redactRows(rows: readonly Row[], cols: Columns): Redaction {
  const replaced = new Set<string>();
  const emptied = new Set<string>();
  const out = rows.map((row) => {
    const next: Row = {};
    const organisation = isOrganisationType(cellOf(row, cols.type));
    for (const [name, value] of Object.entries(row)) {
      if (name === cols.name) {
        const kept = organisation && hasOrganisationWord(value);
        next[name] = kept ? value : organisation ? 'Fixture Organisation' : 'Fixture Person';
        if (!kept) replaced.add(name);
        continue;
      }
      const fixture = fixtureValue(name);
      if (fixture === null) {
        next[name] = value;
      } else if (fixture === '') {
        next[name] = '';
        emptied.add(name);
      } else {
        next[name] = fixture;
        replaced.add(name);
      }
    }
    return next;
  });
  return { rows: out, replaced, emptied };
}

function csvCell(value: string): string {
  return /[",\r\n]/u.test(value) ? `"${value.replace(/"/gu, '""')}"` : value;
}

function encodeCsv(header: readonly string[], rows: readonly Row[]): Buffer {
  const lines = [header, ...rows.map((row) => header.map((name) => row[name] ?? ''))].map((cells) =>
    cells.map(csvCell).join(','),
  );
  return Buffer.from(`${lines.join('\r\n')}\r\n`, 'utf8');
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
}

/** The original values a written file still holds, each as a whole word. */
function remaining(
  output: string,
  tokens: ReadonlySet<string>,
  values: ReadonlySet<string>,
): string[] {
  const text = output.toUpperCase();
  const words = new Set(upperTokens(text));
  const hits = [...tokens].filter((token) => words.has(token));
  for (const value of values) {
    const pattern = new RegExp(
      `(?<![A-Z0-9])${escapeRegExp(value.toUpperCase())}(?![A-Z0-9])`,
      'u',
    );
    if (pattern.test(text)) {
      hits.push(value);
    }
  }
  return hits;
}

/** An individual row's name tokens and address values, as held in memory. */
function heldValues(row: Row, cols: Columns): { tokens: string[]; values: string[] } {
  const individual = !isOrganisationType(cellOf(row, cols.type));
  const tokens = individual
    ? upperTokens(cellOf(row, cols.name)).filter((token) => token.length >= 2)
    : [];
  const values = Object.entries(row)
    .filter(
      ([name, value]) =>
        value.trim() !== '' && /street|city|zip/iu.test(name) && !/^committee/iu.test(name),
    )
    .map(([, value]) => value.trim());
  return { tokens, values };
}

/** Ends of 200 characters at most: a long note continues in entries beginning `and `. */
function noteLines(note: string): string[] {
  const lines: string[] = [];
  let line = '';
  for (const word of note.split(' ')) {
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

function redactedNote(redaction: Redaction, cols: Columns): string[] {
  const replaced = [...redaction.replaced].filter((name) => name !== cols.name).sort();
  const parts = [
    `${cols.name} replaced by Fixture Person on individual rows and by Fixture Organisation on organisation rows without an organisation word`,
    ...(replaced.length === 0 ? [] : [`${replaced.join(', ')} replaced by fixture values`]),
    ...(redaction.emptied.size === 0
      ? []
      : [`${[...redaction.emptied].sort().join(', ')} emptied`]),
  ];
  return noteLines(`redacted: ${parts.join('; ')}`);
}

/**
 * Redacts the picked rows and scans the result; a row whose own name token or address value is
 * still in the file is left out and the pick made again. A hit no row explains writes nothing.
 */
function redactWithRetry(input: {
  label: string;
  header: readonly string[];
  cols: Columns;
  pick: (skipped: ReadonlySet<Row>) => Row[];
}): { bytes: Buffer; redaction: Redaction; kept: Row[] } {
  const skipped = new Set<Row>();
  for (let attempt = 0; attempt < 200; attempt += 1) {
    const chosen = input.pick(skipped);
    const held = chosen.map((row) => ({ row, ...heldValues(row, input.cols) }));
    const tokens = new Set(held.flatMap((h) => h.tokens));
    const values = new Set(held.flatMap((h) => h.values));
    const redaction = redactRows(chosen, input.cols);
    const bytes = encodeCsv(input.header, redaction.rows);
    const hits = new Set(remaining(bytes.toString('utf8'), tokens, values));
    if (hits.size === 0) {
      return { bytes, redaction, kept: chosen };
    }
    const offenders = held.filter((h) => [...h.tokens, ...h.values].some((v) => hits.has(v)));
    if (offenders.length === 0) {
      break;
    }
    for (const offender of offenders) skipped.add(offender.row);
  }
  throw new CaptureUsageError(`${input.label}: an original value remains; nothing written`);
}

// ---------------------------------------------------------------------------------------------
// The fixtures mode

type Picked = { readonly chamber: Chamber; readonly committee: string };

function committeesOf(rows: readonly Row[], cols: Columns): string[] {
  return [...new Set(rows.map((row) => cellOf(row, cols.committeeId)))]
    .filter((id) => id !== '')
    .sort(byteOrder);
}

function rowsOf(rows: readonly Row[], cols: Columns, committee: string): Row[] {
  return rows.filter((row) => cellOf(row, cols.committeeId) === committee);
}

/** A committee with an original report and its amendment of the same period. */
function amendedCommittee(
  rows: readonly Row[],
  cols: Columns,
  not: ReadonlySet<string>,
): string | null {
  for (const id of committeesOf(rows, cols)) {
    if (not.has(id)) continue;
    const reports = new Set(rowsOf(rows, cols, id).map((row) => cellOf(row, cols.report)));
    if (
      [...reports].some(
        (name) =>
          name.endsWith(' (Amendment)') && reports.has(name.slice(0, -' (Amendment)'.length)),
      )
    ) {
      return id;
    }
  }
  return null;
}

/** A committee with one organisation spelling of $1,000 or more in the window, and that spelling. */
function orgCommittee(
  rows: readonly Row[],
  cols: Columns,
  not: ReadonlySet<string>,
): { id: string; spelling: string } | null {
  for (const id of committeesOf(rows, cols)) {
    if (not.has(id)) continue;
    const sums = new Map<string, number>();
    for (const row of rowsOf(rows, cols, id)) {
      if (
        isOrganisationType(cellOf(row, cols.type)) &&
        hasOrganisationWord(cellOf(row, cols.name))
      ) {
        const spelling = cellOf(row, cols.name);
        sums.set(spelling, (sums.get(spelling) ?? 0) + centsOf(cellOf(row, cols.amount)));
      }
    }
    const best = [...sums.entries()].find(([, cents]) => cents >= ORG_FLOOR_CENTS);
    if (best !== undefined) {
      return { id, spelling: best[0] };
    }
  }
  return null;
}

/** The rows kept of one export, by priority, at most CUT_MAX_ROWS. */
function cutRows(
  rows: readonly Row[],
  cols: Columns,
  chosen: readonly string[],
  spelling: string | null,
  skipped: ReadonlySet<Row>,
): Row[] {
  const pool = rows.filter(
    (row) => chosen.includes(cellOf(row, cols.committeeId)) && !skipped.has(row),
  );
  const out: Row[] = [];
  const take = (test: (row: Row) => boolean, max: number): void => {
    let taken = 0;
    for (const row of pool) {
      if (out.length >= CUT_MAX_ROWS || taken >= max) return;
      if (!out.includes(row) && test(row)) {
        out.push(row);
        taken += 1;
      }
    }
  };
  const type = (row: Row): string => cellOf(row, cols.type);
  // Both versions of an amended report period.
  const amendedReports = new Set(
    pool.map((row) => cellOf(row, cols.report)).filter((name) => name.endsWith(' (Amendment)')),
  );
  take((row) => {
    const name = cellOf(row, cols.report);
    return amendedReports.has(name) || amendedReports.has(`${name} (Amendment)`);
  }, 4);
  if (spelling !== null) take((row) => cellOf(row, cols.name) === spelling, 6);
  take(
    (row) =>
      categoryOf(type(row)) === 'party_caucus' && hasOrganisationWord(cellOf(row, cols.name)),
    1,
  );
  take(
    (row) =>
      categoryOf(type(row)) === 'organisation' && hasOrganisationWord(cellOf(row, cols.name)),
    2,
  );
  take((row) => NC_NOT_CONTRIBUTION.includes(type(row)), 3);
  take((row) => type(row) === 'General' || type(row) === 'Contrib to Reimburse', 1);
  take((row) => categoryOf(type(row)) === 'individual', 4);
  return out;
}

async function captureFixtures(
  ctx: RunContext,
  session: FormSession,
  args: CaptureArgs,
): Promise<void> {
  const out = resolve(need(args, 'out'));
  await mkdir(out, { recursive: true });
  // The last complete two-year period: the even year before the current period.
  const cycle = cycleOfDate(ctx.today) - 2;
  const window = { from: `${String(cycle - 1)}-01-01`, to: `${String(cycle)}-12-31` };
  const bytes = await exportWindow(session, window, ctx.today);
  const raw: Record<Chamber, RawExport> = {
    house: readRaw(bytes.house),
    senate: readRaw(bytes.senate),
  };
  const header = raw.house.header;
  if (raw.senate.header.join('\u0000') !== header.join('\u0000')) {
    throw new CaptureUsageError('the two exports have different headers');
  }
  const cols = columnsOf(header);

  const types: Record<string, number> = {};
  for (const row of [...raw.house.rows, ...raw.senate.rows]) {
    const type = cellOf(row, cols.type);
    types[type] = (types[type] ?? 0) + 1;
  }

  // The committees: one amended, one with a large organisation spelling, one whose name lacks its
  // candidate's family name (house), and one senate committee with a party or committee row.
  const chosen = new Set<string>();
  const amended = amendedCommittee(raw.house.rows, cols, chosen);
  if (amended === null)
    throw new CaptureUsageError('fixtures: no house committee has an amended report');
  chosen.add(amended);
  const org = orgCommittee(raw.house.rows, cols, chosen);
  if (org === null)
    throw new CaptureUsageError('fixtures: no house committee has a $1,000 organisation spelling');
  chosen.add(org.id);
  const lookups = new Map<string, { entry: LookupEntry; url: string; page: Uint8Array }>();
  const nameOf = (rows: readonly Row[], id: string): string =>
    cellOf(rowsOf(rows, cols, id)[0] ?? {}, cols.committeeName);
  let tries = 0;
  let unnamed: string | null = null;
  for (const id of committeesOf(raw.house.rows, cols)) {
    if (chosen.has(id) || tries >= NAME_LOOKUP_TRIES) continue;
    tries += 1;
    const name = nameOf(raw.house.rows, id);
    const found = await lookup(session, name, id);
    const family = upperTokens(found.entry?.CandName ?? '').at(-1);
    if (found.entry !== null && family !== undefined && !upperTokens(name).includes(family)) {
      lookups.set(id, { entry: found.entry, url: found.url, page: found.page });
      unnamed = id;
      break;
    }
  }
  if (unnamed === null)
    throw new CaptureUsageError('fixtures: no house committee name lacks its candidate');
  chosen.add(unnamed);
  const senate = committeesOf(raw.senate.rows, cols).find((id) =>
    rowsOf(raw.senate.rows, cols, id).some((row) => isOrganisationType(cellOf(row, cols.type))),
  );
  if (senate === undefined)
    throw new CaptureUsageError('fixtures: no senate committee has a committee row');
  const picks: Picked[] = [
    { chamber: 'house', committee: amended },
    { chamber: 'house', committee: org.id },
    { chamber: 'house', committee: unnamed },
    { chamber: 'senate', committee: senate },
  ];
  for (const pick of picks) {
    if (lookups.has(pick.committee)) continue;
    const name = nameOf(raw[pick.chamber].rows, pick.committee);
    const found = await lookup(session, name, pick.committee);
    if (found.entry !== null) {
      lookups.set(pick.committee, { entry: found.entry, url: found.url, page: found.page });
    }
  }

  // One Council of State campaign: the first office, in export order, whose export holds a
  // committee with an organisation or party row.
  let statewide: { office: NcStatewideOffice; raw: RawExport; committee: string } | null = null;
  for (const office of NC_STATEWIDE_OFFICES) {
    const exported = readRaw(await exportOffice(session, window, ctx.today, office));
    if (exported.rows.length === 0) continue;
    if (exported.header.join('\u0000') !== header.join('\u0000')) {
      throw new CaptureUsageError(`the ${office.text} export has another header`);
    }
    const committee = committeesOf(exported.rows, cols).find((id) =>
      rowsOf(exported.rows, cols, id).some((row) => isOrganisationType(cellOf(row, cols.type))),
    );
    if (committee !== undefined) {
      statewide = { office, raw: exported, committee };
      break;
    }
  }
  if (statewide === null)
    throw new CaptureUsageError('fixtures: no Council of State committee has a committee row');
  {
    const found = await lookup(
      session,
      nameOf(statewide.raw.rows, statewide.committee),
      statewide.committee,
    );
    if (found.entry !== null) {
      lookups.set(statewide.committee, { entry: found.entry, url: found.url, page: found.page });
    }
  }

  const fetchedAt = ctx.now.toISOString();
  const written: Row[] = [];
  for (const chamber of ['house', 'senate'] as const) {
    const ids = picks.filter((pick) => pick.chamber === chamber).map((pick) => pick.committee);
    const {
      bytes: cut,
      redaction,
      kept,
    } = redactWithRetry({
      label: `export-${chamber}.csv`,
      header,
      cols,
      pick: (skipped) =>
        cutRows(raw[chamber].rows, cols, ids, chamber === 'house' ? org.spelling : null, skipped),
    });
    written.push(...kept);
    await writeFixture(join(out, `export-${chamber}.csv`), cut, {
      url: NC_EXPORT_URL,
      fetchedAt,
      contentType: 'text/csv',
      originalSha256: sha256Hex(raw[chamber].bytes),
      transformations: [
        ...noteLines(
          `cut to ${String(kept.length)} rows of the committees ${ids.join(', ')} from the ${window.from} to ${window.to} export of ${chamber === 'house' ? 'N.C. House' : 'N.C. Senate'} candidate committees`,
        ),
        ...redactedNote(redaction, cols),
      ],
    });
  }
  {
    const name = statewideFixtureName(statewide.office);
    const source = statewide;
    const {
      bytes: cut,
      redaction,
      kept,
    } = redactWithRetry({
      label: name,
      header,
      cols,
      pick: (skipped) => cutRows(source.raw.rows, cols, [source.committee], null, skipped),
    });
    await writeFixture(join(out, name), cut, {
      url: NC_EXPORT_URL,
      fetchedAt,
      contentType: 'text/csv',
      originalSha256: sha256Hex(source.raw.bytes),
      transformations: [
        ...noteLines(
          `cut to ${String(kept.length)} rows of the committee ${source.committee} from the ${window.from} to ${window.to} export of ${source.office.text} candidate committees`,
        ),
        ...redactedNote(redaction, cols),
      ],
    });
  }
  // The cut must show what the adapter tests need.
  const writtenTypes = written.map((row) => cellOf(row, cols.type));
  const individuals = writtenTypes.filter((type) => categoryOf(type) === 'individual').length;
  if (
    !writtenTypes.some((type) => categoryOf(type) === 'party_caucus') ||
    !writtenTypes.some((type) => categoryOf(type) === 'organisation') ||
    !writtenTypes.some((type) => NC_NOT_CONTRIBUTION.includes(type)) ||
    individuals < 4
  ) {
    print(
      'warning: the cut lacks a party row, an organisation row, a loan or four individual rows',
    );
  }

  for (const [id, found] of lookups) {
    await writeFixture(
      join(out, `lookup-${id}.json`),
      Buffer.from(`${JSON.stringify(found.entry, null, 2)}\n`, 'utf8'),
      {
        url: found.url,
        fetchedAt,
        contentType: 'application/json',
        originalSha256: sha256Hex(found.page),
        transformations: [
          `cut to the Data entry whose SBoEID is ${id}: OrgName, SBoEID, CandName and OrgGroupID`,
        ],
      },
    );
  }
  const json = (value: unknown): Buffer =>
    Buffer.from(`${JSON.stringify(value, null, 2)}\n`, 'utf8');
  const sortedTypes = Object.fromEntries(Object.entries(types).sort(([a], [b]) => byteOrder(a, b)));
  await writeFixture(join(out, 'types.json'), json(sortedTypes), {
    url: NC_EXPORT_URL,
    fetchedAt,
    contentType: 'application/json',
  });
  await writeFixture(join(out, 'header.json'), json({ columns: header }), {
    url: NC_EXPORT_URL,
    fetchedAt,
    contentType: 'application/json',
  });
  print(`written ${String(5 + lookups.size)} fixtures to ${out}`);
}

// ---------------------------------------------------------------------------------------------
// The check modes

const ChecksSchema = z
  .array(
    z.strictObject({
      spelling: z.string().min(1).max(300),
      committees: z
        .array(z.string().regex(/^[A-Za-z0-9._:-]{1,64}$/u))
        .min(1)
        .max(50),
      from: z.iso.date(),
      to: z.iso.date(),
    }),
  )
  .min(1)
  .max(100);

/** Per check: the cents and rows of organisation and party rows filed under the spelling exactly. */
async function checkSum(ctx: RunContext, session: FormSession, args: CaptureArgs): Promise<void> {
  const checks = ChecksSchema.parse(
    JSON.parse(readFileSync(resolve(need(args, 'checks')), 'utf8')),
  );
  const byWindow = new Map<string, NcRow[]>();
  for (const check of checks) {
    const key = `${check.from}|${check.to}`;
    if (byWindow.has(key)) continue;
    const rows: NcRow[] = [];
    for (const office of NC_EXPORT_OFFICES) {
      const bytes = await exportOffice(session, check, ctx.today, office);
      rows.push(...dropSupersededOriginals(parseNcExport(bytes).rows).kept);
    }
    byWindow.set(key, rows);
  }
  checks.forEach((check, index) => {
    const committees = new Set(check.committees);
    const rows = (byWindow.get(`${check.from}|${check.to}`) ?? []).filter(
      (row) =>
        committees.has(row.filerId) &&
        row.organisationName === check.spelling &&
        row.date >= check.from &&
        row.date <= check.to,
    );
    const cents = rows.reduce((sum, row) => sum + row.amountCents, 0);
    print(`${String(index)} ${String(cents)} ${String(rows.length)}`);
  });
}

/** Each committee's filer page status, by the group id the committee cache holds. */
async function checkLinks(ctx: RunContext, session: FormSession, args: CaptureArgs): Promise<void> {
  const ids = need(args, 'committees')
    .split(',')
    .map((id) => id.trim())
    .filter((id) => id !== '');
  const cache = (await ctx.bucket.getJson(NC_COMMITTEE_CACHE_KEY, NcCommitteeCacheSchema)) ?? {};
  for (const id of ids) {
    const group = cache[id]?.org_group_id ?? null;
    if (group === null) {
      print(`${id} no_group_id`);
      continue;
    }
    try {
      const { status } = await session.readDocument({
        url: ncFilerPageUrl(id, group),
        state: ncSbeCfEntry.state,
        maxBytes: NC_LOOKUP_MAX_BYTES,
      });
      print(`${id} ${String(status)}`);
    } catch (error) {
      if (error instanceof FormExportError && error.reason === 'http_status') {
        print(`${id} ${error.status === null ? 'error' : String(error.status)}`);
        continue;
      }
      throw error;
    }
  }
}

/** The clearance's readings: the terms fields and robots.txt's answer per path. */
async function policy(ctx: RunContext, fetcher: PipelineFetcher): Promise<void> {
  const entry = await ncClearance(ctx, () => loadSources());
  print(`terms_url ${entry.terms_url ?? 'null'}`);
  print(`terms_read_on ${entry.terms_read_on ?? 'null'}`);
  print(`robots_checked_on ${entry.robots_checked_on ?? 'null'}`);
  for (const path of NC_POLICY_PATHS) {
    const { verdict, decision } = await fetcher.robotsFor(`https://cf.ncsbe.gov${path}`);
    print(`${path} ${verdict.kind === 'unavailable' ? 'unavailable' : decision}`);
  }
}

// ---------------------------------------------------------------------------------------------
// The command line

export type CaptureArgs = { mode: string; flags: ReadonlyMap<string, string> };

/** `<mode> --name value ...`; every flag takes a value. */
export function parseCaptureArgs(argv: readonly string[]): CaptureArgs {
  const [mode, ...rest] = argv;
  if (mode === undefined) {
    throw new CaptureUsageError(
      'usage: nc-sbe-cf-capture.ts <policy|fixtures|check-sum|check-links> ...',
    );
  }
  const flags = new Map<string, string>();
  for (let i = 0; i < rest.length; i += 2) {
    const name = rest[i] ?? '';
    const value = rest[i + 1];
    if (!name.startsWith('--') || value === undefined) {
      throw new CaptureUsageError(`a flag needs a value: ${name}`);
    }
    flags.set(name.slice(2), value);
  }
  return { mode, flags };
}

function need(args: CaptureArgs, name: string): string {
  const value = args.flags.get(name);
  if (value === undefined || value === '') {
    throw new CaptureUsageError(`missing --${name}`);
  }
  return value;
}

const SESSION_MODES: Readonly<
  Record<string, (ctx: RunContext, session: FormSession, args: CaptureArgs) => Promise<void>>
> = {
  fixtures: captureFixtures,
  'check-sum': checkSum,
  'check-links': checkLinks,
};

/** Runs one mode; 2 on a usage error, a refusal or a capture it will not write. */
export async function runNcSbeCfCapture(argv: readonly string[]): Promise<number> {
  let args: CaptureArgs;
  try {
    args = parseCaptureArgs(argv);
  } catch (error) {
    fail(error instanceof Error ? error.message : 'bad arguments');
    return 2;
  }
  const mode = SESSION_MODES[args.mode];
  if (mode === undefined && args.mode !== 'policy') {
    fail(`unknown mode: ${args.mode}`);
    return 2;
  }
  const env = loadEnv();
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
    if (mode === undefined) {
      await policy(ctx, fetcher);
      return 0;
    }
    // The clearance runs before the session opens; a refusal makes no request.
    await ncClearance(ctx, () => loadSources());
    const session = await openFormSession(fetcher, log);
    try {
      await mode(ctx, session, args);
    } finally {
      await session.close();
    }
  } catch (error) {
    if (error instanceof NcSourceNotCleared || error instanceof NcSourceRefused) {
      fail(`refused ${error.reason}`);
      return 2;
    }
    if (error instanceof FormExportError) {
      fail(`refused ${error.reason}`);
      return 2;
    }
    if (error instanceof CaptureUsageError) {
      fail(error.message);
      return 2;
    }
    throw error;
  } finally {
    await fetcher.close();
  }
  return 0;
}

const entryPoint = process.argv[1];
if (entryPoint !== undefined && realpathSync(entryPoint) === fileURLToPath(import.meta.url)) {
  process.exitCode = await runNcSbeCfCapture(process.argv.slice(2));
}
