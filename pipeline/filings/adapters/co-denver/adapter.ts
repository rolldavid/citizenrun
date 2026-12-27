// City and County of Denver Clerk & Recorder 2027 Municipal Candidate tracking adapter.
// Reads the single official HTML table on denvergov.org (Candidate-and-Initiative-Tracking):
// columns are 2027 Municipal Candidates, Office, Affidavit Filed, Candidate Forms,
// Fair Elections Fund Status, Petitions Issued, Petitions Submitted, Qualified for Ballot?.
// Status rules:
// - '(Withdrawn)' after the candidate name -> status 'withdrawn' (suffix stripped from name)
// - 'Yes' in Qualified for Ballot? -> status 'qualified'
// - all other active entries -> status 'filed'
import { load } from 'cheerio';
import { looksPersonal } from '@citizenrun/shared';
import type { AllowedFilingRow, CandidacyStatusFromFiling } from '@citizenrun/shared';
import { decodeHtml } from '../../../crawlers/text-decode.ts';
import type { Fetcher, FetchResult } from '../../../lib/fetch/types.ts';
import { filingKey } from '../../filing-key.ts';
import { nameParts } from '../../name-parts.ts';
import { rawSnapshotKey, recordRawSnapshot } from '../../raw-snapshot.ts';
import { FilingFetchError, FilingFormatError } from '../../types.ts';
import type {
  AdapterContext,
  FilingAdapter,
  ParseResult,
  ParsedFiling,
  RawSnapshot,
} from '../../types.ts';

export const CO_DENVER_SOURCE_ID = 'co-denver-candidates';
export const CO_DENVER_STATE = 'CO';
export const CO_DENVER_ELECTION_DATE = '2027-04-06';

export const CO_DENVER_URL =
  'https://www.denvergov.org/Government/Agencies-Departments-Offices/Agencies-Departments-Offices-Directory/Denver-Clerk-and-Recorder/Elections-Division/Campaign-Candidate-Resources/Candidate-and-Initiative-Tracking';

/** Expected header headings of Denver's 2027 Municipal Candidates HTML table, in order. */
export const CO_DENVER_HEADERS: readonly string[] = [
  '2027 Municipal Candidates',
  'Office',
  'Affidavit Filed',
  'Candidate Forms',
  'Fair Elections Fund Status',
  'Petitions Issued',
  'Petitions Submitted',
  'Qualified for Ballot?',
];

const WITHDRAWN_SUFFIX_RE = /\s*\(withdrawn\)\s*$/iu;
const COUNCIL_DISTRICT_RE = /^city council district (\d{1,2})$/iu;
const COUNCIL_AT_LARGE_RE = /^city council at-large(?:\s+seat\s+[ab])?$/iu;

function clean(text: string | null | undefined): string {
  return (text ?? '').normalize('NFKC').replace(/\s+/gu, ' ').trim();
}

function fold(text: string): string {
  return clean(text).toLowerCase();
}

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/** Parses Denver's `M/D/YY` or `M/D/YYYY` date cells into ISO `YYYY-MM-DD`, or `null` for blanks/dashes. */
export function parseDenverDate(raw: string): string | null {
  const value = clean(raw);
  if (value === '' || /^-+$/u.test(value)) return null;
  const match = /^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})$/u.exec(value);
  if (match === null) return null;
  const month = Number(match[1]);
  const day = Number(match[2]);
  const yearRaw = match[3] ?? '';
  const year = yearRaw.length === 2 ? 2000 + Number(yearRaw) : Number(yearRaw);
  if (month < 1 || month > 12 || day < 1 || day > daysInMonth(year, month)) {
    return null;
  }
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/** Maps a Denver tracking-table office label to its canonical office slug, or `null` if unknown. */
export function mapDenverOfficeSlug(officeText: string): {
  readonly officeSlug: string | null;
  readonly districtText: string | null;
} {
  const folded = fold(officeText);
  if (folded === 'mayor') {
    return { officeSlug: 'co-denver-city-mayor', districtText: null };
  }
  if (folded === 'auditor') {
    return { officeSlug: 'co-denver-city-auditor', districtText: null };
  }
  if (folded === 'clerk & recorder' || folded === 'clerk and recorder') {
    return { officeSlug: 'co-denver-city-denver-clerk-and-recorder', districtText: null };
  }
  if (COUNCIL_AT_LARGE_RE.test(folded)) {
    const seatMatch = /seat\s+([ab])$/iu.exec(folded);
    return {
      officeSlug: 'co-denver-city-council-at-large',
      districtText:
        seatMatch !== null ? `At-Large Seat ${seatMatch[1]?.toUpperCase() ?? ''}` : 'At-Large',
    };
  }
  const districtMatch = COUNCIL_DISTRICT_RE.exec(folded);
  if (districtMatch !== null) {
    const n = Number(districtMatch[1]);
    if (n >= 1 && n <= 11) {
      return {
        officeSlug: `co-denver-city-council-district-${String(n)}`,
        districtText: `District ${String(n)}`,
      };
    }
  }
  return { officeSlug: null, districtText: null };
}

/** Resolves status and clean name from Denver's candidate name cell and Qualified for Ballot? cell. */
export function resolveDenverCandidateStatus(
  rawName: string,
  qualifiedCell: string,
): {
  readonly name: string;
  readonly status: CandidacyStatusFromFiling;
  readonly statusLabel: string;
} {
  const cleanedName = clean(rawName);
  const qualified = fold(qualifiedCell);
  if (WITHDRAWN_SUFFIX_RE.test(cleanedName)) {
    return {
      name: clean(cleanedName.replace(WITHDRAWN_SUFFIX_RE, '')),
      status: 'withdrawn',
      statusLabel: 'Withdrawn',
    };
  }
  if (qualified === 'yes') {
    return {
      name: cleanedName,
      status: 'qualified',
      statusLabel: 'Yes',
    };
  }
  return {
    name: cleanedName,
    status: 'filed',
    statusLabel: clean(qualifiedCell) || 'Filed',
  };
}

/** Pure parser for the Denver Clerk & Recorder 2027 Municipal Candidates HTML table. */
export function parseCoDenverCandidates(raw: Uint8Array): ParseResult {
  const html = decodeHtml(raw, null);
  const $ = load(html);
  $('br').replaceWith(' ');

  const expectedHeader = CO_DENVER_HEADERS.map(fold);
  let dataRows: string[][] | null = null;

  for (const table of $('table').toArray()) {
    const tableRows = $(table)
      .find('tr')
      .toArray()
      .filter((tr) => $(tr).closest('table').get(0) === table)
      .map((tr) =>
        $(tr)
          .children('th,td')
          .toArray()
          .map((cell) => clean($(cell).text())),
      )
      .filter((cells) => cells.length > 0);
    const first = tableRows[0];
    if (
      first !== undefined &&
      first.length === expectedHeader.length &&
      first.every((cell, index) => fold(cell) === expectedHeader[index])
    ) {
      dataRows = tableRows.slice(1);
      break;
    }
  }

  if (dataRows === null) {
    throw new FilingFormatError('Denver 2027 Municipal Candidates table header not found');
  }

  const rows: ParsedFiling[] = [];
  const statusLabels = new Set<string>();
  const seen = new Map<string, string>();
  let errors = 0;

  for (const cells of dataRows) {
    if (cells.every((cell) => cell === '')) continue;
    if (cells.length !== expectedHeader.length) {
      errors += 1;
      continue;
    }

    const rawName = cells[0] ?? '';
    const officeText = cells[1] ?? '';
    const affidavitFiled = cells[2] ?? '';
    const qualifiedCell = cells[7] ?? '';

    const { name, status, statusLabel } = resolveDenverCandidateStatus(rawName, qualifiedCell);
    statusLabels.add(statusLabel);

    const filedOn = parseDenverDate(affidavitFiled);
    if (
      name === '' ||
      officeText === '' ||
      (affidavitFiled !== '' && !/^-+$/u.test(affidavitFiled) && filedOn === null)
    ) {
      errors += 1;
      continue;
    }

    const { officeSlug, districtText } = mapDenverOfficeSlug(officeText);
    const row: AllowedFilingRow = {
      name,
      ...nameParts(name, 'first_last'),
      office_text: officeText,
      district_text: districtText,
      jurisdiction_text: 'Denver',
      party: null,
      filed_on: filedOn,
      status,
      election_date: CO_DENVER_ELECTION_DATE,
      source_url: CO_DENVER_URL,
    };

    if (Object.values(row).some((value) => typeof value === 'string' && looksPersonal(value))) {
      errors += 1;
      continue;
    }

    const key = filingKey({
      state: CO_DENVER_STATE,
      source: CO_DENVER_SOURCE_ID,
      electionDate: row.election_date,
      officeText: row.office_text,
      rawName: row.name,
    });
    const serialized = JSON.stringify({ row, officeHint: officeSlug });
    const previous = seen.get(key);
    if (previous !== undefined) {
      if (previous !== serialized) errors += 1;
      continue;
    }
    seen.set(key, serialized);
    rows.push({
      row,
      electionKind: 'general',
      officeHint: officeSlug,
      facts: [],
    });
  }

  return {
    rows,
    errors,
    partyLabels: [],
    statusLabels: [...statusLabels].sort(byteOrder),
    ...(dataRows.length === 0 ? { listedEmpty: true } : {}),
  };
}

function fetchError(
  result: Exclude<FetchResult, { kind: 'ok' | 'not_modified' }>,
): FilingFetchError {
  switch (result.kind) {
    case 'disallowed':
      return new FilingFetchError('disallowed');
    case 'challenge':
      return new FilingFetchError('challenge');
    case 'error':
      return new FilingFetchError('fetch_failed');
  }
}

/** Downloads the official Denver candidate tracking HTML page into raw/filings/CO/. */
export async function fetchCoDenverCandidates(
  ctx: AdapterContext,
  fetcher: Fetcher,
): Promise<RawSnapshot | null> {
  const previous =
    ctx.previous !== null && ctx.previous.url === CO_DENVER_URL ? ctx.previous : null;
  const bodyKey = rawSnapshotKey(CO_DENVER_STATE, CO_DENVER_SOURCE_ID, ctx.run.now, 'html');
  const result = await fetcher.download(
    {
      url: CO_DENVER_URL,
      class: 'adapter',
      state: CO_DENVER_STATE,
      purpose: `snapshot:${CO_DENVER_SOURCE_ID}`,
      ...(previous !== null
        ? { conditional: { etag: previous.etag, lastModified: previous.lastModified } }
        : {}),
    },
    bodyKey,
  );
  if (result.kind === 'not_modified') {
    return null;
  }
  if (result.kind !== 'ok') {
    throw fetchError(result);
  }
  if (previous !== null && result.sha256 === previous.sha256) {
    await ctx.run.bucket.delete([bodyKey]);
    return null;
  }
  return recordRawSnapshot(ctx.run.bucket, {
    bodyKey,
    url: CO_DENVER_URL,
    fetchedAt: ctx.run.now.toISOString(),
    status: result.status,
    etag: result.etag,
    lastModified: result.lastModified,
    sha256: result.sha256,
    bytes: result.bytes,
  });
}

export function createCoDenverCandidates(deps: { fetcher: Fetcher | null }): FilingAdapter {
  return {
    id: CO_DENVER_SOURCE_ID,
    state: CO_DENVER_STATE,
    class: 'single_file',
    conditional: false,
    coversLocalOffices: true,
    fetch: (ctx) => fetchCoDenverCandidates(ctx, deps.fetcher ?? ctx.run.fetcher),
    parse: (raw) => parseCoDenverCandidates(raw),
  };
}

/** Registered City and County of Denver 2027 municipal candidate tracking adapter. */
export const coDenverCandidates: FilingAdapter = createCoDenverCandidates({ fetcher: null });
