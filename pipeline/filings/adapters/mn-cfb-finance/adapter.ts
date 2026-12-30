// Minnesota Campaign Finance and Public Disclosure Board candidate committee registrations
// adapter (`mn-cfb-finance`): discovers the current public `Candidates` CSV download link on
// `https://cfb.mn.gov/reports-and-data/self-help/data-downloads/campaign-finance/`, streams the
// CSV strictly in memory (`transientStream: true`), drops all contributor columns (`Contributor`,
// `Contrib Reg Num`, `Contrib zip`, `Contrib Employer name`, etc.), and persists only a sanitized
// contact-free JSON snapshot of active principal campaign committees (`PCC`).
//
// Status: every row is labeled `committee_registered` (registered to raise money, not ballot
// qualification).
import { createHash } from 'node:crypto';
import { Readable } from 'node:stream';
import { novemberElectionDay } from '@citizenrun/rules';
import { looksPersonal } from '@citizenrun/shared';
import type { AllowedFilingRow, ElectionKind } from '@citizenrun/shared';
import type { Fetcher, StreamMeta, StreamResult } from '../../../lib/fetch/types.ts';
import {
  MN_CANDIDATE_RECIPIENT_TYPES,
  MN_CSV_MAX_BYTES,
  MN_DOWNLOADS_PAGE,
  MN_PAGE_MAX_BYTES,
  columnsOf,
  extractMnDownloadLink,
  parseMnDate,
  readMnCsv,
} from '../../../sources/states/mn-cfb.ts';
import { filingKey } from '../../filing-key.ts';
import { nameParts } from '../../name-parts.ts';
import { putRawSnapshot } from '../../raw-snapshot.ts';
import { FilingFetchError, FilingFormatError } from '../../types.ts';
import type {
  AdapterContext,
  FilingAdapter,
  ParseContext,
  ParseResult,
  ParsedFiling,
  RawSnapshot,
} from '../../types.ts';

export const MN_CFB_FINANCE_SOURCE_ID = 'mn-cfb-finance';
export const MN_CFB_FINANCE_STATE = 'MN';
export const MN_CFB_FINANCE_PAGE = MN_DOWNLOADS_PAGE;

/** Public recipient columns read in memory; contributor/donor columns are never read or stored. */
export const MN_CFB_FINANCE_COLUMNS = [
  'Recipient reg num',
  'Recipient',
  'Recipient type',
  'Receipt date',
  'Year',
] as const;

/** Contributor columns present in the upstream CSV that are never read or stored. */
export const MN_CFB_FORBIDDEN_COLUMNS: readonly string[] = [
  'Contributor',
  'Contrib Reg Num',
  'Contrib zip',
  'Contrib Employer name',
  'Amount',
];

const OFFICE_TITLES: Readonly<Record<string, string>> = {
  House: 'State Representative',
  Senate: 'State Senator',
  Gov: 'Governor',
  'Atty Gen': 'Attorney General',
  'Sec of State': 'Secretary of State',
  'State Aud': 'State Auditor',
  'Sup Court': 'Supreme Court Justice',
  'App Court': 'Court of Appeals Judge',
  'Dist Court': 'District Court Judge',
};

const OFFICE_WORDS = Object.keys(OFFICE_TITLES)
  .sort((a, b) => b.length - a.length || (a < b ? -1 : a > b ? 1 : 0))
  .map((word) => word.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&').replace(/ /gu, '\\s+'))
  .join('|');
const COMMITTEE_SEAT_RE = new RegExp(`^(.*\\S)\\s+(${OFFICE_WORDS})\\s+Committee$`, 'iu');
const REG_NUM_RE = /^[0-9]{1,10}$/u;
const YEAR_RE = /^[0-9]{4}$/u;

/** One contact-free principal campaign committee record persisted in the sanitized snapshot. */
export type MnCfbCommitteeRecord = {
  readonly regNum: string;
  readonly candidateName: string;
  readonly officeCode: string;
  readonly officeTitle: string;
  readonly latestYear: number;
  readonly latestReceiptDate: string | null;
};

type SanitizedSnapshot = {
  readonly version: 1;
  readonly records: readonly MnCfbCommitteeRecord[];
};

function clean(text: string | null | undefined): string {
  return (text ?? '').replace(/\s+/gu, ' ').trim();
}

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

function canonicalOfficeCode(word: string): string | null {
  const folded = clean(word).toLowerCase();
  for (const key of Object.keys(OFFICE_TITLES)) {
    if (key.toLowerCase() === folded) return key;
  }
  return null;
}

/** Parses a Minnesota CFB registered committee name such as `"Rivera, Alex House Committee"`. */
export function parseMnCommitteeSeat(recipientName: string): {
  readonly candidateName: string;
  readonly officeCode: string;
  readonly officeTitle: string;
} | null {
  const match = COMMITTEE_SEAT_RE.exec(clean(recipientName));
  if (match === null) return null;
  const officeCode = canonicalOfficeCode(match[2] ?? '');
  if (officeCode === null) return null;
  const officeTitle = OFFICE_TITLES[officeCode];
  const candidateName = clean(match[1]);
  if (officeTitle === undefined || candidateName === '') return null;
  return { candidateName, officeCode, officeTitle };
}

/**
 * Extracts deduplicated, contact-free principal campaign committee (`PCC`) registrations from a
 * Minnesota CFB candidates CSV stream in memory. All contributor columns are ignored and discarded.
 */
export async function extractMnCfbCommitteesFromStream(
  body: Readable,
  minYear: number,
): Promise<readonly MnCfbCommitteeRecord[]> {
  type Accumulator = {
    names: Map<string, { rows: number; latestDate: string }>;
    latestYear: number;
    latestReceiptDate: string | null;
  };
  const byReg = new Map<string, Accumulator>();
  const counts = { malformed: 0, csvErrors: 0 };
  let cols: ReturnType<typeof columnsOf> | null = null;

  const missing = await readMnCsv(
    body,
    counts,
    (header) => {
      cols = columnsOf(header, MN_CFB_FINANCE_COLUMNS);
      return cols.missing;
    },
    (record) => {
      if (cols === null) return;
      const recipientType = clean(record[cols.at('Recipient type')]);
      if (!MN_CANDIDATE_RECIPIENT_TYPES.includes(recipientType)) return;
      const regNum = clean(record[cols.at('Recipient reg num')]);
      if (!REG_NUM_RE.test(regNum)) return;
      const recipient = clean(record[cols.at('Recipient')]);
      if (recipient === '') return;

      const receiptDate = parseMnDate(clean(record[cols.at('Receipt date')]));
      const yearRaw = clean(record[cols.at('Year')]);
      const year = YEAR_RE.test(yearRaw)
        ? Number(yearRaw)
        : receiptDate !== null
          ? Number(receiptDate.slice(0, 4))
          : 0;
      if (year < minYear) return;

      let acc = byReg.get(regNum);
      if (acc === undefined) {
        acc = { names: new Map(), latestYear: year, latestReceiptDate: receiptDate };
        byReg.set(regNum, acc);
      }
      if (year > acc.latestYear) {
        acc.latestYear = year;
      }
      if (
        receiptDate !== null &&
        (acc.latestReceiptDate === null || receiptDate > acc.latestReceiptDate)
      ) {
        acc.latestReceiptDate = receiptDate;
      }
      const seen = acc.names.get(recipient) ?? { rows: 0, latestDate: '' };
      seen.rows += 1;
      if (receiptDate !== null && receiptDate > seen.latestDate) {
        seen.latestDate = receiptDate;
      }
      acc.names.set(recipient, seen);
    },
  );

  if (missing !== null) {
    throw new FilingFormatError(`Minnesota CFB CSV missing required column ${missing}`);
  }

  const records: MnCfbCommitteeRecord[] = [];
  for (const [regNum, acc] of byReg) {
    let chosenName: string | null = null;
    let bestRows = -1;
    let bestDate = '';
    for (const [name, meta] of [...acc.names].sort(([a], [b]) => byteOrder(a, b))) {
      if (meta.rows > bestRows || (meta.rows === bestRows && meta.latestDate > bestDate)) {
        chosenName = name;
        bestRows = meta.rows;
        bestDate = meta.latestDate;
      }
    }
    if (chosenName === null) continue;
    const seat = parseMnCommitteeSeat(chosenName);
    if (seat === null) continue;
    records.push({
      regNum,
      candidateName: seat.candidateName,
      officeCode: seat.officeCode,
      officeTitle: seat.officeTitle,
      latestYear: acc.latestYear,
      latestReceiptDate: acc.latestReceiptDate,
    });
  }

  records.sort((a, b) => a.regNum.length - b.regNum.length || byteOrder(a.regNum, b.regNum));
  return records;
}

/** Convenience helper for extracting committee records from CSV bytes in memory. */
export function extractMnCfbCommittees(
  raw: Uint8Array,
  minYear: number,
): Promise<readonly MnCfbCommitteeRecord[]> {
  return extractMnCfbCommitteesFromStream(
    Readable.from([Buffer.from(raw.buffer, raw.byteOffset, raw.length)]),
    minYear,
  );
}

const MN_LOCAL_OFFICE_RE =
  /\b(?:mayor|city\s+council|town\s+council|council(?:or|lor|member)?|municipal|city|town|township|village|school\s+board|board\s+of\s+education|county|sheriff|auditor[- ]treasurer|county\s+attorney|park\s+board|soil\s+and\s+water)\b/iu;
const MN_STATE_OR_FEDERAL_OFFICE_RE =
  /\b(?:state\s+representative|state\s+senator|governor|lieutenant\s+governor|attorney\s+general|secretary\s+of\s+state|state\s+auditor|supreme\s+court|court\s+of\s+appeals|district\s+court\s+judge|u\.?s\.?\s+(?:senat(?:e|or)|rep(?:resentative)?|house|congress)|united\s+states)\b/iu;

function isMnStateOrFederalOffice(officeTitle: string): boolean {
  const norm = clean(officeTitle);
  if (MN_LOCAL_OFFICE_RE.test(norm)) return false;
  return MN_STATE_OR_FEDERAL_OFFICE_RE.test(norm);
}

/**
 * Maps a committee's latest active year to its election day. Odd years are rounded up to the next
 * even year ONLY for state/federal offices — never for local/municipal/school/county offices.
 */
export function mnElectionForYear(
  latestYear: number,
  officeTitle?: string,
): {
  readonly date: string;
  readonly kind: ElectionKind;
} {
  const shouldRoundUp = officeTitle === undefined ? true : isMnStateOrFederalOffice(officeTitle);
  const cycleYear = shouldRoundUp && latestYear % 2 !== 0 ? latestYear + 1 : latestYear;
  return { date: novemberElectionDay(cycleYear), kind: 'general' };
}

export type MnCfbFinanceCounts = {
  readonly pastElection: number;
};

export type MnCfbParseResult = ParseResult & { readonly counts: MnCfbFinanceCounts };

/** Parses contact-free Minnesota CFB committee records into allow-listed `ParsedFiling` rows. */
export function parseMnCfbCommitteeRecords(
  records: readonly MnCfbCommitteeRecord[],
  parse: ParseContext,
  sourceUrl: string = MN_CFB_FINANCE_PAGE,
): MnCfbParseResult {
  const filings = new Map<string, ParsedFiling>();
  const counts = { pastElection: 0 };
  let errors = 0;

  for (const rec of records) {
    const name = clean(rec.candidateName);
    const officeTitle = clean(rec.officeTitle);
    if (name === '' || officeTitle === '' || !Number.isInteger(rec.latestYear)) {
      errors += 1;
      continue;
    }

    const election = mnElectionForYear(rec.latestYear, officeTitle);
    if (election.date < parse.today) {
      counts.pastElection += 1;
      continue;
    }

    const nameFormat = name.includes(',') ? 'last_first' : 'first_last';
    const row: AllowedFilingRow = {
      name,
      ...nameParts(name, nameFormat),
      office_text: officeTitle,
      district_text: null,
      jurisdiction_text: null,
      party: null,
      filed_on: null,
      status: 'committee_registered',
      election_date: election.date,
      source_url: sourceUrl,
    };

    if (Object.values(row).some((value) => typeof value === 'string' && looksPersonal(value))) {
      errors += 1;
      continue;
    }

    const key = filingKey({
      state: MN_CFB_FINANCE_STATE,
      source: MN_CFB_FINANCE_SOURCE_ID,
      electionDate: row.election_date,
      officeText: row.office_text,
      rawName: row.name,
    });
    const existing = filings.get(key);
    if (existing === undefined) {
      filings.set(key, {
        row,
        electionKind: election.kind,
        officeHint: null,
        facts: [],
      });
    } else if (JSON.stringify(existing.row) !== JSON.stringify(row)) {
      errors += 1;
    }
  }

  return {
    rows: [...filings.values()],
    errors,
    partyLabels: [],
    statusLabels: ['committee_registered'],
    counts,
    withheld: counts.pastElection,
  };
}

/** Parses the sanitized JSON snapshot stored by `fetchMnCfbFinance`. */
export function parseMnCfbFinance(raw: Uint8Array, parse: ParseContext): MnCfbParseResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder('utf-8').decode(raw));
  } catch {
    throw new FilingFormatError('Minnesota CFB finance snapshot is not valid JSON');
  }
  if (
    typeof parsed !== 'object' ||
    parsed === null ||
    (parsed as { version?: unknown }).version !== 1 ||
    !Array.isArray((parsed as { records?: unknown }).records)
  ) {
    throw new FilingFormatError('Minnesota CFB finance snapshot does not match version 1 schema');
  }
  return parseMnCfbCommitteeRecords((parsed as SanitizedSnapshot).records, parse);
}

function streamError(result: Exclude<StreamResult, { kind: 'streamed' }>): FilingFetchError {
  switch (result.kind) {
    case 'disallowed':
      return new FilingFetchError('disallowed');
    case 'challenge':
      return new FilingFetchError('challenge');
    case 'error':
    case 'not_modified':
      return new FilingFetchError('fetch_failed');
  }
}

async function fetchIndexHtml(fetcher: Fetcher): Promise<string> {
  const chunks: Buffer[] = [];
  const result = await fetcher.stream(
    {
      url: MN_CFB_FINANCE_PAGE,
      class: 'adapter',
      state: MN_CFB_FINANCE_STATE,
      purpose: `index:${MN_CFB_FINANCE_SOURCE_ID}`,
      maxBytes: MN_PAGE_MAX_BYTES,
      transientStream: true,
    },
    async (body, meta: StreamMeta) => {
      if (meta.status !== 200) return 'abort';
      for await (const chunk of body as AsyncIterable<Uint8Array>) {
        chunks.push(Buffer.from(chunk));
      }
      return 'done';
    },
  );
  if (result.kind !== 'streamed') throw streamError(result);
  if (result.aborted || result.status !== 200) throw new FilingFetchError('fetch_failed');
  return Buffer.concat(chunks).toString('utf8');
}

/**
 * Fetches the Minnesota CFB data downloads page, resolves the current Candidates CSV link, streams
 * the CSV strictly in memory (`transientStream: true`), drops all contributor columns, and writes
 * only the sanitized JSON snapshot of active principal campaign committees when changed.
 */
export async function fetchMnCfbFinance(
  ctx: AdapterContext,
  fetcher: Fetcher,
): Promise<RawSnapshot | null> {
  const html = await fetchIndexHtml(fetcher);
  const downloadUrl = extractMnDownloadLink(html, MN_CFB_FINANCE_PAGE);
  if (downloadUrl === null) {
    throw new FilingFetchError(
      'fetch_failed',
      'Minnesota CFB candidates CSV download link missing',
    );
  }

  const currentYear = Number(ctx.parse.today.slice(0, 4));
  const minYear = Math.max(2015, currentYear - 1);
  let records: readonly MnCfbCommitteeRecord[] = [];
  let status = 200;

  const result = await fetcher.stream(
    {
      url: downloadUrl,
      class: 'adapter',
      state: MN_CFB_FINANCE_STATE,
      purpose: `stream:${MN_CFB_FINANCE_SOURCE_ID}`,
      maxBytes: MN_CSV_MAX_BYTES,
      transientStream: true,
    },
    async (body, meta: StreamMeta) => {
      status = meta.status;
      if (meta.status !== 200) return 'abort';
      records = await extractMnCfbCommitteesFromStream(body, minYear);
      return 'done';
    },
  );
  if (result.kind !== 'streamed') throw streamError(result);
  if (result.aborted || result.status !== 200) throw new FilingFetchError('fetch_failed');

  const payload: SanitizedSnapshot = { version: 1, records };
  const bodyBytes = Buffer.from(JSON.stringify(payload), 'utf8');
  const sha256 = createHash('sha256').update(bodyBytes).digest('hex');

  if (ctx.previous !== null && ctx.previous.sha256 === sha256) {
    return null;
  }

  return putRawSnapshot(ctx.run.bucket, {
    state: MN_CFB_FINANCE_STATE,
    source: MN_CFB_FINANCE_SOURCE_ID,
    now: ctx.run.now,
    ext: 'txt',
    body: bodyBytes,
    url: downloadUrl,
    status,
    parts: [MN_CFB_FINANCE_PAGE, downloadUrl],
  });
}

export function createMnCfbFinance(deps: { readonly fetcher: Fetcher | null }): FilingAdapter {
  return {
    id: MN_CFB_FINANCE_SOURCE_ID,
    state: MN_CFB_FINANCE_STATE,
    class: 'single_file',
    conditional: false,
    coversLocalOffices: false,
    fetch: (ctx) => fetchMnCfbFinance(ctx, deps.fetcher ?? ctx.run.fetcher),
    parse: parseMnCfbFinance,
  };
}

/** Registered Minnesota CFB candidate committee registrations adapter (zero PII retained). */
export const mnCfbFinance: FilingAdapter = createMnCfbFinance({ fetcher: null });
