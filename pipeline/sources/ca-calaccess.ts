// The California Secretary of State's CAL-ACCESS raw data export (PIPE-state-finance, D-324): the
// ending cash balance of each state-level candidate's newest Form 460 as officeholder cash. Cash is
// the balance the filer reported on the summary page (Form 460 line 16, "Ending cash balance"), for
// the period the cover page closes (THRU_DATE); nothing here adds amounts.
//
// The export is one zip of tab-separated files, about 1.6 GB, updated daily. Only two members are
// opened, each streamed line by line and never held whole: the campaign disclosure cover pages and
// the summary totals. The cover pages carry filers', candidates' and treasurers' cities, phones and
// emails; those columns are only in the header check and never read, and no name, amount or address
// is logged (D-084). The transaction files (contributions, expenditures, loans) are never opened.
import { createInterface } from 'node:readline';
import { Readable } from 'node:stream';
import { addDays } from '@citizenrun/rules';
import { IsoDateSchema, nameKey, normaliseOfficeText } from '@citizenrun/shared';
import { joinNameColumns, nameParts } from '../filings/name-parts.ts';
import { FilingFormatError } from '../filings/types.ts';
import type { ContestOffice } from '../filings/types.ts';
import { bucketKeys } from '../lib/bucket.ts';
import type { RunContext } from '../lib/runner.ts';
import { ZipEntryMissingError, openZipEntry } from '../lib/zip.ts';
import type { EditionRecord } from './dataset.ts';
import {
  EDITION_RECORD_FILE,
  EditionRecordSchema,
  datasetTempFile,
  readEditionRecord,
} from './dataset.ts';
import { dollarsToCents } from './fec.ts';
import type { FinanceAdapter, FinanceBalance } from './finance.ts';

export const SOURCE_IDS = ['ca-calaccess'] as const;

export const CA_CALACCESS_ID = 'ca-calaccess';

/** The export's dataset id under `datasets/`. */
export const CA_CALACCESS_DATASET = 'ca-calaccess';

/** The export, linked "CAL-ACCESS raw data (ZIP)" from the Secretary of State's raw data page. */
export const CA_CALACCESS_ZIP_URL = 'https://campaignfinance.cdn.sos.ca.gov/dbwebexport.zip';

/** The name the export is stored under in its edition. */
export const CA_CALACCESS_ZIP_FILE = 'dbwebexport.zip';

/**
 * The source page of every balance: the Secretary of State's page that publishes the export. The
 * per-committee pages of cal-access.sos.ca.gov are not linked: that host's robots.txt disallows
 * every path, so no page of it was read to confirm which address shows a committee.
 */
export const CA_CALACCESS_SOURCE_PAGE =
  'https://www.sos.ca.gov/campaign-lobbying/helpful-resources/raw-data-campaign-finance-and-lobbying-activity';

/** The largest export the download accepts (the export was 1,610,750,011 bytes on 2026-12-04). */
export const CA_CALACCESS_MAX_BYTES = 3_000_000_000;

/** An edition at most this many days old is read without a request. */
export const CA_CALACCESS_FRESH_DAYS = 6;

/** The zip member of the campaign disclosure cover pages. */
export const CA_CALACCESS_COVER_MEMBER = 'CalAccess/DATA/CVR_CAMPAIGN_DISCLOSURE_CD.TSV';

/** The zip member of the summary totals. */
export const CA_CALACCESS_SUMMARY_MEMBER = 'CalAccess/DATA/SMRY_CD.TSV';

/** The cover file's header as the export writes it (read from the export of 2026-12-04). */
export const CA_CALACCESS_COVER_COLUMNS: readonly string[] = Object.freeze([
  'FILING_ID',
  'AMEND_ID',
  'REC_TYPE',
  'FORM_TYPE',
  'FILER_ID',
  'ENTITY_CD',
  'FILER_NAML',
  'FILER_NAMF',
  'FILER_NAMT',
  'FILER_NAMS',
  'REPORT_NUM',
  'RPT_DATE',
  'STMT_TYPE',
  'LATE_RPTNO',
  'FROM_DATE',
  'THRU_DATE',
  'ELECT_DATE',
  'FILER_CITY',
  'FILER_ST',
  'FILER_ZIP4',
  'FILER_PHON',
  'FILER_FAX',
  'FILE_EMAIL',
  'MAIL_CITY',
  'MAIL_ST',
  'MAIL_ZIP4',
  'TRES_NAML',
  'TRES_NAMF',
  'TRES_NAMT',
  'TRES_NAMS',
  'TRES_CITY',
  'TRES_ST',
  'TRES_ZIP4',
  'TRES_PHON',
  'TRES_FAX',
  'TRES_EMAIL',
  'CMTTE_TYPE',
  'CONTROL_YN',
  'SPONSOR_YN',
  'PRIMFRM_YN',
  'BRDBASE_YN',
  'AMENDEXP_1',
  'AMENDEXP_2',
  'AMENDEXP_3',
  'RPT_ATT_CB',
  'CMTTE_ID',
  'REPORTNAME',
  'RPTFROMDT',
  'RPTTHRUDT',
  'EMPLBUS_CB',
  'BUS_NAME',
  'BUS_CITY',
  'BUS_ST',
  'BUS_ZIP4',
  'BUS_INTER',
  'BUSACT_CB',
  'BUSACTVITY',
  'ASSOC_CB',
  'ASSOC_INT',
  'OTHER_CB',
  'OTHER_INT',
  'CAND_NAML',
  'CAND_NAMF',
  'CAND_NAMT',
  'CAND_NAMS',
  'CAND_CITY',
  'CAND_ST',
  'CAND_ZIP4',
  'CAND_PHON',
  'CAND_FAX',
  'CAND_EMAIL',
  'BAL_NAME',
  'BAL_NUM',
  'BAL_JURIS',
  'OFFICE_CD',
  'OFFIC_DSCR',
  'JURIS_CD',
  'JURIS_DSCR',
  'DIST_NO',
  'OFF_S_H_CD',
  'SUP_OPP_CD',
  'EMPLOYER',
  'OCCUPATION',
  'SELFEMP_CB',
  'BAL_ID',
  'CAND_ID',
]);

/** The summary file's header as the export writes it (read from the export of 2026-12-04). */
export const CA_CALACCESS_SUMMARY_COLUMNS: readonly string[] = Object.freeze([
  'FILING_ID',
  'AMEND_ID',
  'LINE_ITEM',
  'REC_TYPE',
  'FORM_TYPE',
  'AMOUNT_A',
  'AMOUNT_B',
  'AMOUNT_C',
  'ELEC_DT',
]);

/** The form whose summary page states an ending cash balance. */
const FORM_460 = 'F460';

/** The Form 460 summary line "Ending cash balance". */
const ENDING_CASH_LINE = '16';

/**
 * The filer entity codes of a candidate's own campaign money (the Cal Format's cover-page values:
 * CAO candidate/officeholder, CTL controlled committee). A recipient, ballot-measure or other
 * committee that names a candidate does not hold the candidate's cash.
 */
const CANDIDATE_ENTITIES: ReadonlySet<string> = new Set(['CAO', 'CTL']);

/** Office jurisdiction codes of a local office; a statewide office code under one of them is not the state's office. */
const LOCAL_JURISDICTIONS: ReadonlySet<string> = new Set(['CIT', 'CTY', 'LOC']);

export type CaCalaccessOffice =
  | { readonly kind: 'statewide'; readonly title: string }
  | { readonly kind: 'district'; readonly layer: 'sldu' | 'sldl'; readonly max: number }
  | { readonly kind: 'board_of_equalization'; readonly max: number };

/**
 * The Cal Format's office codes of the state's elected executive and legislative offices, each with
 * the office of California's template it names. Judicial (SPM, APP), retirement board (PER) and
 * every local code have no entry: their balances are not read.
 */
export const CA_CALACCESS_OFFICES: Readonly<Record<string, CaCalaccessOffice>> = Object.freeze({
  GOV: { kind: 'statewide', title: 'Governor' },
  LTG: { kind: 'statewide', title: 'Lieutenant Governor' },
  SOS: { kind: 'statewide', title: 'Secretary of State' },
  CON: { kind: 'statewide', title: 'Controller' },
  TRE: { kind: 'statewide', title: 'Treasurer' },
  ATT: { kind: 'statewide', title: 'Attorney General' },
  INS: { kind: 'statewide', title: 'Insurance Commissioner' },
  SUP: { kind: 'statewide', title: 'Superintendent of Public Instruction' },
  BOE: { kind: 'board_of_equalization', max: 4 },
  SEN: { kind: 'district', layer: 'sldu', max: 40 },
  ASM: { kind: 'district', layer: 'sldl', max: 80 },
});

const STATE_KEY = 'state:CA';
const STATE_FIPS = '06';

/** The district number of a cell without leading zeros, when it is a number from 1 to `max`; else null. */
function districtNumber(cell: string, max: number): number | null {
  const match = /^0*(\d{1,3})$/u.exec(cell.trim());
  const number = match === null ? null : Number(match[1]);
  return number !== null && number >= 1 && number <= max ? number : null;
}

/** The office text of a cover page: `<office code>|<district number>`, the district empty for a statewide office. */
function officeTextOf(code: string, district: string): string | null {
  const office = Object.hasOwn(CA_CALACCESS_OFFICES, code) ? CA_CALACCESS_OFFICES[code] : undefined;
  if (office === undefined) {
    return null;
  }
  if (office.kind === 'statewide') {
    return `${code}|`;
  }
  const number = districtNumber(district, office.max);
  return number === null ? null : `${code}|${String(number)}`;
}

/**
 * Office text of a balance, `<office code>|<district number>` as this module writes it (`SEN|2`,
 * `TRE|`), to the slug of the one office of the state it names; null for any other text, for no
 * such office, or for several.
 */
export function resolveCaCalaccessOffice(
  officeText: string,
  offices: readonly ContestOffice[],
): string | null {
  const [code = '', district = ''] = officeText.split('|');
  const office = Object.hasOwn(CA_CALACCESS_OFFICES, code) ? CA_CALACCESS_OFFICES[code] : undefined;
  if (office === undefined) {
    return null;
  }
  let matches: readonly ContestOffice[];
  if (office.kind === 'statewide') {
    const title = normaliseOfficeText(office.title);
    matches = offices.filter(
      (candidate) =>
        !candidate.placeholder &&
        candidate.jurisdictionKey === STATE_KEY &&
        normaliseOfficeText(candidate.title) === title,
    );
  } else {
    const number = districtNumber(district, office.max);
    if (number === null) {
      return null;
    }
    if (office.kind === 'board_of_equalization') {
      const title = normaliseOfficeText(
        `Member, State Board of Equalization, District ${String(number)}`,
      );
      matches = offices.filter(
        (candidate) =>
          !candidate.placeholder &&
          candidate.jurisdictionKey === STATE_KEY &&
          normaliseOfficeText(candidate.title) === title,
      );
    } else {
      const officeTypeId = office.layer === 'sldu' ? 'state-senate' : 'state-house';
      const districtKey = `tiger:${office.layer}:${STATE_FIPS}${String(number).padStart(3, '0')}`;
      matches = offices.filter(
        (candidate) =>
          candidate.officeTypeId === officeTypeId && candidate.districtKey === districtKey,
      );
    }
  }
  return matches.length === 1 ? (matches[0]?.slug ?? null) : null;
}

/** A cell's `M/D/YYYY h:mm:ss AM` date as ISO, or null when it is not a real date. */
function isoDate(cell: string): string | null {
  const match = /^(\d{1,2})\/(\d{1,2})\/(\d{4})(?: \d{1,2}:\d{2}:\d{2} [AP]M)?$/u.exec(cell.trim());
  if (match === null) {
    return null;
  }
  const iso = `${match[3] ?? ''}-${(match[1] ?? '').padStart(2, '0')}-${(match[2] ?? '').padStart(2, '0')}`;
  return IsoDateSchema.safeParse(iso).success ? iso : null;
}

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

/** A tab-separated byte stream's records, header first; each record is the line split on tabs. */
async function* tsvRecords(bytes: AsyncIterable<Uint8Array>): AsyncIterable<readonly string[]> {
  const lines = createInterface({ input: Readable.from(bytes), crlfDelay: Infinity });
  for await (const line of lines) {
    yield line.split('\t');
  }
}

/** The column indexes of a header, after checking it equals the layout's; a difference fails the read. */
function checkHeader(
  header: readonly string[],
  expected: readonly string[],
): (name: string) => number {
  if (
    header.length !== expected.length ||
    header.some((column, index) => column.trim() !== expected[index])
  ) {
    throw new FilingFormatError('the header is not the layout of the CAL-ACCESS file');
  }
  return (name) => {
    const index = expected.indexOf(name);
    if (index === -1) {
      throw new FilingFormatError('the layout names a column its header lacks');
    }
    return index;
  };
}

function cellAt(record: readonly string[], index: number): string {
  return (record[index] ?? '').trim();
}

/** What a read skipped, by reason: counts only, for the log and the tests. */
export type CaCalaccessCounts = {
  /** Lines whose field count is not the header's (a text field broken over lines). */
  malformedLines: number;
  /** Candidate Form 460 filings of a state office, latest amendment, before the balance is read. */
  filings: number;
  /** Filings with a date and no readable line 16 for their latest amendment (a negative one is counted apart). */
  noBalance: number;
  /** Filings with a negative line 16. */
  negativeBalance: number;
  /** Filings whose period end is not a date, or is after today. */
  badPeriodEnd: number;
  /** Candidates and offices whose committees' newest reports share a period end and differ in balance. */
  ambiguous: number;
  /** Balances yielded. */
  balances: number;
};

export function emptyCaCalaccessCounts(): CaCalaccessCounts {
  return {
    malformedLines: 0,
    filings: 0,
    noBalance: 0,
    negativeBalance: 0,
    badPeriodEnd: 0,
    ambiguous: 0,
    balances: 0,
  };
}

/** The cover of a filing's latest amendment, or null when that amendment is not a candidate's state Form 460. */
type Cover = {
  readonly filerId: string;
  readonly filerName: string;
  readonly officeText: string;
  readonly periodEnd: string | null;
  readonly received: string;
};

type Amended = { readonly amend: number; readonly cover: Cover | null };

/** The name a cover page gives its candidate, written last name first; null when it names none. */
function candidateName(record: readonly string[], column: (name: string) => number): string | null {
  const last = cellAt(record, column('CAND_NAML'));
  if (last !== '') {
    return joinNameColumns({
      first: cellAt(record, column('CAND_NAMF')),
      middle: null,
      last,
      suffix: cellAt(record, column('CAND_NAMS')),
    });
  }
  // A candidate filing as the filer names itself in the filer columns.
  if (cellAt(record, column('ENTITY_CD')) === 'CAO') {
    return joinNameColumns({
      first: cellAt(record, column('FILER_NAMF')),
      middle: null,
      last: cellAt(record, column('FILER_NAML')),
      suffix: cellAt(record, column('FILER_NAMS')),
    });
  }
  return null;
}

/** Each Form 460 filing's latest amendment, with its cover when it is a candidate's for a state office. */
async function readCovers(
  bytes: AsyncIterable<Uint8Array>,
  today: string,
  counts: CaCalaccessCounts,
): Promise<Map<string, Amended>> {
  const filings = new Map<string, Amended>();
  let column: ((name: string) => number) | null = null;
  for await (const record of tsvRecords(bytes)) {
    if (column === null) {
      column = checkHeader(record, CA_CALACCESS_COVER_COLUMNS);
      continue;
    }
    if (record.length !== CA_CALACCESS_COVER_COLUMNS.length) {
      counts.malformedLines++;
      continue;
    }
    if (cellAt(record, column('FORM_TYPE')) !== FORM_460) {
      continue;
    }
    const filingId = cellAt(record, column('FILING_ID'));
    const amend = Number(cellAt(record, column('AMEND_ID')));
    if (filingId === '' || !Number.isSafeInteger(amend)) {
      counts.malformedLines++;
      continue;
    }
    const seen = filings.get(filingId);
    if (seen !== undefined && seen.amend >= amend) {
      continue;
    }
    filings.set(filingId, { amend, cover: coverOf(record, column, today) });
  }
  if (column === null) {
    throw new FilingFormatError('the cover file has no header');
  }
  for (const filing of filings.values()) {
    if (filing.cover !== null) {
      counts.filings++;
      if (filing.cover.periodEnd === null) {
        counts.badPeriodEnd++;
      }
    }
  }
  return filings;
}

function coverOf(
  record: readonly string[],
  column: (name: string) => number,
  today: string,
): Cover | null {
  if (!CANDIDATE_ENTITIES.has(cellAt(record, column('ENTITY_CD')).toUpperCase())) {
    return null;
  }
  const code = cellAt(record, column('OFFICE_CD')).toUpperCase();
  const office = Object.hasOwn(CA_CALACCESS_OFFICES, code) ? CA_CALACCESS_OFFICES[code] : undefined;
  if (
    office?.kind === 'statewide' &&
    LOCAL_JURISDICTIONS.has(cellAt(record, column('JURIS_CD')).toUpperCase())
  ) {
    return null;
  }
  const officeText = officeTextOf(code, cellAt(record, column('DIST_NO')));
  const filerName = candidateName(record, column);
  const filerId = cellAt(record, column('FILER_ID'));
  if (officeText === null || filerName === null || filerId === '') {
    return null;
  }
  const periodEnd = isoDate(cellAt(record, column('THRU_DATE')));
  return {
    filerId,
    filerName,
    officeText,
    periodEnd: periodEnd !== null && periodEnd <= today ? periodEnd : null,
    received: isoDate(cellAt(record, column('RPT_DATE'))) ?? '',
  };
}

/** Line 16 of each candidate filing's latest amendment, in cents, or `negative`; an unreadable amount is left out. */
async function readEndingBalances(
  bytes: AsyncIterable<Uint8Array>,
  filings: ReadonlyMap<string, Amended>,
  counts: CaCalaccessCounts,
): Promise<Map<string, number | 'negative'>> {
  const balances = new Map<string, number | 'negative'>();
  let column: ((name: string) => number) | null = null;
  for await (const record of tsvRecords(bytes)) {
    if (column === null) {
      column = checkHeader(record, CA_CALACCESS_SUMMARY_COLUMNS);
      continue;
    }
    if (record.length !== CA_CALACCESS_SUMMARY_COLUMNS.length) {
      counts.malformedLines++;
      continue;
    }
    if (
      cellAt(record, column('FORM_TYPE')) !== FORM_460 ||
      cellAt(record, column('LINE_ITEM')) !== ENDING_CASH_LINE
    ) {
      continue;
    }
    const filingId = cellAt(record, column('FILING_ID'));
    const filing = filings.get(filingId);
    if (filing?.cover === null || filing === undefined) {
      continue;
    }
    if (Number(cellAt(record, column('AMEND_ID'))) !== filing.amend) {
      continue;
    }
    const cents = dollarsToCents(cellAt(record, column('AMOUNT_A')));
    if (cents === null) {
      continue;
    }
    if (cents < 0) {
      counts.negativeBalance++;
      balances.set(filingId, 'negative');
      continue;
    }
    balances.set(filingId, cents);
  }
  if (column === null) {
    throw new FilingFormatError('the summary file has no header');
  }
  return balances;
}

type Report = {
  readonly filingId: string;
  readonly cover: Cover & { readonly periodEnd: string };
  readonly cents: number;
};

/** True when `a` is a newer report than `b`: a later period end, then a later filing date, then a higher filing id. */
function newer(a: Report, b: Report): boolean {
  if (a.cover.periodEnd !== b.cover.periodEnd) {
    return a.cover.periodEnd > b.cover.periodEnd;
  }
  if (a.cover.received !== b.cover.received) {
    return a.cover.received > b.cover.received;
  }
  return Number(a.filingId) > Number(b.filingId);
}

/** The candidate and office a committee's report belongs to: the name key of its candidate and its office text. */
function candidateKey(cover: Cover): string {
  const parts = nameParts(cover.filerName, 'last_first');
  return `${nameKey(parts.first_name, parts.last_name) ?? cover.filerName}|${cover.officeText}`;
}

/**
 * Pure, over the cover and summary byte streams of one export (each opened only when it is read):
 * per committee, its newest Form 460 with a readable ending cash balance (latest period end, then
 * latest filing date, then highest filing id; each filing at its latest amendment); then per
 * candidate and office, the newest of their committees' reports. When two committees' newest reports
 * share the newest period end and their balances differ, the candidate's cash is not known and no
 * balance is given. A period end after `today` is a data error and the report is skipped. Balances
 * come in name, then office text order.
 */
export async function* readCaCalaccessBalances(input: {
  readonly covers: () => Promise<AsyncIterable<Uint8Array>>;
  readonly summaries: () => Promise<AsyncIterable<Uint8Array>>;
  readonly today: string;
  readonly counts?: CaCalaccessCounts;
}): AsyncIterable<FinanceBalance> {
  const counts = input.counts ?? emptyCaCalaccessCounts();
  const filings = await readCovers(await input.covers(), input.today, counts);
  const endings = await readEndingBalances(await input.summaries(), filings, counts);

  const byCommittee = new Map<string, Report>();
  for (const [filingId, filing] of filings) {
    const cover = filing.cover;
    if (cover === null || cover.periodEnd === null) {
      continue;
    }
    const cents = endings.get(filingId);
    if (cents === 'negative') {
      continue;
    }
    if (cents === undefined) {
      counts.noBalance++;
      continue;
    }
    const report: Report = { filingId, cover: { ...cover, periodEnd: cover.periodEnd }, cents };
    const seen = byCommittee.get(cover.filerId);
    if (seen === undefined || newer(report, seen)) {
      byCommittee.set(cover.filerId, report);
    }
  }

  const byCandidate = new Map<string, Report[]>();
  for (const report of byCommittee.values()) {
    const key = candidateKey(report.cover);
    byCandidate.set(key, [...(byCandidate.get(key) ?? []), report]);
  }
  const out: FinanceBalance[] = [];
  for (const reports of byCandidate.values()) {
    const latest = reports.reduce((a, b) => (b.cover.periodEnd > a.cover.periodEnd ? b : a));
    const sameEnd = reports.filter((report) => report.cover.periodEnd === latest.cover.periodEnd);
    if (new Set(sameEnd.map((report) => report.cents)).size > 1) {
      counts.ambiguous++;
      continue;
    }
    const chosen = sameEnd.reduce((a, b) => (newer(b, a) ? b : a));
    out.push({
      filerName: chosen.cover.filerName,
      officeText: chosen.cover.officeText,
      endingBalanceCents: chosen.cents,
      reportDate: chosen.cover.periodEnd,
      sourceUrl: CA_CALACCESS_SOURCE_PAGE,
    });
  }
  out.sort((a, b) => byteOrder(a.filerName, b.filerName) || byteOrder(a.officeText, b.officeText));
  counts.balances += out.length;
  yield* out;
}

export type CaCalaccessEdition = {
  readonly edition: string;
  readonly objectKey: string;
  readonly sourceUrl: string;
};

/** The zip a record lists: the export's file name, else its only `.zip` file. */
function zipOfRecord(record: EditionRecord): string | null {
  if (record.files.some((entry) => entry.name === CA_CALACCESS_ZIP_FILE)) {
    return CA_CALACCESS_ZIP_FILE;
  }
  const zips = record.files.filter((entry) => entry.name.toLowerCase().endsWith('.zip'));
  return zips.length === 1 ? (zips[0]?.name ?? null) : null;
}

type StoredEdition = CaCalaccessEdition & {
  readonly record: EditionRecord;
  readonly file: string;
};

/** The newest edition under datasets/ca-calaccess/ whose record lists a zip that is stored, or null. */
async function newestEdition(ctx: RunContext): Promise<StoredEdition | null> {
  const prefix = `datasets/${CA_CALACCESS_DATASET}/`;
  const editions = new Set<string>();
  for await (const info of ctx.bucket.list(prefix)) {
    const edition = info.key.slice(prefix.length).split('/')[0];
    if (edition !== undefined && edition !== '') {
      editions.add(edition);
    }
  }
  for (const edition of [...editions].sort(byteOrder).reverse()) {
    const record = await readEditionRecord(ctx, CA_CALACCESS_DATASET, edition);
    const name = record === null ? null : zipOfRecord(record);
    if (record === null || name === null) {
      continue;
    }
    const objectKey = bucketKeys.dataset(CA_CALACCESS_DATASET, edition, name);
    if ((await ctx.bucket.head(objectKey)) !== null) {
      return { edition, objectKey, sourceUrl: record.source_url, record, file: name };
    }
  }
  return null;
}

function asEdition(stored: StoredEdition | null): CaCalaccessEdition | null {
  return stored === null
    ? null
    : { edition: stored.edition, objectKey: stored.objectKey, sourceUrl: stored.sourceUrl };
}

const HTML = /^text\/html\b/i;

/**
 * Newest edition under datasets/ca-calaccess/ when it is at most 6 days old; otherwise a conditional
 * download (dataset class, maxBytes 3_000_000_000, streamed to the bucket with fetcher.download) to
 * datasets/ca-calaccess/<ctx.today>/dbwebexport.zip. On not_modified, refusal, challenge or error:
 * the newest existing edition, else null.
 */
export async function ensureCaCalaccessEdition(
  ctx: RunContext,
): Promise<CaCalaccessEdition | null> {
  const newest = await newestEdition(ctx);
  const fresh =
    newest !== null &&
    IsoDateSchema.safeParse(newest.edition).success &&
    addDays(newest.edition, CA_CALACCESS_FRESH_DAYS) >= ctx.today;
  if (fresh) {
    ctx.log.info('ca_calaccess.edition', { edition: newest.edition, outcome: 'fresh' });
    return asEdition(newest);
  }
  const listed = newest?.record.files.find((entry) => entry.name === newest.file) ?? null;
  const partKey = bucketKeys.dataset(
    CA_CALACCESS_DATASET,
    ctx.today,
    `${CA_CALACCESS_ZIP_FILE}.part-${ctx.runId}`,
  );
  let result;
  try {
    result = await ctx.fetcher.download(
      {
        url: CA_CALACCESS_ZIP_URL,
        class: 'dataset',
        maxBytes: CA_CALACCESS_MAX_BYTES,
        ...(listed === null
          ? {}
          : { conditional: { etag: listed.etag, lastModified: listed.last_modified } }),
      },
      partKey,
    );
  } catch (error) {
    await ctx.bucket.delete([partKey]);
    throw error;
  }
  if (result.kind !== 'ok' || HTML.test(result.contentType ?? '')) {
    await ctx.bucket.delete([partKey]);
    ctx.log.info('ca_calaccess.edition', {
      edition: newest?.edition ?? null,
      outcome: 'kept',
      answer: result.kind === 'ok' ? 'page' : result.kind,
    });
    return asEdition(newest);
  }
  const part = await ctx.bucket.getStream(partKey);
  if (part === null) {
    return asEdition(newest);
  }
  const objectKey = bucketKeys.dataset(CA_CALACCESS_DATASET, ctx.today, CA_CALACCESS_ZIP_FILE);
  const written = await ctx.bucket.putStream(
    objectKey,
    part.body,
    result.contentType ?? 'application/zip',
  );
  await ctx.bucket.delete([partKey]);
  const record: EditionRecord = {
    dataset: CA_CALACCESS_DATASET,
    edition: ctx.today,
    downloaded_on: ctx.today,
    source_url: CA_CALACCESS_ZIP_URL,
    seeded: false,
    files: [
      {
        name: CA_CALACCESS_ZIP_FILE,
        url: CA_CALACCESS_ZIP_URL,
        sha256: written.sha256,
        bytes: written.bytes,
        etag: result.etag,
        last_modified: result.lastModified,
      },
    ],
  };
  await ctx.bucket.putJson(
    bucketKeys.dataset(CA_CALACCESS_DATASET, ctx.today, EDITION_RECORD_FILE),
    record,
    EditionRecordSchema,
  );
  ctx.log.info('ca_calaccess.edition', { edition: ctx.today, outcome: 'downloaded' });
  return { edition: ctx.today, objectKey, sourceUrl: CA_CALACCESS_ZIP_URL };
}

/** A member of the stored zip, opened as a stream; a missing member is a format error. */
async function openMember(path: string, member: string): Promise<AsyncIterable<Uint8Array>> {
  try {
    return await openZipEntry(path, member);
  } catch (error) {
    if (error instanceof ZipEntryMissingError) {
      throw new FilingFormatError('the zip has no member of the layout');
    }
    throw error;
  }
}

/** The CAL-ACCESS finance adapter. */
export function createCaCalaccessFinance(): FinanceAdapter {
  return {
    id: CA_CALACCESS_ID,
    state: 'CA',
    async *balances(ctx) {
      const edition = await ensureCaCalaccessEdition(ctx);
      if (edition === null) {
        return;
      }
      const temp = await datasetTempFile(ctx, edition.objectKey, '.zip');
      const counts = emptyCaCalaccessCounts();
      try {
        yield* readCaCalaccessBalances({
          covers: () => openMember(temp.path, CA_CALACCESS_COVER_MEMBER),
          summaries: () => openMember(temp.path, CA_CALACCESS_SUMMARY_MEMBER),
          today: ctx.today,
          counts,
        });
      } finally {
        await temp.remove();
      }
      ctx.log.info('ca_calaccess.balances', { edition: edition.edition, ...counts });
    },
    // The export's statements of intention (Form 501) are not read: no registration comes from here.
    async *registrations() {},
  };
}

export const caCalaccessFinance: FinanceAdapter = createCaCalaccessFinance();
