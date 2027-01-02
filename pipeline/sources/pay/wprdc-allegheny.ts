// Allegheny County, Pennsylvania elected-official salary reader via WPRDC CKAN
// (https://data.wprdc.org/api/3/action/package_show?id=allegheny-county-employee-salaries).
// Reads only rows flagged `ELECTED_OFFICIAL = 1` and extracts strictly the department/job title
// and annual salary rate. All employee names, sex, race, and demographic columns are discarded
// immediately during parsing and never stored.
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

export const SOURCE_IDS = ['pa-wprdc-allegheny-salaries'] as const;
export const WPRDC_ALLEGHENY_DATASET = 'pa-wprdc-allegheny-salaries';
export const WPRDC_ALLEGHENY_PACKAGE_URL =
  'https://data.wprdc.org/api/3/action/package_show?id=allegheny-county-employee-salaries';

export type AlleghenyElectedOffice =
  'County Executive' | 'County Treasurer' | 'Sheriff' | 'County Controller' | 'District Attorney';

export type AlleghenySalaryRecord = {
  readonly state: 'PA';
  readonly year: number;
  readonly office: AlleghenyElectedOffice;
  readonly annualSalaryCents: number;
  readonly sourceUrl: string;
  readonly quote: string;
};

export type AlleghenyParseResult = {
  readonly records: readonly AlleghenySalaryRecord[];
  readonly skippedNonElected: number;
  readonly skippedUnmatchedTitle: number;
  readonly skippedInvalidAmount: number;
};

/** Raised when a WPRDC Allegheny salaries CSV lacks required columns. */
export class WprdcAlleghenyHeaderError extends Error {
  override readonly name = 'WprdcAlleghenyHeaderError';
  readonly column: string;

  constructor(column: string) {
    super(`Allegheny County salaries CSV missing ${column} column`);
    this.column = column;
  }
}

export type WprdcPackageResource = {
  readonly url: string;
  readonly name: string;
  readonly format: string;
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

function parseSalaryCents(raw: string): number | null {
  const cleaned = collapseSpaces(raw).replace(/^\$/u, '').replace(/,/gu, '');
  if (cleaned === '') return null;
  if (!/^\d+(?:\.\d{1,2})?$/u.test(cleaned)) return null;
  const parsed = Number.parseFloat(cleaned);
  if (!Number.isFinite(parsed) || parsed <= 0) return null;
  return Math.round(parsed * 100);
}

function formatDollars(cents: number): string {
  const dollars = Math.floor(cents / 100);
  const rem = cents % 100;
  return rem === 0
    ? `$${dollars.toLocaleString('en-US')}`
    : `$${dollars.toLocaleString('en-US')}.${String(rem).padStart(2, '0')}`;
}

/**
 * Selects the newest CSV resource URL from a WPRDC CKAN `package_show` JSON response.
 */
export function selectNewestAlleghenyCsvResource(json: unknown): WprdcPackageResource | null {
  if (typeof json !== 'object' || json === null) return null;
  const result = (json as { result?: unknown }).result;
  if (typeof result !== 'object' || result === null) return null;
  const resources = (result as { resources?: unknown }).resources;
  if (!Array.isArray(resources)) return null;

  const csvs: WprdcPackageResource[] = [];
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
    if (format === 'CSV' && url.startsWith('https://')) {
      csvs.push({ url, name, format, lastModified });
    }
  }
  if (csvs.length === 0) return null;
  csvs.sort((a, b) => (b.lastModified ?? '').localeCompare(a.lastModified ?? ''));
  return csvs[0] ?? null;
}

/** Maps an elected row's department/title to one of Allegheny County's five row offices. */
export function classifyAlleghenyElectedOffice(
  department: string,
  jobTitle: string,
): AlleghenyElectedOffice | null {
  const combined = `${collapseSpaces(department)} ${collapseSpaces(jobTitle)}`.toLowerCase();
  if (/\bdeputy\b|\bassistant\b|\bstaff\b|\bclerk\b|\bmanager\b/u.test(jobTitle.toLowerCase())) {
    return null;
  }
  if (/\bcounty\s+executive\b|\bchief\s+executive\b/u.test(combined)) return 'County Executive';
  if (/\bdistrict\s+attorney\b/u.test(combined)) return 'District Attorney';
  if (/\bsheriff\b/u.test(combined)) return 'Sheriff';
  if (/\bcontroller\b/u.test(combined)) return 'County Controller';
  if (/\btreasurer\b/u.test(combined)) return 'County Treasurer';
  return null;
}

const COLUMN_ALIASES = {
  elected: ['electedofficial', 'elected'],
  department: ['department', 'dept', 'departmentname'],
  jobTitle: ['jobtitle', 'title', 'positiontitle', 'position'],
  annualSalary: ['annualsalary', 'annualsal', 'basesalary', 'salary'],
} as const;

/**
 * Parses an Allegheny County employee salaries CSV, filtering strictly to rows with
 * `ELECTED_OFFICIAL = 1` and dropping all name/demographic columns.
 */
export function parseAlleghenySalariesCsv(
  csvText: string,
  opts: { readonly year: number; readonly sourceUrl?: string },
): AlleghenyParseResult {
  const sourceUrl = opts.sourceUrl ?? WPRDC_ALLEGHENY_PACKAGE_URL;
  const rows: string[][] = parseCsvSync(csvText, {
    bom: true,
    relax_column_count: true,
    skip_empty_lines: true,
  });
  const header = rows[0];
  if (header === undefined || header.length === 0) {
    throw new WprdcAlleghenyHeaderError('ELECTED_OFFICIAL');
  }
  const keys = header.map(headerKey);
  const find = (aliases: readonly string[]): number | null => {
    const idx = keys.findIndex((k) => aliases.includes(k));
    return idx === -1 ? null : idx;
  };
  const electedIdx = find(COLUMN_ALIASES.elected);
  if (electedIdx === null) throw new WprdcAlleghenyHeaderError('ELECTED_OFFICIAL');
  const salaryIdx = find(COLUMN_ALIASES.annualSalary);
  if (salaryIdx === null) throw new WprdcAlleghenyHeaderError('ANNUAL_SALARY');
  const deptIdx = find(COLUMN_ALIASES.department);
  const titleIdx = find(COLUMN_ALIASES.jobTitle);
  if (deptIdx === null && titleIdx === null) {
    throw new WprdcAlleghenyHeaderError('DEPARTMENT');
  }

  const records: AlleghenySalaryRecord[] = [];
  let skippedNonElected = 0;
  let skippedUnmatchedTitle = 0;
  let skippedInvalidAmount = 0;

  for (let i = 1; i < rows.length; i += 1) {
    const row = rows[i];
    if (row === undefined) continue;
    const electedRaw = collapseSpaces(row[electedIdx] ?? '').toLowerCase();
    if (electedRaw !== '1' && electedRaw !== 'true' && electedRaw !== 'yes' && electedRaw !== 'y') {
      skippedNonElected += 1;
      continue;
    }

    const department = deptIdx !== null ? collapseSpaces(row[deptIdx] ?? '') : '';
    const jobTitle = titleIdx !== null ? collapseSpaces(row[titleIdx] ?? '') : '';
    if (looksPersonal(department) || looksPersonal(jobTitle)) {
      skippedUnmatchedTitle += 1;
      continue;
    }

    const office = classifyAlleghenyElectedOffice(department, jobTitle);
    if (office === null) {
      skippedUnmatchedTitle += 1;
      continue;
    }

    const annualSalaryCents = parseSalaryCents(row[salaryIdx] ?? '');
    if (annualSalaryCents === null) {
      skippedInvalidAmount += 1;
      continue;
    }

    records.push({
      state: 'PA',
      year: opts.year,
      office,
      annualSalaryCents,
      sourceUrl,
      quote: `Allegheny County Employee Salaries (${String(opts.year)}), ${office}: ${formatDollars(annualSalaryCents)}/yr`,
    });
  }

  return { records, skippedNonElected, skippedUnmatchedTitle, skippedInvalidAmount };
}

/** Converts parsed Allegheny County elected salary rows into `RegisterRecord` entries. */
export function toAlleghenyRegisterRecords(
  rows: readonly AlleghenySalaryRecord[],
): RegisterRecord[] {
  return rows.map((row) => ({
    year: row.year,
    unit: { name: 'Allegheny County', county: 'Allegheny', kind: 'county' },
    position: row.office,
    annual_observed: true,
    rate: {
      kind: 'salary',
      amount_cents: row.annualSalaryCents,
      period: 'year',
    },
    paid_cents: null,
    health_cents: null,
    retirement_cents: null,
    source_url: row.sourceUrl,
  }));
}

export const ALLEGHENY_TITLE_MAP: readonly TitleMapRow[] = Object.freeze([
  { position: 'County Executive', office_type_id: 'county-executive', title_contains: null },
  { position: 'County Treasurer', office_type_id: 'county-treasurer', title_contains: null },
  { position: 'Sheriff', office_type_id: 'sheriff', title_contains: null },
  {
    position: 'County Controller',
    office_type_id: 'county-row-other',
    title_contains: 'controller',
  },
  { position: 'District Attorney', office_type_id: 'district-attorney', title_contains: null },
]);

async function* alleghenyRows(ctx: RunContext, state: string): AsyncIterable<RegisterRecord> {
  if (state !== 'PA') return;
  const editions = new Set<string>();
  for await (const info of ctx.bucket.list(bucketKeys.datasetPrefix(WPRDC_ALLEGHENY_DATASET))) {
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
    const record = await readEditionRecord(ctx, WPRDC_ALLEGHENY_DATASET, edition);
    if (record === null) continue;
    for (const file of record.files) {
      const key = bucketKeys.dataset(WPRDC_ALLEGHENY_DATASET, edition, file.name);
      const bytes = await ctx.bucket.getBytes(key);
      if (bytes === null) throw new DatasetFileMissingError(key);
      const text = new TextDecoder('utf-8').decode(bytes);
      const parsed = parseAlleghenySalariesCsv(text, {
        year: Number(edition),
        sourceUrl: file.url ?? record.source_url,
      });
      yield* toAlleghenyRegisterRecords(parsed.records);
    }
  }
}

function extractEditionYear(resource: WprdcPackageResource, fallbackDay: string): string {
  const fromModified = /^(20\d{2})\b/u.exec(resource.lastModified ?? '');
  if (fromModified?.[1] !== undefined) return fromModified[1];
  const fromName = /\b(20\d{2})\b/u.exec(resource.name);
  if (fromName?.[1] !== undefined) return fromName[1];
  return fallbackDay.slice(0, 4);
}

function serializeSanitizedAlleghenyCsv(records: readonly AlleghenySalaryRecord[]): string {
  const lines = ['ELECTED_OFFICIAL,DEPARTMENT,JOB_TITLE,ANNUAL_SALARY'];
  for (const r of records) {
    lines.push(`1,"${r.office}","${r.office}",${(r.annualSalaryCents / 100).toFixed(2)}`);
  }
  return `${lines.join('\n')}\n`;
}

/**
 * Fetches the newest Allegheny County salaries CSV from WPRDC CKAN, filters strictly to elected
 * row offices (discarding all names and demographic fields in memory), stores a sanitized zero-PII
 * CSV edition, and logs a structured 0-row alarm if zero elected rows are extracted.
 */
export async function fetchWprdcAlleghenyEdition(ctx: RunContext): Promise<RegisterEdition | null> {
  const pkg = await ctx.fetcher.fetch({
    url: WPRDC_ALLEGHENY_PACKAGE_URL,
    class: 'adapter',
    state: 'PA',
    maxBytes: 2_000_000,
  });
  if (pkg.kind !== 'ok' || pkg.status !== 200) {
    ctx.log.warn('pay_register.zero_rows', {
      register: WPRDC_ALLEGHENY_DATASET,
      state: 'PA',
      reason: 'package_fetch_failed',
    });
    return null;
  }
  const pkgBytes = await ctx.bucket.getBytes(pkg.cacheKey);
  if (pkgBytes === null) {
    ctx.log.warn('pay_register.zero_rows', {
      register: WPRDC_ALLEGHENY_DATASET,
      state: 'PA',
      reason: 'package_cache_missing',
    });
    return null;
  }
  let pkgJson: unknown;
  try {
    pkgJson = JSON.parse(new TextDecoder('utf-8').decode(pkgBytes));
  } catch {
    ctx.log.warn('pay_register.zero_rows', {
      register: WPRDC_ALLEGHENY_DATASET,
      state: 'PA',
      reason: 'package_invalid_json',
    });
    return null;
  }
  const resource = selectNewestAlleghenyCsvResource(pkgJson);
  if (resource === null) {
    ctx.log.warn('pay_register.zero_rows', {
      register: WPRDC_ALLEGHENY_DATASET,
      state: 'PA',
      reason: 'no_csv_resource',
    });
    return null;
  }
  const edition = extractEditionYear(resource, ctx.today);
  const csvRes = await ctx.fetcher.fetch({
    url: resource.url,
    class: 'adapter',
    state: 'PA',
    maxBytes: 20_000_000,
  });
  if (csvRes.kind !== 'ok' || csvRes.status !== 200) {
    ctx.log.warn('pay_register.zero_rows', {
      register: WPRDC_ALLEGHENY_DATASET,
      state: 'PA',
      edition,
      reason: 'csv_fetch_failed',
    });
    return null;
  }
  const csvBytes = await ctx.bucket.getBytes(csvRes.cacheKey);
  if (csvBytes === null) {
    ctx.log.warn('pay_register.zero_rows', {
      register: WPRDC_ALLEGHENY_DATASET,
      state: 'PA',
      edition,
      reason: 'csv_cache_missing',
    });
    return null;
  }
  let parsed: AlleghenyParseResult;
  try {
    parsed = parseAlleghenySalariesCsv(new TextDecoder('utf-8').decode(csvBytes), {
      year: Number(edition),
      sourceUrl: resource.url,
    });
  } catch {
    ctx.log.warn('pay_register.zero_rows', {
      register: WPRDC_ALLEGHENY_DATASET,
      state: 'PA',
      edition,
      reason: 'csv_header_error',
    });
    return null;
  }
  if (parsed.records.length === 0) {
    ctx.log.warn('pay_register.zero_rows', {
      register: WPRDC_ALLEGHENY_DATASET,
      state: 'PA',
      edition,
      reason: 'zero_elected_rows',
    });
    return null;
  }

  const sanitized = new TextEncoder().encode(serializeSanitizedAlleghenyCsv(parsed.records));
  const fileName = 'allegheny-elected.csv';
  const fileKey = bucketKeys.dataset(WPRDC_ALLEGHENY_DATASET, edition, fileName);
  await ctx.bucket.putBytes(fileKey, sanitized, 'text/csv; charset=utf-8');
  const sha256 = createHash('sha256').update(sanitized).digest('hex');
  const editionRecord = EditionRecordSchema.parse({
    dataset: WPRDC_ALLEGHENY_DATASET,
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
    bucketKeys.dataset(WPRDC_ALLEGHENY_DATASET, edition, EDITION_RECORD_FILE),
    new TextEncoder().encode(JSON.stringify(editionRecord)),
    'application/json',
  );
  return {
    edition,
    downloaded_on: ctx.today,
    source_url: resource.url,
  };
}

export const wprdcAlleghenyRegister: PayRegister = {
  id: WPRDC_ALLEGHENY_DATASET,
  states: ['PA'],
  fetch: (ctx) => fetchWprdcAlleghenyEdition(ctx),
  rows: (ctx, state) => alleghenyRows(ctx, state),
  titleMap: () => Promise.resolve(ALLEGHENY_TITLE_MAP),
};
