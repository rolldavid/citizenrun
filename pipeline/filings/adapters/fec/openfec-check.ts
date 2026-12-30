// The OpenFEC cross-check of the FEC registrations (PIPE-adapter-fec; OI-datagov-key). Only with
// FEC_API_KEY set: the candidates OpenFEC lists as first filed since yesterday are compared with the
// candidate master. It is read and counted, never written as a row. The key travels in the
// X-Api-Key header and never in a URL (12b 1.7 rule 7); a 429 stops OpenFEC calls for the run.
import { createHash } from 'node:crypto';
import { addDays } from '@citizenrun/rules';
import { z } from 'zod';
import type { RunContext } from '../../../lib/runner.ts';
import { OPENFEC_BASE_URL, openFecRunState } from '../../../sources/fec/openfec.ts';
import { candidateFacts, kindOf, sameFacts } from './candidate-master.ts';
import type { CandidateFacts } from './candidate-master.ts';

/** At most this many pages of 100 candidates are read. */
export const OPENFEC_MAX_PAGES = 20;

/** At most this many pages of 100 House/Senate Form 2 filings are read per cycle. */
export const OPENFEC_F2_MAX_PAGES = 100;

/** Bounded failure kinds for OpenFEC page decoding and verification. */
export type OpenFecFailureKind =
  | 'missing_cached_bytes'
  | 'invalid_json'
  | 'schema_rejected'
  | 'item_schema_rejected'
  | 'missing_page'
  | 'pagination_unverified'
  | 'amendment_unverified';

/**
 * Bounded per-page or per-item OpenFEC diagnostic. Never includes response bodies, raw field
 * values, or personal contact data.
 */
export type OpenFecDiagnostic = {
  readonly pageOrdinal: number;
  readonly responseDigest: string | null;
  readonly issuePath: string;
  readonly issueType: string;
};

/** One House or Senate Statement of Candidacy (Form 2) returned by OpenFEC `/v1/filings/`. */
export type OpenFecForm2Filing = {
  readonly candidateId: string;
  readonly candidateName: string;
  readonly office: 'H' | 'S';
  readonly state: string;
  readonly partyCode: string;
  readonly electionYear: number | null;
  readonly receiptDate: string | null;
  readonly fileNumber: number | null;
  readonly subId: string | null;
  readonly meansFiled: string | null;
  readonly amendmentIndicator: string | null;
};

/** Result of reading Form 2 filings since the last general election from OpenFEC. */
export type OpenFecForm2Result =
  | {
      readonly status: 'skipped';
      readonly reason: 'no_key' | 'rate_limited' | 'failed';
      readonly failureKind?: OpenFecFailureKind;
      readonly diagnostics?: readonly OpenFecDiagnostic[];
    }
  | {
      readonly status: 'ok';
      readonly since: string;
      readonly filings: readonly OpenFecForm2Filing[];
      readonly pageUrls: readonly string[];
      readonly truncated: boolean;
      /** True only when every expected page and item parsed cleanly with verified links. */
      readonly complete: boolean;
      /** False whenever any page, item, pagination count, or amendment link is unverified. */
      readonly cursorAdvanced: boolean;
      /** Contiguous leading pages verified cleanly before any failure or unverified link. */
      readonly verifiedPages: number;
      /** Page ordinals that could not be fetched or decoded after page 1 succeeded. */
      readonly missingPages: readonly number[];
      /** Count of individual items rejected by schema validation while retaining valid siblings. */
      readonly malformedItems: number;
      /** Bounded diagnostics for every rejected item, missing page, or unverified link. */
      readonly diagnostics: readonly OpenFecDiagnostic[];
    };

/** The check's counts for the run report; no name or id. */
export type OpenFecCheck =
  | { readonly status: 'skipped'; readonly reason: 'no_key' | 'rate_limited' | 'failed' }
  | {
      readonly status: 'checked';
      readonly since: string;
      readonly apiCandidates: number;
      readonly inApiNotInFile: number;
      readonly inFileNotInApi: number;
      readonly disagreeing: number;
    };

const MAX_ISSUE_PATH_LENGTH = 120;
const MAX_ISSUE_TYPE_LENGTH = 64;
const text = z.string().max(200).nullable().optional();

const CandidateSchema = z.looseObject({
  candidate_id: z.string().max(20),
  office: text,
  state: text,
  district: text,
  party: text,
});

const PageSchema = z.looseObject({
  pagination: z.looseObject({ pages: z.number().int().min(0) }),
  results: z.array(CandidateSchema),
});

const F2FilingSchema = z.looseObject({
  candidate_id: text,
  committee_id: text,
  candidate_name: text,
  office: text,
  state: text,
  party: text,
  election_year: z.number().int().min(1900).max(2200).nullable().optional(),
  receipt_date: text,
  file_number: z.number().int().positive().nullable().optional(),
  previous_file_number: z.number().int().positive().nullable().optional(),
  most_recent_file_number: z.number().int().positive().nullable().optional(),
  sub_id: z
    .union([z.string().max(64), z.number().int()])
    .nullable()
    .optional(),
  means_filed: text,
  amendment_indicator: text,
});

const F2FilingsPageEnvelopeSchema = z.looseObject({
  pagination: z.looseObject({
    pages: z.number().int().min(0),
    page: z.number().int().min(1).optional(),
  }),
  results: z.array(z.unknown()),
});

function sha256Hex(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

function formatIssuePath(path: readonly PropertyKey[]): string {
  if (path.length === 0) {
    return '$root';
  }
  const joined = path.map((segment) => String(segment).replace(/[^A-Za-z0-9_$]/gu, '_')).join('.');
  return joined.slice(0, MAX_ISSUE_PATH_LENGTH) || '$root';
}

function boundedIssueType(code: string): string {
  const cleaned = code.replace(/[^A-Za-z0-9_-]/gu, '_').slice(0, MAX_ISSUE_TYPE_LENGTH);
  return cleaned === '' ? 'unknown' : cleaned;
}

type DecodedJsonPage =
  | { readonly kind: 'json'; readonly responseDigest: string; readonly value: unknown }
  | {
      readonly kind: 'missing_cached_bytes' | 'invalid_json';
      readonly diagnostic: OpenFecDiagnostic;
    };

function decodeCachedJsonPage(bytes: Uint8Array | null, pageOrdinal: number): DecodedJsonPage {
  if (bytes === null || bytes.byteLength === 0) {
    return {
      kind: 'missing_cached_bytes',
      diagnostic: {
        pageOrdinal,
        responseDigest: null,
        issuePath: '$body',
        issueType: 'missing_cached_bytes',
      },
    };
  }
  const responseDigest = sha256Hex(bytes);
  try {
    return {
      kind: 'json',
      responseDigest,
      value: JSON.parse(Buffer.from(bytes).toString('utf8')) as unknown,
    };
  } catch {
    return {
      kind: 'invalid_json',
      diagnostic: {
        pageOrdinal,
        responseDigest,
        issuePath: '$body',
        issueType: 'invalid_json',
      },
    };
  }
}

function schemaIssueDiagnostic(
  error: z.ZodError,
  pageOrdinal: number,
  responseDigest: string,
  prefix: readonly PropertyKey[] = [],
): OpenFecDiagnostic {
  const first = error.issues[0];
  return {
    pageOrdinal,
    responseDigest,
    issuePath: formatIssuePath([...prefix, ...(first?.path ?? [])]),
    issueType: boundedIssueType(first?.code ?? 'schema_rejected'),
  };
}

function cleanText(value: string | null | undefined): string {
  return (value ?? '').trim();
}

function isoDay(value: string | null | undefined): string | null {
  const raw = cleanText(value).slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(raw)) {
    return null;
  }
  const date = new Date(`${raw}T00:00:00.000Z`);
  return Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== raw ? null : raw;
}

/** The Form 2 filings URL of one page; it never holds the key. */
export function openFecForm2FilingsUrl(minReceiptDate: string, page: number): string {
  const query = new URLSearchParams();
  query.set('form_type', 'F2');
  query.append('office', 'H');
  query.append('office', 'S');
  query.set('min_receipt_date', minReceiptDate);
  query.set('per_page', '100');
  query.set('page', String(page));
  return `${OPENFEC_BASE_URL}filings/?${query.toString()}`;
}

/**
 * Reads every House and Senate Form 2 filing (electronic and paper) received on or after
 * `minReceiptDate`, page by page. Without FEC_API_KEY no request is made; a 429 stops OpenFEC
 * calls for the run. Distinguishes missing cached bytes, invalid JSON, and schema rejections with
 * bounded diagnostics only (never response bodies or personal data), retains valid rows on
 * partial pages or missing later pages for review, and refuses to advance the cursor past
 * unverified pages, items, or amendment links.
 */
export async function openFecForm2Filings(
  run: RunContext,
  input: { readonly minReceiptDate: string },
): Promise<OpenFecForm2Result> {
  const apiKey = run.env.FEC_API_KEY;
  if (apiKey === null) {
    return { status: 'skipped', reason: 'no_key' };
  }
  const state = openFecRunState(run);
  const filings: OpenFecForm2Filing[] = [];
  const pageUrls: string[] = [];
  const missingPages: number[] = [];
  const diagnostics: OpenFecDiagnostic[] = [];
  let totalPages = 0;
  let malformedItems = 0;
  let verifiedPages = 0;
  let cursorVerified = true;
  let linksVerified = true;

  for (let page = 1; page <= OPENFEC_F2_MAX_PAGES; page += 1) {
    if (state.rateLimited) {
      return { status: 'skipped', reason: 'rate_limited' };
    }
    const url = openFecForm2FilingsUrl(input.minReceiptDate, page);
    const result = await run.fetcher.fetch({
      url,
      class: 'api',
      headers: { 'X-Api-Key': apiKey },
    });
    if (result.kind !== 'ok') {
      const status = 'status' in result ? result.status : null;
      if (status === 429) {
        state.rateLimited = true;
        return { status: 'skipped', reason: 'rate_limited' };
      }
      const diagnostic: OpenFecDiagnostic = {
        pageOrdinal: page,
        responseDigest: null,
        issuePath: '$page',
        issueType: 'missing_page',
      };
      diagnostics.push(diagnostic);
      run.log.warn('openfec.f2_skipped', {
        kind: result.kind,
        reason: 'reason' in result ? result.reason : null,
        status,
        ...diagnostic,
      });
      if (page === 1) {
        return {
          status: 'skipped',
          reason: 'failed',
          failureKind: 'missing_page',
          diagnostics,
        };
      }
      missingPages.push(page);
      cursorVerified = false;
      break;
    }

    const bytes = await run.bucket.getBytes(result.cacheKey);
    const decoded = decodeCachedJsonPage(bytes, page);
    if (decoded.kind !== 'json') {
      diagnostics.push(decoded.diagnostic);
      run.log.warn('openfec.f2_skipped', {
        kind: decoded.kind,
        reason: null,
        status: result.status,
        ...decoded.diagnostic,
      });
      if (page === 1) {
        return {
          status: 'skipped',
          reason: 'failed',
          failureKind: decoded.kind,
          diagnostics,
        };
      }
      missingPages.push(page);
      cursorVerified = false;
      break;
    }

    const envelope = F2FilingsPageEnvelopeSchema.safeParse(decoded.value);
    if (!envelope.success) {
      const diagnostic = schemaIssueDiagnostic(envelope.error, page, decoded.responseDigest);
      diagnostics.push(diagnostic);
      run.log.warn('openfec.f2_skipped', {
        kind: 'schema_rejected',
        reason: null,
        status: result.status,
        ...diagnostic,
      });
      if (page === 1) {
        return {
          status: 'skipped',
          reason: 'failed',
          failureKind: 'schema_rejected',
          diagnostics,
        };
      }
      missingPages.push(page);
      cursorVerified = false;
      break;
    }

    pageUrls.push(url);
    const reportedPages = envelope.data.pagination.pages;
    const reportedPage = envelope.data.pagination.page;
    let pageClean = true;

    if (page === 1) {
      totalPages = reportedPages;
    } else if (reportedPages !== totalPages) {
      const diagnostic: OpenFecDiagnostic = {
        pageOrdinal: page,
        responseDigest: decoded.responseDigest,
        issuePath: 'pagination.pages',
        issueType: 'pagination_unverified',
      };
      diagnostics.push(diagnostic);
      run.log.warn('openfec.f2_pagination_unverified', {
        kind: 'pagination_unverified',
        status: result.status,
        ...diagnostic,
      });
      pageClean = false;
      cursorVerified = false;
      linksVerified = false;
      totalPages = Math.max(totalPages, reportedPages);
    }

    if (reportedPage !== undefined && reportedPages > 0 && reportedPage > reportedPages) {
      const diagnostic: OpenFecDiagnostic = {
        pageOrdinal: page,
        responseDigest: decoded.responseDigest,
        issuePath: 'pagination.page',
        issueType: 'pagination_unverified',
      };
      diagnostics.push(diagnostic);
      run.log.warn('openfec.f2_pagination_unverified', {
        kind: 'pagination_unverified',
        status: result.status,
        ...diagnostic,
      });
      pageClean = false;
      cursorVerified = false;
      linksVerified = false;
    }

    for (let index = 0; index < envelope.data.results.length; index += 1) {
      const itemParsed = F2FilingSchema.safeParse(envelope.data.results[index]);
      if (!itemParsed.success) {
        const diagnostic = schemaIssueDiagnostic(itemParsed.error, page, decoded.responseDigest, [
          'results',
          index,
        ]);
        diagnostics.push(diagnostic);
        malformedItems += 1;
        pageClean = false;
        cursorVerified = false;
        run.log.warn('openfec.f2_item_rejected', {
          kind: 'item_schema_rejected',
          status: result.status,
          ...diagnostic,
        });
        continue;
      }
      const row = itemParsed.data;
      const candidateId = (
        cleanText(row.candidate_id) || cleanText(row.committee_id)
      ).toUpperCase();
      const kind = kindOf(candidateId);
      const office = cleanText(row.office).toUpperCase();
      if (kind === null || (office !== '' && office !== kind)) {
        continue;
      }
      const subIdRaw = row.sub_id;
      const subId =
        subIdRaw === null || subIdRaw === undefined
          ? null
          : String(subIdRaw).trim() === ''
            ? null
            : String(subIdRaw).trim();
      const means = cleanText(row.means_filed).toLowerCase();
      const amendment = cleanText(row.amendment_indicator).toUpperCase();
      const fileNumber = row.file_number ?? null;
      if ((amendment === 'A' || amendment === 'T') && fileNumber === null && subId === null) {
        const diagnostic: OpenFecDiagnostic = {
          pageOrdinal: page,
          responseDigest: decoded.responseDigest,
          issuePath: formatIssuePath(['results', index, 'amendment_indicator']),
          issueType: 'amendment_unverified',
        };
        diagnostics.push(diagnostic);
        pageClean = false;
        cursorVerified = false;
        linksVerified = false;
        run.log.warn('openfec.f2_amendment_unverified', {
          kind: 'amendment_unverified',
          status: result.status,
          ...diagnostic,
        });
      }
      filings.push({
        candidateId,
        candidateName: cleanText(row.candidate_name),
        office: kind,
        state: cleanText(row.state).toUpperCase(),
        partyCode: cleanText(row.party).toUpperCase(),
        electionYear: row.election_year ?? null,
        receiptDate: isoDay(row.receipt_date),
        fileNumber,
        subId,
        meansFiled: means === '' ? null : means,
        amendmentIndicator: amendment === '' ? null : amendment,
      });
    }

    if (pageClean && cursorVerified) {
      verifiedPages = page;
    }
    if (page >= totalPages) {
      break;
    }
  }

  const truncated = totalPages > OPENFEC_F2_MAX_PAGES;
  if (truncated) {
    cursorVerified = false;
    run.log.warn('openfec.f2_truncated', { pages: totalPages, maxPages: OPENFEC_F2_MAX_PAGES });
  }
  const complete = !truncated && malformedItems === 0 && missingPages.length === 0 && linksVerified;
  return {
    status: 'ok',
    since: input.minReceiptDate,
    filings,
    pageUrls,
    truncated,
    complete,
    cursorAdvanced: complete && cursorVerified,
    verifiedPages,
    missingPages,
    malformedItems,
    diagnostics,
  };
}

/** The candidates URL of one page; it never holds the key. */
export function openFecCandidatesUrl(minFirstFileDate: string, page: number): string {
  const query = new URLSearchParams();
  query.set('min_first_file_date', minFirstFileDate);
  query.append('office', 'H');
  query.append('office', 'S');
  query.set('per_page', '100');
  query.set('page', String(page));
  return `${OPENFEC_BASE_URL}candidates/?${query.toString()}`;
}

/**
 * Pure: the counts of one comparison. `api` holds OpenFEC's new candidates; `file` the candidate
 * master's candidates of the cycle; `newInFile` the ids the master holds today and did not hold in
 * its previous copy. A candidate in both whose office, state, district or party differ disagrees.
 */
export function compareWithFile(
  api: ReadonlyMap<string, CandidateFacts>,
  file: ReadonlyMap<string, CandidateFacts>,
  newInFile: ReadonlySet<string>,
): { inApiNotInFile: number; inFileNotInApi: number; disagreeing: number } {
  let inApiNotInFile = 0;
  let disagreeing = 0;
  for (const [id, facts] of api) {
    const filed = file.get(id);
    if (filed === undefined) {
      inApiNotInFile += 1;
    } else if (!sameFacts(facts, filed)) {
      disagreeing += 1;
    }
  }
  let inFileNotInApi = 0;
  for (const id of newInFile) {
    if (!api.has(id)) {
      inFileNotInApi += 1;
    }
  }
  return { inApiNotInFile, inFileNotInApi, disagreeing };
}

/**
 * Reads OpenFEC's candidates first filed since the day before the run's UTC date, page by page, and
 * compares them with the file. Without FEC_API_KEY no request is made and the check is skipped.
 */
export async function openFecCandidateCheck(
  run: RunContext,
  input: {
    readonly file: ReadonlyMap<string, CandidateFacts>;
    readonly newInFile: ReadonlySet<string>;
  },
): Promise<OpenFecCheck> {
  const apiKey = run.env.FEC_API_KEY;
  if (apiKey === null) {
    return { status: 'skipped', reason: 'no_key' };
  }
  const state = openFecRunState(run);
  const since = addDays(run.today, -1);
  const api = new Map<string, CandidateFacts>();
  for (let page = 1; page <= OPENFEC_MAX_PAGES; page += 1) {
    if (state.rateLimited) {
      return { status: 'skipped', reason: 'rate_limited' };
    }
    const result = await run.fetcher.fetch({
      url: openFecCandidatesUrl(since, page),
      class: 'api',
      headers: { 'X-Api-Key': apiKey },
    });
    if (result.kind !== 'ok') {
      const status = 'status' in result ? result.status : null;
      if (status === 429) {
        state.rateLimited = true;
        return { status: 'skipped', reason: 'rate_limited' };
      }
      run.log.warn('openfec.skipped', {
        kind: result.kind,
        reason: 'reason' in result ? result.reason : null,
        status,
        pageOrdinal: page,
        responseDigest: null,
        issuePath: '$page',
        issueType: 'missing_page',
      });
      return { status: 'skipped', reason: 'failed' };
    }
    const bytes = await run.bucket.getBytes(result.cacheKey);
    const decoded = decodeCachedJsonPage(bytes, page);
    if (decoded.kind !== 'json') {
      run.log.warn('openfec.skipped', {
        kind: decoded.kind,
        reason: null,
        status: result.status,
        ...decoded.diagnostic,
      });
      return { status: 'skipped', reason: 'failed' };
    }
    const parsed = PageSchema.safeParse(decoded.value);
    if (!parsed.success) {
      const diagnostic = schemaIssueDiagnostic(parsed.error, page, decoded.responseDigest);
      run.log.warn('openfec.skipped', {
        kind: 'schema_rejected',
        reason: null,
        status: result.status,
        ...diagnostic,
      });
      return { status: 'skipped', reason: 'failed' };
    }
    for (const row of parsed.data.results) {
      const id = row.candidate_id.trim();
      const kind = kindOf(id);
      if (kind === null || api.has(id)) {
        continue;
      }
      api.set(
        id,
        candidateFacts({
          kind,
          state: row.state ?? '',
          district: row.district ?? '',
          partyCode: row.party ?? '',
        }),
      );
    }
    if (page >= parsed.data.pagination.pages) {
      break;
    }
  }
  return {
    status: 'checked',
    since,
    apiCandidates: api.size,
    ...compareWithFile(api, input.file, input.newInFile),
  };
}
