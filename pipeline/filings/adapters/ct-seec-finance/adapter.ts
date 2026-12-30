// Connecticut State Elections Enforcement Commission (SEEC) eCRIS candidate committee
// registrations adapter (`ct-seec-finance`): reads the public eCRIS bulk downloads index at
// `https://seec.ct.gov/Portal/eCRIS/CurPreYears` over plain HTTP, selects upcoming election-year
// candidate/exploratory committee bulk files (preferring CSV over XLSX), streams each file
// strictly in memory (`transientStream: true`), drops ALL contributor/donor columns (`Contributor
// Name`, `Contributor First Name`, `Contributor Last Name`, `Employer`, `Occupation`, `zip`,
// `Amount`, etc.), and writes only a contact-free deduplicated JSON snapshot of candidate
// committees.
//
// Status: every row is labeled `committee_registered` (registered to raise money, not ballot
// qualification).
import { createHash } from 'node:crypto';
import { Readable } from 'node:stream';
import { load } from 'cheerio';
import { novemberElectionDay } from '@citizenrun/rules';
import { looksPersonal } from '@citizenrun/shared';
import type { AllowedFilingRow, ElectionKind } from '@citizenrun/shared';
import type { Fetcher, StreamMeta, StreamResult } from '../../../lib/fetch/types.ts';
import {
  CT_CANDIDATE_COMMITTEE_TYPE,
  CT_DOWNLOADS_HOST,
  CT_DOWNLOADS_PAGE,
  CT_FILE_MAX_BYTES,
  CT_PAGE_MAX_BYTES,
  columnsOf,
  readCtCsv,
  readCtXlsx,
} from '../../../sources/states/ct-seec.ts';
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

export const CT_SEEC_FINANCE_SOURCE_ID = 'ct-seec-finance';
export const CT_SEEC_FINANCE_STATE = 'CT';
export const CT_SEEC_FINANCE_PAGE = CT_DOWNLOADS_PAGE;

/** Public candidate-committee columns read in memory; all contributor columns are ignored. */
export const CT_SEEC_FINANCE_COLUMNS = [
  'Committee ID',
  'Committee Type',
  'Candidate First Name',
  'Candidate Last Name',
  'Office Sought',
  'District',
] as const;

/** Contributor/donor columns present in eCRIS files that must never be mapped, logged, or stored. */
export const CT_SEEC_FORBIDDEN_COLUMNS: readonly string[] = [
  'Contributor Name',
  'Contributor First Name',
  'Contributor Last Name',
  'Employer',
  'Occupation',
  'zip',
  'Amount',
];

const RECEIPTS_LINK_RE =
  /\/ecrisreporting\/Data\/eCrisDownloads\/exportdatafiles\/Receipts(\d{4})ElectionYearCandidateExploratoryCommittees\.(csv|xlsx)$/iu;
const COMMITTEE_ID_RE = /^\d{1,12}$/u;
const YEAR_RE = /^\d{4}$/u;
const DISTRICT_NUM_RE = /(\d{1,3})/u;

export type CtSeecDownloadLink = {
  readonly year: number;
  readonly format: 'csv' | 'xlsx';
  readonly url: string;
};

/** One contact-free candidate committee record stored in the sanitized snapshot. */
export type CtSeecCandidateRecord = {
  readonly committeeId: string;
  readonly firstName: string;
  readonly lastName: string;
  readonly officeSought: string;
  readonly district: string | null;
  readonly electionYear: number;
  readonly sourceUrl: string;
};

type SanitizedSnapshot = {
  readonly version: 1;
  readonly records: readonly CtSeecCandidateRecord[];
};

function clean(text: string | null | undefined): string {
  return (text ?? '').replace(/\s+/gu, ' ').trim();
}

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

/**
 * Extracts upcoming election-year candidate/exploratory bulk download links from the eCRIS
 * `CurPreYears` page (`year >= currentYear`), preferring CSV over XLSX for any year.
 */
export function ctSeecUpcomingDownloads(html: string, today: string): CtSeecDownloadLink[] {
  const minYear = Number(today.slice(0, 4));
  const $ = load(html);
  const byYear = new Map<number, CtSeecDownloadLink>();
  $('a[href]').each((_, el) => {
    const href = $(el).attr('href')?.trim();
    if (href === undefined || href === '') return;
    let url: URL;
    try {
      url = new URL(href, CT_SEEC_FINANCE_PAGE);
    } catch {
      return;
    }
    if (url.protocol !== 'https:' || url.hostname.toLowerCase() !== CT_DOWNLOADS_HOST) return;
    const match = RECEIPTS_LINK_RE.exec(url.pathname);
    if (match === null) return;
    const year = Number(match[1]);
    const format = (match[2]?.toLowerCase() ?? 'csv') as 'csv' | 'xlsx';
    if (!Number.isInteger(year) || year < minYear) return;
    const existing = byYear.get(year);
    if (existing === undefined || (existing.format === 'xlsx' && format === 'csv')) {
      byYear.set(year, { year, format, url: url.href });
    }
  });
  return [...byYear.values()].sort((a, b) => a.year - b.year);
}

/**
 * Extracts deduplicated, contact-free candidate committee records from a CT eCRIS CSV or XLSX
 * stream in memory. All contributor columns are discarded immediately and never persisted.
 */
export async function extractCtSeecCandidatesFromStream(
  body: Readable,
  format: 'csv' | 'xlsx',
  fallbackElectionYear: number,
  sourceUrl: string = CT_SEEC_FINANCE_PAGE,
): Promise<readonly CtSeecCandidateRecord[]> {
  const byKey = new Map<string, CtSeecCandidateRecord>();
  const counts = { malformed: 0, csvErrors: 0 };
  let cols: ReturnType<typeof columnsOf> | null = null;

  const onHeader = (header: readonly string[]): string | null => {
    cols = columnsOf(header, CT_SEEC_FINANCE_COLUMNS);
    return cols.missing;
  };

  const onRecord = (record: readonly string[]): void => {
    if (cols === null) return;
    if (clean(record[cols.at('Committee Type')]) !== CT_CANDIDATE_COMMITTEE_TYPE) return;
    const committeeId = clean(record[cols.at('Committee ID')]);
    if (!COMMITTEE_ID_RE.test(committeeId)) return;
    const firstName = clean(record[cols.at('Candidate First Name')]);
    const lastName = clean(record[cols.at('Candidate Last Name')]);
    const officeSought = clean(record[cols.at('Office Sought')]);
    if ((firstName === '' && lastName === '') || officeSought === '') return;

    const rawDistrict = clean(record[cols.at('District')]);
    const distMatch = DISTRICT_NUM_RE.exec(rawDistrict);
    const district =
      rawDistrict === '' || /^statewide$/iu.test(rawDistrict)
        ? null
        : distMatch !== null
          ? `District ${String(Number(distMatch[1]))}`
          : rawDistrict;

    const yearColIdx = cols.at('ElectionYear');
    const yearCell = yearColIdx >= 0 ? clean(record[yearColIdx]) : '';
    const electionYear = YEAR_RE.test(yearCell) ? Number(yearCell) : fallbackElectionYear;

    const dedupeKey = `${committeeId}|${String(electionYear)}`;
    if (!byKey.has(dedupeKey)) {
      byKey.set(dedupeKey, {
        committeeId,
        firstName,
        lastName,
        officeSought,
        district,
        electionYear,
        sourceUrl,
      });
    }
  };

  const missing =
    format === 'csv'
      ? await readCtCsv(body, counts, onHeader, onRecord)
      : await readCtXlsx(body, onHeader, onRecord);

  if (missing !== null) {
    throw new FilingFormatError(`Connecticut eCRIS file missing required column ${missing}`);
  }

  return [...byKey.values()].sort(
    (a, b) =>
      a.electionYear - b.electionYear ||
      a.committeeId.length - b.committeeId.length ||
      byteOrder(a.committeeId, b.committeeId),
  );
}

/** Convenience helper for extracting candidate committee records from bytes in memory. */
export function extractCtSeecCandidates(
  raw: Uint8Array,
  format: 'csv' | 'xlsx',
  fallbackElectionYear: number,
  sourceUrl: string = CT_SEEC_FINANCE_PAGE,
): Promise<readonly CtSeecCandidateRecord[]> {
  return extractCtSeecCandidatesFromStream(
    Readable.from([Buffer.from(raw.buffer, raw.byteOffset, raw.length)]),
    format,
    fallbackElectionYear,
    sourceUrl,
  );
}

export type CtSeecFinanceCounts = {
  readonly pastElection: number;
};

export type CtSeecParseResult = ParseResult & { readonly counts: CtSeecFinanceCounts };

/** Parses contact-free CT SEEC candidate records into allow-listed `ParsedFiling` rows. */
export function parseCtSeecCandidateRecords(
  records: readonly CtSeecCandidateRecord[],
  parse: ParseContext,
): CtSeecParseResult {
  const filings = new Map<string, ParsedFiling>();
  const counts = { pastElection: 0 };
  let errors = 0;

  for (const rec of records) {
    const fullName = clean(`${rec.firstName} ${rec.lastName}`);
    const officeSought = clean(rec.officeSought);
    if (fullName === '' || officeSought === '' || !Number.isInteger(rec.electionYear)) {
      errors += 1;
      continue;
    }

    const electionDate = novemberElectionDay(rec.electionYear);
    if (electionDate < parse.today) {
      counts.pastElection += 1;
      continue;
    }

    const district =
      rec.district === null || clean(rec.district) === '' ? null : clean(rec.district);
    const officeText = district === null ? officeSought : `${officeSought}, ${district}`;
    const electionKind: ElectionKind = 'general';

    const row: AllowedFilingRow = {
      name: fullName,
      ...nameParts(fullName, 'first_last'),
      office_text: officeText,
      district_text: district,
      jurisdiction_text: null,
      party: null,
      filed_on: null,
      status: 'committee_registered',
      election_date: electionDate,
      source_url: rec.sourceUrl,
    };

    if (Object.values(row).some((value) => typeof value === 'string' && looksPersonal(value))) {
      errors += 1;
      continue;
    }

    const key = filingKey({
      state: CT_SEEC_FINANCE_STATE,
      source: CT_SEEC_FINANCE_SOURCE_ID,
      electionDate: row.election_date,
      officeText: row.office_text,
      rawName: row.name,
    });
    const existing = filings.get(key);
    if (existing === undefined) {
      filings.set(key, {
        row,
        electionKind,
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

/** Parses the sanitized JSON snapshot stored by `fetchCtSeecFinance`. */
export function parseCtSeecFinance(raw: Uint8Array, parse: ParseContext): CtSeecParseResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder('utf-8').decode(raw));
  } catch {
    throw new FilingFormatError('Connecticut SEEC finance snapshot is not valid JSON');
  }
  if (
    typeof parsed !== 'object' ||
    parsed === null ||
    (parsed as { version?: unknown }).version !== 1 ||
    !Array.isArray((parsed as { records?: unknown }).records)
  ) {
    throw new FilingFormatError(
      'Connecticut SEEC finance snapshot does not match version 1 schema',
    );
  }
  return parseCtSeecCandidateRecords((parsed as SanitizedSnapshot).records, parse);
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
      url: CT_SEEC_FINANCE_PAGE,
      class: 'adapter',
      state: CT_SEEC_FINANCE_STATE,
      purpose: `index:${CT_SEEC_FINANCE_SOURCE_ID}`,
      maxBytes: CT_PAGE_MAX_BYTES,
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
 * Fetches the eCRIS downloads index page over plain HTTP, streams each upcoming election-year
 * candidate/exploratory committee bulk file in memory (`transientStream: true`), drops all
 * contributor columns, and writes only the contact-free JSON snapshot when changed.
 */
export async function fetchCtSeecFinance(
  ctx: AdapterContext,
  fetcher: Fetcher,
): Promise<RawSnapshot | null> {
  const html = await fetchIndexHtml(fetcher);
  const downloads = ctSeecUpcomingDownloads(html, ctx.parse.today);
  const merged = new Map<string, CtSeecCandidateRecord>();
  const parts: string[] = [CT_SEEC_FINANCE_PAGE];

  for (const file of downloads) {
    let extracted: readonly CtSeecCandidateRecord[] = [];
    const result = await fetcher.stream(
      {
        url: file.url,
        class: 'adapter',
        state: CT_SEEC_FINANCE_STATE,
        purpose: `stream:${CT_SEEC_FINANCE_SOURCE_ID}`,
        maxBytes: CT_FILE_MAX_BYTES,
        transientStream: true,
      },
      async (body, meta: StreamMeta) => {
        if (meta.status !== 200) return 'abort';
        extracted = await extractCtSeecCandidatesFromStream(
          body,
          file.format,
          file.year,
          CT_SEEC_FINANCE_PAGE,
        );
        return 'done';
      },
    );
    if (result.kind !== 'streamed') throw streamError(result);
    if (result.aborted || result.status !== 200) throw new FilingFetchError('fetch_failed');
    parts.push(file.url);
    for (const rec of extracted) {
      const key = `${rec.committeeId}|${String(rec.electionYear)}`;
      if (!merged.has(key)) {
        merged.set(key, rec);
      }
    }
  }

  const records = [...merged.values()].sort(
    (a, b) =>
      a.electionYear - b.electionYear ||
      a.committeeId.length - b.committeeId.length ||
      byteOrder(a.committeeId, b.committeeId),
  );
  const payload: SanitizedSnapshot = { version: 1, records };
  const bodyBytes = Buffer.from(JSON.stringify(payload), 'utf8');
  const sha256 = createHash('sha256').update(bodyBytes).digest('hex');

  if (ctx.previous !== null && ctx.previous.sha256 === sha256) {
    return null;
  }

  return putRawSnapshot(ctx.run.bucket, {
    state: CT_SEEC_FINANCE_STATE,
    source: CT_SEEC_FINANCE_SOURCE_ID,
    now: ctx.run.now,
    ext: 'txt',
    body: bodyBytes,
    url: CT_SEEC_FINANCE_PAGE,
    status: 200,
    parts,
  });
}

export function createCtSeecFinance(deps: { readonly fetcher: Fetcher | null }): FilingAdapter {
  return {
    id: CT_SEEC_FINANCE_SOURCE_ID,
    state: CT_SEEC_FINANCE_STATE,
    class: 'single_file',
    conditional: false,
    coversLocalOffices: false,
    fetch: (ctx) => fetchCtSeecFinance(ctx, deps.fetcher ?? ctx.run.fetcher),
    parse: parseCtSeecFinance,
  };
}

/** Registered Connecticut SEEC eCRIS candidate committee registrations adapter (zero PII retained). */
export const ctSeecFinance: FilingAdapter = createCtSeecFinance({ fetcher: null });
