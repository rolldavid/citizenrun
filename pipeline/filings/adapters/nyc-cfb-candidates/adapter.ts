// New York City Campaign Finance Board (NYC CFB) public candidate registrations adapter
// (`nyc-cfb-candidates`): reads the Board's public candidate / financial analysis open CSV from
// `nyccfb.info` strictly in memory (`transientStream: true`), strips all private contact, address,
// treasurer, donor, and intermediary columns before writing a contact-free v1 JSON snapshot, and
// emits `committee_registered`.
import { createHash } from 'node:crypto';
import { parse as parseCsv } from 'csv-parse/sync';
import { novemberElectionDay } from '@citizenrun/rules';
import { looksPersonal, normaliseOfficeText } from '@citizenrun/shared';
import type { AllowedFilingRow, ElectionKind } from '@citizenrun/shared';
import type { Fetcher, StreamMeta, StreamResult } from '../../../lib/fetch/types.ts';
import {
  NYC_JURISDICTION_NAME,
  NYC_LIBRARY_PAGE,
  nycDistrict,
  nycOfficeType,
} from '../../../sources/states/ny-nyccfb.ts';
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

export const NYC_CFB_SOURCE_ID = 'nyc-cfb-candidates';
export const NYC_CFB_STATE = 'NY';

export const NYC_CFB_CANDIDATES_PAGE = 'https://www.nyccfb.info/follow-the-money/candidates/';

/** Non-public / contact / donor columns stripped in memory and never stored. */
export const NYC_CFB_FORBIDDEN_COLUMNS: readonly string[] = [
  'STRNO',
  'STRNAME',
  'APARTMENT',
  'CITY',
  'STATE',
  'ZIP',
  'PHONE',
  'EMAIL',
  'TREASURER_NAME',
  'TREASURER_ADDRESS',
  'INTERMNAME',
  'INTSTRNO',
  'INTSTRNM',
];

const MAX_BYTES = 32_000_000;
const YEAR_RE = /^\d{4}$/u;
const ID_SUFFIX_RE = /\s*\(ID:[^)]*\)\s*$/u;
const SUMMARY_LINK_RE =
  /href\s*=\s*(?:"([^"]*\/datalibrary\/ec(\d{4})_financialanalysis\.csv)"|'([^']*\/datalibrary\/ec(\d{4})_financialanalysis\.csv)')/giu;

const OFFICE_LABELS: Readonly<Record<string, string>> = {
  '1': 'Mayor',
  '11': 'Mayor',
  MAYOR: 'Mayor',
  '2': 'Public Advocate',
  '22': 'Public Advocate',
  'PUBLIC ADVOCATE': 'Public Advocate',
  '3': 'Comptroller',
  '33': 'Comptroller',
  COMPTROLLER: 'Comptroller',
  '4': 'Borough President',
  '44': 'Borough President',
  'BOROUGH PRESIDENT': 'Borough President',
  '5': 'City Council',
  '55': 'City Council',
  'CITY COUNCIL': 'City Council',
};

const BOROUGH_NAMES: Readonly<Record<string, string>> = {
  M: 'Manhattan',
  K: 'Brooklyn',
  Q: 'Queens',
  X: 'Bronx',
  S: 'Staten Island',
};

/** One contact-free NYC CFB candidate registration record stored in the sanitized snapshot. */
export type NycCfbCandidateRecord = {
  readonly candId: string;
  readonly candidateName: string;
  readonly officeCode: string;
  readonly officeLabel: string;
  readonly district: string | null;
  readonly electionYear: number;
};

type SanitizedSnapshot = {
  readonly version: 1;
  readonly records: readonly NycCfbCandidateRecord[];
};

function clean(value: string | undefined): string {
  return (value ?? '').replace(/\s+/gu, ' ').trim();
}

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

function normaliseHeader(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, '_')
    .replace(/^_|_$/gu, '');
}

function pickCell(row: Readonly<Record<string, string>>, keys: readonly string[]): string {
  for (const key of keys) {
    const val = row[key];
    if (val !== undefined && val.trim() !== '') {
      return clean(val);
    }
  }
  return '';
}

function officeCodeFromRaw(rawOffice: string): string {
  const upper = rawOffice.trim().toUpperCase();
  if (upper === 'MAYOR') return '1';
  if (upper === 'PUBLIC ADVOCATE') return '2';
  if (upper === 'COMPTROLLER') return '3';
  if (upper === 'BOROUGH PRESIDENT') return '4';
  if (upper === 'CITY COUNCIL') return '5';
  return upper;
}

/** Resolves an NYC CFB candidate record to a single `ParseContext` office slug, or null. */
export function resolveNycCfbOffice(
  record: Pick<NycCfbCandidateRecord, 'officeCode' | 'officeLabel' | 'district'>,
  parse: ParseContext,
): string | null {
  const officeTypeId = nycOfficeType(record.officeCode);
  if (officeTypeId === null) return null;

  const active = parse.offices.filter((o) => !o.placeholder);
  const nycJurKeys = new Set(
    parse.jurisdictions
      .filter((j) => {
        const norm = normaliseOfficeText(j.name);
        return (
          norm === normaliseOfficeText(NYC_JURISDICTION_NAME) ||
          norm === 'new york' ||
          norm === 'new york city'
        );
      })
      .map((j) => j.key),
  );

  const candidates = active.filter((o) => {
    if (o.officeTypeId !== officeTypeId) return false;
    if (
      nycJurKeys.size > 0 &&
      officeTypeId !== 'county-executive' &&
      !nycJurKeys.has(o.jurisdictionKey)
    ) {
      return false;
    }
    const normTitle = normaliseOfficeText(o.title);
    if (record.officeLabel === 'Public Advocate') {
      return normTitle.includes('public advocate');
    }
    if (record.officeLabel === 'Comptroller') {
      return normTitle.includes('comptroller');
    }
    if (record.officeLabel === 'City Council' && record.district !== null) {
      return (
        normTitle.includes(`district ${record.district}`) ||
        normTitle.endsWith(` ${record.district}`)
      );
    }
    if (record.officeLabel === 'Borough President' && record.district !== null) {
      const boro = BOROUGH_NAMES[record.district] ?? record.district;
      return normTitle.includes(normaliseOfficeText(boro));
    }
    return true;
  });

  return candidates.length === 1 ? (candidates[0]?.slug ?? null) : null;
}

/** Discovers upcoming `EC<yyyy>_FinancialAnalysis.csv` URLs on the NYC CFB data library page. */
export function discoverNycCfbCsvUrls(html: string, minYear: number): string[] {
  const byYear = new Map<number, string>();
  for (const match of html.matchAll(SUMMARY_LINK_RE)) {
    const rawHref = (match[1] ?? match[3] ?? '').trim();
    const yearStr = match[2] ?? match[4] ?? '';
    if (!YEAR_RE.test(yearStr)) continue;
    const year = Number(yearStr);
    if (year < minYear) continue;
    try {
      const url = new URL(rawHref, NYC_LIBRARY_PAGE);
      if (url.hostname.toLowerCase() !== 'www.nyccfb.info') continue;
      url.protocol = 'https:';
      url.search = '';
      url.hash = '';
      if (!byYear.has(year)) {
        byYear.set(year, url.href);
      }
    } catch {
      continue;
    }
  }
  return [...byYear.entries()].sort(([a], [b]) => a - b).map(([, href]) => href);
}

/**
 * Extracts contact-free candidate records from an NYC CFB FinancialAnalysis or Candidate CSV
 * strictly in memory, ignoring all address/phone/email/donor/intermediary columns.
 */
export function extractNycCfbCandidatesFromCsv(
  csvText: string,
  minYear: number,
): NycCfbCandidateRecord[] {
  const trimmed = csvText.trim();
  if (trimmed === '') {
    throw new FilingFormatError('empty NYC CFB CSV body');
  }
  if (trimmed.startsWith('<')) {
    throw new FilingFormatError('expected NYC CFB CSV, received HTML');
  }
  let records: Record<string, string>[];
  try {
    records = parseCsv<Record<string, string>>(csvText, {
      columns: (header: string[]) => header.map(normaliseHeader),
      skip_empty_lines: true,
      relax_column_count: true,
      bom: true,
    });
  } catch {
    throw new FilingFormatError('NYC CFB response is not valid CSV');
  }

  const byKey = new Map<string, NycCfbCandidateRecord>();
  for (const raw of records) {
    const yearRaw = pickCell(raw, ['el_cycle', 'election', 'election_cycle', 'election_year']);
    if (!YEAR_RE.test(yearRaw)) continue;
    const electionYear = Number(yearRaw);
    if (electionYear < minYear) continue;

    const rawOffice = pickCell(raw, ['office', 'officecd', 'office_sought']);
    const officeCode = officeCodeFromRaw(rawOffice);
    if (nycOfficeType(officeCode) === null) continue;
    const officeLabel = OFFICE_LABELS[officeCode] ?? OFFICE_LABELS[rawOffice.toUpperCase()] ?? '';
    if (officeLabel === '') continue;

    const rawName = pickCell(raw, ['cand_name', 'candidate_name', 'recipname', 'name']).replace(
      ID_SUFFIX_RE,
      '',
    );
    const candidateName = clean(rawName);
    if (candidateName === '' || looksPersonal(candidateName)) continue;

    const candId =
      pickCell(raw, ['cand_id', 'recipid', 'candidate_id', 'id']) ||
      `NYC-${String(electionYear)}-${candidateName.toLowerCase()}`;
    const boroDist = pickCell(raw, ['boro_dist', 'district', 'borough_district']);
    const district = boroDist === '' ? null : nycDistrict(officeCode, boroDist);

    const key = `${String(electionYear)}|${candId}`;
    if (!byKey.has(key)) {
      byKey.set(key, {
        candId,
        candidateName,
        officeCode,
        officeLabel,
        district,
        electionYear,
      });
    }
  }

  return [...byKey.values()].sort(
    (a, b) =>
      a.electionYear - b.electionYear ||
      byteOrder(a.candId, b.candId) ||
      byteOrder(a.candidateName, b.candidateName),
  );
}

/** Parses sanitized NYC CFB candidate records into allow-listed `ParsedFiling` rows. */
export function parseNycCfbRecords(
  records: readonly NycCfbCandidateRecord[],
  parse: ParseContext,
): ParseResult {
  const filings = new Map<string, ParsedFiling>();
  const statusLabels = new Set<string>(['committee_registered']);
  let errors = 0;
  let withheld = 0;

  for (const rec of records) {
    const electionDate = novemberElectionDay(rec.electionYear);
    if (electionDate < parse.today) {
      withheld += 1;
      continue;
    }

    const nameFormat: 'last_first' | 'first_last' = rec.candidateName.includes(',')
      ? 'last_first'
      : 'first_last';
    const districtLabel =
      rec.officeLabel === 'City Council' && rec.district !== null
        ? `District ${rec.district}`
        : rec.officeLabel === 'Borough President' && rec.district !== null
          ? (BOROUGH_NAMES[rec.district] ?? rec.district)
          : null;
    const officeText = [rec.officeLabel, districtLabel]
      .filter((part): part is string => part !== null)
      .join(' - ');

    const row: AllowedFilingRow = {
      name: rec.candidateName,
      ...nameParts(rec.candidateName, nameFormat),
      office_text: officeText,
      district_text: rec.district,
      jurisdiction_text: NYC_JURISDICTION_NAME,
      party: null,
      filed_on: null,
      status: 'committee_registered',
      election_date: electionDate,
      source_url: NYC_CFB_CANDIDATES_PAGE,
    };

    if (Object.values(row).some((v) => typeof v === 'string' && looksPersonal(v))) {
      errors += 1;
      continue;
    }

    const officeHint = resolveNycCfbOffice(rec, parse);
    const electionKind: ElectionKind = 'general';
    const key = filingKey({
      state: NYC_CFB_STATE,
      source: NYC_CFB_SOURCE_ID,
      electionDate: row.election_date,
      officeText: row.office_text,
      rawName: row.name,
    });
    const seen = filings.get(key);
    if (seen === undefined) {
      filings.set(key, { row, electionKind, officeHint, facts: [] });
    } else if (JSON.stringify(seen.row) !== JSON.stringify(row)) {
      errors += 1;
    }
  }

  return {
    rows: [...filings.values()],
    errors,
    partyLabels: [],
    statusLabels: [...statusLabels].sort(byteOrder),
    withheld,
    ...(filings.size === 0 && errors === 0 && withheld === 0 ? { listedEmpty: true } : {}),
  };
}

/** Parses the sanitized v1 JSON snapshot written by `fetchNycCfbCandidates`. */
export function parseNycCfbCandidates(raw: Uint8Array, parse: ParseContext): ParseResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder('utf-8').decode(raw));
  } catch {
    throw new FilingFormatError('NYC CFB candidate snapshot is not valid JSON');
  }
  if (
    typeof parsed !== 'object' ||
    parsed === null ||
    (parsed as { version?: unknown }).version !== 1 ||
    !Array.isArray((parsed as { records?: unknown }).records)
  ) {
    throw new FilingFormatError('NYC CFB candidate snapshot does not match version 1 schema');
  }
  return parseNycCfbRecords((parsed as SanitizedSnapshot).records, parse);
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

async function readTransientText(fetcher: Fetcher, url: string): Promise<string> {
  const chunks: Uint8Array[] = [];
  let responseMeta: StreamMeta | null = null;
  const result = await fetcher.stream(
    {
      url,
      class: 'adapter',
      state: NYC_CFB_STATE,
      purpose: `stream:${NYC_CFB_SOURCE_ID}`,
      maxBytes: MAX_BYTES,
      transientStream: true,
    },
    async (body, meta) => {
      responseMeta = meta;
      if (meta.status !== 200) return 'abort';
      for await (const chunk of body) {
        if (!(chunk instanceof Uint8Array)) return 'abort';
        chunks.push(chunk);
      }
      return 'done';
    },
  );
  if (result.kind !== 'streamed') {
    throw streamError(result);
  }
  if (result.aborted || (responseMeta as StreamMeta | null)?.status !== 200) {
    throw new FilingFetchError('fetch_failed');
  }
  return Buffer.concat(chunks).toString('utf8');
}

/**
 * Discovers upcoming NYC CFB candidate analysis CSVs from the data library page, streams them in
 * memory, strips all private contact/intermediary columns, and writes a sanitized v1 JSON snapshot.
 */
export async function fetchNycCfbCandidates(
  ctx: AdapterContext,
  fetcher: Fetcher,
): Promise<RawSnapshot | null> {
  const minYear = Number(ctx.parse.today.slice(0, 4));
  const libraryHtml = await readTransientText(fetcher, NYC_LIBRARY_PAGE);
  const csvUrls = discoverNycCfbCsvUrls(libraryHtml, minYear);

  const allRecords: NycCfbCandidateRecord[] = [];
  for (const csvUrl of csvUrls) {
    const csvText = await readTransientText(fetcher, csvUrl);
    allRecords.push(...extractNycCfbCandidatesFromCsv(csvText, minYear));
  }

  const deduped = new Map<string, NycCfbCandidateRecord>();
  for (const rec of allRecords) {
    const key = `${String(rec.electionYear)}|${rec.candId}`;
    if (!deduped.has(key)) deduped.set(key, rec);
  }
  const records = [...deduped.values()].sort(
    (a, b) =>
      a.electionYear - b.electionYear ||
      byteOrder(a.candId, b.candId) ||
      byteOrder(a.candidateName, b.candidateName),
  );

  const payload: SanitizedSnapshot = { version: 1, records };
  const body = Buffer.from(JSON.stringify(payload), 'utf8');
  const sha256 = createHash('sha256').update(body).digest('hex');

  if (ctx.previous !== null && ctx.previous.sha256 === sha256) {
    return null;
  }

  return putRawSnapshot(ctx.run.bucket, {
    state: NYC_CFB_STATE,
    source: NYC_CFB_SOURCE_ID,
    now: ctx.run.now,
    ext: 'txt',
    body,
    url: NYC_LIBRARY_PAGE,
    status: 200,
    ...(csvUrls.length > 0 ? { parts: csvUrls } : {}),
  });
}

export function createNycCfbCandidates(deps: { readonly fetcher: Fetcher | null }): FilingAdapter {
  return {
    id: NYC_CFB_SOURCE_ID,
    state: NYC_CFB_STATE,
    class: 'single_file',
    conditional: false,
    coversLocalOffices: true,
    fetch: (ctx) => fetchNycCfbCandidates(ctx, deps.fetcher ?? ctx.run.fetcher),
    parse: parseNycCfbCandidates,
  };
}

export const nycCfbCandidates: FilingAdapter = createNycCfbCandidates({ fetcher: null });
