// City of Boston elected-official employee earnings reader via Analyze Boston CKAN
// (https://data.boston.gov/api/3/action/package_show?id=employee-earnings-report).
// Uses strictly CKAN package metadata plus the direct CSV download URL (never `/datastore/*`,
// which `data.boston.gov/robots.txt` disallows). Extracts only `TITLE`, `REGULAR`, and
// `TOTAL GROSS` for elected Mayor and City Councilor titles; `NAME`, `POSTAL`, and all other
// columns are discarded immediately during parsing and never stored.
import { createHash } from 'node:crypto';
import { parse as parseCsvSync } from 'csv-parse/sync';
import { looksPersonal } from '@citizenrun/shared';
import { bucketKeyParts, bucketKeys } from '../../lib/bucket.ts';
import type { RunContext } from '../../lib/runner.ts';
import type { TitleMapRow } from '../../pay/group.ts';
import type { PayRegister, RegisterEdition, RegisterRecord } from '../../pay/register.ts';
import {
  DatasetFileMissingError,
  EDITION_RECORD_FILE,
  EditionRecordSchema,
  readEditionRecord,
} from '../dataset.ts';

export const SOURCE_IDS = ['ma-boston-earnings'] as const;
export const BOSTON_EARNINGS_DATASET = 'ma-boston-earnings';
export const BOSTON_EARNINGS_PACKAGE_URL =
  'https://data.boston.gov/api/3/action/package_show?id=employee-earnings-report';
/** Census Governments PID6 for City of Boston, Massachusetts (`census:128108`). */
export const BOSTON_PID6 = '128108';

export type BostonElectedOffice = 'Mayor' | 'City Councilor';

export type BostonEarningsRecord = {
  readonly state: 'MA';
  readonly year: number;
  readonly title: BostonElectedOffice;
  readonly regularCents: number | null;
  readonly totalGrossCents: number | null;
  readonly sourceUrl: string;
};

export type BostonParseResult = {
  readonly records: readonly BostonEarningsRecord[];
  readonly skippedUnmatchedTitle: number;
  readonly skippedInvalidAmount: number;
};

/** Raised when a Boston employee earnings CSV lacks required columns. */
export class BostonEarningsHeaderError extends Error {
  override readonly name = 'BostonEarningsHeaderError';
  readonly column: string;

  constructor(column: string) {
    super(`Boston employee earnings CSV missing ${column} column`);
    this.column = column;
  }
}

export type BostonPackageResource = {
  readonly url: string;
  readonly name: string;
  readonly format: string;
  readonly year: number | null;
  readonly lastModified: string | null;
};

function collapseSpaces(value: string): string {
  return value.replace(/\s+/gu, ' ').trim();
}

function headerKey(cell: string): string {
  return cell
    .normalize('NFC')
    .toLowerCase()
    .replace(/[^a-z0-9]/gu, '');
}

function parseDollarCents(raw: string): number | null {
  const cleaned = collapseSpaces(raw).replace(/^\$/u, '').replace(/,/gu, '');
  if (cleaned === '') return null;
  if (!/^\d+(?:\.\d{1,2})?$/u.test(cleaned)) return null;
  const parsed = Number.parseFloat(cleaned);
  if (!Number.isFinite(parsed) || parsed <= 0) return null;
  const cents = Math.round(parsed * 100);
  return Number.isSafeInteger(cents) ? cents : null;
}

function extractResourceYear(
  url: string,
  name: string,
  lastModified: string | null,
): number | null {
  for (const text of [url, name]) {
    const four = /(?:^|[^0-9])(20\d{2})(?:[^0-9]|$)/u.exec(text);
    if (four?.[1] !== undefined) {
      const yr = Number(four[1]);
      if (yr >= 2018 && yr <= 2100) return yr;
    }
    const cy = /\bcy(\d{2})\b/iu.exec(text);
    if (cy?.[1] !== undefined) {
      const yr = 2000 + Number(cy[1]);
      if (yr >= 2018 && yr <= 2100) return yr;
    }
  }
  const modified = /^(20\d{2})\b/u.exec(lastModified ?? '');
  if (modified?.[1] !== undefined) {
    const yr = Number(modified[1]);
    if (yr >= 2018 && yr <= 2100) return yr;
  }
  return null;
}

/** True when a URL points to a disallowed CKAN datastore path (`data.boston.gov/robots.txt`). */
export function isDisallowedDatastoreUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.pathname.toLowerCase().startsWith('/datastore/');
  } catch {
    return true;
  }
}

/**
 * Selects the newest direct-download CSV resource from Analyze Boston's CKAN `package_show`
 * response, refusing any `/datastore/*` URL and non-CSV downloads.
 */
export function selectNewestBostonCsvResource(json: unknown): BostonPackageResource | null {
  if (typeof json !== 'object' || json === null) return null;
  const result = (json as { result?: unknown }).result;
  if (typeof result !== 'object' || result === null) return null;
  const resources = (result as { resources?: unknown }).resources;
  if (!Array.isArray(resources)) return null;

  const candidates: BostonPackageResource[] = [];
  for (const item of resources) {
    if (typeof item !== 'object' || item === null) continue;
    const r = item as Record<string, unknown>;
    const format = typeof r['format'] === 'string' ? r['format'].trim().toUpperCase() : '';
    const url = typeof r['url'] === 'string' ? r['url'].trim() : '';
    const name = typeof r['name'] === 'string' ? r['name'].trim() : '';
    const lastModified =
      typeof r['last_modified'] === 'string'
        ? r['last_modified']
        : typeof r['created'] === 'string'
          ? r['created']
          : null;
    if (!url.startsWith('https://data.boston.gov/')) continue;
    if (isDisallowedDatastoreUrl(url)) continue;
    const pathname = new URL(url).pathname.toLowerCase();
    if (!pathname.endsWith('.csv')) continue;
    if (format !== '' && format !== 'CSV') continue;
    candidates.push({
      url,
      name,
      format: 'CSV',
      year: extractResourceYear(url, name, lastModified),
      lastModified,
    });
  }
  if (candidates.length === 0) return null;
  candidates.sort((a, b) => {
    const byYear = (b.year ?? 0) - (a.year ?? 0);
    if (byYear !== 0) return byYear;
    const aPreferred = /employee[-_]earnings[-_]report/iu.test(a.url) ? 1 : 0;
    const bPreferred = /employee[-_]earnings[-_]report/iu.test(b.url) ? 1 : 0;
    if (bPreferred !== aPreferred) return bPreferred - aPreferred;
    return (b.lastModified ?? '').localeCompare(a.lastModified ?? '');
  });
  return candidates[0] ?? null;
}

/** Maps a Boston earnings `TITLE` strictly to elected Mayor or City Councilor (never staff). */
export function classifyBostonElectedTitle(title: string): BostonElectedOffice | null {
  const normalized = collapseSpaces(title).toLowerCase();
  if (normalized === 'mayor') return 'Mayor';
  if (normalized === 'city councilor' || normalized === 'city councillor') {
    return 'City Councilor';
  }
  return null;
}

const COLUMN_ALIASES = {
  title: ['title', 'jobtitle', 'positiontitle'],
  regular: ['regular', 'regularearnings', 'regularpay'],
  totalGross: ['totalgross', 'totalearnings', 'grosspay'],
} as const;

/**
 * Parses a Boston employee earnings CSV, reading strictly `TITLE`, `REGULAR`, and `TOTAL GROSS`
 * for elected `Mayor` and `City Councilor` rows. `NAME`, `POSTAL`, and all other columns are
 * never read or retained.
 */
export function parseBostonEarningsCsv(
  csvText: string,
  opts: { readonly year: number; readonly sourceUrl?: string },
): BostonParseResult {
  const sourceUrl = opts.sourceUrl ?? BOSTON_EARNINGS_PACKAGE_URL;
  const rows: string[][] = parseCsvSync(csvText, {
    bom: true,
    relax_column_count: true,
    skip_empty_lines: true,
  });
  const header = rows[0];
  if (header === undefined || header.length === 0) {
    throw new BostonEarningsHeaderError('TITLE');
  }
  const keys = header.map(headerKey);
  const find = (aliases: readonly string[]): number | null => {
    const idx = keys.findIndex((k) => aliases.includes(k));
    return idx === -1 ? null : idx;
  };
  const titleIdx = find(COLUMN_ALIASES.title);
  if (titleIdx === null) throw new BostonEarningsHeaderError('TITLE');
  const regularIdx = find(COLUMN_ALIASES.regular);
  const totalGrossIdx = find(COLUMN_ALIASES.totalGross);
  if (regularIdx === null && totalGrossIdx === null) {
    throw new BostonEarningsHeaderError('REGULAR');
  }

  const records: BostonEarningsRecord[] = [];
  let skippedUnmatchedTitle = 0;
  let skippedInvalidAmount = 0;

  for (let i = 1; i < rows.length; i += 1) {
    const row = rows[i];
    if (row === undefined) continue;
    const rawTitle = collapseSpaces(row[titleIdx] ?? '');
    if (rawTitle === '' || looksPersonal(rawTitle)) {
      skippedUnmatchedTitle += 1;
      continue;
    }
    const office = classifyBostonElectedTitle(rawTitle);
    if (office === null) {
      skippedUnmatchedTitle += 1;
      continue;
    }
    const regularCents = regularIdx !== null ? parseDollarCents(row[regularIdx] ?? '') : null;
    const totalGrossCents =
      totalGrossIdx !== null ? parseDollarCents(row[totalGrossIdx] ?? '') : null;
    if (regularCents === null && totalGrossCents === null) {
      skippedInvalidAmount += 1;
      continue;
    }
    records.push({
      state: 'MA',
      year: opts.year,
      title: office,
      regularCents,
      totalGrossCents,
      sourceUrl,
    });
  }

  return { records, skippedUnmatchedTitle, skippedInvalidAmount };
}

/** Converts parsed Boston earnings rows into `RegisterRecord` entries for `census:128108`. */
export function toBostonRegisterRecords(rows: readonly BostonEarningsRecord[]): RegisterRecord[] {
  return rows.map((row) => ({
    year: row.year,
    unit: { pid6: BOSTON_PID6 },
    position: row.title,
    rate: null,
    paid_cents: row.regularCents ?? row.totalGrossCents,
    health_cents: null,
    retirement_cents: null,
    source_url: row.sourceUrl,
  }));
}

export const BOSTON_TITLE_MAP: readonly TitleMapRow[] = Object.freeze([
  { position: 'Mayor', office_type_id: 'mayor', title_contains: null },
  { position: 'City Councilor', office_type_id: 'city-council', title_contains: null },
]);

async function* bostonEarningsRows(ctx: RunContext, state: string): AsyncIterable<RegisterRecord> {
  if (state !== 'MA') return;
  const editions = new Set<string>();
  for await (const info of ctx.bucket.list(bucketKeys.datasetPrefix(BOSTON_EARNINGS_DATASET))) {
    const parts = bucketKeyParts.dataset(info.key);
    if (
      parts !== null &&
      info.key.endsWith(`/${EDITION_RECORD_FILE}`) &&
      /^\d{4}$/u.test(parts.edition)
    ) {
      editions.add(parts.edition);
    }
  }
  for (const edition of [...editions].sort()) {
    const record = await readEditionRecord(ctx, BOSTON_EARNINGS_DATASET, edition);
    if (record === null) continue;
    for (const file of record.files) {
      const key = bucketKeys.dataset(BOSTON_EARNINGS_DATASET, edition, file.name);
      const bytes = await ctx.bucket.getBytes(key);
      if (bytes === null) throw new DatasetFileMissingError(key);
      const text = new TextDecoder('utf-8').decode(bytes);
      const parsed = parseBostonEarningsCsv(text, {
        year: Number(edition),
        sourceUrl: file.url ?? record.source_url,
      });
      yield* toBostonRegisterRecords(parsed.records);
    }
  }
}

function serializeSanitizedBostonCsv(records: readonly BostonEarningsRecord[]): string {
  const lines = ['TITLE,REGULAR,TOTAL GROSS'];
  for (const r of records) {
    const reg = r.regularCents !== null ? (r.regularCents / 100).toFixed(2) : '';
    const gross = r.totalGrossCents !== null ? (r.totalGrossCents / 100).toFixed(2) : '';
    lines.push(`"${r.title}",${reg},${gross}`);
  }
  return `${lines.join('\n')}\n`;
}

/**
 * Fetches the newest City of Boston employee earnings CSV directly from CKAN `package_show`
 * download metadata (never `/datastore/*`), filters strictly to `Mayor` and `City Councilor`
 * keeping only `TITLE`, `REGULAR`, and `TOTAL GROSS` (stripping `NAME` and `POSTAL` immediately),
 * stores a sanitized zero-PII CSV edition, and logs a structured 0-row alarm if empty.
 */
export async function fetchBostonEarningsEdition(ctx: RunContext): Promise<RegisterEdition | null> {
  const pkg = await ctx.fetcher.fetch({
    url: BOSTON_EARNINGS_PACKAGE_URL,
    class: 'adapter',
    state: 'MA',
    maxBytes: 2_000_000,
  });
  if (pkg.kind !== 'ok' || pkg.status !== 200) {
    ctx.log.warn('pay_register.zero_rows', {
      register: BOSTON_EARNINGS_DATASET,
      state: 'MA',
      reason: 'package_fetch_failed',
    });
    return null;
  }
  const pkgBytes = await ctx.bucket.getBytes(pkg.cacheKey);
  if (pkgBytes === null) {
    ctx.log.warn('pay_register.zero_rows', {
      register: BOSTON_EARNINGS_DATASET,
      state: 'MA',
      reason: 'package_cache_missing',
    });
    return null;
  }
  let pkgJson: unknown;
  try {
    pkgJson = JSON.parse(new TextDecoder('utf-8').decode(pkgBytes));
  } catch {
    ctx.log.warn('pay_register.zero_rows', {
      register: BOSTON_EARNINGS_DATASET,
      state: 'MA',
      reason: 'package_invalid_json',
    });
    return null;
  }
  const resource = selectNewestBostonCsvResource(pkgJson);
  if (resource === null || isDisallowedDatastoreUrl(resource.url)) {
    ctx.log.warn('pay_register.zero_rows', {
      register: BOSTON_EARNINGS_DATASET,
      state: 'MA',
      reason: 'no_csv_resource',
    });
    return null;
  }
  const edition = String(resource.year ?? Number(ctx.today.slice(0, 4)));
  const csvRes = await ctx.fetcher.fetch({
    url: resource.url,
    class: 'adapter',
    state: 'MA',
    maxBytes: 25_000_000,
  });
  if (csvRes.kind !== 'ok' || csvRes.status !== 200) {
    ctx.log.warn('pay_register.zero_rows', {
      register: BOSTON_EARNINGS_DATASET,
      state: 'MA',
      edition,
      reason: 'csv_fetch_failed',
    });
    return null;
  }
  const csvBytes = await ctx.bucket.getBytes(csvRes.cacheKey);
  if (csvBytes === null) {
    ctx.log.warn('pay_register.zero_rows', {
      register: BOSTON_EARNINGS_DATASET,
      state: 'MA',
      edition,
      reason: 'csv_cache_missing',
    });
    return null;
  }
  let parsed: BostonParseResult;
  try {
    parsed = parseBostonEarningsCsv(new TextDecoder('utf-8').decode(csvBytes), {
      year: Number(edition),
      sourceUrl: resource.url,
    });
  } catch {
    ctx.log.warn('pay_register.zero_rows', {
      register: BOSTON_EARNINGS_DATASET,
      state: 'MA',
      edition,
      reason: 'csv_header_error',
    });
    return null;
  }
  if (parsed.records.length === 0) {
    ctx.log.warn('pay_register.zero_rows', {
      register: BOSTON_EARNINGS_DATASET,
      state: 'MA',
      edition,
      reason: 'zero_elected_rows',
    });
    return null;
  }

  const sanitized = new TextEncoder().encode(serializeSanitizedBostonCsv(parsed.records));
  const fileName = 'boston-elected-earnings.csv';
  const fileKey = bucketKeys.dataset(BOSTON_EARNINGS_DATASET, edition, fileName);
  await ctx.bucket.putBytes(fileKey, sanitized, 'text/csv; charset=utf-8');
  const sha256 = createHash('sha256').update(sanitized).digest('hex');
  const editionRecord = EditionRecordSchema.parse({
    dataset: BOSTON_EARNINGS_DATASET,
    edition,
    downloaded_on: ctx.today,
    source_url: resource.url,
    seeded: false,
    files: [
      {
        name: fileName,
        url: resource.url,
        sha256,
        bytes: sanitized.byteLength,
        etag: csvRes.etag,
        last_modified: csvRes.lastModified,
      },
    ],
  });
  await ctx.bucket.putBytes(
    bucketKeys.dataset(BOSTON_EARNINGS_DATASET, edition, EDITION_RECORD_FILE),
    new TextEncoder().encode(JSON.stringify(editionRecord)),
    'application/json',
  );
  return {
    edition,
    downloaded_on: ctx.today,
    source_url: resource.url,
  };
}

export const bostonEarningsRegister: PayRegister = {
  id: BOSTON_EARNINGS_DATASET,
  states: ['MA'],
  fetch: (ctx) => fetchBostonEarningsEdition(ctx),
  rows: (ctx, state) => bostonEarningsRows(ctx, state),
  titleMap: () => Promise.resolve(BOSTON_TITLE_MAP),
};
