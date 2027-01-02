// South Dakota Secretary of State campaign-finance summary and cash-on-hand reader.
// Queries the official public JSON API behind https://sdcfr.sdsos.gov:
// - Committees: GET https://api.sdcfr.sdsos.gov/v1/public/south_dakota/committees?page=<n>
// - Filings:    GET https://api.sdcfr.sdsos.gov/v1/public/south_dakota/filings?committee=<slug>&page=1
// - Record:     GET https://api.sdcfr.sdsos.gov/v1/public/south_dakota/filings/<id>/record
//
// Critical rules enforced here:
// - Only `Legislative Committee` and `Statewide Candidate Committee` types are read.
// - Only `disclosure` filings with a non-empty `periodEnd` are considered; supplemental
//   statements (no period) are excluded. Newest `periodEnd`, then newest `filed` wins.
// - Empty figures in `/filings/<id>/record` indicate a paper scan and are left empty (never 0).
// - Every numeric record MUST pass the arithmetic balance check (`opening + receipts -
//   disbursements == closing` within $1) and carry a valid `periodEnd <= today`.
// - Negative balances are withheld (never clamped to 0), personal contact data is never stored,
//   logged, or returned, and because the API names no district or separate candidate field,
//   auto-matching requires full name + chamber/office while family-name-only matches are held for
//   manual review.
import { nameKey, nameKeyReadings, normaliseOfficeText } from '@citizenrun/shared';
import type { ContestJurisdiction, ContestOffice } from '../../filings/types.ts';
import type { RunContext } from '../../lib/runner.ts';
import { validateFiledReports } from '../../money/state/filed-reports.ts';
import type { HeldFiledReport, StateFiledReport } from '../../money/state/types.ts';
import type {
  FinanceAdapter,
  FinanceBalance,
  FinanceEdition,
  OfficeholderRef,
} from '../finance.ts';
import {
  byteOrder,
  datedCashBalance,
  ensureSummaryEdition,
  normaliseDistrictToken,
  oneSpace,
  parseIsoDate,
  parseMoneyCents,
  readStoredSummaryBalances,
  resolveSummaryOffice,
  sanitizeFilerName,
  streamRequestBuffer,
  stringField,
  validElectionCycleYear,
  withholdNegative,
} from './common.ts';
import type { FinanceSummaryCounts, FinanceSummaryRow, StoredSummaryPayload } from './types.ts';
import { emptySummaryCounts } from './types.ts';
import { sortSummaryRows } from './vendor-portal.ts';

export const SOURCE_IDS = ['sd-sos-cf'] as const;
export const SD_SUMMARY_SOURCE_ID = 'sd-sos-cf';
export const SD_SUMMARY_DATASET = 'sd-sos-cf-summary';
export const SD_ROOT_URL = 'https://sdcfr.sdsos.gov';
export const SD_API_BASE = 'https://api.sdcfr.sdsos.gov/v1/public/south_dakota';
/** Official South Dakota committees endpoint (replaces the retired Search.aspx shell). */
export const SD_SEARCH_URL = `${SD_API_BASE}/committees`;
export const SD_MAX_COMMITTEE_PAGES = 50;
export const SD_MAX_FILING_PAGES = 10;

export const SD_CANDIDATE_COMMITTEE_TYPES: ReadonlySet<string> = new Set([
  'legislative committee',
  'statewide candidate committee',
]);

/** Builds the paginated committees list API URL. */
export function sdCommitteesPageUrl(page: number): string {
  return `${SD_SEARCH_URL}?page=${String(page)}`;
}

/** Builds the committee filings list API URL. */
export function sdCommitteeFilingsUrl(slug: string, page = 1): string {
  return `${SD_API_BASE}/filings?committee=${encodeURIComponent(slug)}&page=${String(page)}`;
}

/** Builds the filing record API URL returning opening, receipts, disbursements, and closing. */
export function sdFilingRecordUrl(filingId: string): string {
  return `${SD_API_BASE}/filings/${encodeURIComponent(filingId)}/record`;
}

/** Public web page for a South Dakota committee. */
export function sdCommitteePageUrl(slug: string): string {
  return `${SD_ROOT_URL}/committees/${encodeURIComponent(slug)}`;
}

export const SD_STATEWIDE_MAP: Readonly<Record<string, string>> = Object.freeze({
  Governor: 'governor',
  'Lieutenant Governor': 'statewide-executive-other',
  'Secretary of State': 'secretary-of-state',
  'Attorney General': 'attorney-general',
  'State Auditor': 'statewide-executive-other',
  'State Treasurer': 'state-treasurer',
  'Commissioner of School and Public Lands': 'statewide-executive-other',
  'Public Utilities Commissioner': 'utility-commission',
});

export type SdApiCommittee = {
  readonly slug: string;
  readonly committeeType: string;
  readonly name: string;
  readonly office: string;
  readonly district: string | null;
};

export type SdApiFiling = {
  readonly id: string;
  readonly type: string;
  readonly periodStart: string | null;
  readonly periodEnd: string;
  readonly filedDate: string | null;
  readonly electionYear: number | null;
};

export type SdApiRecord = {
  readonly openingCents: number;
  readonly receiptsCents: number;
  readonly disbursementsCents: number;
  readonly closingCents: number;
  readonly balancesWithinTolerance: boolean;
};

export type SdRecordParseResult =
  | { readonly kind: 'record'; readonly record: SdApiRecord }
  | { readonly kind: 'scan' }
  | { readonly kind: 'invalid' };

function asObject(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function extractListAndHasMore(
  json: unknown,
  currentPage: number,
): { readonly items: readonly Record<string, unknown>[]; readonly hasMore: boolean } | null {
  if (Array.isArray(json)) {
    const items = json.map(asObject).filter((v): v is Record<string, unknown> => v !== null);
    return { items, hasMore: false };
  }
  const obj = asObject(json);
  if (obj === null) {
    return null;
  }
  const rawList = Array.isArray(obj['data'])
    ? obj['data']
    : Array.isArray(obj['items'])
      ? obj['items']
      : Array.isArray(obj['results'])
        ? obj['results']
        : Array.isArray(obj['committees'])
          ? obj['committees']
          : Array.isArray(obj['filings'])
            ? obj['filings']
            : null;
  if (rawList === null) {
    return null;
  }
  const items = rawList.map(asObject).filter((v): v is Record<string, unknown> => v !== null);
  const meta = asObject(obj['meta']) ?? asObject(obj['pagination']) ?? obj;
  const lastPageRaw = meta['lastPage'] ?? meta['totalPages'] ?? meta['pages'] ?? meta['pageCount'];
  const nextRaw = meta['next'] ?? meta['nextPage'] ?? meta['hasNext'] ?? meta['hasMore'];
  let hasMore = false;
  if (typeof lastPageRaw === 'number' && Number.isInteger(lastPageRaw)) {
    hasMore = currentPage < lastPageRaw;
  } else if (typeof nextRaw === 'boolean') {
    hasMore = nextRaw;
  } else if (typeof nextRaw === 'string' && nextRaw.trim() !== '') {
    hasMore = true;
  } else if (typeof nextRaw === 'number' && Number.isInteger(nextRaw) && nextRaw > currentPage) {
    hasMore = true;
  }
  return { items, hasMore };
}

/**
 * Parses one page of `/v1/public/south_dakota/committees?page=<n>`, keeping only
 * `Legislative Committee` and `Statewide Candidate Committee` rows and stripping personal data.
 */
export function parseSdCommitteesPage(
  json: unknown,
  currentPage = 1,
  counts: FinanceSummaryCounts = emptySummaryCounts(),
): { readonly committees: SdApiCommittee[]; readonly hasMore: boolean } | null {
  const page = extractListAndHasMore(json, currentPage);
  if (page === null) {
    return null;
  }
  const seen = new Map<string, SdApiCommittee>();
  for (const item of page.items) {
    counts.rowsRead += 1;
    const committeeType =
      stringField(item, 'committeeType') ||
      stringField(item, 'committee_type') ||
      stringField(item, 'type');
    if (!SD_CANDIDATE_COMMITTEE_TYPES.has(committeeType.toLowerCase())) {
      continue;
    }
    const slug = stringField(item, 'slug') || stringField(item, 'committeeSlug');
    const name = sanitizeFilerName(item['name'] ?? item['committeeName']);
    const office = stringField(item, 'office') || stringField(item, 'officeSought');
    if (slug === '' || office === '') {
      counts.incompleteSkipped += 1;
      continue;
    }
    if (name === null) {
      counts.personalDataRejected += 1;
      continue;
    }
    const district = normaliseDistrictToken(
      typeof item['district'] === 'string' ? item['district'] : office,
    );
    if (!seen.has(slug)) {
      seen.set(slug, { slug, committeeType, name, office, district });
    }
  }
  return {
    committees: [...seen.values()].sort((a, b) => byteOrder(a.slug, b.slug)),
    hasMore: page.hasMore,
  };
}

/**
 * Parses `/v1/public/south_dakota/filings?committee=<slug>` and selects the newest `disclosure`
 * filing carrying a valid `periodEnd <= today`. Supplemental statements (without a period) and
 * non-disclosure rows are ignored. Tie-breaks by newest `filed`, then highest id.
 */
export function selectSdNewestDisclosure(json: unknown, today: string): SdApiFiling | null {
  const page = extractListAndHasMore(json, 1);
  if (page === null) {
    return null;
  }
  let best: SdApiFiling | null = null;
  for (const item of page.items) {
    const type = (stringField(item, 'type') || stringField(item, 'filingType')).toLowerCase();
    if (type !== 'disclosure') {
      continue;
    }
    const id = stringField(item, 'id') || stringField(item, 'filingId');
    const periodEnd = parseIsoDate(item['periodEnd'] ?? item['period_end'], today);
    if (id === '' || periodEnd === null) {
      continue;
    }
    const periodStart = parseIsoDate(item['periodStart'] ?? item['period_start'], today);
    const filedDate = parseIsoDate(
      item['filed'] ?? item['filedDate'] ?? item['filedAt'] ?? item['submittedAt'],
      today,
    );
    const electionYear =
      validElectionCycleYear(item['electionYear'] ?? item['electionCycle'], today) ??
      Number.parseInt(periodEnd.slice(0, 4), 10);
    const candidate: SdApiFiling = {
      id,
      type,
      periodStart,
      periodEnd,
      filedDate,
      electionYear: Number.isInteger(electionYear) ? electionYear : null,
    };
    if (best === null) {
      best = candidate;
      continue;
    }
    const cmp =
      byteOrder(candidate.periodEnd, best.periodEnd) ||
      byteOrder(candidate.filedDate ?? '', best.filedDate ?? '') ||
      byteOrder(candidate.id, best.id);
    if (cmp > 0) {
      best = candidate;
    }
  }
  return best;
}

function isBlankAmount(value: unknown): boolean {
  if (value === null || value === undefined) {
    return true;
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed === '' || trimmed === '-' || trimmed === '--' || /^n\/?a$/iu.test(trimmed);
  }
  return false;
}

/**
 * Parses `/v1/public/south_dakota/filings/<id>/record` into `balanceOpening`, `receipts`,
 * `disbursements`, and `balanceClosing`. Empty figures indicate a paper scan (`kind: 'scan'`)
 * and are NEVER turned into zeros. Non-empty records must pass the four-figure balance check.
 */
export function parseSdFilingRecord(json: unknown): SdRecordParseResult {
  const root = asObject(json);
  if (root === null) {
    return { kind: 'invalid' };
  }
  const obj = asObject(root['record']) ?? asObject(root['data']) ?? root;
  const rawOpening = obj['balanceOpening'] ?? obj['openingBalance'];
  const rawReceipts = obj['receipts'] ?? obj['totalReceipts'];
  const rawDisbursements = obj['disbursements'] ?? obj['totalDisbursements'];
  const rawClosing = obj['balanceClosing'] ?? obj['closingBalance'];

  if (
    isBlankAmount(rawOpening) &&
    isBlankAmount(rawReceipts) &&
    isBlankAmount(rawDisbursements) &&
    isBlankAmount(rawClosing)
  ) {
    return { kind: 'scan' };
  }
  if (isBlankAmount(rawReceipts) && isBlankAmount(rawDisbursements) && isBlankAmount(rawClosing)) {
    return { kind: 'scan' };
  }

  const openingCents = parseMoneyCents(rawOpening);
  const receiptsCents = parseMoneyCents(rawReceipts);
  const disbursementsCents = parseMoneyCents(rawDisbursements);
  const closingCents = parseMoneyCents(rawClosing);

  if (
    openingCents === null ||
    receiptsCents === null ||
    disbursementsCents === null ||
    closingCents === null
  ) {
    return { kind: 'invalid' };
  }
  const balancesWithinTolerance =
    Math.abs(openingCents + receiptsCents - disbursementsCents - closingCents) <= 100;
  return {
    kind: 'record',
    record: {
      openingCents,
      receiptsCents,
      disbursementsCents,
      closingCents,
      balancesWithinTolerance,
    },
  };
}

/** Builds a `FinanceSummaryRow` from a verified South Dakota committee + disclosure record. */
export function buildSdSummaryRow(input: {
  readonly committee: SdApiCommittee;
  readonly filing: SdApiFiling;
  readonly record: SdApiRecord;
  readonly counts?: FinanceSummaryCounts;
}): FinanceSummaryRow | null {
  const counts = input.counts ?? emptySummaryCounts();
  if (!input.record.balancesWithinTolerance) {
    counts.unbalancedSkipped += 1;
    return null;
  }
  const raisedCents = withholdNegative(input.record.receiptsCents, () => {
    counts.negativeWithheld += 1;
  });
  const spentCents = withholdNegative(input.record.disbursementsCents, () => {
    counts.negativeWithheld += 1;
  });
  const cashOnHandCents = withholdNegative(input.record.closingCents, () => {
    counts.negativeWithheld += 1;
  });
  if (input.committee.office === '') {
    counts.incompleteSkipped += 1;
    return null;
  }
  counts.rowsEmitted += 1;
  return {
    state: 'SD',
    sourceId: SD_SUMMARY_SOURCE_ID,
    scope: 'state',
    filerId: input.committee.slug,
    filerName: input.committee.name,
    officeText: `${input.committee.office}|${input.committee.district ?? ''}|`,
    district: input.committee.district,
    jurisdictionText: null,
    electionYear: input.filing.electionYear,
    raisedCents,
    spentCents,
    cashOnHandCents,
    reportDate: cashOnHandCents === null ? null : input.filing.periodEnd,
    sourceUrl: sdCommitteePageUrl(input.committee.slug),
  };
}

/** Classifies a South Dakota office label into legislative chamber or statewide office type. */
export function sdOfficeCategory(
  officeText: string,
):
  | { readonly kind: 'house' }
  | { readonly kind: 'senate' }
  | { readonly kind: 'statewide'; readonly officeTypeId: string }
  | null {
  const norm = normaliseOfficeText(officeText);
  if (norm === '') {
    return null;
  }
  if (
    norm.includes('house') ||
    norm.includes('representative') ||
    norm === 'rep' ||
    norm.startsWith('rep ')
  ) {
    return { kind: 'house' };
  }
  if (norm.includes('senate') || norm.includes('senator') || norm === 'sen') {
    return { kind: 'senate' };
  }
  for (const [label, officeTypeId] of Object.entries(SD_STATEWIDE_MAP)) {
    if (norm === normaliseOfficeText(label) || norm.includes(normaliseOfficeText(label))) {
      return { kind: 'statewide', officeTypeId };
    }
  }
  return null;
}

const SD_COMMITTEE_NOISE =
  /\b(?:friends\s+of|committee\s+to\s+(?:re-?elect|elect)|re-?elect|elect|citizens\s+for|supporters\s+of|campaign|committee|for\s+south\s+dakota|for\s+sd|for\s+state\s+senate|for\s+state\s+house|for\s+senate|for\s+house|for\s+governor|for\s+attorney\s+general|for\s+secretary\s+of\s+state|for\s+treasurer|for\s+auditor|for\s+puc|for\s+district\s+\d+|district\s+\d+|20\d{2})\b/giu;

function sdCandidateCandidateTokens(committeeName: string): {
  readonly fullKeys: readonly string[];
  readonly words: readonly string[];
} {
  const stripped = oneSpace(
    committeeName.replace(SD_COMMITTEE_NOISE, ' ').replace(/[^A-Za-zÀ-ÿ\s,'-]/gu, ' '),
  );
  const words = stripped
    .split(/\s+/u)
    .map((w) => w.replace(/^[,.'-]+|[,.'-]+$/gu, ''))
    .filter((w) => w.length >= 2);
  const keys = new Set<string>();
  if (words.length >= 2) {
    const first = words[0] ?? '';
    const last = words[words.length - 1] ?? '';
    for (const k of nameKeyReadings({ first, middle: null, last })) {
      keys.add(k);
    }
  }
  return {
    fullKeys: [...keys],
    words: words.map((w) => w.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()),
  };
}

export type SdOfficeholderCandidate = OfficeholderRef & {
  readonly officeTypeId: string;
};

export type SdCommitteeMatchResult = {
  /** Unambiguous full-name + chamber/statewide office matches. */
  readonly matched: readonly {
    readonly committee: SdApiCommittee;
    readonly holder: SdOfficeholderCandidate;
  }[];
  /** Family-name-only or multi-candidate matches held for manual review (never auto-linked). */
  readonly forManualReview: readonly {
    readonly committee: SdApiCommittee;
    readonly candidates: readonly SdOfficeholderCandidate[];
    readonly reason: 'family_name_only' | 'ambiguous_full_name';
  }[];
  readonly unmatched: readonly SdApiCommittee[];
};

/**
 * Joins South Dakota candidate committees to sitting legislators / statewide officials. Because
 * the South Dakota API names no district and no separate candidate field, only a unique full-name
 * + chamber (or statewide office) match is auto-linked; family-name-only matches and collisions
 * are held in `forManualReview` for human verification.
 */
export function matchSdCommitteesToOfficeholders(
  committees: readonly SdApiCommittee[],
  officeholders: readonly SdOfficeholderCandidate[],
): SdCommitteeMatchResult {
  const matched: { committee: SdApiCommittee; holder: SdOfficeholderCandidate }[] = [];
  const forManualReview: {
    committee: SdApiCommittee;
    candidates: SdOfficeholderCandidate[];
    reason: 'family_name_only' | 'ambiguous_full_name';
  }[] = [];
  const unmatched: SdApiCommittee[] = [];

  for (const committee of committees) {
    const category = sdOfficeCategory(committee.office);
    if (category === null) {
      unmatched.push(committee);
      continue;
    }
    const eligible = officeholders.filter((holder) => {
      if (!holder.current) return false;
      if (category.kind === 'house') return holder.officeTypeId === 'state-house';
      if (category.kind === 'senate') return holder.officeTypeId === 'state-senate';
      return holder.officeTypeId === category.officeTypeId;
    });
    const parsed = sdCandidateCandidateTokens(committee.name);
    const keySet = new Set(parsed.fullKeys);
    const fullMatches =
      keySet.size === 0
        ? []
        : eligible.filter((holder) => {
            const plain = nameKey(holder.firstName, holder.lastName);
            const readings =
              holder.firstName !== null && holder.lastName !== null
                ? nameKeyReadings({ first: holder.firstName, middle: null, last: holder.lastName })
                : plain === null
                  ? []
                  : [plain];
            return readings.some((k) => keySet.has(k));
          });
    if (fullMatches.length === 1 && fullMatches[0] !== undefined) {
      matched.push({ committee, holder: fullMatches[0] });
      continue;
    }
    if (fullMatches.length > 1) {
      forManualReview.push({
        committee,
        candidates: fullMatches,
        reason: 'ambiguous_full_name',
      });
      continue;
    }

    // Family-name-only check: NEVER auto-linked, always routed to manual review.
    const wordSet = new Set(parsed.words);
    const familyMatches = eligible.filter((holder) => {
      if (holder.lastName === null) return false;
      const surname = holder.lastName.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().trim();
      return surname.length >= 2 && wordSet.has(surname);
    });
    if (familyMatches.length > 0) {
      forManualReview.push({
        committee,
        candidates: familyMatches,
        reason: 'family_name_only',
      });
      continue;
    }
    unmatched.push(committee);
  }

  return { matched, forManualReview, unmatched };
}

export function resolveSdFinanceOffice(
  officeText: string,
  offices: readonly ContestOffice[],
  jurisdictions?: readonly ContestJurisdiction[],
): string | null {
  return resolveSummaryOffice({
    state: 'SD',
    officeText,
    offices,
    ...(jurisdictions === undefined ? {} : { jurisdictions }),
    statewideMap: SD_STATEWIDE_MAP,
    houseLabels: ['State Representative', 'House', 'Representative'],
    senateLabels: ['State Senator', 'Senate', 'Senator'],
  });
}

async function fetchJson(ctx: RunContext, url: string): Promise<unknown> {
  const bytes = await streamRequestBuffer(ctx.fetcher, {
    url,
    class: 'api',
    method: 'GET',
    state: 'SD',
    headers: { accept: 'application/json' },
  });
  if (bytes === null) {
    return null;
  }
  try {
    return JSON.parse(bytes.toString('utf8')) as unknown;
  } catch {
    return null;
  }
}

async function fetchSdSummaryAndFiledReports(ctx: RunContext): Promise<{
  readonly summaries: readonly FinanceSummaryRow[];
  readonly reports: readonly StateFiledReport[];
  readonly held: readonly HeldFiledReport[];
  readonly counts: FinanceSummaryCounts;
} | null> {
  const counts = emptySummaryCounts();
  const committeesBySlug = new Map<string, SdApiCommittee>();

  for (let page = 1; page <= SD_MAX_COMMITTEE_PAGES; page += 1) {
    const json = await fetchJson(ctx, sdCommitteesPageUrl(page));
    if (json === null) {
      if (page === 1) {
        return null;
      }
      break;
    }
    const parsed = parseSdCommitteesPage(json, page, counts);
    if (parsed === null) {
      if (page === 1) {
        return null;
      }
      break;
    }
    for (const committee of parsed.committees) {
      if (!committeesBySlug.has(committee.slug)) {
        committeesBySlug.set(committee.slug, committee);
      }
    }
    if (!parsed.hasMore || parsed.committees.length === 0) {
      break;
    }
  }

  const summaries: FinanceSummaryRow[] = [];
  const rawReports: StateFiledReport[] = [];
  for (const committee of [...committeesBySlug.values()].sort((a, b) =>
    byteOrder(a.slug, b.slug),
  )) {
    const filingsJson = await fetchJson(ctx, sdCommitteeFilingsUrl(committee.slug, 1));
    if (filingsJson === null) {
      continue;
    }
    const newest = selectSdNewestDisclosure(filingsJson, ctx.today);
    if (newest === null) {
      continue;
    }
    const recordJson = await fetchJson(ctx, sdFilingRecordUrl(newest.id));
    if (recordJson === null) {
      continue;
    }
    const parsedRecord = parseSdFilingRecord(recordJson);
    if (parsedRecord.kind === 'scan') {
      counts.scansSkipped += 1;
      continue;
    }
    if (parsedRecord.kind === 'invalid') {
      counts.incompleteSkipped += 1;
      continue;
    }
    const row = buildSdSummaryRow({
      committee,
      filing: newest,
      record: parsedRecord.record,
      counts,
    });
    if (row !== null) {
      summaries.push(row);
      const periodFrom =
        newest.periodStart !== null && newest.periodStart <= newest.periodEnd
          ? newest.periodStart
          : newest.periodEnd;
      rawReports.push({
        filerId: committee.slug,
        reportId: newest.id,
        periodFrom,
        periodTo: newest.periodEnd,
        reportDate: newest.filedDate ?? newest.periodEnd,
        openingCashCents: parsedRecord.record.openingCents,
        raisedCents: parsedRecord.record.receiptsCents,
        spentCents: parsedRecord.record.disbursementsCents,
        closingCashCents: parsedRecord.record.closingCents,
        loansIncludedInRaised: null,
        carryForwardIncludedInRaised: null,
        sourceUrl: sdCommitteePageUrl(committee.slug),
      });
    }
  }

  const sorted = sortSummaryRows(summaries);
  const { valid, held } = validateFiledReports(rawReports, { toleranceCents: 100 });
  return { summaries: sorted, reports: valid, held, counts };
}

/**
 * Reads South Dakota Secretary of State candidate committees and their newest balanced disclosure
 * records from the official public JSON API (`api.sdcfr.sdsos.gov`).
 */
export async function readSdFiledReports(
  ctx: RunContext,
  opts: { readonly cycle?: number } = {},
): Promise<{
  readonly summaries: readonly FinanceSummaryRow[];
  readonly reports: readonly StateFiledReport[];
  readonly held: readonly HeldFiledReport[];
}> {
  const fetched = await fetchSdSummaryAndFiledReports(ctx);
  if (fetched === null) {
    return { summaries: [], reports: [], held: [] };
  }
  if (opts.cycle === undefined) {
    return { summaries: fetched.summaries, reports: fetched.reports, held: fetched.held };
  }
  const cycleEnd = `${String(opts.cycle)}-12-31`;
  const cycleStart = `${String(opts.cycle - 1)}-01-01`;
  const summaries = fetched.summaries.filter(
    (s) =>
      s.electionYear === null || s.electionYear === opts.cycle || s.electionYear === opts.cycle - 1,
  );
  const reports = fetched.reports.filter((r) => r.periodTo >= cycleStart && r.periodTo <= cycleEnd);
  return { summaries, reports, held: fetched.held };
}

async function fetchSdSummaryPayload(ctx: RunContext): Promise<StoredSummaryPayload | null> {
  const fetched = await fetchSdSummaryAndFiledReports(ctx);
  if (fetched === null) {
    return null;
  }
  const balances: FinanceBalance[] = [];
  for (const row of fetched.summaries) {
    const balance = datedCashBalance(row, ctx.today);
    if (balance !== null) {
      balances.push(balance);
    }
  }
  ctx.log.info('sd_finance.summary', { ...fetched.counts, balances: balances.length });
  return {
    sourceId: SD_SUMMARY_SOURCE_ID,
    state: 'SD',
    fetchedOn: ctx.today,
    balances,
    summaries: fetched.summaries,
    counts: fetched.counts,
  };
}

export function ensureSdFinanceEdition(ctx: RunContext): Promise<FinanceEdition | null> {
  return ensureSummaryEdition({
    ctx,
    dataset: SD_SUMMARY_DATASET,
    sourceUrl: SD_SEARCH_URL,
    freshDays: 1,
    fetchPayload: () => fetchSdSummaryPayload(ctx),
  });
}

export function createSdSosFinance(): FinanceAdapter {
  return {
    id: SD_SUMMARY_SOURCE_ID,
    state: 'SD',
    async *balances(ctx) {
      const edition = await ensureSdFinanceEdition(ctx);
      yield* readStoredSummaryBalances(ctx, edition);
    },
    async *registrations() {},
  };
}

export const sdSosFinance: FinanceAdapter = createSdSosFinance();
