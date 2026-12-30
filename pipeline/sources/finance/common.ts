// Pure helpers and dataset edition storage shared by state/local campaign-finance summary readers.
// Dollars convert to integer cents by string arithmetic (never floats); negative groups are
// withheld as null (never clamped to 0); cash without an explicit report date is never emitted as
// a FinanceBalance; personal contact strings are refused and never logged or stored.
import type { Readable } from 'node:stream';
import { addDays } from '@citizenrun/rules';
import { IsoDateSchema, looksPersonal, normaliseOfficeText } from '@citizenrun/shared';
import type { StateCode } from '@citizenrun/shared';
import type { ContestJurisdiction, ContestOffice } from '../../filings/types.ts';
import { bucketKeys } from '../../lib/bucket.ts';
import type { FetchRequest, Fetcher } from '../../lib/fetch/types.ts';
import type { RunContext } from '../../lib/runner.ts';
import { AmountFormatError, parseCents } from '../../money/amounts.ts';
import { STATE_MONEY_FIRST_YEAR } from '../../money/state/scope.ts';
import type { EditionRecord } from '../dataset.ts';
import { EDITION_RECORD_FILE, EditionRecordSchema, readEditionRecord } from '../dataset.ts';
import type { FinanceBalance, FinanceEdition } from '../finance.ts';
import type { FinanceSummaryCounts, FinanceSummaryRow, StoredSummaryPayload } from './types.ts';

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})(?:[T ].*)?$/u;
const MDY_DATE = /^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s.*)?$/u;
const MONTH_NAME_DATE =
  /^(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?\s+(\d{1,2}),?\s+(\d{4})$/iu;

const MONTHS: Readonly<Record<string, string>> = {
  jan: '01',
  feb: '02',
  mar: '03',
  apr: '04',
  may: '05',
  jun: '06',
  jul: '07',
  aug: '08',
  sep: '09',
  oct: '10',
  nov: '11',
  dec: '12',
};

const TRANSFER_CUE =
  /\b(?:transfer(?:red|s)?|excess\s+funds\s+transfer|surplus\s+transfer|committee\s+transfer|carryover\s+transfer)\b/iu;

const EMAIL_OR_PHONE =
  /(?:[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}|\b(?:\+?1[-.\s]?)?\(?\d{3}\)?[-.\s]\d{3}[-.\s]\d{4}\b)/iu;

const STREET_ADDRESS =
  /\b\d{1,6}\s+[a-z0-9.'-]+(?:\s+[a-z0-9.'-]+){0,3}\s+(?:st|street|ave|avenue|rd|road|blvd|boulevard|dr|drive|ln|lane|ct|court|way|pl|place|cir|circle|pkwy|parkway|hwy|highway)\b/iu;

export const SUMMARY_FILE_NAME = 'summary.json';

export function oneSpace(text: string): string {
  return text.replace(/\s+/gu, ' ').trim();
}

export function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Collects a Node Readable stream into a single Buffer. */
export async function readBodyBuffer(body: Readable): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of body as AsyncIterable<unknown>) {
    if (chunk instanceof Uint8Array) {
      chunks.push(Buffer.from(chunk.buffer, chunk.byteOffset, chunk.byteLength));
    } else if (typeof chunk === 'string') {
      chunks.push(Buffer.from(chunk, 'utf8'));
    }
  }
  return Buffer.concat(chunks);
}

/**
 * Streams a request body in memory through `fetcher.stream(req, consume)` without writing raw
 * bytes to disk or bucket. Returns null on refusal, challenge, or non-streamed error.
 */
export async function streamRequestBuffer(
  fetcher: Pick<Fetcher, 'stream'>,
  req: FetchRequest,
): Promise<Buffer | null> {
  let collected: Buffer | null = null;
  const result = await fetcher.stream(req, async (body) => {
    collected = await readBodyBuffer(body);
    return 'done';
  });
  return result.kind === 'streamed' ? collected : null;
}

/**
 * Converts a dollar string or JSON number (`$1,234.56`, `($50.00)`, `-12.3`, `4500`) to integer
 * cents without floating-point rounding drift. Returns null for empty or unreadable values.
 */
export function parseMoneyCents(value: unknown): number | null {
  if (value === null || value === undefined) {
    return null;
  }
  let text: string;
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      return null;
    }
    text = value.toFixed(2);
  } else if (typeof value === 'string') {
    text = value.trim();
  } else {
    return null;
  }
  if (text === '' || text === '-' || text === '--' || /^n\/?a$/iu.test(text)) {
    return null;
  }
  let negative = false;
  if (text.startsWith('(') && text.endsWith(')')) {
    negative = true;
    text = text.slice(1, -1).trim();
  }
  if (text.startsWith('-')) {
    negative = !negative;
    text = text.slice(1).trim();
  }
  if (text.startsWith('$')) {
    text = text.slice(1).trim();
  }
  if (text.startsWith('-')) {
    negative = !negative;
    text = text.slice(1).trim();
  }
  text = text.replace(/(?<=\d),(?=\d)/gu, '');
  if (text === '') {
    return null;
  }
  // Truncate exact trailing zero decimals past 2 places (e.g. `12.3400`), reject fractional cents.
  const dec = /^(\d+)\.(\d{3,})$/u.exec(text);
  if (dec !== null) {
    const frac = dec[2] ?? '';
    if (!/^0+$/u.test(frac.slice(2))) {
      return null;
    }
    text = `${dec[1] ?? '0'}.${frac.slice(0, 2)}`;
  }
  try {
    const cents = parseCents(negative ? `-${text}` : text);
    return Object.is(cents, -0) ? 0 : cents;
  } catch (error) {
    if (error instanceof AmountFormatError) {
      return null;
    }
    throw error;
  }
}

/**
 * Parses ISO (`YYYY-MM-DD`, ISO timestamps), US (`M/D/YYYY`), or month-name (`October 18, 2026`)
 * dates into a verified calendar `YYYY-MM-DD`. Rejects dates after `today` when `today` is given.
 */
export function parseIsoDate(value: unknown, today?: string): string | null {
  if (typeof value !== 'string') {
    return null;
  }
  const trimmed = oneSpace(value);
  if (trimmed === '') {
    return null;
  }
  let iso: string | null = null;
  const ymd = ISO_DATE.exec(trimmed);
  if (ymd !== null) {
    iso = `${ymd[1] ?? ''}-${ymd[2] ?? ''}-${ymd[3] ?? ''}`;
  } else {
    const mdy = MDY_DATE.exec(trimmed);
    if (mdy !== null) {
      iso = `${mdy[3] ?? ''}-${(mdy[1] ?? '').padStart(2, '0')}-${(mdy[2] ?? '').padStart(2, '0')}`;
    } else {
      const named = MONTH_NAME_DATE.exec(trimmed);
      if (named !== null) {
        const month = MONTHS[(named[1] ?? '').slice(0, 3).toLowerCase()];
        if (month !== undefined) {
          iso = `${named[3] ?? ''}-${month}-${(named[2] ?? '').padStart(2, '0')}`;
        }
      }
    }
  }
  if (iso === null || !IsoDateSchema.safeParse(iso).success) {
    return null;
  }
  const parsed = new Date(`${iso}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== iso) {
    return null;
  }
  if (today !== undefined && iso > today) {
    return null;
  }
  return iso;
}

/** Caps window years to `[minYear, currentYear]` in ascending unique order. */
export function capWindowYears(
  years: readonly number[],
  today: string,
  minYear = STATE_MONEY_FIRST_YEAR,
): number[] {
  const maxYear = Number(today.slice(0, 4));
  if (!Number.isInteger(maxYear)) {
    return [];
  }
  const unique = new Set<number>();
  for (const year of years) {
    if (Number.isInteger(year) && year >= minYear && year <= maxYear) {
      unique.add(year);
    }
  }
  return [...unique].sort((a, b) => a - b);
}

/**
 * Validates a real election cycle year (never a registration year or future garbage), bounded to
 * `[minYear, currentYear + 2]`, or null if missing/unreadable.
 */
export function validElectionCycleYear(
  value: unknown,
  today: string,
  minYear = 2000,
): number | null {
  const maxYear = Number(today.slice(0, 4)) + 2;
  if (typeof value === 'number') {
    return Number.isInteger(value) && value >= minYear && value <= maxYear ? value : null;
  }
  if (typeof value === 'string') {
    const matches = [...value.matchAll(/\b(20\d{2})\b/gu)].map((m) => Number(m[1]));
    if (matches.length === 0) {
      return null;
    }
    const latest = Math.max(...matches);
    return Number.isInteger(latest) && latest >= minYear && latest <= maxYear ? latest : null;
  }
  return null;
}

/** Withholds a negative amount as null (never clamping to 0) and calls `onNegative` when withheld. */
export function withholdNegative(cents: number | null, onNegative?: () => void): number | null {
  if (cents === null) {
    return null;
  }
  if (cents < 0) {
    onNegative?.();
    return null;
  }
  return cents;
}

/** True when text appears to carry personal contact data (email, phone, street address). */
export function looksLikePersonalContact(text: string): boolean {
  return looksPersonal(text) || EMAIL_OR_PHONE.test(text) || STREET_ADDRESS.test(text);
}

/** Cleans a filer/candidate name, returning null when empty or containing personal contact data. */
export function sanitizeFilerName(raw: unknown): string | null {
  if (typeof raw !== 'string') {
    return null;
  }
  const cleaned = oneSpace(raw);
  if (cleaned === '' || looksLikePersonalContact(cleaned)) {
    return null;
  }
  return cleaned;
}

/** True when a transaction/row label represents an inter-committee or excess-funds transfer. */
export function isTransferText(text: string): boolean {
  return TRANSFER_CUE.test(text);
}

/**
 * Deduplicates rows by transaction ID, keeping only the latest filing (newest filed date, then
 * amended flag true over false, then later input index).
 */
export function dedupeLatestByTransactionId<
  T extends {
    readonly transactionId: string;
    readonly filedDate: string;
    readonly amended: boolean;
  },
>(rows: readonly T[]): { readonly kept: T[]; readonly duplicatesRemoved: number } {
  const latest = new Map<string, T>();
  let duplicatesRemoved = 0;
  for (const row of rows) {
    const existing = latest.get(row.transactionId);
    if (existing === undefined) {
      latest.set(row.transactionId, row);
      continue;
    }
    duplicatesRemoved += 1;
    const isNewer =
      row.filedDate > existing.filedDate ||
      (row.filedDate === existing.filedDate && row.amended && !existing.amended) ||
      (row.filedDate === existing.filedDate && row.amended === existing.amended);
    if (isNewer) {
      latest.set(row.transactionId, row);
    }
  }
  return { kept: [...latest.values()], duplicatesRemoved };
}

/**
 * Converts a `FinanceSummaryRow` into a `FinanceBalance` ONLY when the row carries a non-negative
 * filed closing balance AND a valid explicit report date on or before `today`. Never emits undated
 * or negative cash.
 */
export function datedCashBalance(row: FinanceSummaryRow, today: string): FinanceBalance | null {
  if (row.cashOnHandCents === null || row.cashOnHandCents < 0 || row.reportDate === null) {
    return null;
  }
  const validDate = parseIsoDate(row.reportDate, today);
  if (validDate === null) {
    return null;
  }
  return {
    filerName: row.filerName,
    officeText: row.officeText,
    endingBalanceCents: row.cashOnHandCents,
    reportDate: validDate,
    sourceUrl: row.sourceUrl,
  };
}

/** Extracts a string cell from an unknown record without touching personal-data fields. */
export function stringField(record: Readonly<Record<string, unknown>>, key: string): string {
  const value = record[key];
  if (typeof value === 'string') {
    return oneSpace(value);
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    return String(value);
  }
  return '';
}

/** Formats `<last>, <first>` when both parts are present, else falls back to a sanitized full name. */
export function formatCandidateName(
  firstRaw: unknown,
  lastRaw: unknown,
  fallbackRaw: unknown,
): string | null {
  const first = typeof firstRaw === 'string' ? oneSpace(firstRaw) : '';
  const last = typeof lastRaw === 'string' ? oneSpace(lastRaw) : '';
  if (last !== '' && first !== '') {
    return sanitizeFilerName(`${last}, ${first}`);
  }
  return sanitizeFilerName(fallbackRaw);
}

// ---------------------------------------------------------------------------------------------
// Shared office resolution for state and local summary adapters

const DISTRICT_NUMBER = /\b0*(\d{1,3}[A-Z]?)\b/iu;

function trailingDistrictToken(districtKey: string): string | null {
  const segment = districtKey.split(':').at(-1) ?? '';
  const match = /(\d{1,3}[A-Z]?)$/iu.exec(segment);
  if (match === null) {
    return null;
  }
  const raw = (match[1] ?? '').toUpperCase();
  const num = /^0*(\d+)([A-Z]?)$/u.exec(raw);
  return num === null ? raw : `${String(Number(num[1]))}${num[2] ?? ''}`;
}

function titleDistrictToken(title: string): string | null {
  const match = /\b(?:district|dist\.?|ld|subdistrict|seat|ward)\s*#?\s*0*(\d{1,3}[A-Z]?)\b/iu.exec(
    title,
  );
  if (match === null) {
    return null;
  }
  const raw = (match[1] ?? '').toUpperCase();
  const num = /^0*(\d+)([A-Z]?)$/u.exec(raw);
  return num === null ? raw : `${String(Number(num[1]))}${num[2] ?? ''}`;
}

export function normaliseDistrictToken(raw: string | null): string | null {
  if (raw === null) {
    return null;
  }
  const match = DISTRICT_NUMBER.exec(raw.trim());
  if (match === null) {
    return null;
  }
  const token = (match[1] ?? '').toUpperCase();
  const num = /^0*(\d+)([A-Z]?)$/u.exec(token);
  return num === null ? token : `${String(Number(num[1]))}${num[2] ?? ''}`;
}

/**
 * Resolves a pipe-delimited office text `<office>|<district>|<jurisdiction>` to a unique office
 * slug among `offices` (state-level legislative/statewide or local through `jurisdictions`).
 * Returns null whenever the match is absent or ambiguous.
 */
export function resolveSummaryOffice(input: {
  readonly state: StateCode;
  readonly officeText: string;
  readonly offices: readonly ContestOffice[];
  readonly jurisdictions?: readonly ContestJurisdiction[];
  readonly statewideMap: Readonly<Record<string, string>>;
  readonly houseLabels?: readonly string[];
  readonly senateLabels?: readonly string[];
}): string | null {
  const parts = input.officeText.split('|').map((part) => oneSpace(part));
  const rawOffice = parts[0] ?? '';
  const rawDistrict = parts[1] ?? '';
  const rawJurisdiction = parts[2] ?? '';
  if (rawOffice === '') {
    return null;
  }
  const stateKey = `state:${input.state}`;
  const normOffice = normaliseOfficeText(rawOffice);
  const houseLabels = (
    input.houseLabels ?? ['state representative', 'house of delegates', 'state assembly']
  ).map(normaliseOfficeText);
  const senateLabels = (input.senateLabels ?? ['state senator', 'state senate', 'senator']).map(
    normaliseOfficeText,
  );

  const district = normaliseDistrictToken(rawDistrict !== '' ? rawDistrict : rawOffice);

  if (houseLabels.some((label) => normOffice === label || normOffice.startsWith(`${label} `))) {
    if (district === null) {
      return null;
    }
    const matches = input.offices.filter(
      (office) =>
        !office.placeholder &&
        office.officeTypeId === 'state-house' &&
        (titleDistrictToken(office.title) === district ||
          trailingDistrictToken(office.districtKey) === district),
    );
    return matches.length === 1 ? (matches[0]?.slug ?? null) : null;
  }

  if (senateLabels.some((label) => normOffice === label || normOffice.startsWith(`${label} `))) {
    if (district === null) {
      return null;
    }
    const matches = input.offices.filter(
      (office) =>
        !office.placeholder &&
        office.officeTypeId === 'state-senate' &&
        (titleDistrictToken(office.title) === district ||
          trailingDistrictToken(office.districtKey) === district),
    );
    return matches.length === 1 ? (matches[0]?.slug ?? null) : null;
  }

  // Statewide executive/judicial office lookup.
  for (const [label, officeTypeId] of Object.entries(input.statewideMap)) {
    if (normaliseOfficeText(label) === normOffice) {
      const matches = input.offices.filter(
        (office) =>
          !office.placeholder &&
          office.jurisdictionKey === stateKey &&
          office.officeTypeId === officeTypeId,
      );
      if (matches.length === 1) {
        return matches[0]?.slug ?? null;
      }
      const byTitle = matches.filter((office) =>
        normaliseOfficeText(office.title).includes(normOffice),
      );
      return byTitle.length === 1 ? (byTitle[0]?.slug ?? null) : null;
    }
  }

  // Local office lookup by jurisdiction name + office title (and district when present).
  if (
    rawJurisdiction !== '' &&
    input.jurisdictions !== undefined &&
    input.jurisdictions.length > 0
  ) {
    const wantedUnit = normaliseOfficeText(rawJurisdiction);
    const matchingUnits = input.jurisdictions.filter(
      (unit) => unit.kind !== 'state' && normaliseOfficeText(unit.name) === wantedUnit,
    );
    if (matchingUnits.length !== 1) {
      return null;
    }
    const unitKey = matchingUnits[0]?.key;
    if (unitKey === undefined) {
      return null;
    }
    const inUnit = input.offices.filter(
      (office) => !office.placeholder && office.jurisdictionKey === unitKey,
    );
    const titleMatches = inUnit.filter((office) => {
      const title = normaliseOfficeText(office.title);
      if (!title.includes(normOffice) && title !== normOffice) {
        return false;
      }
      if (district === null) {
        return true;
      }
      return (
        titleDistrictToken(office.title) === district ||
        trailingDistrictToken(office.districtKey) === district
      );
    });
    return titleMatches.length === 1 ? (titleMatches[0]?.slug ?? null) : null;
  }

  return null;
}

// ---------------------------------------------------------------------------------------------
// Stored edition management (keep last good edition on refusal/error/empty)

export async function newestSummaryEdition(
  ctx: RunContext,
  dataset: string,
): Promise<(FinanceEdition & { readonly record: EditionRecord }) | null> {
  const prefix = `datasets/${dataset}/`;
  const editions = new Set<string>();
  for await (const info of ctx.bucket.list(prefix)) {
    const edition = info.key.slice(prefix.length).split('/')[0];
    if (edition !== undefined && edition !== '') {
      editions.add(edition);
    }
  }
  for (const edition of [...editions].sort(byteOrder).reverse()) {
    const record = await readEditionRecord(ctx, dataset, edition);
    if (record === null) {
      continue;
    }
    const key = bucketKeys.dataset(dataset, edition, SUMMARY_FILE_NAME);
    if ((await ctx.bucket.head(key)) !== null) {
      return { edition, objectKey: key, sourceUrl: record.source_url, record };
    }
  }
  return null;
}

/** Raised when a fetched finance summary file had rows to parse and skipped every single one. */
export class FinanceAllSkippedError extends Error {
  readonly dataset: string;
  readonly rowsRead: number;
  readonly incompleteSkipped: number;

  constructor(dataset: string, rowsRead: number, incompleteSkipped: number) {
    super(
      `${dataset}: all ${String(rowsRead)} parsed row(s) were skipped (incomplete=${String(incompleteSkipped)})`,
    );
    this.name = 'FinanceAllSkippedError';
    this.dataset = dataset;
    this.rowsRead = rowsRead;
    this.incompleteSkipped = incompleteSkipped;
  }
}

/** True when a finance summary parser read rows from a file and skipped every one of them. */
export function isAllSkippedFinanceCounts(
  counts: Pick<FinanceSummaryCounts, 'rowsRead' | 'rowsEmitted'> | undefined,
): boolean {
  return counts !== undefined && counts.rowsRead > 0 && counts.rowsEmitted === 0;
}

/**
 * Ensures a fresh JSON summary edition in the bucket. When the existing edition is within
 * `freshDays`, returns it without making network calls. Otherwise calls `fetchPayload`; if
 * `fetchPayload` returns null (or throws), keeps the newest valid existing edition (or returns null
 * if none exists yet). Never blanks an existing good edition.
 */
export async function ensureSummaryEdition(input: {
  readonly ctx: RunContext;
  readonly dataset: string;
  readonly sourceUrl: string;
  readonly freshDays?: number;
  readonly fetchPayload: () => Promise<StoredSummaryPayload | null>;
}): Promise<FinanceEdition | null> {
  const { ctx, dataset, sourceUrl } = input;
  const freshDays = input.freshDays ?? 1;
  const newest = await newestSummaryEdition(ctx, dataset);
  const fresh =
    newest !== null &&
    IsoDateSchema.safeParse(newest.edition).success &&
    addDays(newest.edition, freshDays) >= ctx.today;
  if (fresh) {
    ctx.log.info('finance_summary.edition', { dataset, edition: newest.edition, outcome: 'fresh' });
    return { edition: newest.edition, objectKey: newest.objectKey, sourceUrl: newest.sourceUrl };
  }

  let payload: StoredSummaryPayload | null;
  try {
    payload = await input.fetchPayload();
  } catch (error) {
    ctx.log.warn('finance_summary.edition_failed', {
      dataset,
      error: error instanceof Error ? error.name : 'unknown',
      keptEdition: newest?.edition ?? null,
    });
    return newest === null
      ? null
      : { edition: newest.edition, objectKey: newest.objectKey, sourceUrl: newest.sourceUrl };
  }

  if (payload !== null && isAllSkippedFinanceCounts(payload.counts)) {
    const rowsRead = payload.counts?.rowsRead ?? 0;
    const incompleteSkipped = payload.counts?.incompleteSkipped ?? 0;
    ctx.log.warn('finance_summary.all_skipped_alarm', {
      dataset,
      rowsRead,
      incompleteSkipped,
      keptEdition: newest?.edition ?? null,
    });
    throw new FinanceAllSkippedError(dataset, rowsRead, incompleteSkipped);
  }

  if (payload === null || (payload.balances.length === 0 && payload.summaries.length === 0)) {
    ctx.log.info('finance_summary.edition', {
      dataset,
      edition: newest?.edition ?? null,
      outcome: 'kept',
    });
    return newest === null
      ? null
      : { edition: newest.edition, objectKey: newest.objectKey, sourceUrl: newest.sourceUrl };
  }

  const objectKey = bucketKeys.dataset(dataset, ctx.today, SUMMARY_FILE_NAME);
  const bytes = Buffer.from(JSON.stringify(payload), 'utf8');
  const stored = await ctx.bucket.putBytes(objectKey, bytes, 'application/json');
  const record: EditionRecord = {
    dataset,
    edition: ctx.today,
    downloaded_on: ctx.today,
    source_url: sourceUrl,
    seeded: false,
    files: [
      {
        name: SUMMARY_FILE_NAME,
        url: sourceUrl,
        sha256: stored.sha256,
        bytes: stored.bytes,
        etag: null,
        last_modified: null,
      },
    ],
  };
  await ctx.bucket.putJson(
    bucketKeys.dataset(dataset, ctx.today, EDITION_RECORD_FILE),
    record,
    EditionRecordSchema,
  );
  ctx.log.info('finance_summary.edition', {
    dataset,
    edition: ctx.today,
    outcome: 'downloaded',
    balances: payload.balances.length,
    summaries: payload.summaries.length,
  });
  return { edition: ctx.today, objectKey, sourceUrl };
}

/** Reads the balances stored in a summary edition, filtering out any undated or negative entries. */
export async function* readStoredSummaryBalances(
  ctx: RunContext,
  edition: FinanceEdition | null,
): AsyncIterable<FinanceBalance> {
  if (edition === null) {
    return;
  }
  const bytes = await ctx.bucket.getBytes(edition.objectKey);
  if (bytes === null) {
    return;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(bytes).toString('utf8'));
  } catch {
    return;
  }
  if (typeof parsed !== 'object' || parsed === null) {
    return;
  }
  const balances = (parsed as { balances?: unknown }).balances;
  if (!Array.isArray(balances)) {
    return;
  }
  for (const item of balances) {
    if (typeof item !== 'object' || item === null) {
      continue;
    }
    const row = item as Record<string, unknown>;
    const filerName = sanitizeFilerName(row['filerName']);
    const officeText = stringField(row, 'officeText');
    const reportDate = parseIsoDate(row['reportDate'], ctx.today);
    const sourceUrl = stringField(row, 'sourceUrl');
    const cents = row['endingBalanceCents'];
    if (
      filerName === null ||
      officeText === '' ||
      reportDate === null ||
      sourceUrl === '' ||
      typeof cents !== 'number' ||
      !Number.isSafeInteger(cents) ||
      cents < 0
    ) {
      continue;
    }
    yield {
      filerName,
      officeText,
      endingBalanceCents: cents,
      reportDate,
      sourceUrl,
    };
  }
}
