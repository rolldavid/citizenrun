// Puerto Rico Office of the Election Comptroller (OCE) published donor search reader
// (`https://serviciosenlinea.oce.pr.gov/PublishedDonor/Search`).
//
// Privacy and accuracy rules enforced:
// - Reads all rows in one POST (`pageSize=6000`) and filters dates client-side (the portal's
//   server-side `dateFrom` filter produces mismatched totals).
// - Deduplicates exact repeat rows before totaling.
// - Drops all private donor names and cities immediately on parse — returns ONLY per-committee
//   aggregate totals.
// - Labels every aggregate as `published_gifts` (Circular 2019-04 filed reports only, never
//   `total_raised`; zero rows does not imply zero funds raised).
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import { streamRequestBuffer } from '../finance/common.ts';

export const SOURCE_IDS = ['pr-oce'] as const;

export const PR_OCE_SEARCH_URL = 'https://serviciosenlinea.oce.pr.gov/PublishedDonor/Search';
export const PR_OCE_DEFAULT_PAGE_SIZE = 6000;

export type PrOceCommitteeSummary = {
  readonly committeeName: string;
  readonly party: string | null;
  readonly metricKind: 'published_gifts';
  readonly publishedGiftCount: number;
  readonly publishedGiftTotalCents: number;
  readonly earliestDate: string | null;
  readonly latestDate: string | null;
};

export type PrOceParseResult = {
  readonly committees: readonly PrOceCommitteeSummary[];
  readonly rawRowCount: number;
  readonly duplicateRowsDropped: number;
  readonly filteredOutByDate: number;
};

const RawOceRowSchema = z.object({
  CommitteeName: z.string().nullish(),
  committeeName: z.string().nullish(),
  Committee: z.string().nullish(),
  Party: z.string().nullish(),
  party: z.string().nullish(),
  Amount: z.union([z.number(), z.string()]).nullish(),
  amount: z.union([z.number(), z.string()]).nullish(),
  Date: z.string().nullish(),
  date: z.string().nullish(),
  DonationDate: z.string().nullish(),
  DonorName: z.string().nullish(),
  donorName: z.string().nullish(),
  City: z.string().nullish(),
  city: z.string().nullish(),
});

/** Builds the POST payload for reading all published PR OCE donor rows without server date drift. */
export function buildPrOceSearchBody(
  page = 1,
  pageSize = PR_OCE_DEFAULT_PAGE_SIZE,
): Record<string, unknown> {
  return {
    page,
    pageSize,
  };
}

function parseUsOrIsoDate(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(trimmed);
  if (iso?.[1] !== undefined && iso[2] !== undefined && iso[3] !== undefined) {
    return `${iso[1]}-${iso[2]}-${iso[3]}`;
  }
  const mdy = /^(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(trimmed);
  if (mdy?.[1] !== undefined && mdy[2] !== undefined && mdy[3] !== undefined) {
    return `${mdy[3]}-${String(Number(mdy[1])).padStart(2, '0')}-${String(Number(mdy[2])).padStart(2, '0')}`;
  }
  return null;
}

function parseAmountCents(raw: number | string | null | undefined): number | null {
  if (typeof raw === 'number') {
    return Number.isFinite(raw) ? Math.round(raw * 100) : null;
  }
  if (typeof raw === 'string') {
    const cleaned = raw.replace(/[$,\s]/g, '');
    if (cleaned === '') return null;
    const num = Number(cleaned);
    return Number.isFinite(num) ? Math.round(num * 100) : null;
  }
  return null;
}

/**
 * Aggregates PR OCE published donor rows into per-committee `published_gifts` totals,
 * deduplicating exact repeat rows, filtering dates client-side, and dropping all private donor
 * names and cities before returning.
 */
export function parsePrOcePublishedGifts(
  payload: unknown,
  opts: { readonly dateFrom?: string; readonly dateTo?: string } = {},
): PrOceParseResult {
  const rawList = Array.isArray(payload)
    ? payload
    : payload !== null && typeof payload === 'object'
      ? ((payload as Record<string, unknown>)['data'] ??
        (payload as Record<string, unknown>)['Data'] ??
        (payload as Record<string, unknown>)['results'] ??
        [])
      : [];
  if (!Array.isArray(rawList)) {
    return { committees: [], rawRowCount: 0, duplicateRowsDropped: 0, filteredOutByDate: 0 };
  }

  const seenExact = new Set<string>();
  const byCommittee = new Map<
    string,
    {
      committeeName: string;
      party: string | null;
      count: number;
      totalCents: number;
      earliestDate: string | null;
      latestDate: string | null;
    }
  >();

  let duplicateRowsDropped = 0;
  let filteredOutByDate = 0;

  for (const item of rawList) {
    const parsed = RawOceRowSchema.safeParse(item);
    if (!parsed.success) continue;
    const r = parsed.data;

    const committeeName = (r.CommitteeName ?? r.committeeName ?? r.Committee ?? '').trim();
    if (committeeName === '') continue;

    const cents = parseAmountCents(r.Amount ?? r.amount);
    if (cents === null || cents < 0) continue;

    const isoDate = parseUsOrIsoDate(r.DonationDate ?? r.Date ?? r.date);
    // Exact-row deduplication includes private fields only as an ephemeral in-memory key; never stored
    const exactKey = [
      committeeName.toLowerCase(),
      isoDate ?? '',
      String(cents),
      (r.DonorName ?? r.donorName ?? '').trim().toLowerCase(),
      (r.City ?? r.city ?? '').trim().toLowerCase(),
    ].join('|');
    if (seenExact.has(exactKey)) {
      duplicateRowsDropped += 1;
      continue;
    }
    seenExact.add(exactKey);

    if (opts.dateFrom && (isoDate === null || isoDate < opts.dateFrom)) {
      filteredOutByDate += 1;
      continue;
    }
    if (opts.dateTo && (isoDate === null || isoDate > opts.dateTo)) {
      filteredOutByDate += 1;
      continue;
    }

    const party = (r.Party ?? r.party ?? '').trim() || null;
    const key = committeeName.toLowerCase();
    const acc = byCommittee.get(key) ?? {
      committeeName,
      party,
      count: 0,
      totalCents: 0,
      earliestDate: null,
      latestDate: null,
    };
    acc.count += 1;
    acc.totalCents += cents;
    if (acc.party === null && party !== null) acc.party = party;
    if (isoDate !== null) {
      if (acc.earliestDate === null || isoDate < acc.earliestDate) acc.earliestDate = isoDate;
      if (acc.latestDate === null || isoDate > acc.latestDate) acc.latestDate = isoDate;
    }
    byCommittee.set(key, acc);
  }

  const committees: PrOceCommitteeSummary[] = [...byCommittee.values()]
    .sort((a, b) => a.committeeName.localeCompare(b.committeeName))
    .map((acc) => ({
      committeeName: acc.committeeName,
      party: acc.party,
      metricKind: 'published_gifts',
      publishedGiftCount: acc.count,
      publishedGiftTotalCents: acc.totalCents,
      earliestDate: acc.earliestDate,
      latestDate: acc.latestDate,
    }));

  return {
    committees,
    rawRowCount: rawList.length,
    duplicateRowsDropped,
    filteredOutByDate,
  };
}

/**
 * Fetches PR OCE published donor rows in one in-memory POST (`pageSize=6000`), filters dates
 * client-side, deduplicates exact repeat rows, drops all private donor names and cities
 * immediately, and returns per-committee `published_gifts` aggregate totals only.
 */
export async function readPrOcePublishedGifts(
  ctx: RunContext,
  opts: {
    readonly pageSize?: number;
    readonly dateFrom?: string;
    readonly dateTo?: string;
  } = {},
): Promise<PrOceParseResult | null> {
  const body = JSON.stringify(buildPrOceSearchBody(1, opts.pageSize ?? PR_OCE_DEFAULT_PAGE_SIZE));
  const bytes = await streamRequestBuffer(ctx.fetcher, {
    url: PR_OCE_SEARCH_URL,
    class: 'api',
    method: 'POST',
    state: 'PR',
    headers: { 'content-type': 'application/json', accept: 'application/json' },
    body: new TextEncoder().encode(body),
  });
  if (bytes === null) {
    return null;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(bytes.toString('utf8')) as unknown;
  } catch {
    return null;
  }
  return parsePrOcePublishedGifts(parsed, {
    ...(opts.dateFrom === undefined ? {} : { dateFrom: opts.dateFrom }),
    ...(opts.dateTo === undefined ? {} : { dateTo: opts.dateTo }),
  });
}
