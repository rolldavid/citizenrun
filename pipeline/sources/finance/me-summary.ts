// Maine Ethics Commission campaign-finance summary reader via the weekly Confluence attachment
// exports (Primary Cash-on-Hand and All Filers).
//
// Critical rules enforced here:
// - Maine's `cash_on_hand` column is a sum computed by the publisher, NOT a filed balance, and
//   carries no report date. Therefore `cashOnHandCents` is ALWAYS null and `reportDate` is ALWAYS
//   null; only publisher `raisedCents` and `spentCents` are emitted.
// - Some attachments are 1-byte placeholders; files below `ME_MIN_ATTACHMENT_BYTES` are rejected
//   so the last good edition is kept.
// - Phone, email, and street address columns are dropped immediately and never stored or logged.
import { parse } from 'csv-parse/sync';
import type { ContestJurisdiction, ContestOffice } from '../../filings/types.ts';
import type { RunContext } from '../../lib/runner.ts';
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

/** Reject 1-byte or truncated placeholder files so the caller keeps the last good edition. */
export const ME_MIN_ATTACHMENT_BYTES = 64;

export const ME_STATEWIDE_MAP: Readonly<Record<string, string>> = Object.freeze({
  Governor: 'governor',
});

export type MeAttachment = {
  readonly id: string;
  readonly title: string;
  readonly downloadUrl: string;
  readonly fileSize: number;
  readonly versionDate: string | null;
};

/**
 * Parses the Confluence attachment list JSON and selects valid non-empty CSV attachments matching
 * `Primary Cash-on-Hand` or `All Filers`. Tiny 1-byte files are skipped.
 */
export function selectMeAttachments(text: string, today: string): MeAttachment[] {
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
  const out: MeAttachment[] = [];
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
    if (!/(?:primary\s+cash[- ]on[- ]hand|all\s+filers)/iu.test(title)) {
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
    const versionDate = parseIsoDate(version['when'], today);
    out.push({ id, title, downloadUrl, fileSize, versionDate });
  }
  return out.sort(
    (a, b) => byteOrder(b.versionDate ?? '', a.versionDate ?? '') || byteOrder(a.title, b.title),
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
