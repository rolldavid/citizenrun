// Montana 2027 school trustee candidate filing adapter (`mt-school-2027`).
// Downloads Yellowstone County's `2027SchoolDistrictFilings.xlsx` workbook during `fetch`,
// parses visible tabs asynchronously via `parseMtYellowstoneSchoolWorkbook` (excluding struck-through
// and hidden rows), stores the normalized JSON payload under `raw/filings/MT/`, and converts it
// synchronously to `ParseResult` in `parse`. Also parses local school district HTML notices via
// `parseMtDistrictElectionNoticeHtml`.
import type { AllowedFilingRow } from '@citizenrun/shared';
import type { Fetcher, FetchResult } from '../../../lib/fetch/types.ts';
import { filingKey } from '../../filing-key.ts';
import { nameParts } from '../../name-parts.ts';
import { putRawSnapshot } from '../../raw-snapshot.ts';
import { FilingFetchError, FilingFormatError } from '../../types.ts';
import type {
  AdapterContext,
  FilingAdapter,
  ParseResult,
  ParsedFiling,
  RawSnapshot,
} from '../../types.ts';
import {
  MT_YELLOWSTONE_2027_WORKBOOK_URL,
  parseMtDistrictElectionNoticeHtml,
  parseMtYellowstoneSchoolWorkbook,
} from './parse.ts';
import type { ParsedMtYellowstoneWorkbook } from './parse.ts';

export const MT_SCHOOL_2027_SOURCE_ID = 'mt-school-2027';
export const MT_SCHOOL_2027_STATE = 'MT';

function isWorkbookPayload(value: unknown): value is ParsedMtYellowstoneWorkbook {
  if (typeof value !== 'object' || value === null) return false;
  const obj = value as Record<string, unknown>;
  return (
    Array.isArray(obj['openings']) && Array.isArray(obj['candidates']) && Array.isArray(obj['tabs'])
  );
}

/** Pure synchronous parser for `mt-school-2027` normalized workbook JSON or district HTML notices. */
export function parseMtSchool2027(raw: Uint8Array): ParseResult {
  if (raw.length >= 2 && raw[0] === 0x50 && raw[1] === 0x4b) {
    throw new FilingFormatError('xlsx_needs_parse');
  }
  const text = new TextDecoder('utf-8').decode(raw);
  const trimmed = text.trimStart();

  if (trimmed.startsWith('{')) {
    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(text);
    } catch {
      throw new FilingFormatError('mt-school-2027 snapshot is invalid JSON');
    }
    if (!isWorkbookPayload(parsedJson)) {
      throw new FilingFormatError('mt-school-2027 JSON snapshot has an invalid shape');
    }

    const rows: ParsedFiling[] = [];
    const seen = new Set<string>();
    for (const candidate of parsedJson.candidates) {
      const districtLabel = candidate.tabTitle.split('#')[0]?.trim() || candidate.tabTitle;
      const officeText = `${candidate.tabTitle} Trustee (${candidate.positionLabel}, ${String(candidate.termYears)}-year)`;
      const row: AllowedFilingRow = {
        name: candidate.candidateName,
        ...nameParts(candidate.candidateName, 'first_last'),
        office_text: officeText,
        district_text: candidate.positionLabel,
        jurisdiction_text: districtLabel,
        party: null,
        filed_on: null,
        status: 'filed',
        election_date: candidate.electionDate,
        source_url: MT_YELLOWSTONE_2027_WORKBOOK_URL,
      };
      const key = filingKey({
        state: MT_SCHOOL_2027_STATE,
        source: MT_SCHOOL_2027_SOURCE_ID,
        electionDate: row.election_date,
        officeText: row.office_text,
        rawName: row.name,
      });
      if (seen.has(key)) continue;
      seen.add(key);
      rows.push({
        row,
        electionKind: 'general',
        officeHint: null,
        facts: [],
      });
    }

    return {
      rows,
      errors: 0,
      partyLabels: [],
      statusLabels: rows.length > 0 ? ['filed'] : [],
      ...(rows.length === 0 && parsedJson.tabs.length > 0 ? { listedEmpty: true } : {}),
    };
  }

  // Local district notice HTML (e.g., Grass Range): validates openings without inventing candidates.
  const notice = parseMtDistrictElectionNoticeHtml(text);
  if (notice.openings.length === 0) {
    throw new FilingFormatError(
      'mt-school-2027 HTML notice contains no parseable trustee openings',
    );
  }
  return {
    rows: [],
    errors: 0,
    partyLabels: [],
    statusLabels: [],
    listedEmpty: true,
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

/** Downloads Yellowstone County's 2027 school filing workbook, parses it, and stores JSON snapshot. */
export async function fetchMtSchool2027(
  ctx: AdapterContext,
  fetcher: Fetcher,
): Promise<RawSnapshot | null> {
  const result = await fetcher.fetch({
    url: MT_YELLOWSTONE_2027_WORKBOOK_URL,
    class: 'adapter',
    state: MT_SCHOOL_2027_STATE,
    purpose: `snapshot:${MT_SCHOOL_2027_SOURCE_ID}`,
  });
  if (result.kind === 'not_modified') return null;
  if (result.kind !== 'ok') throw fetchError(result);
  const rawBytes = await ctx.run.bucket.getBytes(result.cacheKey);
  if (rawBytes === null) throw new FilingFetchError('fetch_failed');
  const parsed = await parseMtYellowstoneSchoolWorkbook(rawBytes);
  if (parsed === null) {
    throw new FilingFormatError('mt-school-2027 workbook could not be parsed as xlsx');
  }
  const body = new Uint8Array(Buffer.from(JSON.stringify(parsed), 'utf8'));
  return putRawSnapshot(ctx.run.bucket, {
    state: MT_SCHOOL_2027_STATE,
    source: MT_SCHOOL_2027_SOURCE_ID,
    now: ctx.run.now,
    ext: 'txt',
    body,
    url: MT_YELLOWSTONE_2027_WORKBOOK_URL,
    status: result.status,
  });
}

export function createMtSchool2027(deps: { fetcher: Fetcher | null }): FilingAdapter {
  return {
    id: MT_SCHOOL_2027_SOURCE_ID,
    state: MT_SCHOOL_2027_STATE,
    class: 'single_file',
    conditional: false,
    coversLocalOffices: true,
    fetch: (ctx) => fetchMtSchool2027(ctx, deps.fetcher ?? ctx.run.fetcher),
    parse: (raw) => parseMtSchool2027(raw),
  };
}

/** Registered Montana 2027 school trustee candidate filing adapter. */
export const mtSchool2027: FilingAdapter = createMtSchool2027({ fetcher: null });
