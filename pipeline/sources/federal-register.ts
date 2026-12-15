// The Federal Register's documents API (`federal-register-eo`; PIPE-records-executive): every
// executive order signed since 2017-01-01 (D-1024), with the signing President's name as the
// Federal Register gives it. The name is a second source for the holder and never links anyone on
// its own; `president.identifier` is a slug and is never read.
import { IsoDateSchema } from '@citizenrun/shared';
import { z } from 'zod';
import type { RunContext } from '../lib/runner.ts';

export const SOURCE_ID = 'federal-register-eo';

const HOST = 'www.federalregister.gov';
const DOCUMENTS_URL = `https://${HOST}/api/v1/documents.json`;

/**
 * The first signing date the full read asks for (D-1024): every order since then is
 * still within one page of PER_PAGE.
 */
export const EXECUTIVE_ORDERS_SINCE = '2017-01-01';

/** The days a daily read reaches back before the last run's date. */
export const DAILY_LOOKBACK_DAYS = 7;

/** One page holds at most this many documents. */
export const PER_PAGE = 1000;

/** A run follows at most this many pages. */
const MAX_PAGES = 50;

const PAGE_MAX_BYTES = 20_000_000;

/** The document fields requested, verified on the saved pages. */
export const FEDERAL_REGISTER_FIELDS = [
  'document_number',
  'executive_order_number',
  'subtype',
  'title',
  'signing_date',
  'publication_date',
  'president',
  'html_url',
  'raw_text_url',
  'citation',
] as const;

/** Which orders a read asks for: signed since a date (full), or published since one (daily). */
export type OrdersWindow = { readonly signedSince: string } | { readonly publishedSince: string };

function param(name: string, value: string): string {
  return `${encodeURIComponent(name)}=${encodeURIComponent(value)}`;
}

/** The first page's URL for a window: executive orders, oldest first, the fields read only. */
export function executiveOrdersUrl(window: OrdersWindow, perPage: number = PER_PAGE): string {
  const parts = [
    param('conditions[type][]', 'PRESDOCU'),
    param('conditions[presidential_document_type][]', 'executive_order'),
    'signedSince' in window
      ? param('conditions[signing_date][gte]', window.signedSince)
      : param('conditions[publication_date][gte]', window.publishedSince),
    ...FEDERAL_REGISTER_FIELDS.map((field) => param('fields[]', field)),
    param('per_page', String(perPage)),
    param('order', 'oldest'),
  ];
  return `${DOCUMENTS_URL}?${parts.join('&')}`;
}

/** A daily read's window: published on or after the last run's date minus seven days. */
export function dailyWindow(lastRunDate: string): OrdersWindow {
  const day = IsoDateSchema.parse(lastRunDate);
  const at = new Date(`${day}T00:00:00.000Z`);
  at.setUTCDate(at.getUTCDate() - DAILY_LOOKBACK_DAYS);
  return { publishedSince: at.toISOString().slice(0, 10) };
}

export type ExecutiveOrder = {
  readonly documentNumber: string | null;
  /** The order number as the Federal Register gives it: "14148". */
  readonly orderNumber: string;
  /** The document type as the API states it: "Executive Order". */
  readonly documentType: string;
  readonly title: string;
  readonly signingDate: string;
  readonly publicationDate: string | null;
  /** `president.name` as written; null when the API names none. */
  readonly presidentName: string | null;
  readonly htmlUrl: string;
  readonly rawTextUrl: string | null;
  readonly citation: string | null;
};

/** Rows a page held and the read did not keep, by reason. */
export type OrdersSkipped = {
  no_order_number: number;
  no_signing_date: number;
  no_document_type: number;
  bad_row: number;
};

export function emptyOrdersSkipped(): OrdersSkipped {
  return { no_order_number: 0, no_signing_date: 0, no_document_type: 0, bad_row: 0 };
}

/** A page that is not the documents API's JSON. */
export class FederalRegisterParseError extends Error {
  override readonly name = 'FederalRegisterParseError';
  readonly code = 'federal_register_parse_error';
}

const PageSchema = z.looseObject({
  count: z.int().min(0).optional(),
  next_page_url: z.string().nullable().optional(),
  results: z.array(z.unknown()).optional(),
});

const RowSchema = z.looseObject({
  document_number: z.string().nullable().optional(),
  executive_order_number: z.union([z.string(), z.int(), z.null()]).optional(),
  subtype: z.string().nullable().optional(),
  title: z.string().nullable().optional(),
  signing_date: z.string().nullable().optional(),
  publication_date: z.string().nullable().optional(),
  president: z.looseObject({ name: z.string().nullable().optional() }).nullable().optional(),
  html_url: z.string().nullable().optional(),
  raw_text_url: z.string().nullable().optional(),
  citation: z.string().nullable().optional(),
});

function trimmed(value: string | null | undefined): string | null {
  const out = value?.trim() ?? '';
  return out === '' ? null : out;
}

function httpsUrl(value: string | null | undefined, host: string): string | null {
  const text = trimmed(value);
  if (text === null) return null;
  try {
    const url = new URL(text);
    return url.protocol === 'https:' && url.hostname === host ? url.href : null;
  } catch {
    return null;
  }
}

function isoDate(value: string | null | undefined): string | null {
  const text = trimmed(value);
  return text !== null && IsoDateSchema.safeParse(text).success ? text : null;
}

/** A next page on the API's own host and path; anything else ends the read. */
function nextPage(value: string | null | undefined): string | null {
  const url = httpsUrl(value, HOST);
  if (url === null) return null;
  return /^\/api\/v1\/documents(\.json)?$/u.test(new URL(url).pathname) ? url : null;
}

export type OrdersPage = {
  readonly orders: readonly ExecutiveOrder[];
  readonly nextPageUrl: string | null;
  /** The API's count of every document the conditions match. */
  readonly count: number | null;
  readonly skipped: OrdersSkipped;
};

/**
 * One page of the documents API. A row without an order number, a signing date or a document type
 * is skipped and counted; a row without a title or an https link on the Federal Register's host is
 * counted `bad_row`. A body that is not the API's JSON throws FederalRegisterParseError.
 */
export function parseExecutiveOrdersPage(body: string): OrdersPage {
  let json: unknown;
  try {
    json = JSON.parse(body) as unknown;
  } catch {
    throw new FederalRegisterParseError('not JSON');
  }
  const page = PageSchema.safeParse(json);
  if (!page.success || page.data.results === undefined) {
    throw new FederalRegisterParseError('not a documents page');
  }
  const skipped = emptyOrdersSkipped();
  const orders: ExecutiveOrder[] = [];
  for (const raw of page.data.results) {
    const row = RowSchema.safeParse(raw);
    if (!row.success) {
      skipped.bad_row += 1;
      continue;
    }
    const r = row.data;
    const number =
      typeof r.executive_order_number === 'number'
        ? String(r.executive_order_number)
        : trimmed(r.executive_order_number);
    if (number === null || !/^\d+$/u.test(number)) {
      skipped.no_order_number += 1;
      continue;
    }
    const signingDate = isoDate(r.signing_date);
    if (signingDate === null) {
      skipped.no_signing_date += 1;
      continue;
    }
    const documentType = trimmed(r.subtype);
    if (documentType === null) {
      skipped.no_document_type += 1;
      continue;
    }
    const title = trimmed(r.title);
    const htmlUrl = httpsUrl(r.html_url, HOST);
    if (title === null || htmlUrl === null) {
      skipped.bad_row += 1;
      continue;
    }
    orders.push({
      documentNumber: trimmed(r.document_number),
      orderNumber: number,
      documentType,
      title,
      signingDate,
      publicationDate: isoDate(r.publication_date),
      presidentName: trimmed(r.president?.name),
      htmlUrl,
      rawTextUrl: httpsUrl(r.raw_text_url, HOST),
      citation: trimmed(r.citation),
    });
  }
  return {
    orders,
    nextPageUrl: nextPage(page.data.next_page_url),
    count: page.data.count ?? null,
    skipped,
  };
}

/** What a read of the API came to. */
export type ExecutiveOrdersRead =
  | {
      readonly status: 'ok';
      /** By order number; a number listed twice is kept once. */
      readonly orders: readonly ExecutiveOrder[];
      readonly skipped: OrdersSkipped;
      readonly pages: number;
    }
  | { readonly status: 'refused' }
  | { readonly status: 'unavailable' };

/**
 * Every executive order of the window (class `api`): the first page, then each `next_page_url`
 * on the API's own host, up to 50 pages. A 403, a challenge, a blocked host or a body that is not
 * the API's JSON (the site's unblock page) is `refused`, and the host goes to PIPE-local-fetch
 * (OI-local-fetches); any other failure is `unavailable`, and the scope keeps its last good part.
 */
export async function readExecutiveOrders(
  ctx: RunContext,
  window: OrdersWindow,
): Promise<ExecutiveOrdersRead> {
  const skipped = emptyOrdersSkipped();
  const byNumber = new Map<string, ExecutiveOrder>();
  const seen = new Set<string>();
  let url: string | null = executiveOrdersUrl(window);
  let pages = 0;
  while (url !== null && pages < MAX_PAGES && !seen.has(url)) {
    seen.add(url);
    const result = await ctx.fetcher.fetch({ url, class: 'api', maxBytes: PAGE_MAX_BYTES });
    if (result.kind === 'challenge' || (result.kind === 'error' && result.status === 403)) {
      return { status: 'refused' };
    }
    if (result.kind === 'disallowed' && result.reason === 'blocked_host') {
      return { status: 'refused' };
    }
    if (result.kind !== 'ok') {
      return { status: 'unavailable' };
    }
    const bytes = await ctx.bucket.getBytes(result.cacheKey);
    let page: OrdersPage;
    try {
      page = parseExecutiveOrdersPage(bytes === null ? '' : Buffer.from(bytes).toString('utf8'));
    } catch (error) {
      if (!(error instanceof FederalRegisterParseError)) throw error;
      return { status: 'refused' };
    }
    pages += 1;
    for (const name of Object.keys(skipped) as (keyof OrdersSkipped)[]) {
      skipped[name] += page.skipped[name];
    }
    for (const order of page.orders) {
      if (!byNumber.has(order.orderNumber)) byNumber.set(order.orderNumber, order);
    }
    url = page.nextPageUrl;
  }
  if (url !== null) {
    ctx.log.warn('federal_register.pages_cut', { pages });
  }
  const orders = [...byNumber.values()].sort(
    (a, b) => Number(a.orderNumber) - Number(b.orderNumber),
  );
  return { status: 'ok', orders, skipped, pages };
}
