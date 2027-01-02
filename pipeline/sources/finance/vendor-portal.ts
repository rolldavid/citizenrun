// Shared reader helpers for the campaign-finance portal family used by Georgia, Idaho, Maryland,
// and Vermont. Every host returns paginated JSON grids `{ data: { items, totalItems } }` and a
// per-filer financial summary endpoint keyed by `filerRegistrationGuid`.
//
// Critical rules enforced here:
// - Cash on hand is NEVER taken from the undated candidate/committee list endpoint; it is read
//   only from the per-filer summary endpoint paired with an explicit report end date (either on
//   the summary response itself or from the filer's filed report list).
// - Personal contact columns (emails, phone numbers, street addresses) are never read or retained.
import type { Fetcher } from '../../lib/fetch/types.ts';
import {
  byteOrder,
  oneSpace,
  parseIsoDate,
  parseMoneyCents,
  streamRequestBuffer,
  stringField,
} from './common.ts';

export type VendorGridPage = {
  readonly items: readonly Record<string, unknown>[];
  readonly total: number;
};

/** Parses a paginated vendor grid response `{ data: { items, totalItems } }` or `{ items }`. */
export function parseVendorGridPage(text: string): VendorGridPage | null {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return null;
  }
  const obj = raw as Record<string, unknown>;
  const container =
    typeof obj['data'] === 'object' && obj['data'] !== null && !Array.isArray(obj['data'])
      ? (obj['data'] as Record<string, unknown>)
      : obj;
  const items = Array.isArray(container['items'])
    ? container['items']
    : Array.isArray(container['data'])
      ? container['data']
      : Array.isArray(obj['data'])
        ? obj['data']
        : null;
  if (items === null) {
    return null;
  }
  const records: Record<string, unknown>[] = [];
  for (const item of items) {
    if (typeof item !== 'object' || item === null || Array.isArray(item)) {
      return null;
    }
    records.push(item as Record<string, unknown>);
  }
  const totalRaw = container['totalItems'] ?? container['totalRecords'] ?? records.length;
  const total =
    typeof totalRaw === 'number' && Number.isInteger(totalRaw) && totalRaw >= 0
      ? totalRaw
      : records.length;
  return { items: records, total };
}

/** Parsed per-filer financial summary from GetFinancialSummaryDetails / GetFilerFinancialSummary. */
export type VendorFinancialSummary = {
  readonly raisedCents: number | null;
  readonly spentCents: number | null;
  readonly cashOnHandCents: number | null;
  readonly reportDate: string | null;
};

function unwrapSummaryObject(text: string): Record<string, unknown> | null {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return null;
  }
  const obj = raw as Record<string, unknown>;
  const data = obj['data'];
  if (typeof data === 'object' && data !== null && !Array.isArray(data)) {
    return data as Record<string, unknown>;
  }
  if (Array.isArray(data) && data.length > 0) {
    const first: unknown = data[0];
    return typeof first === 'object' && first !== null && !Array.isArray(first)
      ? (first as Record<string, unknown>)
      : null;
  }
  return obj;
}

function firstMoneyField(
  obj: Readonly<Record<string, unknown>>,
  keys: readonly string[],
): number | null {
  for (const key of keys) {
    if (Object.hasOwn(obj, key)) {
      const parsed = parseMoneyCents(obj[key]);
      if (parsed !== null) {
        return parsed;
      }
    }
  }
  return null;
}

function firstDateField(
  obj: Readonly<Record<string, unknown>>,
  keys: readonly string[],
  today: string,
): string | null {
  for (const key of keys) {
    if (Object.hasOwn(obj, key)) {
      const parsed = parseIsoDate(obj[key], today);
      if (parsed !== null) {
        return parsed;
      }
    }
  }
  return null;
}

/**
 * Parses a vendor financial summary response (`GetFinancialSummaryDetails` or
 * `GetFilerFinancialSummary`). Only reads numeric summary totals and explicit report end dates;
 * never reads contact fields.
 */
export function parseVendorSummary(text: string, today: string): VendorFinancialSummary | null {
  const obj = unwrapSummaryObject(text);
  if (obj === null) {
    return null;
  }
  // Receipts include monetary and in-kind contributions when reported separately.
  const baseRaised = firstMoneyField(obj, [
    'totalContributions',
    'totalRaised',
    'totalReceipts',
    'contributionsTotal',
  ]);
  const inKind = firstMoneyField(obj, ['totalInKindContributions', 'inKindContributions']);
  const raisedCents =
    baseRaised !== null && inKind !== null && !Object.hasOwn(obj, 'totalReceipts')
      ? baseRaised + inKind
      : baseRaised;

  const spentCents = firstMoneyField(obj, ['totalExpenditures', 'totalSpent', 'expendituresTotal']);
  const cashOnHandCents = firstMoneyField(obj, [
    'endBalance',
    'endingBalance',
    'cashOnHand',
    'balanceOfFunds',
    'closingBalance',
  ]);
  const reportDate = firstDateField(
    obj,
    [
      'reportEndDate',
      'periodEndDate',
      'endDate',
      'lastReportEndDate',
      'endingDate',
      'lastFilingDate',
    ],
    today,
  );
  return { raisedCents, spentCents, cashOnHandCents, reportDate };
}

/**
 * Extracts the latest valid report end date (`<= today`) from a vendor report list response
 * (`GetFilerReport` or `GetPublicFilerProfileFiling`), optionally scoped to a specific filer ID
 * or registration GUID when the list holds multiple filers.
 */
export function parseVendorLatestReportDate(
  text: string,
  today: string,
  filerGuid?: string,
): string | null {
  const page = parseVendorGridPage(text);
  if (page === null) {
    return null;
  }
  let newest: string | null = null;
  for (const item of page.items) {
    if (filerGuid !== undefined) {
      const rowGuid = stringField(item, 'filerRegistrationGuid') || stringField(item, 'guid');
      if (rowGuid !== '' && rowGuid.toLowerCase() !== filerGuid.toLowerCase()) {
        continue;
      }
    }
    const endDate = firstDateField(
      item,
      ['endDate', 'reportEndDate', 'periodEndDate', 'periodEnd', 'filingPeriodEndDate'],
      today,
    );
    if (endDate !== null && (newest === null || endDate > newest)) {
      newest = endDate;
    }
  }
  return newest;
}

/**
 * Builds a map of `filerRegistrationGuid -> latest endDate` from a bulk vendor report list
 * (`GetFilerReport`).
 */
export function parseVendorReportDateMap(
  items: readonly Record<string, unknown>[],
  today: string,
): Map<string, string> {
  const byGuid = new Map<string, string>();
  for (const item of items) {
    const guid = oneSpace(
      stringField(item, 'filerRegistrationGuid') ||
        stringField(item, 'guid') ||
        stringField(item, 'filingEntityId'),
    );
    if (guid === '') {
      continue;
    }
    const endDate = firstDateField(
      item,
      ['endDate', 'reportEndDate', 'periodEndDate', 'periodEnd'],
      today,
    );
    if (endDate === null) {
      continue;
    }
    const prev = byGuid.get(guid);
    if (prev === undefined || endDate > prev) {
      byGuid.set(guid, endDate);
    }
  }
  return byGuid;
}

/** POSTs a JSON payload through the pipeline fetcher into memory and returns the UTF-8 body, or null. */
export async function postJsonText(input: {
  readonly fetcher: Pick<Fetcher, 'stream'>;
  readonly url: string;
  readonly body: Readonly<Record<string, unknown>>;
  readonly state: string;
  readonly maxBytes?: number;
}): Promise<string | null> {
  const encoded = new Uint8Array(Buffer.from(JSON.stringify(input.body), 'utf8'));
  const buf = await streamRequestBuffer(input.fetcher, {
    url: input.url,
    class: 'api',
    method: 'POST',
    state: input.state,
    headers: { 'content-type': 'application/json', accept: 'application/json' },
    body: encoded,
    ...(input.maxBytes === undefined ? {} : { maxBytes: input.maxBytes }),
  });
  return buf === null ? null : buf.toString('utf8');
}

/** Fetches every page of a paginated vendor grid POST endpoint up to `maxPages`. */
export async function fetchAllVendorPages(input: {
  readonly fetcher: Pick<Fetcher, 'stream'>;
  readonly url: string;
  readonly state: string;
  readonly pageSize: number;
  readonly maxPages: number;
  readonly extraBody?: Readonly<Record<string, unknown>>;
  readonly maxBytes?: number;
}): Promise<readonly Record<string, unknown>[] | null> {
  const items: Record<string, unknown>[] = [];
  for (let pageNumber = 1; pageNumber <= input.maxPages; pageNumber += 1) {
    const text = await postJsonText({
      fetcher: input.fetcher,
      url: input.url,
      state: input.state,
      body: { ...(input.extraBody ?? {}), pageNumber, pageSize: input.pageSize },
      ...(input.maxBytes === undefined ? {} : { maxBytes: input.maxBytes }),
    });
    if (text === null) {
      return null;
    }
    const parsed = parseVendorGridPage(text);
    if (parsed === null) {
      return null;
    }
    items.push(...parsed.items);
    if (parsed.items.length < input.pageSize || items.length >= parsed.total) {
      break;
    }
  }
  return items;
}

/** Deterministic sort order for summary rows: scope, filerId, electionYear. */
export function sortSummaryRows<
  T extends {
    readonly scope: string;
    readonly filerId: string;
    readonly electionYear: number | null;
  },
>(rows: readonly T[]): T[] {
  return [...rows].sort(
    (a, b) =>
      byteOrder(a.scope, b.scope) ||
      byteOrder(a.filerId, b.filerId) ||
      (a.electionYear ?? 0) - (b.electionYear ?? 0),
  );
}
