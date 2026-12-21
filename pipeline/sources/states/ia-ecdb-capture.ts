// The `ia-ecdb` capture tool, run by hand on the owner's machine (after
// `pnpm --filter @citizenrun/pipeline exec playwright install chromium` if Chromium is missing):
//   pnpm --filter @citizenrun/pipeline exec tsx sources/states/ia-ecdb-capture.ts <mode> ...
// Modes: `fixtures --out <dir>` (the adapter's saved samples), `statewide --out <dir>` (one
// statewide committee's saved rows and registration beside them, and the statewide committee
// types' counts), `check-sum` (the period's rows of the
// chamber committees by contributor form and transaction type: counts only) and `check-links` (the
// statuses of the scope's search page and the two dataset pages). Test and capture code only: no
// command imports it. Every export is made by pressing the data hub pages' own Download controls in
// the pipeline's form session, with the project's user agent and every rule of the crawl policy;
// the exports are read in memory, redacted in memory, and only the redacted cut is written. No
// agency is contacted (D-415 row 5).
import { createHash } from 'node:crypto';
import { realpathSync } from 'node:fs';
import { mkdir, readdir, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createLogger } from '@citizenrun/shared';
import { createS3Client, ensureBucket } from '@citizenrun/shared/storage';
import { defaultCliDeps } from '../../cli.ts';
import { loadEnv } from '../../env.ts';
import { createDataBucket, dataBucketConfig } from '../../lib/bucket.ts';
import { loadFundingFiles, loadSources } from '../../lib/data-files.ts';
import type { PipelineFetcher } from '../../lib/fetch/fetcher.ts';
import { openFormSession, pacing } from '../../lib/fetch/form-export.ts';
import type { FormSession } from '../../lib/fetch/form-export.ts';
import { repoRoot } from '../../lib/paths.ts';
import { createRunContext } from '../../lib/runner.ts';
import type { RunContext } from '../../lib/runner.ts';
import { AmountFormatError, parseCents } from '../../money/amounts.ts';
import { writeFixture } from '../../testing/money-fixtures.ts';
import {
  IA_CLASS,
  IA_COMMITTEES_MAX_BYTES,
  IA_COMMITTEES_PAGE,
  IA_COMMITTEE_COLUMNS,
  IA_CONTRIBUTIONS_MAX_BYTES,
  IA_CONTRIBUTIONS_PAGE,
  IA_CONTRIBUTION_COLUMNS,
  IA_CONTRIBUTION_TYPES,
  IA_DATASET_ID,
  IA_DOWNLOAD_STEPS,
  IA_DOWNLOAD_TIMEOUT_MS,
  IA_EXPORT_SELECTOR,
  IA_EXPORT_VISIBLE_TIMEOUT_MS,
  IA_PARTY_COMMITTEE_TYPES,
  cleanAmount,
  columnsOf,
  eachExportFile,
  iaContributorClass,
  iaEcdbEntry,
  iaEcdbProfile,
  iaSeatType,
  parseIaDate,
  readIaCsv,
} from './ia-ecdb.ts';
import type { Columns, CsvCounts } from './ia-ecdb.ts';

export const SOURCE_IDS = ['ia-ecdb-cf'] as const;

const ROWS_MAX = 20;
/** The statewide fixture's rows: organisations', a party's and individuals'. */
const STATEWIDE_ROWS_MAX = 8;
const FAMILIES_MAX = 200;
const HOME_BUCKET = 'data';

/** The fixture files `fixtures` writes, each with its sidecar. */
export const IA_FIXTURE_NAMES = ['committees.csv', 'contributions.csv', 'codes.json'] as const;
/** The fixture files `statewide` writes beside them, each with its sidecar. */
export const IA_STATEWIDE_FIXTURE_NAMES = [
  'statewide-committees.csv',
  'statewide-contributions.csv',
  'statewide-codes.json',
] as const;

/** The words that mark a name as an organisation's; a row whose name holds none is kept by name only with a committee code. */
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
  'CAMPAIGN',
  'FEDERATION',
  'FIREFIGHTERS',
  'ASSOCIATES',
  'REPUBLICAN',
  'DEMOCRATIC',
  'LOCAL',
  'IOWANS',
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
  '00000',
  '555',
  '0100',
]);

/** The contributions columns kept as filed on every row: the recipient, codes, dates and amounts. */
const CONTRIBUTIONS_KEPT: ReadonlySet<string> = new Set([
  'contribution_received_date',
  'committee_cd',
  'committee_type',
  'committee_nm',
  'transaction_type',
  'amount',
  'contr_committee_cd',
]);

/** The committees columns kept as filed: the committee, its office and election, its candidate. */
const COMMITTEES_KEPT: ReadonlySet<string> = new Set([
  'committee_name',
  'committee_type',
  'committee_number',
  'district',
  'party',
  'election_year',
  'county',
  'election_date',
  'office_sought',
  'candidate_name',
]);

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

/** The last complete two-year period before the one `today` is in: the fixture's window. */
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

function count(counts: Record<string, number>, key: string): void {
  counts[key] = (counts[key] ?? 0) + 1;
}

function sorted(counts: Record<string, number>): Record<string, number> {
  return Object.fromEntries(Object.entries(counts).sort(([a], [b]) => byteOrder(a, b)));
}

function sha256(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

// ---------------------------------------------------------------------------------------------
// The exports

type Exports = {
  readonly committees: Uint8Array;
  readonly contributions: Uint8Array;
  readonly committeesUrl: string;
  readonly contributionsUrl: string;
};

/** The register's entry must exist and be neither forbidden nor link only; nothing is requested otherwise. */
async function cleared(): Promise<void> {
  const entry = (await loadSources()).find((item) => item.id === IA_DATASET_ID);
  if (entry === undefined || entry.forbidden || entry.link_only === true) {
    throw new CaptureUsageError(`${IA_DATASET_ID} is not cleared in the register`);
  }
}

async function exportBoth(
  ctx: RunContext,
  session: FormSession,
  which: 'both' | 'contributions',
): Promise<Exports> {
  const one = async (
    pageUrl: string,
    maxBytes: number,
  ): Promise<{ bytes: Uint8Array; url: string }> => {
    const started = Date.now();
    const { bytes, finalUrl } = await session.exportAfterForm({
      pageUrl,
      state: iaEcdbEntry.state,
      steps: IA_DOWNLOAD_STEPS,
      exportSelector: IA_EXPORT_SELECTOR,
      exportVisibleTimeoutMs: IA_EXPORT_VISIBLE_TIMEOUT_MS,
      downloadTimeoutMs: IA_DOWNLOAD_TIMEOUT_MS,
      maxBytes,
    });
    fail(
      `exported ${new URL(pageUrl).pathname}: ${String(bytes.length)} bytes in ${String(Math.round((Date.now() - started) / 1000))} s`,
    );
    return { bytes, url: finalUrl };
  };
  const committees =
    which === 'both'
      ? await one(IA_COMMITTEES_PAGE, IA_COMMITTEES_MAX_BYTES)
      : { bytes: new Uint8Array(0), url: IA_COMMITTEES_PAGE };
  const contributions = await one(IA_CONTRIBUTIONS_PAGE, IA_CONTRIBUTIONS_MAX_BYTES);
  ctx.log.info('ia_ecdb_capture.pacing', { hosts: pacing(session.requestLog()) });
  return {
    committees: committees.bytes,
    contributions: contributions.bytes,
    committeesUrl: committees.url,
    contributionsUrl: contributions.url,
  };
}

/** Every record of an export's files, each file's header checked against `named`. */
async function eachRecord(
  bytes: Uint8Array,
  named: readonly string[],
  counts: CsvCounts,
  onRecord: (record: readonly string[], cols: Columns, header: readonly string[]) => void,
): Promise<{ header: readonly string[]; files: string[] }> {
  let header: readonly string[] = [];
  const files: string[] = [];
  await eachExportFile(bytes, async (name, body) => {
    files.push(name);
    let cols: Columns | null = null;
    let fileHeader: readonly string[] = [];
    const missing = await readIaCsv(
      body,
      counts,
      (head) => {
        fileHeader = head;
        cols = columnsOf(head, named);
        return cols.missing;
      },
      (record) => {
        if (cols !== null) onRecord(record, cols, fileHeader);
      },
    );
    if (missing !== null) {
      throw new CaptureUsageError(`an export file lacks ${missing}`);
    }
    if (header.length === 0) header = fileHeader;
    else if (fileHeader.join(',') !== header.join(',')) {
      throw new CaptureUsageError('the export files have different headers');
    }
  });
  return { header, files };
}

function at(cols: Columns, record: readonly string[], column: string): string {
  const i = cols.at(column);
  return i < 0 ? '' : (record[i] ?? '').trim();
}

// ---------------------------------------------------------------------------------------------
// The committees file

type CommitteeRow = {
  readonly values: string[];
  readonly code: string;
  readonly type: string;
  readonly candidate: string;
};

type CommitteePass = {
  readonly header: readonly string[];
  readonly rows: CommitteeRow[];
  readonly party: Set<string>;
  readonly chamber: Map<string, CommitteeRow>;
  readonly codes: Record<string, Record<string, number>>;
  readonly counts: CsvCounts;
};

async function readCommittees(bytes: Uint8Array): Promise<CommitteePass> {
  const counts: CsvCounts = { malformed: 0, csvErrors: 0 };
  const rows: CommitteeRow[] = [];
  const codes: Record<string, Record<string, number>> = {
    committeeTypes: {},
    chamberCandidateNameForms: {},
    chamberCodeForms: {},
    chamberElectionYears: {},
  };
  const { header } = await eachRecord(bytes, IA_COMMITTEE_COLUMNS, counts, (record, cols) => {
    const row: CommitteeRow = {
      values: [...record],
      code: at(cols, record, 'committee_number'),
      type: at(cols, record, 'committee_type').replace(/\s+/gu, ' '),
      candidate: at(cols, record, 'candidate_name'),
    };
    rows.push(row);
    count(codes.committeeTypes ?? {}, row.type);
    if (iaEcdbProfile.chamberOf(row.type) !== null) {
      count(
        codes.chamberCandidateNameForms ?? {},
        row.candidate === ''
          ? 'empty'
          : `${row.candidate.includes(',') ? 'comma' : 'no comma'}, ${String(row.candidate.split(/\s+/u).length)} words`,
      );
      count(codes.chamberCodeForms ?? {}, row.code.replace(/[0-9]/gu, '9'));
      count(codes.chamberElectionYears ?? {}, at(cols, record, 'election_year'));
    }
  });
  const party = new Set<string>();
  const chamber = new Map<string, CommitteeRow>();
  for (const row of rows) {
    if (IA_PARTY_COMMITTEE_TYPES.includes(row.type)) party.add(row.code);
    if (iaEcdbProfile.chamberOf(row.type) !== null && row.candidate !== '') {
      chamber.set(row.code, row);
    }
  }
  return { header, rows, party, chamber, codes, counts };
}

// ---------------------------------------------------------------------------------------------
// The contributions file

type Row = {
  readonly values: string[];
  readonly filerId: string;
  readonly office: string;
  readonly date: string | null;
  readonly cents: number | null;
  readonly transaction: string;
  readonly form: string;
  readonly name: string;
  readonly committee: string;
};

function rowOf(
  record: readonly string[],
  cols: Columns,
  party: ReadonlySet<string>,
  office: string,
): Row {
  const committee = at(cols, record, 'contr_committee_cd');
  const name = at(cols, record, 'organization_nm');
  return {
    values: [...record],
    filerId: at(cols, record, 'committee_cd'),
    office,
    date: parseIaDate(at(cols, record, 'contribution_received_date')),
    cents: centsOf(at(cols, record, 'amount')),
    transaction: at(cols, record, 'transaction_type'),
    form: iaContributorClass(
      {
        person: at(cols, record, 'first_nm') !== '' || at(cols, record, 'last_nm') !== '',
        organisation: name !== '',
        committee,
      },
      party,
    ),
    name,
    committee,
  };
}

/** The party committees' codes: the committees file's, and every recipient filed as a party committee. */
async function partyCodes(bytes: Uint8Array, committees: CommitteePass): Promise<Set<string>> {
  const party = new Set(committees.party);
  await eachRecord(
    bytes,
    IA_CONTRIBUTION_COLUMNS,
    { malformed: 0, csvErrors: 0 },
    (record, cols) => {
      if (IA_PARTY_COMMITTEE_TYPES.includes(at(cols, record, 'committee_type'))) {
        party.add(at(cols, record, 'committee_cd'));
      }
    },
  );
  return party;
}

function usable(row: Row, period: { from: string; to: string }): boolean {
  return (
    IA_CONTRIBUTION_TYPES.includes(row.transaction) &&
    row.cents !== null &&
    row.date !== null &&
    row.date >= period.from &&
    row.date <= period.to
  );
}

function spellingFamily(name: string): string {
  return upperTokens(name)
    .filter((token) => !FORM_WORDS.has(token))
    .join(' ');
}

function spellingKey(name: string): string {
  return name.normalize('NFC').trim().replace(/\s+/gu, ' ').toUpperCase();
}

const NEEDS: readonly {
  readonly name: string;
  readonly test: (row: Row, period: { from: string; to: string }) => boolean;
}[] = [
  { name: 'individual', test: (row, p) => usable(row, p) && row.form === IA_CLASS.individual },
  { name: 'organisation', test: (row, p) => usable(row, p) && row.form === IA_CLASS.organisation },
  { name: 'committee', test: (row, p) => usable(row, p) && row.form === IA_CLASS.committee },
  { name: 'party', test: (row, p) => usable(row, p) && row.form === IA_CLASS.party },
  { name: 'unclassified', test: (row, p) => usable(row, p) && row.form === IA_CLASS.unclassified },
  { name: 'in-kind', test: (row, p) => usable(row, p) && row.transaction === 'INK' },
  { name: 'loan', test: (row) => row.transaction === 'LOANREC' },
  {
    name: 'before the period',
    test: (row, p) =>
      IA_CONTRIBUTION_TYPES.includes(row.transaction) && row.date !== null && row.date < p.from,
  },
];

type FilerStats = { readonly office: string; readonly needs: Set<string> };

/**
 * Pass one: per chamber committee the committees file registers, the needs its rows meet, and the
 * organisation families its period rows spell; and the codes of the whole file.
 */
/** The label of a value a misaligned line holds where a code belongs (an address, a ZIP code, a city). */
const OTHER = '(other)';
const TRANSACTION_CODE = /^[A-Z]{2,10}$/u;

/** A transaction type as filed when it reads as a code or is empty; any other text is never written. */
function codeOrOther(value: string): string {
  return value === '' || TRANSACTION_CODE.test(value) ? value : OTHER;
}

async function statsPass(
  bytes: Uint8Array,
  committees: CommitteePass,
  party: ReadonlySet<string>,
  period: { from: string; to: string },
): Promise<{
  header: readonly string[];
  files: string[];
  stats: Map<string, FilerStats>;
  families: Map<string, Map<string, { filerId: string; office: string; name: string }>>;
  codes: Record<string, Record<string, number>>;
  counts: CsvCounts;
  rowsRead: number;
  chamberRecipients: Set<string>;
}> {
  // A committee type is written as filed only when the committees file registers it, or empty.
  const knownTypes = new Set(['', ...committees.rows.map((row) => row.type)]);
  const counts: CsvCounts = { malformed: 0, csvErrors: 0 };
  const codes: Record<string, Record<string, number>> = {
    transactionTypes: {},
    committeeTypes: {},
    classes: {},
    amounts: {},
    dates: {},
    chamberPeriodClasses: {},
    chamberPeriodTransactionTypes: {},
  };
  const stats = new Map<string, FilerStats>();
  const families = new Map<
    string,
    Map<string, { filerId: string; office: string; name: string }>
  >();
  const chamberRecipients = new Set<string>();
  let rowsRead = 0;
  const { header, files } = await eachRecord(
    bytes,
    IA_CONTRIBUTION_COLUMNS,
    counts,
    (record, cols) => {
      rowsRead += 1;
      const type = at(cols, record, 'committee_type');
      const row = rowOf(record, cols, party, type);
      count(codes.transactionTypes ?? {}, codeOrOther(row.transaction));
      count(codes.committeeTypes ?? {}, knownTypes.has(type) ? type : OTHER);
      count(codes.classes ?? {}, row.form);
      count(
        codes.amounts ?? {},
        row.cents === null
          ? 'unreadable'
          : row.cents < 0
            ? 'negative'
            : row.cents === 0
              ? 'zero'
              : 'positive',
      );
      count(codes.dates ?? {}, row.date === null ? 'unreadable' : 'readable');
      if (iaEcdbProfile.chamberOf(type) !== null) {
        chamberRecipients.add(row.filerId);
        if (row.date !== null && row.date >= period.from && row.date <= period.to) {
          count(codes.chamberPeriodClasses ?? {}, row.form);
          count(codes.chamberPeriodTransactionTypes ?? {}, codeOrOther(row.transaction));
        }
      }
      const registered = committees.chamber.get(row.filerId);
      if (registered === undefined) return;
      const filer = stats.get(row.filerId) ?? { office: registered.type, needs: new Set<string>() };
      for (const need of NEEDS) {
        if (need.test(row, period)) filer.needs.add(need.name);
      }
      stats.set(row.filerId, filer);
      if (
        usable(row, period) &&
        (row.form === IA_CLASS.organisation || row.form === IA_CLASS.committee) &&
        hasOrganisationWord(row.name)
      ) {
        const family = spellingFamily(row.name);
        if (family === '') return;
        const spellings =
          families.get(family) ??
          new Map<string, { filerId: string; office: string; name: string }>();
        const key = `${spellingKey(row.name)}\u0000${row.filerId}`;
        if (!spellings.has(key))
          spellings.set(key, { filerId: row.filerId, office: registered.type, name: row.name });
        families.set(family, spellings);
      }
    },
  );
  return { header, files, stats, families, codes, counts, rowsRead, chamberRecipients };
}

type Choice = {
  readonly a: string;
  readonly b: string;
  readonly spellings: readonly [string, string];
};

/** A House and a Senate committee whose period rows spell one organisation two ways, meeting the most needs. */
function chooseFilers(
  stats: ReadonlyMap<string, FilerStats>,
  families: ReadonlyMap<
    string,
    ReadonlyMap<string, { filerId: string; office: string; name: string }>
  >,
): Choice {
  let best: (Choice & { score: number }) | null = null;
  const familyList = [...families]
    .filter(
      ([, spellings]) => new Set([...spellings.values()].map((s) => spellingKey(s.name))).size >= 2,
    )
    .sort(([a], [b]) => byteOrder(a, b))
    .slice(0, FAMILIES_MAX);
  for (const [, spellings] of familyList) {
    const list = [...spellings.values()];
    for (const first of list) {
      for (const second of list) {
        if (spellingKey(first.name) === spellingKey(second.name)) continue;
        if (iaEcdbProfile.chamberOf(first.office) !== 'house') continue;
        if (iaEcdbProfile.chamberOf(second.office) !== 'senate') continue;
        const met = new Set([
          ...(stats.get(first.filerId)?.needs ?? []),
          ...(stats.get(second.filerId)?.needs ?? []),
        ]);
        const score = met.size;
        if (best === null || score > best.score) {
          best = {
            a: first.filerId,
            b: second.filerId,
            spellings: [first.name, second.name],
            score,
          };
        }
      }
    }
  }
  if (best === null) {
    throw new CaptureUsageError(
      'no organisation filed under two spellings by a House and a Senate committee in the period',
    );
  }
  return { a: best.a, b: best.b, spellings: best.spellings };
}

/** Pass two: every row of the two chosen committees. */
async function rowsOf(
  bytes: Uint8Array,
  filers: ReadonlySet<string>,
  party: ReadonlySet<string>,
): Promise<Row[]> {
  const rows: Row[] = [];
  await eachRecord(
    bytes,
    IA_CONTRIBUTION_COLUMNS,
    { malformed: 0, csvErrors: 0 },
    (record, cols) => {
      const filerId = at(cols, record, 'committee_cd');
      if (filers.has(filerId))
        rows.push(rowOf(record, cols, party, at(cols, record, 'committee_type')));
    },
  );
  return rows;
}

/** At most 20 rows of the two committees: the two spellings, and a row for each need of each. */
function pickRows(
  rows: readonly Row[],
  choice: Choice,
  period: { from: string; to: string },
): { picked: Row[]; unmet: string[] } {
  const picked: Row[] = [];
  const unmet: string[] = [];
  const add = (row: Row | undefined, need: string): void => {
    if (row === undefined) unmet.push(need);
    else if (!picked.includes(row)) picked.push(row);
  };
  const [first, second] = choice.spellings;
  add(
    rows.find((row) => row.filerId === choice.a && row.name === first && usable(row, period)),
    'the first spelling',
  );
  add(
    rows.find((row) => row.filerId === choice.b && row.name === second && usable(row, period)),
    'the second spelling',
  );
  for (const filerId of [choice.a, choice.b]) {
    const own = rows.filter((row) => row.filerId === filerId);
    own
      .filter((row) => usable(row, period) && row.form === IA_CLASS.individual)
      .slice(0, filerId === choice.a ? 4 : 2)
      .forEach((row) => {
        add(row, `an individual's row of ${filerId}`);
      });
    add(
      own.find(
        (row) =>
          usable(row, period) &&
          row.form === IA_CLASS.organisation &&
          hasOrganisationWord(row.name) &&
          !picked.includes(row),
      ),
      `an organisation's row of ${filerId}`,
    );
  }
  for (const need of NEEDS) {
    if (picked.some((row) => need.test(row, period))) continue;
    add(
      rows.find((row) => need.test(row, period)),
      need.name,
    );
  }
  return { picked: picked.slice(0, ROWS_MAX), unmet };
}

// ---------------------------------------------------------------------------------------------
// Redaction

type Redaction = { readonly replaced: Set<string>; readonly emptied: Set<string>; ids: number };

function contributionsKept(row: Row, column: string): boolean {
  return (
    CONTRIBUTIONS_KEPT.has(column) ||
    (column === 'organization_nm' && (hasOrganisationWord(row.name) || row.committee !== ''))
  );
}

/** The fixture value of a contributions column not kept as filed; '' empties it. */
function contributionsFixture(column: string, redaction: Redaction): string {
  switch (column) {
    case 'first_nm':
      return 'Fixture';
    case 'last_nm':
      return 'Person';
    case 'address_line_1':
      return '123 Fixture St';
    case 'city':
      return 'Testville';
    case 'state':
      return 'ZZ';
    case 'zip_code':
      return '00000';
    case 'organization_nm':
      return 'Fixture Organisation';
    case 'check_number':
      redaction.ids += 1;
      return `FIXTURE-${String(redaction.ids)}`;
    default:
      return '';
  }
}

function redactContribution(header: readonly string[], row: Row, redaction: Redaction): string[] {
  return header.map((column, i) => {
    const original = row.values[i] ?? '';
    if (contributionsKept(row, column) || original.trim() === '') return original;
    const fixture = contributionsFixture(column, redaction);
    if (column !== 'check_number')
      (fixture === '' ? redaction.emptied : redaction.replaced).add(column);
    return fixture;
  });
}

/** The fixture value of a committees column not kept as filed, by the column's kind. */
function committeesFixture(column: string): string {
  if (column.endsWith('_email')) return 'fixture@example.test';
  if (column.endsWith('_phone')) return '555-0100';
  if (column.endsWith('_city_state_zip')) return 'Testville';
  if (column.endsWith('_address')) return '123 Fixture St';
  if (column.endsWith('_name')) return 'Fixture Person';
  return '';
}

function redactCommittee(
  header: readonly string[],
  row: CommitteeRow,
  redaction: Redaction,
): string[] {
  return header.map((column, i) => {
    const original = row.values[i] ?? '';
    if (COMMITTEES_KEPT.has(column) || original.trim() === '') return original;
    const fixture = committeesFixture(column);
    (fixture === '' ? redaction.emptied : redaction.replaced).add(column);
    return fixture;
  });
}

/** One CSV field: quoted when it holds a comma, a quote or a line break. */
function csvField(value: string): string {
  return /[",\r\n]/u.test(value) ? `"${value.replace(/"/gu, '""')}"` : value;
}

function csv(header: readonly string[], rows: readonly (readonly string[])[]): Buffer {
  return Buffer.from(
    `${[header, ...rows].map((row) => row.map(csvField).join(',')).join('\n')}\n`,
    'utf8',
  );
}

/** The original tokens of three or more letters or digits outside the kept cells. */
function originalTokens(
  header: readonly string[],
  rows: readonly { values: readonly string[] }[],
  kept: (r: number, column: string) => boolean,
): Set<string> {
  const tokens = new Set<string>();
  rows.forEach((row, r) => {
    header.forEach((column, c) => {
      if (kept(r, column)) return;
      for (const token of upperTokens(row.values[c] ?? '')) {
        if (token.length >= 3 && !FIXTURE_WORDS.has(token)) tokens.add(token);
      }
    });
  });
  return tokens;
}

/** How many original tokens the written rows still hold outside their kept cells. */
function remaining(
  header: readonly string[],
  written: readonly (readonly string[])[],
  kept: (r: number, column: string) => boolean,
  originals: ReadonlySet<string>,
): number {
  const words = new Set<string>();
  written.forEach((values, r) => {
    header.forEach((column, c) => {
      if (kept(r, column)) return;
      upperTokens(values[c] ?? '').forEach((token) => words.add(token));
    });
  });
  return [...originals].filter((token) => words.has(token)).length;
}

/** `<prefix><list>` entries of at most 200 characters, the columns split between them in order. */
function listLines(prefix: string, columns: readonly string[]): string[] {
  const lines: string[] = [];
  let current: string[] = [];
  for (const column of columns) {
    const next = [...current, column];
    if (current.length > 0 && `${prefix}${next.join(', ')}`.length > 200) {
      lines.push(`${prefix}${current.join(', ')}`);
      current = [column];
    } else {
      current = next;
    }
  }
  if (current.length > 0) lines.push(`${prefix}${current.join(', ')}`);
  return lines;
}

function redactedLines(redaction: Redaction): string[] {
  return [
    ...listLines('redacted: replaced by fixture values: ', [...redaction.replaced].sort()),
    ...listLines('redacted: emptied: ', [...redaction.emptied].sort()),
  ];
}

// ---------------------------------------------------------------------------------------------
// The fixtures mode

async function withSession<T>(
  ctx: RunContext,
  fetcher: PipelineFetcher,
  work: (session: FormSession) => Promise<T>,
): Promise<T> {
  await cleared();
  const session = await openFormSession(fetcher, ctx.log);
  try {
    return await work(session);
  } finally {
    await session.close();
  }
}

async function captureFixtures(
  ctx: RunContext,
  args: CaptureArgs,
  fetcher: PipelineFetcher,
): Promise<void> {
  const out = resolve(need(args, 'out'));
  await mkdir(out, { recursive: true });
  const period = lastCompletePeriod(ctx.today);
  const exports = await withSession(ctx, fetcher, (session) => exportBoth(ctx, session, 'both'));
  const fetchedAt = ctx.now.toISOString();

  const committees = await readCommittees(exports.committees);
  const party = await partyCodes(exports.contributions, committees);
  const pass = await statsPass(exports.contributions, committees, party, period);
  const choice = chooseFilers(pass.stats, pass.families);
  const rows = await rowsOf(exports.contributions, new Set([choice.a, choice.b]), party);
  const { picked, unmet } = pickRows(rows, choice, period);
  for (const missing of unmet) fail(`contributions.csv: no row found for ${missing}`);

  // contributions.csv
  const redaction: Redaction = { replaced: new Set(), emptied: new Set(), ids: 0 };
  const written = picked.map((row) => redactContribution(pass.header, row, redaction));
  const keptContribution = (r: number, column: string): boolean => {
    const row = picked[r];
    return row !== undefined && contributionsKept(row, column);
  };
  const originals = originalTokens(pass.header, picked, keptContribution);
  if (remaining(pass.header, written, keptContribution, originals) > 0) {
    throw new CaptureUsageError('contributions: an original value remains; nothing written');
  }

  // committees.csv: the two committees' registrations, the party committee of the party row, and
  // one registration of another office.
  const partyRow = picked.find((row) => row.form === IA_CLASS.party);
  const committeeRows = [
    ...committees.rows.filter((row) => row.code === choice.a || row.code === choice.b),
    ...committees.rows
      .filter((row) => partyRow !== undefined && row.code === partyRow.committee)
      .slice(0, 1),
    ...committees.rows
      .filter(
        (row) =>
          !iaSeatType(row.type) &&
          !IA_PARTY_COMMITTEE_TYPES.includes(row.type) &&
          row.candidate !== '',
      )
      .slice(0, 1),
  ].slice(0, ROWS_MAX);
  if (partyRow !== undefined && !committeeRows.some((row) => row.code === partyRow.committee)) {
    fail("committees.csv: the party row's committee is not registered in the committees file");
  }
  const committeeRedaction: Redaction = { replaced: new Set(), emptied: new Set(), ids: 0 };
  const committeesWritten = committeeRows.map((row) =>
    redactCommittee(committees.header, row, committeeRedaction),
  );
  const keptCommittee = (_r: number, column: string): boolean => COMMITTEES_KEPT.has(column);
  const committeeOriginals = originalTokens(committees.header, committeeRows, keptCommittee);
  if (remaining(committees.header, committeesWritten, keptCommittee, committeeOriginals) > 0) {
    throw new CaptureUsageError('committees: an original value remains; nothing written');
  }

  for (const name of await readdir(out)) {
    if (name.startsWith('zz-')) await rm(join(out, name));
  }

  await writeFixture(join(out, 'contributions.csv'), csv(pass.header, written), {
    url: exports.contributionsUrl,
    fetchedAt,
    contentType: 'text/csv',
    originalSha256: sha256(exports.contributions),
    transformations: [
      `cut to ${String(written.length)} rows of committees ${choice.a} and ${choice.b} from the export's ${String(pass.files.length)} files, one header`,
      ...redactedLines(redaction),
      'ids replaced by FIXTURE-<n> (check_number)',
      'recipients, transaction types, committee codes, dates and amounts are as filed; organisations keep their names',
    ],
  });
  await writeFixture(join(out, 'committees.csv'), csv(committees.header, committeesWritten), {
    url: exports.committeesUrl,
    fetchedAt,
    contentType: 'text/csv',
    originalSha256: sha256(exports.committees),
    transformations: [
      `cut to ${String(committeesWritten.length)} registrations: committees ${choice.a} and ${choice.b}, a party committee and one of another office`,
      ...redactedLines(committeeRedaction),
      'committees, offices, districts, elections and candidates are as filed',
    ],
  });
  const legislative = [...committees.chamber.keys()];
  await writeFixture(
    join(out, 'codes.json'),
    Buffer.from(
      `${JSON.stringify(
        {
          contributions: {
            rows: pass.rowsRead,
            bytes: exports.contributions.length,
            files: pass.files,
            malformedLines: pass.counts.malformed,
            csvErrors: pass.counts.csvErrors,
            ...Object.fromEntries(
              Object.entries(pass.codes).map(([key, counts]) => [key, sorted(counts)]),
            ),
          },
          committees: {
            rows: committees.rows.length,
            bytes: exports.committees.length,
            malformedLines: committees.counts.malformed,
            csvErrors: committees.counts.csvErrors,
            chamberCommittees: legislative.length,
            chamberCommitteesFiledAsRecipients: legislative.filter((code) =>
              pass.chamberRecipients.has(code),
            ).length,
            partyCommittees: party.size,
            ...Object.fromEntries(
              Object.entries(committees.codes).map(([key, counts]) => [key, sorted(counts)]),
            ),
          },
        },
        null,
        2,
      )}\n`,
      'utf8',
    ),
    { url: exports.contributionsUrl, fetchedAt, contentType: 'application/json' },
  );
  print(
    `wrote ${String(IA_FIXTURE_NAMES.length)} fixtures: ${String(written.length)} contributions rows, ${String(committeesWritten.length)} registrations, ${String(unmet.length)} unmet`,
  );
}

// ---------------------------------------------------------------------------------------------
// The statewide mode

/**
 * The statewide fixture's committee and at most STATEWIDE_ROWS_MAX of its usable rows in the
 * period: organisations' and committees' rows by an organisation word, a party's, and individuals'.
 * The committee is the one with most such organisations' rows (then the lowest code).
 */
export function chooseStatewideRows(
  rows: readonly Row[],
  period: { from: string; to: string },
): { filer: string; rows: Row[]; unmet: string[] } {
  const named = (row: Row): boolean =>
    usable(row, period) &&
    (row.form === IA_CLASS.organisation || row.form === IA_CLASS.committee) &&
    hasOrganisationWord(row.name);
  const byFiler = new Map<string, Row[]>();
  for (const row of rows) byFiler.set(row.filerId, [...(byFiler.get(row.filerId) ?? []), row]);
  const best = [...byFiler]
    .map(([filerId, own]) => ({ filerId, own, orgs: own.filter(named).length }))
    .sort(
      (a, b) =>
        b.orgs - a.orgs || a.filerId.length - b.filerId.length || byteOrder(a.filerId, b.filerId),
    )[0];
  if (best === undefined) {
    throw new CaptureUsageError('no statewide committee with rows in the period');
  }
  const unmet: string[] = [];
  const orgs = best.own.filter(named).slice(0, 3);
  if (orgs.length === 0) unmet.push("an organisation's row");
  const partyRow = best.own.find((row) => usable(row, period) && row.form === IA_CLASS.party);
  if (partyRow === undefined) unmet.push("a party's row");
  const people = best.own
    .filter((row) => usable(row, period) && row.form === IA_CLASS.individual)
    .slice(0, 4);
  if (people.length === 0) unmet.push("an individual's row");
  return {
    filer: best.filerId,
    rows: [...orgs, ...(partyRow === undefined ? [] : [partyRow]), ...people].slice(
      0,
      STATEWIDE_ROWS_MAX,
    ),
    unmet,
  };
}

/**
 * One statewide committee's rows and registration, redacted as the fixtures mode's, in files of
 * their own beside them (`statewide-contributions.csv`, `statewide-committees.csv`), and the counts
 * of the statewide committee types in both files.
 */
async function captureStatewide(
  ctx: RunContext,
  args: CaptureArgs,
  fetcher: PipelineFetcher,
): Promise<void> {
  const out = resolve(need(args, 'out'));
  await mkdir(out, { recursive: true });
  const period = lastCompletePeriod(ctx.today);
  const exports = await withSession(ctx, fetcher, (session) => exportBoth(ctx, session, 'both'));
  const fetchedAt = ctx.now.toISOString();

  const committees = await readCommittees(exports.committees);
  const party = await partyCodes(exports.contributions, committees);
  const statewide = (type: string): boolean =>
    (iaEcdbProfile.statewideOfficeOf?.(type) ?? null) !== null;
  const registered = new Map(
    committees.rows
      .filter((row) => statewide(row.type) && row.candidate !== '')
      .map((row) => [row.code, row]),
  );
  const codes: Record<string, Record<string, number>> = {
    committeeTypes: {},
    recipientTypes: {},
  };
  for (const row of committees.rows)
    if (statewide(row.type)) count(codes.committeeTypes ?? {}, row.type);
  const rows: Row[] = [];
  const { header } = await eachRecord(
    exports.contributions,
    IA_CONTRIBUTION_COLUMNS,
    { malformed: 0, csvErrors: 0 },
    (record, cols) => {
      const type = at(cols, record, 'committee_type').replace(/\s+/gu, ' ');
      if (!statewide(type)) return;
      count(codes.recipientTypes ?? {}, type);
      const filerId = at(cols, record, 'committee_cd');
      if (registered.has(filerId)) rows.push(rowOf(record, cols, party, type));
    },
  );
  const choice = chooseStatewideRows(rows, period);
  for (const missing of choice.unmet)
    fail(`statewide-contributions.csv: no row found for ${missing}`);

  const redaction: Redaction = { replaced: new Set(), emptied: new Set(), ids: 0 };
  const written = choice.rows.map((row) => redactContribution(header, row, redaction));
  const keptContribution = (r: number, column: string): boolean => {
    const row = choice.rows[r];
    return row !== undefined && contributionsKept(row, column);
  };
  const originals = originalTokens(header, choice.rows, keptContribution);
  if (remaining(header, written, keptContribution, originals) > 0) {
    throw new CaptureUsageError(
      'statewide contributions: an original value remains; nothing written',
    );
  }
  const committeeRows = committees.rows.filter((row) => row.code === choice.filer);
  const committeeRedaction: Redaction = { replaced: new Set(), emptied: new Set(), ids: 0 };
  const committeesWritten = committeeRows.map((row) =>
    redactCommittee(committees.header, row, committeeRedaction),
  );
  const keptCommittee = (_r: number, column: string): boolean => COMMITTEES_KEPT.has(column);
  const committeeOriginals = originalTokens(committees.header, committeeRows, keptCommittee);
  if (remaining(committees.header, committeesWritten, keptCommittee, committeeOriginals) > 0) {
    throw new CaptureUsageError('statewide committees: an original value remains; nothing written');
  }

  await writeFixture(join(out, 'statewide-contributions.csv'), csv(header, written), {
    url: exports.contributionsUrl,
    fetchedAt,
    contentType: 'text/csv',
    originalSha256: sha256(exports.contributions),
    transformations: [
      `cut to ${String(written.length)} rows of statewide committee ${choice.filer} (rows dated ${period.from} to ${period.to}), one header`,
      ...redactedLines(redaction),
      'ids replaced by FIXTURE-<n> (check_number)',
      'recipients, transaction types, committee codes, dates and amounts are as filed; organisations keep their names',
    ],
  });
  await writeFixture(
    join(out, 'statewide-committees.csv'),
    csv(committees.header, committeesWritten),
    {
      url: exports.committeesUrl,
      fetchedAt,
      contentType: 'text/csv',
      originalSha256: sha256(exports.committees),
      transformations: [
        `cut to the ${String(committeesWritten.length)} registrations of statewide committee ${choice.filer}`,
        ...redactedLines(committeeRedaction),
        'committees, offices, districts, elections and candidates are as filed',
      ],
    },
  );
  await writeFixture(
    join(out, 'statewide-codes.json'),
    Buffer.from(
      `${JSON.stringify(
        Object.fromEntries(Object.entries(codes).map(([key, counts]) => [key, sorted(counts)])),
        null,
        2,
      )}\n`,
      'utf8',
    ),
    { url: exports.contributionsUrl, fetchedAt, contentType: 'application/json' },
  );
  print(
    `wrote 3 fixtures: ${String(written.length)} rows of statewide committee ${choice.filer}, ${String(committeesWritten.length)} registrations, ${String(choice.unmet.length)} unmet`,
  );
}

// ---------------------------------------------------------------------------------------------
// The check-sum mode

/**
 * The period's rows of the chamber committees, counted by contributor form and transaction type:
 * counts only, no name and no figure of a filer. The Board publishes no report summary, so there
 * is no second source to compare (D-944).
 */
async function checkSum(
  ctx: RunContext,
  _args: CaptureArgs,
  fetcher: PipelineFetcher,
): Promise<void> {
  const period = lastCompletePeriod(ctx.today);
  const exports = await withSession(ctx, fetcher, (session) => exportBoth(ctx, session, 'both'));
  const committees = await readCommittees(exports.committees);
  const party = await partyCodes(exports.contributions, committees);
  const pass = await statsPass(exports.contributions, committees, party, period);
  print('summaries none');
  for (const [key, value] of Object.entries(
    sorted(pass.codes.chamberPeriodTransactionTypes ?? {}),
  )) {
    print(`period transaction_type ${key === '' ? '(none)' : key} ${String(value)}`);
  }
  for (const [key, value] of Object.entries(sorted(pass.codes.chamberPeriodClasses ?? {}))) {
    print(`period class ${key} ${String(value)}`);
  }
  print(`malformed_lines ${String(pass.counts.malformed)}`);
  print(`csv_errors ${String(pass.counts.csvErrors)}`);
}

// ---------------------------------------------------------------------------------------------
// The check-links mode

/** The IA scope's search page and the two dataset pages: status and final host of each. */
async function checkLinks(ctx: RunContext): Promise<void> {
  const entry = loadFundingFiles(repoRoot()).scopes.find(
    (scope) => scope.scope === iaEcdbEntry.state,
  );
  if (entry === undefined || entry.scope === 'federal') {
    print('no_scope_entry');
    throw new NoScopeEntry();
  }
  for (const url of [entry.state_site_url, IA_COMMITTEES_PAGE, IA_CONTRIBUTIONS_PAGE]) {
    const result = await ctx.fetcher.stream({ url, class: 'dataset' }, () =>
      Promise.resolve('abort'),
    );
    if (result.kind !== 'streamed') {
      print(`${result.kind}${'reason' in result ? ` ${result.reason}` : ''} ${new URL(url).host}`);
      continue;
    }
    print(`${String(result.status)} ${new URL(result.finalUrl).host}`);
  }
}

/** check-links found no IA scope entry; the tool exits 2 having made no request. */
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
      'usage: ia-ecdb-capture.ts <fixtures|statewide|check-sum|check-links> ...',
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

type Mode = (ctx: RunContext, args: CaptureArgs, fetcher: PipelineFetcher) => Promise<void>;

const MODES: Readonly<Record<string, Mode>> = {
  fixtures: captureFixtures,
  statewide: captureStatewide,
  'check-sum': checkSum,
  'check-links': checkLinks,
};

/** Runs one mode; 2 on a usage error, a refused capture, no IA scope entry, or the pipeline's home bucket. */
export async function runIaEcdbCapture(argv: readonly string[]): Promise<number> {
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
    !loadFundingFiles(repoRoot()).scopes.some((scope) => scope.scope === iaEcdbEntry.state)
  ) {
    print('no_scope_entry');
    return 2;
  }
  const env = loadEnv();
  if (env.DATA_BUCKET === HOME_BUCKET) {
    fail("ia-ecdb-capture never uses the pipeline's home");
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
    await mode(ctx, args, fetcher);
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
  process.exitCode = await runIaEcdbCapture(process.argv.slice(2));
}
