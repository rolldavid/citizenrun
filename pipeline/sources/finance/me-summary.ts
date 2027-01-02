// Maine Ethics Commission campaign-finance summary reader via the weekly Confluence attachment
// exports (Primary Cash-on-Hand and All Filers).
//
// Critical rules enforced here:
// - Maine's `cash_on_hand` column is a sum computed by the publisher, NOT a filed balance, and
//   carries no report date. Therefore `cashOnHandCents` is ALWAYS null and `reportDate` is ALWAYS
//   null; only publisher `raisedCents` and `spentCents` are emitted.
// - Some attachments are 1-byte placeholders; files below `ME_MIN_ATTACHMENT_BYTES` are rejected
//   so the last good edition is kept.
// - Explicit edition timestamps (`MMDDYYYY HHMMAM/PM`) and full ISO `version.when` timestamps
//   control edition ordering; stale re-uploads whose embedded edition date is older than an
//   already-available edition are rejected, and `Transactions` dumps are always excluded.
// - Phone, email, and street address columns are dropped immediately and never stored or logged.
import { parse } from 'csv-parse/sync';
import type { ContestJurisdiction, ContestOffice } from '../../filings/types.ts';
import type { RunContext } from '../../lib/runner.ts';
import { validateFiledReports } from '../../money/state/filed-reports.ts';
import type { StateFiledReport } from '../../money/state/types.ts';
import type { FinanceAdapter, FinanceEdition } from '../finance.ts';
import {
  byteOrder,
  ensureSummaryEdition,
  formatCandidateName,
  isTransferText,
  normaliseDistrictToken,
  oneSpace,
  parseIsoDate,
  parseMoneyCents,
  readStoredSummaryBalances,
  resolveSummaryOffice,
  streamRequestBuffer,
  validElectionCycleYear,
  withholdNegative,
} from './common.ts';
import type { FinanceSummaryCounts, FinanceSummaryRow, StoredSummaryPayload } from './types.ts';
import { emptySummaryCounts } from './types.ts';
import { sortSummaryRows } from './vendor-portal.ts';

export const SOURCE_IDS = ['me-ethics-cf'] as const;
export const ME_SUMMARY_SOURCE_ID = 'me-ethics-cf';
export const ME_SUMMARY_DATASET = 'me-ethics-cf-summary';
export const ME_ATTACHMENTS_URL =
  'https://maplight.atlassian.net/wiki/rest/api/content/2763390977/child/attachment?limit=100&expand=version';
export const ME_BASE_URL = 'https://maplight.atlassian.net/wiki';
export const ME_PUBLIC_PORTAL_URL =
  'https://www.maine.gov/ethics/political-activity/campaign-finance';

/** Reject 1-byte or truncated placeholder files so the caller keeps the last good edition. */
export const ME_MIN_ATTACHMENT_BYTES = 64;

export const ME_STATEWIDE_MAP: Readonly<Record<string, string>> = Object.freeze({
  Governor: 'governor',
});

export type MeAttachmentFamily = 'candidate_registrations' | 'primary_cash_on_hand';

export type MeAttachment = {
  readonly id: string;
  readonly title: string;
  readonly family: MeAttachmentFamily;
  readonly downloadUrl: string;
  readonly fileSize: number;
  /** Explicit edition timestamp parsed from the attachment title (`YYYY-MM-DDTHH:MM:00`), or null. */
  readonly editionTimestamp: string | null;
  /** Full UTC ISO timestamp preserved from Confluence `version.when`, or null. */
  readonly versionWhen: string | null;
  /** Calendar date prefix (`YYYY-MM-DD`) of `versionWhen`, preserved for backwards compatibility. */
  readonly versionDate: string | null;
};

const TRANSACTIONS_TITLE_RE = /\btransactions\b/iu;
const PRIMARY_COH_TITLE_RE = /primary\s+cash[- ]on[- ]hand/iu;
const CANDIDATE_REG_TITLE_RE =
  /(?:all\s+filers|candidate\s+registrations?|registered\s+candidates?)/iu;

const EDITION_MDY_TIME_RE =
  /(?:^|[^\d])(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])(20\d{2})[\s_-]+(\d{1,2}):?([0-5]\d)\s*(AM|PM)\b/iu;
const EDITION_MDY_ONLY_RE = /(?:^|[^\d])(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])(20\d{2})(?:[^\d]|$)/u;
const EDITION_ISO_TIME_RE =
  /\b(20\d{2})-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])[\s_T-]+(\d{1,2}):?([0-5]\d)\s*(AM|PM)?\b/iu;
const EDITION_ISO_ONLY_RE = /\b(20\d{2})-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])\b/u;

function validCalendarIsoDate(year: number, month: number, day: number): string | null {
  const iso = `${String(year)}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  const dt = new Date(Date.UTC(year, month - 1, day));
  if (Number.isNaN(dt.getTime()) || dt.toISOString().slice(0, 10) !== iso) {
    return null;
  }
  return iso;
}

/**
 * Parses an explicit edition date and optional time from a Maine Confluence attachment title
 * (e.g. `12212026 1130AM` -> `2026-12-21T11:30:00`, `12142026 915AM` -> `2026-12-14T09:15:00`,
 * or `2026-12-21` -> `2026-12-21T00:00:00`). Rejects invalid calendar dates or dates after `today`.
 */
export function parseMeEditionTimestamp(title: string, today?: string): string | null {
  const mdyTime = EDITION_MDY_TIME_RE.exec(title);
  if (mdyTime !== null) {
    const month = Number(mdyTime[1]);
    const day = Number(mdyTime[2]);
    const year = Number(mdyTime[3]);
    const hour12 = Number(mdyTime[4]);
    const minute = Number(mdyTime[5]);
    const meridiem = (mdyTime[6] ?? '').toUpperCase();
    if (hour12 < 1 || hour12 > 12 || minute < 0 || minute > 59) return null;
    const date = validCalendarIsoDate(year, month, day);
    if (date === null || (today !== undefined && date > today)) return null;
    const hour24 =
      meridiem === 'AM' ? (hour12 === 12 ? 0 : hour12) : hour12 === 12 ? 12 : hour12 + 12;
    return `${date}T${String(hour24).padStart(2, '0')}:${String(minute).padStart(2, '0')}:00`;
  }

  const mdyOnly = EDITION_MDY_ONLY_RE.exec(title);
  if (mdyOnly !== null) {
    const date = validCalendarIsoDate(Number(mdyOnly[3]), Number(mdyOnly[1]), Number(mdyOnly[2]));
    if (date === null || (today !== undefined && date > today)) return null;
    return `${date}T00:00:00`;
  }

  const isoTime = EDITION_ISO_TIME_RE.exec(title);
  if (isoTime !== null) {
    const date = validCalendarIsoDate(Number(isoTime[1]), Number(isoTime[2]), Number(isoTime[3]));
    if (date === null || (today !== undefined && date > today)) return null;
    const rawHour = Number(isoTime[4]);
    const minute = Number(isoTime[5]);
    const meridiem = isoTime[6]?.toUpperCase();
    let hour24 = rawHour;
    if (meridiem !== undefined) {
      if (rawHour < 1 || rawHour > 12) return null;
      hour24 =
        meridiem === 'AM' ? (rawHour === 12 ? 0 : rawHour) : rawHour === 12 ? 12 : rawHour + 12;
    } else if (rawHour < 0 || rawHour > 23) {
      return null;
    }
    if (minute < 0 || minute > 59) return null;
    return `${date}T${String(hour24).padStart(2, '0')}:${String(minute).padStart(2, '0')}:00`;
  }

  const isoOnly = EDITION_ISO_ONLY_RE.exec(title);
  if (isoOnly !== null) {
    const date = validCalendarIsoDate(Number(isoOnly[1]), Number(isoOnly[2]), Number(isoOnly[3]));
    if (date === null || (today !== undefined && date > today)) return null;
    return `${date}T00:00:00`;
  }

  return null;
}

/**
 * Preserves the full ISO timestamp from Confluence `version.when` (normalised to UTC ISO-8601)
 * without truncating to `YYYY-MM-DD`. Rejects unparseable or future dates when `today` is given.
 */
export function parseMeVersionWhen(value: unknown, today?: string): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (trimmed === '') return null;
  const parsedMs = Date.parse(trimmed);
  if (Number.isNaN(parsedMs)) return null;
  const iso = new Date(parsedMs).toISOString();
  const datePart = iso.slice(0, 10);
  if (today !== undefined && datePart > today) {
    return null;
  }
  return iso;
}

/**
 * Classifies a Maine Confluence CSV attachment title into its report family.
 * Always excludes `Transactions` dumps (`/\btransactions\b/iu`).
 */
export function classifyMeAttachmentFamily(title: string): MeAttachmentFamily | null {
  if (TRANSACTIONS_TITLE_RE.test(title)) {
    return null;
  }
  if (PRIMARY_COH_TITLE_RE.test(title)) {
    return 'primary_cash_on_hand';
  }
  if (CANDIDATE_REG_TITLE_RE.test(title)) {
    return 'candidate_registrations';
  }
  return null;
}

/**
 * Parses the Confluence attachment list JSON and selects valid non-empty CSV attachments classified
 * into `candidate_registrations` vs `primary_cash_on_hand`.
 *
 * - Always excludes `Transactions` dumps and tiny `< ME_MIN_ATTACHMENT_BYTES` placeholders.
 * - Sorts by explicit title edition timestamp descending, then full `version.when` timestamp
 *   descending.
 * - Rejects stale re-uploads whose upload timestamp (`version.when`) is newer than an already-
 *   available attachment in the same family whose embedded edition timestamp is newer.
 */
export function selectMeAttachments(
  text: string,
  today: string,
  options?: { readonly family?: MeAttachmentFamily },
): MeAttachment[] {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return [];
  }
  if (typeof raw !== 'object' || raw === null) {
    return [];
  }
  const results = (raw as { results?: unknown }).results;
  if (!Array.isArray(results)) {
    return [];
  }
  const candidates: MeAttachment[] = [];
  for (const item of results) {
    if (typeof item !== 'object' || item === null) {
      continue;
    }
    const obj = item as Record<string, unknown>;
    const id = typeof obj['id'] === 'string' ? obj['id'].trim() : '';
    const title = typeof obj['title'] === 'string' ? oneSpace(obj['title']) : '';
    if (id === '' || title === '' || !/\.csv$/iu.test(title)) {
      continue;
    }
    const family = classifyMeAttachmentFamily(title);
    if (family === null) {
      continue;
    }
    if (options?.family !== undefined && family !== options.family) {
      continue;
    }
    const extensions =
      typeof obj['extensions'] === 'object' && obj['extensions'] !== null
        ? (obj['extensions'] as Record<string, unknown>)
        : {};
    const fileSize = typeof extensions['fileSize'] === 'number' ? extensions['fileSize'] : 0;
    if (fileSize < ME_MIN_ATTACHMENT_BYTES) {
      continue;
    }
    const links =
      typeof obj['_links'] === 'object' && obj['_links'] !== null
        ? (obj['_links'] as Record<string, unknown>)
        : {};
    const downloadPath = typeof links['download'] === 'string' ? links['download'].trim() : '';
    if (downloadPath === '') {
      continue;
    }
    const downloadUrl = downloadPath.startsWith('http')
      ? downloadPath
      : `${ME_BASE_URL}${downloadPath.startsWith('/') ? '' : '/'}${downloadPath}`;
    const version =
      typeof obj['version'] === 'object' && obj['version'] !== null
        ? (obj['version'] as Record<string, unknown>)
        : {};
    const editionTimestamp = parseMeEditionTimestamp(title, today);
    const versionWhen = parseMeVersionWhen(version['when'], today);
    const versionDate =
      versionWhen !== null ? versionWhen.slice(0, 10) : parseIsoDate(version['when'], today);
    candidates.push({
      id,
      title,
      family,
      downloadUrl,
      fileSize,
      editionTimestamp,
      versionWhen,
      versionDate,
    });
  }

  // Within each family, find the newest explicit edition timestamp and reject any attachment that
  // was uploaded later (`versionWhen` newer) while carrying an older embedded edition date.
  const newestEditionByFamily = new Map<
    MeAttachmentFamily,
    { readonly editionTimestamp: string; readonly versionWhen: string | null }
  >();
  for (const att of candidates) {
    if (att.editionTimestamp === null) continue;
    const prev = newestEditionByFamily.get(att.family);
    if (
      prev === undefined ||
      att.editionTimestamp > prev.editionTimestamp ||
      (att.editionTimestamp === prev.editionTimestamp &&
        (att.versionWhen ?? '') > (prev.versionWhen ?? ''))
    ) {
      newestEditionByFamily.set(att.family, {
        editionTimestamp: att.editionTimestamp,
        versionWhen: att.versionWhen,
      });
    }
  }

  const filtered = candidates.filter((att) => {
    const newest = newestEditionByFamily.get(att.family);
    if (newest === undefined || att.editionTimestamp === null) {
      return true;
    }
    if (
      att.editionTimestamp < newest.editionTimestamp &&
      att.versionWhen !== null &&
      newest.versionWhen !== null &&
      att.versionWhen > newest.versionWhen
    ) {
      return false;
    }
    return true;
  });

  return filtered.sort(
    (a, b) =>
      byteOrder(b.editionTimestamp ?? '', a.editionTimestamp ?? '') ||
      byteOrder(b.versionWhen ?? '', a.versionWhen ?? '') ||
      byteOrder(a.title, b.title),
  );
}

function normaliseHeader(name: string): string {
  return name
    .trim()
    .replace(/([a-z0-9])([A-Z])/gu, '$1_$2')
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, '_')
    .replace(/^_|_$/gu, '');
}

function pickCell(row: Readonly<Record<string, string>>, keys: readonly string[]): string {
  for (const key of keys) {
    const val = row[key];
    if (val !== undefined && val.trim() !== '') {
      return oneSpace(val);
    }
  }
  return '';
}

/**
 * Parses a Maine CSV export into summary rows.
 * - Drops all personal contact columns (`phone`, `email`, `address`, `street`, etc.) by reading
 *   only an explicit allowlist of non-personal columns.
 * - ALWAYS sets `cashOnHandCents: null` and `reportDate: null` because Maine's cash column is
 *   publisher-computed rather than a filed balance.
 * - In-kind receipts are added to monetary receipts when reported in a separate column.
 * - Negative totals are withheld as null (never clamped to 0), transfers are dropped, and window
 *   years are capped at `today`'s year.
 */
export function parseMeSummaryCsv(input: {
  readonly csvText: string;
  readonly sourceUrl: string;
  readonly today: string;
  readonly counts?: FinanceSummaryCounts;
}): FinanceSummaryRow[] {
  const counts = input.counts ?? emptySummaryCounts();
  if (Buffer.byteLength(input.csvText, 'utf8') < ME_MIN_ATTACHMENT_BYTES) {
    return [];
  }
  let records: Record<string, string>[];
  try {
    records = parse<Record<string, string>>(input.csvText, {
      columns: (header: string[]) => header.map(normaliseHeader),
      skip_empty_lines: true,
      relax_column_count: true,
      bom: true,
    });
  } catch {
    return [];
  }

  const currentYear = Number(input.today.slice(0, 4));
  const byFiler = new Map<string, FinanceSummaryRow>();

  for (const raw of records) {
    counts.rowsRead += 1;
    const txType = pickCell(raw, ['transaction_type', 'record_type', 'filer_type']);
    if (txType !== '' && isTransferText(txType)) {
      counts.transfersDropped += 1;
      continue;
    }
    const filerId = pickCell(raw, ['filer_id', 'candidate_id', 'committee_id', 'id']);
    const office = pickCell(raw, ['office', 'office_sought', 'office_name']);
    if (filerId === '' || office === '') {
      counts.incompleteSkipped += 1;
      continue;
    }
    const filerName = formatCandidateName(
      raw['first_name'] ?? raw['candidate_first_name'],
      raw['last_name'] ?? raw['candidate_last_name'],
      raw['candidate_name'] ?? raw['filer_name'] ?? raw['name'],
    );
    if (filerName === null) {
      counts.personalDataRejected += 1;
      continue;
    }

    const district = normaliseDistrictToken(
      pickCell(raw, ['district', 'district_number', 'legislative_district']) || null,
    );
    const rawYear = validElectionCycleYear(
      pickCell(raw, ['election_cycle', 'election_year', 'cycle', 'year']),
      input.today,
    );
    const electionYear = rawYear !== null && rawYear <= currentYear ? rawYear : null;

    const monetaryRaised = parseMoneyCents(
      pickCell(raw, [
        'total_raised',
        'total_contributions',
        'total_receipts',
        'raised',
        'contributions',
      ]),
    );
    const inKind = parseMoneyCents(pickCell(raw, ['in_kind', 'in_kind_contributions', 'inkind']));
    const combinedRaised =
      monetaryRaised !== null && inKind !== null
        ? monetaryRaised + inKind
        : (monetaryRaised ?? inKind);
    const raisedCents = withholdNegative(combinedRaised, () => {
      counts.negativeWithheld += 1;
    });

    const spentCents = withholdNegative(
      parseMoneyCents(
        pickCell(raw, ['total_spent', 'total_expenditures', 'spent', 'expenditures']),
      ),
      () => {
        counts.negativeWithheld += 1;
      },
    );

    // Publisher-computed cash_on_hand is NEVER published in the cash lane.
    if (pickCell(raw, ['cash_on_hand', 'cash', 'ending_balance']) !== '') {
      counts.undatedCashHeld += 1;
    }

    const row: FinanceSummaryRow = {
      state: 'ME',
      sourceId: ME_SUMMARY_SOURCE_ID,
      scope: 'state',
      filerId,
      filerName,
      officeText: `${office}|${district ?? ''}|`,
      district,
      jurisdictionText: null,
      electionYear,
      raisedCents,
      spentCents,
      cashOnHandCents: null,
      reportDate: null,
      sourceUrl: input.sourceUrl,
    };

    const existing = byFiler.get(filerId);
    if (existing !== undefined) {
      counts.duplicatesRemoved += 1;
      if ((row.electionYear ?? 0) < (existing.electionYear ?? 0)) {
        continue;
      }
    }
    byFiler.set(filerId, row);
  }

  const out = sortSummaryRows([...byFiler.values()]);
  counts.rowsEmitted += out.length;
  return out;
}

export function resolveMeFinanceOffice(
  officeText: string,
  offices: readonly ContestOffice[],
  jurisdictions?: readonly ContestJurisdiction[],
): string | null {
  return resolveSummaryOffice({
    state: 'ME',
    officeText,
    offices,
    ...(jurisdictions === undefined ? {} : { jurisdictions }),
    statewideMap: ME_STATEWIDE_MAP,
    houseLabels: ['State Representative', 'House', 'State House'],
    senateLabels: ['State Senator', 'Senate', 'State Senate'],
  });
}

async function fetchText(ctx: RunContext, url: string): Promise<string | null> {
  const buf = await streamRequestBuffer(ctx.fetcher, {
    url,
    class: 'dataset',
    method: 'GET',
    state: 'ME',
  });
  return buf === null ? null : buf.toString('utf8');
}

/** Fetches the newest non-empty Maine attachment and parses raised/spent summaries (cash null). */
export async function fetchMeSummaries(ctx: RunContext): Promise<FinanceSummaryRow[] | null> {
  const counts = emptySummaryCounts();
  const listText = await fetchText(ctx, ME_ATTACHMENTS_URL);
  if (listText === null) {
    return null;
  }
  const attachments = selectMeAttachments(listText, ctx.today);
  for (const attachment of attachments) {
    const csvText = await fetchText(ctx, attachment.downloadUrl);
    if (csvText === null || Buffer.byteLength(csvText, 'utf8') < ME_MIN_ATTACHMENT_BYTES) {
      continue;
    }
    const rows = parseMeSummaryCsv({
      csvText,
      sourceUrl: attachment.downloadUrl,
      today: ctx.today,
      counts,
    });
    if (rows.length > 0) {
      ctx.log.info('me_finance.summary', { ...counts });
      return rows;
    }
  }
  return null;
}

/**
 * Converts Maine summary rows into `StateFiledReport` records for `money-state`.
 * Enforces Maine's publisher-cash rule: `openingCashCents` and `closingCashCents` are ALWAYS null.
 */
export function buildMeFiledReports(
  rows: readonly FinanceSummaryRow[],
  today: string,
  cycle?: number,
): StateFiledReport[] {
  const defaultYear = Number(today.slice(0, 4));
  const raw: StateFiledReport[] = [];
  for (const row of rows) {
    if (row.raisedCents === null && row.spentCents === null) continue;
    const year = row.electionYear ?? cycle ?? defaultYear;
    if (cycle !== undefined && row.electionYear !== null && row.electionYear !== cycle) continue;
    const periodFrom = `${String(year - 1)}-01-01`;
    const yearEnd = `${String(year)}-12-31`;
    const periodTo = yearEnd > today ? today : yearEnd;
    if (periodFrom > periodTo) continue;
    raw.push({
      filerId: row.filerId,
      reportId: `me-summary:${row.filerId}:${String(year)}`,
      periodFrom,
      periodTo,
      reportDate: today,
      openingCashCents: null,
      raisedCents: row.raisedCents ?? 0,
      spentCents: row.spentCents ?? 0,
      closingCashCents: null,
      loansIncludedInRaised: null,
      carryForwardIncludedInRaised: null,
      sourceUrl: ME_PUBLIC_PORTAL_URL,
    });
  }
  return validateFiledReports(raw).valid;
}

/** Reads Maine weekly Confluence summaries as filed-report records (cash always withheld as null). */
export async function readMeFiledReports(
  ctx: RunContext,
  opts: { readonly cycle?: number } = {},
): Promise<{
  readonly summaries: readonly FinanceSummaryRow[];
  readonly reports: readonly StateFiledReport[];
}> {
  const summaries = (await fetchMeSummaries(ctx)) ?? [];
  const reports = buildMeFiledReports(summaries, ctx.today, opts.cycle);
  return { summaries, reports };
}

async function fetchMeSummaryPayload(ctx: RunContext): Promise<StoredSummaryPayload | null> {
  const summaries = await fetchMeSummaries(ctx);
  if (summaries === null) {
    return null;
  }
  // Maine's cash column is publisher-computed without a report date, so balances stays empty.
  return {
    sourceId: ME_SUMMARY_SOURCE_ID,
    state: 'ME',
    fetchedOn: ctx.today,
    balances: [],
    summaries,
  };
}

export function ensureMeFinanceEdition(ctx: RunContext): Promise<FinanceEdition | null> {
  return ensureSummaryEdition({
    ctx,
    dataset: ME_SUMMARY_DATASET,
    sourceUrl: ME_ATTACHMENTS_URL,
    freshDays: 1,
    fetchPayload: () => fetchMeSummaryPayload(ctx),
  });
}

export function createMeEthicsFinance(): FinanceAdapter {
  return {
    id: ME_SUMMARY_SOURCE_ID,
    state: 'ME',
    async *balances(ctx) {
      const edition = await ensureMeFinanceEdition(ctx);
      yield* readStoredSummaryBalances(ctx, edition);
    },
    async *registrations() {},
  };
}

export const meEthicsFinance: FinanceAdapter = createMeEthicsFinance();
