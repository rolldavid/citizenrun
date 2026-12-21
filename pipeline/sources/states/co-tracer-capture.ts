// The `co-tracer` capture tool, run by hand on the owner's machine:
//   pnpm --filter @citizenrun/pipeline exec tsx sources/states/co-tracer-capture.ts <mode> ...
// Modes: `fixtures --saves <folder> --out <dir>` (the adapter's saved samples and the files'
// codes), `check-sum --saves <folder>` (the period's counts by reason and class) and `check-links`
// (the adapter links no report page; it prints what it would check and makes no request). The
// Secretary of State's terms forbid automated collection (D-989), so the tool never requests the
// host: it reads the yearly contribution files and the candidate registration exports the owner
// saved in `<folder>` (`<year>_ContributionData.csv.zip`, `tracer-candidate-list-<year>.csv`).
// Test and capture code only: no command imports it. The saves are read in memory; rows are
// redacted in memory and only the redacted copy is written. Nothing is written to the bucket.
import { createHash } from 'node:crypto';
import { realpathSync } from 'node:fs';
import { mkdir, readFile, readdir, rm, stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { combineCoTracerParts } from '../../filings/adapters/co-tracer-candidates/adapter.ts';
import { loadFundingFiles } from '../../lib/data-files.ts';
import { repoRoot } from '../../lib/paths.ts';
import { AmountFormatError, parseCents } from '../../money/amounts.ts';
import { writeFixture } from '../../testing/money-fixtures.ts';
import {
  CO_TRACER_BULK_BASE,
  coTracerFileName,
  coTracerFileUrl,
  parseCoTracerFileName,
} from '../co-tracer-bulk.ts';
import {
  CO_CANDIDATE_COMMITTEE,
  CO_CONTRIBUTION_COLUMNS,
  CO_KEPT_TYPES,
  CO_LINKED_TYPES,
  CO_STATEWIDE,
  CoAmendments,
  amendmentOf,
  applyCoAmendments,
  cleanAmount,
  coFilersOf,
  coTracerEntry,
  columnsOf,
  contributionTypeOf,
  contributorClassOf,
  parseCoContribution,
  parseCoDate,
  parseCoRegistrations,
  readEditionRecords,
} from './co-tracer.ts';
import type { CoPending, CommitteeNames, Columns } from './co-tracer.ts';

/** The page TRACER's candidate search exports from; the registrations cite it. */
export const CO_REGISTRATIONS_URL = 'https://tracer.sos.colorado.gov/PublicSite/Search.aspx';
const REGISTRATION_FILE = /^tracer-candidate-list-(20\d{2})\.csv$/u;
const ROWS_MAX = 20;
/** The candidate committees per chamber whose rows the fixture choice looks at. */
const POOL_PER_CHAMBER = 12;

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
  'GROUP',
  'FOUNDATION',
  'CLUB',
  'LEAGUE',
  'SOCIETY',
  'BANK',
  'CAMPAIGN',
  'FEDERATION',
  'FIREFIGHTERS',
  'ASSOCIATES',
  'REALTORS',
  'COALITION',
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
  'EXAMPLE',
  'TEST',
  '123',
  '00000',
]);

/** The contribution columns kept as filed on every row: ids, codes, dates, amounts and the committee. */
const KEPT: ReadonlySet<string> = new Set([
  'CO_ID',
  'ContributionAmount',
  'ContributionDate',
  'FiledDate',
  'ContributionType',
  'ReceiptType',
  'Electioneering',
  'CommitteeType',
  'CommitteeName',
  'CandidateName',
  'Amended',
  'Amendment',
  'Jurisdiction',
]);
/** The contribution columns whose value is replaced by a fixture identifier. */
const IDENTIFIERS: ReadonlySet<string> = new Set(['RecordID', 'AmendedRecordID']);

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

export function hasOrganisationWord(name: string): boolean {
  return upperTokens(name).some((token) => ORGANISATION_WORDS.has(token));
}

/** The last complete two-year period before the one holding `today`. */
export function lastCompletePeriod(today: string): { from: string; to: string; cycle: number } {
  const year = Number.parseInt(today.slice(0, 4), 10);
  const end = (year % 2 === 0 ? year : year + 1) - 2;
  return { from: `${String(end - 1)}-01-01`, to: `${String(end)}-12-31`, cycle: end };
}

function centsOf(text: string): number | null {
  try {
    return parseCents(cleanAmount(text));
  } catch (error) {
    if (error instanceof AmountFormatError) return null;
    throw error;
  }
}

function count(counts: Record<string, number>, key: string, by = 1): void {
  counts[key] = (counts[key] ?? 0) + by;
}

function sorted(counts: Record<string, number>): Record<string, number> {
  return Object.fromEntries(Object.entries(counts).sort(([a], [b]) => byteOrder(a, b)));
}

function sha256(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

async function savedAt(path: string): Promise<string> {
  return (await stat(path)).mtime.toISOString();
}

// ---------------------------------------------------------------------------------------------
// The saves

type SavedFile = {
  readonly year: number;
  readonly name: string;
  readonly path: string;
  readonly bytes: Uint8Array;
  readonly savedAt: string;
};

/** The yearly contribution files of the folder from `fromYear` on, ascending. */
async function contributionSaves(folder: string, fromYear: number): Promise<SavedFile[]> {
  const out: SavedFile[] = [];
  for (const name of (await readdir(folder)).sort()) {
    const parsed = parseCoTracerFileName(name);
    if (parsed?.kind !== 'Contribution' || parsed.year < fromYear) continue;
    const path = join(folder, name);
    out.push({
      year: parsed.year,
      name,
      path,
      bytes: new Uint8Array(await readFile(path)),
      savedAt: await savedAt(path),
    });
  }
  return out;
}

/** The candidate registration exports of the folder, ascending by year. */
async function registrationSaves(folder: string): Promise<SavedFile[]> {
  const out: SavedFile[] = [];
  for (const name of (await readdir(folder)).sort()) {
    const match = REGISTRATION_FILE.exec(name);
    if (match?.[1] === undefined) continue;
    const path = join(folder, name);
    out.push({
      year: Number(match[1]),
      name,
      path,
      bytes: new Uint8Array(await readFile(path)),
      savedAt: await savedAt(path),
    });
  }
  return out;
}

function combinedRegistrations(saves: readonly SavedFile[]): Uint8Array {
  return combineCoTracerParts(
    saves.map((save) => ({
      url: `${CO_REGISTRATIONS_URL}#${String(save.year)}`,
      label: String(save.year),
      fetchedAt: save.savedAt,
      body: save.bytes,
    })),
  );
}

/** One row of a saved file: its year, its cells and the facts the choice reads. */
type Row = {
  readonly year: number;
  readonly values: readonly string[];
  readonly filerId: string;
  readonly date: string | null;
  readonly type: string;
  readonly contributorClass: string;
  readonly amended: boolean;
  readonly amendment: boolean;
  readonly recordId: string;
  readonly amendedRecordId: string;
  readonly name: string;
  readonly cents: number | null;
};

type Pass = {
  header: readonly string[];
  committees: CommitteeNames;
  codes: Record<string, Record<string, number>>;
  rowsByFiler: Map<string, Row[]>;
  malformed: number;
};

/**
 * One pass over the saves: the candidate committees' names, every file's codes and, for the
 * filers in `keep`, their rows (every column, in memory only).
 */
async function readSaves(saves: readonly SavedFile[], keep: ReadonlySet<string>): Promise<Pass> {
  const pass: Pass = {
    header: [],
    committees: new Map(),
    codes: { contributorTypes: {}, contributionTypes: {}, committeeTypes: {}, amended: {} },
    rowsByFiler: new Map(),
    malformed: 0,
  };
  for (const save of saves) {
    let header: readonly string[] | null = null;
    let cols: Columns | null = null;
    const counts = { malformed: 0 };
    await readEditionRecords(save, counts, (record) => {
      if (header === null || cols === null) {
        header = record;
        cols = columnsOf(record, [
          ...CO_CONTRIBUTION_COLUMNS,
          'Amendment',
          'RecordID',
          'AmendedRecordID',
        ]);
        if (cols.missing !== null) {
          throw new CaptureUsageError(`${save.name}: the header lacks ${cols.missing}`);
        }
        pass.header = record;
        return;
      }
      const at = cols.at;
      const value = (column: string): string => (record[at(column)] ?? '').trim();
      const contributorClass = contributorClassOf(value('ContributorType'));
      const type = contributionTypeOf(value('ContributionType'));
      count(pass.codes.contributorTypes ?? {}, contributorClass);
      count(pass.codes.contributionTypes ?? {}, type);
      count(pass.codes.committeeTypes ?? {}, value('CommitteeType'));
      count(pass.codes.amended ?? {}, `${value('Amended')}|${value('Amendment')}`);
      const filerId = value('CO_ID');
      if (
        value('CommitteeType') === CO_CANDIDATE_COMMITTEE &&
        value('Jurisdiction').toUpperCase() === CO_STATEWIDE
      ) {
        const name = value('CandidateName').replace(/\s+/gu, ' ');
        if (name !== '') {
          const names = pass.committees.get(filerId) ?? new Map<string, number>();
          names.set(name, (names.get(name) ?? 0) + 1);
          pass.committees.set(filerId, names);
        }
      }
      if (!keep.has(filerId)) return;
      const rows = pass.rowsByFiler.get(filerId) ?? [];
      rows.push({
        year: save.year,
        values: record,
        filerId,
        date: parseCoDate(value('ContributionDate')),
        type,
        contributorClass,
        amended: value('Amended').toUpperCase() === 'Y',
        amendment: value('Amendment').toUpperCase() === 'Y',
        recordId: value('RecordID'),
        amendedRecordId: value('AmendedRecordID'),
        name: value('LastName').replace(/\s+/gu, ' '),
        cents: centsOf(value('ContributionAmount')),
      });
      pass.rowsByFiler.set(filerId, rows);
    });
    pass.malformed += counts.malformed;
  }
  return pass;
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
  readonly rows: Row[];
  readonly unmet: string[];
};

/**
 * The fixture's two filers (a House and a Senate committee) and at most 20 of their rows: one
 * organisation under two spellings when the pool holds one, organisations' and a party's rows,
 * three individuals' rows of each filer, the candidate's own money, a row marked amended and its
 * amendment, a row that is not itemised, a returned contribution and a row dated before the period.
 */
export function chooseRows(
  rowsByFiler: ReadonlyMap<string, Row[]>,
  chambers: ReadonlyMap<string, string>,
  period: { from: string; to: string },
  classes: Readonly<Record<string, string>>,
): Choice {
  const inPeriod = (row: Row): boolean =>
    row.date !== null && row.date >= period.from && row.date <= period.to;
  const usable = (row: Row): boolean =>
    inPeriod(row) && !row.amended && CO_KEPT_TYPES.includes(row.type);
  const orgRow = (row: Row): boolean =>
    usable(row) &&
    (classes[row.contributorClass] === 'organisation' ||
      classes[row.contributorClass] === 'party_caucus') &&
    hasOrganisationWord(row.name);
  const house = [...rowsByFiler.keys()].filter((id) => chambers.get(id) === 'house').sort();
  const senate = [...rowsByFiler.keys()].filter((id) => chambers.get(id) === 'senate').sort();
  let pair: { a: string; b: string; spellings: [Row, Row] | null } | null = null;
  for (const a of house) {
    for (const b of senate) {
      const families = new Map<string, Row>();
      for (const row of (rowsByFiler.get(a) ?? []).filter(orgRow)) {
        families.set(spellingFamily(row.name), row);
      }
      const other = (rowsByFiler.get(b) ?? []).filter(orgRow).find((row) => {
        const first = families.get(spellingFamily(row.name));
        return first !== undefined && spellingKey(first.name) !== spellingKey(row.name);
      });
      const first = other === undefined ? undefined : families.get(spellingFamily(other.name));
      if (other !== undefined && first !== undefined) {
        pair = { a, b, spellings: [first, other] };
        break;
      }
      pair ??= { a, b, spellings: null };
    }
    if (pair?.spellings != null) break;
  }
  if (pair === null) {
    throw new CaptureUsageError('no House and Senate committee with rows in the period');
  }
  const picked: Row[] = [];
  const unmet: string[] = [];
  const add = (row: Row | undefined, need: string): void => {
    if (row === undefined) unmet.push(need);
    else if (!picked.includes(row)) picked.push(row);
  };
  if (pair.spellings === null) unmet.push('one organisation under two spellings');
  else {
    for (const row of pair.spellings) add(row, 'spelling');
  }
  const both = [...(rowsByFiler.get(pair.a) ?? []), ...(rowsByFiler.get(pair.b) ?? [])];
  for (const filerId of [pair.a, pair.b]) {
    const rows = rowsByFiler.get(filerId) ?? [];
    add(
      rows.find(
        (row) =>
          orgRow(row) && classes[row.contributorClass] === 'organisation' && !picked.includes(row),
      ),
      `an organisation's row of ${filerId}`,
    );
    rows
      .filter((row) => usable(row) && row.contributorClass === 'Individual')
      .slice(0, 3)
      .forEach((row) => {
        add(row, 'individual');
      });
  }
  add(
    both.find((row) => orgRow(row) && classes[row.contributorClass] === 'party_caucus'),
    "a party's row",
  );
  add(
    both.find((row) => usable(row) && classes[row.contributorClass] === 'self'),
    "the candidate's own money",
  );
  // A row marked amended with the amendment that replaces it, and one whose amendment is a
  // refund linked to it.
  const linkedTo = (row: Row): Row[] =>
    both.filter((other) => other.amendment && other.amendedRecordId === row.recordId);
  const reversal = (row: Row): Row | undefined =>
    linkedTo(row).find(
      (other) =>
        !CO_LINKED_TYPES.includes(other.type) && row.cents !== null && other.cents === -row.cents,
    );
  const asAmended = (row: Row): Row | undefined =>
    linkedTo(row).find(
      (other) => !CO_LINKED_TYPES.includes(other.type) && other.cents !== null && other.cents > 0,
    );
  const amendable = (row: Row): boolean =>
    row.amended && inPeriod(row) && CO_KEPT_TYPES.includes(row.type);
  const reversed = both.find(
    (row) => amendable(row) && reversal(row) !== undefined && asAmended(row) !== undefined,
  );
  add(reversed, 'a row marked amended and reversed');
  add(reversed === undefined ? undefined : reversal(reversed), 'its reversal');
  add(reversed === undefined ? undefined : asAmended(reversed), 'the row as amended');
  const refunded = both.find(
    (row) =>
      amendable(row) &&
      linkedTo(row).length > 0 &&
      linkedTo(row).every((other) => CO_LINKED_TYPES.includes(other.type)),
  );
  add(refunded, 'a row marked amended by a linked refund');
  add(refunded === undefined ? undefined : linkedTo(refunded)[0], 'its linked refund');
  add(
    both.find((row) => inPeriod(row) && !row.amended && row.type === 'Monetary (Non-Itemized)'),
    'a row that is not itemised',
  );
  add(
    both.find(
      (row) =>
        inPeriod(row) && !row.amended && !row.amendment && row.type === 'Returned Contributions',
    ),
    'a returned contribution',
  );
  add(
    both.find(
      (row) =>
        row.date !== null &&
        row.date < period.from &&
        !row.amended &&
        CO_KEPT_TYPES.includes(row.type),
    ),
    'a row dated before the period',
  );
  return { filers: [pair.a, pair.b], rows: picked.slice(0, ROWS_MAX), unmet };
}

type Redaction = { readonly replaced: Set<string>; readonly emptied: Set<string> };

/** The fixture value of a column not kept as filed; '' empties it. */
function fixtureValue(column: string): string {
  switch (column) {
    case 'LastName':
      return 'Person';
    case 'FirstName':
    case 'Employer':
    case 'Occupation':
      return 'Fixture';
    case 'Address1':
      return '123 Fixture St';
    case 'City':
      return 'Testville';
    case 'State':
      return 'ZZ';
    case 'Zip':
      return '00000';
    default:
      return '';
  }
}

/** The organisation's name is kept as filed on an organisation's or party's row that names one. */
function keepsName(row: Row, classes: Readonly<Record<string, string>>): boolean {
  const category = classes[row.contributorClass];
  return (
    (category === 'organisation' || category === 'party_caucus') && hasOrganisationWord(row.name)
  );
}

function redactRow(
  header: readonly string[],
  row: Row,
  classes: Readonly<Record<string, string>>,
  ids: Map<string, string>,
  redaction: Redaction,
): string[] {
  return header.map((column, i) => {
    const original = (row.values[i] ?? '').trim();
    if (IDENTIFIERS.has(column)) {
      if (original === '' || original === '0') return original;
      let id = ids.get(original);
      if (id === undefined) {
        id = `FIXTURE-${String(ids.size + 1)}`;
        ids.set(original, id);
      }
      return id;
    }
    if (column === 'ContributorType') {
      const member = /^(.*\(Member of LLC):.*\)$/u.exec(original);
      if (member?.[1] !== undefined) {
        redaction.replaced.add(column);
        return `${member[1]}: Fixture Organisation)`;
      }
      return original;
    }
    if (KEPT.has(column) || original === '') return row.values[i] ?? '';
    if (column === 'LastName' && keepsName(row, classes)) return row.values[i] ?? '';
    const fixture = fixtureValue(column);
    (fixture === '' ? redaction.emptied : redaction.replaced).add(column);
    return fixture;
  });
}

/** Every token of three or more letters or digits of a cell the fixture does not keep. */
function originalTokens(
  header: readonly string[],
  rows: readonly Row[],
  isPublic: (row: Row, column: string) => boolean,
): Set<string> {
  const tokens = new Set<string>();
  for (const row of rows) {
    header.forEach((column, c) => {
      if (isPublic(row, column)) return;
      for (const token of upperTokens(row.values[c] ?? '')) {
        if (token.length >= 3 && !FIXTURE_WORDS.has(token)) tokens.add(token);
      }
    });
  }
  return tokens;
}

/** How many original tokens the written cells outside the public columns still hold. */
function remaining(
  header: readonly string[],
  written: readonly (readonly string[])[],
  rows: readonly Row[],
  isPublic: (row: Row, column: string) => boolean,
  originals: ReadonlySet<string>,
): number {
  const words = new Set<string>();
  written.forEach((cells, r) => {
    const row = rows[r];
    cells.forEach((value, c) => {
      if (row !== undefined && isPublic(row, header[c] ?? '')) return;
      upperTokens(value).forEach((token) => words.add(token));
    });
  });
  return [...originals].filter((token) => words.has(token)).length;
}

function redactedLines(redaction: Redaction): string[] {
  const lines: string[] = [];
  const wrap = (head: string, columns: readonly string[]): void => {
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
    if (!line.endsWith(': ')) lines.push(line);
  };
  wrap('redacted: replaced by fixture values: ', [...redaction.replaced].sort());
  wrap('redacted: emptied: ', [...redaction.emptied].sort());
  return lines;
}

/** The file's own form, every field quoted and fields joined by `","`; lines ended by LF (a saved sample's rule). */
function exportText(rows: readonly (readonly string[])[]): Buffer {
  return Buffer.from(rows.map((cells) => `"${cells.join('","')}"\n`).join(''), 'utf8');
}

// ---------------------------------------------------------------------------------------------
// The fixtures mode

async function captureFixtures(args: CaptureArgs, today: string): Promise<void> {
  const folder = resolve(need(args, 'saves'));
  const out = resolve(need(args, 'out'));
  const period = lastCompletePeriod(today);
  const fromYear = Number(period.from.slice(0, 4));
  const registrationFiles = await registrationSaves(folder);
  if (registrationFiles.length === 0) {
    throw new CaptureUsageError('the folder holds no tracer-candidate-list-<year>.csv');
  }
  const registrations = parseCoRegistrations(combinedRegistrations(registrationFiles));
  const saves = await contributionSaves(folder, fromYear);
  if (!saves.some((save) => save.year === fromYear)) {
    throw new CaptureUsageError(
      `the folder holds no ${coTracerFileName(fromYear, 'Contribution')}`,
    );
  }
  // Pass 1: the committees and their seats; pass 2: the rows of the pool.
  const first = await readSaves(saves, new Set());
  const { filers } = coFilersOf(first.committees, registrations);
  const profile = coTracerEntry.profile;
  const chambers = new Map(
    filers.map((filer) => [filer.filerId, profile.chamberOf(filer.officeText) ?? '']),
  );
  const pool = new Set<string>();
  const sizes = new Map(
    [...first.committees].map(([id, names]) => [
      id,
      [...names.values()].reduce((a, b) => a + b, 0),
    ]),
  );
  for (const chamber of ['house', 'senate']) {
    [...chambers]
      .filter(([, c]) => c === chamber)
      .map(([id]) => id)
      .sort((a, b) => (sizes.get(b) ?? 0) - (sizes.get(a) ?? 0) || byteOrder(a, b))
      .slice(0, POOL_PER_CHAMBER)
      .forEach((id) => pool.add(id));
  }
  const second = await readSaves(saves, pool);
  print(`malformed_lines ${String(second.malformed)}`);
  const classes = profile.classes;
  const choice = chooseRows(second.rowsByFiler, chambers, period, classes);
  for (const unmet of choice.unmet) fail(`no row found for ${unmet}`);

  await mkdir(out, { recursive: true });
  for (const name of await readdir(out)) {
    if (name.startsWith('zz-')) await rm(join(out, name));
  }
  const header = second.header;
  const ids = new Map<string, string>();
  const isPublic = (row: Row, column: string): boolean =>
    KEPT.has(column) ||
    IDENTIFIERS.has(column) ||
    column === 'ContributorType' ||
    (column === 'LastName' && keepsName(row, classes));
  const byYear = new Map<number, Row[]>();
  for (const row of choice.rows) byYear.set(row.year, [...(byYear.get(row.year) ?? []), row]);
  for (const save of saves) {
    const rows = byYear.get(save.year) ?? [];
    if (rows.length === 0 && save.year !== fromYear && save.year !== fromYear + 1) continue;
    const redaction: Redaction = { replaced: new Set(), emptied: new Set() };
    const written = rows.map((row) => redactRow(header, row, classes, ids, redaction));
    const originals = originalTokens(header, rows, isPublic);
    if (remaining(header, written, rows, isPublic, originals) > 0) {
      throw new CaptureUsageError(`${save.name}: an original value remains; nothing written`);
    }
    const csv = save.name.replace(/\.zip$/u, '');
    await writeFixture(join(out, csv), exportText([header, ...written]), {
      url: coTracerFileUrl(save.year, 'Contribution'),
      fetchedAt: save.savedAt,
      contentType: 'text/csv',
      originalSha256: sha256(save.bytes),
      transformations: [
        `cut to ${String(written.length)} rows of committees ${choice.filers.join(', ')} (the one CSV of the owner's saved ${save.name})`,
        ...redactedLines(redaction),
        'RecordID and AmendedRecordID replaced by FIXTURE-<n>; organisation names, codes, dates and amounts are as filed',
        'CRLF line ends converted to LF',
      ],
    });
  }

  // The registrations of the two candidates, from each export that lists them.
  const names = new Set(
    filers.filter((f) => choice.filers.includes(f.filerId)).map((f) => f.candidateName),
  );
  const chosen = registrations.filter((r) =>
    [...names].some((name) => {
      const tokens = new Set(upperTokens(name));
      return r.family.every((token) => tokens.has(token)) && tokens.has(r.given[0] ?? '');
    }),
  );
  const chosenNames = new Set(chosen.map((r) => r.name));
  for (const save of registrationFiles) {
    const lines = Buffer.from(save.bytes)
      .toString('utf8')
      .split(/\r?\n/u)
      .filter((line) => line.trim() !== '');
    const [head, ...rows] = lines;
    if (head === undefined) continue;
    const kept = rows.filter((line) => {
      const name = line.slice(1, -1).split('","')[0]?.trim().replace(/\s+/gu, ' ') ?? '';
      return chosenNames.has(name);
    });
    if (kept.length === 0) continue;
    await writeFixture(
      join(out, save.name),
      Buffer.from([head, ...kept].map((line) => `${line}\n`).join(''), 'utf8'),
      {
        url: CO_REGISTRATIONS_URL,
        fetchedAt: save.savedAt,
        contentType: 'text/csv',
        originalSha256: sha256(save.bytes),
        transformations: [
          `cut to ${String(kept.length)} rows: the registrations of the two fixture candidates, as exported`,
          'CRLF line ends converted to LF',
        ],
      },
    );
  }

  await writeFixture(
    join(out, 'codes.json'),
    Buffer.from(
      `${JSON.stringify(
        Object.fromEntries(
          Object.entries(second.codes).map(([key, counts]) => [key, sorted(counts)]),
        ),
        null,
        2,
      )}\n`,
      'utf8',
    ),
    {
      url: CO_TRACER_BULK_BASE,
      fetchedAt:
        saves
          .map((save) => save.savedAt)
          .sort()
          .at(-1) ?? new Date().toISOString(),
      contentType: 'application/json',
    },
  );
  print(
    `wrote ${String(choice.rows.length)} rows of ${String(saves.length)} files, ${String(chosen.length)} registrations, ${String(choice.unmet.length)} unmet`,
  );
}

// ---------------------------------------------------------------------------------------------
// The check-sum mode

/** The period's rows of the chamber committees, by outcome, as the adapter reads them. */
async function checkSum(args: CaptureArgs, today: string): Promise<void> {
  const folder = resolve(need(args, 'saves'));
  const period = lastCompletePeriod(today);
  const registrations = parseCoRegistrations(
    combinedRegistrations(await registrationSaves(folder)),
  );
  const saves = await contributionSaves(folder, Number(period.from.slice(0, 4)));
  const first = await readSaves(saves, new Set());
  const { filers, counts } = coFilersOf(first.committees, registrations);
  for (const [key, value] of Object.entries(sorted(counts)))
    print(`filers ${key} ${String(value)}`);
  print(`filers listed ${String(filers.length)}`);
  const window = {
    rule: 'two_year_dated' as const,
    cycle: period.cycle,
    from: period.from,
    to: period.to,
    chamber: null,
    filerIds: filers.map((f) => f.filerId).sort(byteOrder),
  };
  const wanted = new Set(window.filerIds);
  const outcomes: Record<string, number> = {};
  const cents: Record<string, number> = {};
  const pending: CoPending[] = [];
  const amendments = new CoAmendments();
  for (const save of saves) {
    let cols: Columns | null = null;
    await readEditionRecords(save, { malformed: 0 }, (record) => {
      if (cols === null) {
        cols = columnsOf(record, CO_CONTRIBUTION_COLUMNS);
        return;
      }
      if (!wanted.has((record[cols.at('CO_ID')] ?? '').trim())) return;
      const amendment = amendmentOf(record, cols);
      amendments.add(amendment);
      const outcome = parseCoContribution(record, cols, window, wanted);
      if (outcome.kind !== 'skip') pending.push({ outcome, amendment });
    });
  }
  const applied = applyCoAmendments(pending, amendments.superseded());
  print(`amendments superseded ${String(applied.superseded)}`);
  print(`amendments amended_kept ${String(applied.amendedKept)}`);
  for (const outcome of applied.kept) {
    const key =
      outcome.kind === 'drop'
        ? `drop ${outcome.reason}`
        : outcome.kind === 'named'
          ? `named ${outcome.row.contributorClass}`
          : `total ${outcome.contributorClass}`;
    count(outcomes, key);
    if (outcome.kind === 'named')
      count(cents, outcome.row.contributorClass, outcome.row.amountCents);
    if (outcome.kind === 'individual') count(cents, outcome.contributorClass, outcome.amountCents);
  }
  for (const [key, value] of Object.entries(sorted(outcomes)))
    print(`rows ${key} ${String(value)}`);
  for (const [key, value] of Object.entries(sorted(cents))) print(`cents ${key} ${String(value)}`);
  print('summaries none (no second source)');
}

// ---------------------------------------------------------------------------------------------
// The check-links mode

/**
 * The adapter links no report page, and the host's terms refuse automated collection (D-989):
 * the mode names the scope's host and requests nothing.
 */
function checkLinks(): Promise<void> {
  const entry = loadFundingFiles(repoRoot()).scopes.find(
    (scope) => scope.scope === coTracerEntry.state,
  );
  if (entry === undefined || entry.scope === 'federal') {
    print('no_scope_entry');
    throw new NoScopeEntry();
  }
  print(`no_request no_report_page ${new URL(entry.state_site_url).host}`);
  return Promise.resolve();
}

/** check-links found no CO scope entry; the tool exits 2 having made no request. */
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
    throw new CaptureUsageError('usage: co-tracer-capture.ts <fixtures|check-sum|check-links> ...');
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

const MODES: Readonly<Record<string, (args: CaptureArgs, today: string) => Promise<void>>> = {
  fixtures: captureFixtures,
  'check-sum': checkSum,
  'check-links': () => checkLinks(),
};

/** Runs one mode; 2 on a usage error, a refused capture or no CO scope entry. */
export async function runCoTracerCapture(
  argv: readonly string[],
  now: Date = new Date(),
): Promise<number> {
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
  try {
    await mode(args, now.toISOString().slice(0, 10));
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
  process.exitCode = await runCoTracerCapture(process.argv.slice(2));
}
