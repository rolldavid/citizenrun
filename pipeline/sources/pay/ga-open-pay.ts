// Georgia OpenPay School Board Member compensation reader
// (https://open.ga.gov/export/SalaryTravelDataExport{year}.zip).
// Reads rows whose title is exactly `MEMBER, BOARD OF EDUCATION` from the annual Open Georgia
// salary & travel export. Employee names are discarded immediately during parsing and never
// stored. Handles both single-quoted (FY2024) and mixed-quoted (FY2025+) CSV exports.
// Publishes a district's paid-in-year amount only when at least 3 members and a strict majority
// of paid members share the exact same amount (mode consensus).
import { Readable } from 'node:stream';
import { bucketKeyParts, bucketKeys } from '../../lib/bucket.ts';
import type { RunContext } from '../../lib/runner.ts';
import { listZip, openZipEntry, toTempFile } from '../../lib/zip.ts';
import type { TitleMapRow } from '../../pay/group.ts';
import type { PayRegister, RegisterEdition, RegisterRecord } from '../../pay/register.ts';
import { normalizeUnitName } from '../../pay/units.ts';
import type { UnitIndex } from '../../pay/units.ts';
import {
  DatasetFileMissingError,
  EDITION_RECORD_FILE,
  datasetEntry,
  ensureDatasetFile,
  readEditionRecord,
} from '../dataset.ts';

export const SOURCE_IDS = ['ga-open-pay-school-boards'] as const;
export const GA_OPEN_PAY_DATASET = 'ga-open-pay-school-boards';
export const GA_OPEN_PAY_EXPORT_TEMPLATE =
  'https://open.ga.gov/export/SalaryTravelDataExport{year}.zip';

const MEMBER_TITLE_RE = /^MEMBER,\s*BOARD OF EDUCATION$/iu;
const ZIP_TYPE = /^application\/(?:zip|x-zip-compressed|octet-stream)\b/i;

export type GaSchoolBoardPaySummary = {
  readonly state: 'GA';
  readonly fiscalYear: number;
  readonly organization: string;
  readonly memberRows: number;
  readonly paidRows: number;
  readonly minPaidCents: number | null;
  readonly maxPaidCents: number | null;
  /** Shared paid amount in cents when >= 3 paid members and a strict majority share one amount. */
  readonly sharedAmountCents: number | null;
  readonly sourceUrl: string;
  readonly quote: string;
};

export type GaOpenPayParseResult = {
  readonly districts: readonly GaSchoolBoardPaySummary[];
  readonly matchedMemberRows: number;
  readonly districtsWithSharedAmount: number;
};

export function gaOpenPayExportUrl(fiscalYear: number): string {
  return GA_OPEN_PAY_EXPORT_TEMPLATE.replace('{year}', String(fiscalYear));
}

function stripQuotes(raw: string): string {
  return raw
    .trim()
    .replace(/^'+|'+$/gu, '')
    .replace(/^"+|"+$/gu, '')
    .trim();
}

function parseAmountCents(raw: string): number | null {
  const cleaned = stripQuotes(raw).replace(/^\$/u, '').replace(/,/gu, '');
  if (cleaned === '') return null;
  if (!/^-?\d+(?:\.\d{1,2})?$/u.test(cleaned)) return null;
  const parsed = Number.parseFloat(cleaned);
  if (!Number.isFinite(parsed)) return null;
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
 * Normalizes a Georgia OpenPay school-system organization name for Census school-district lookup.
 * Strips institutional suffixes like `BOARD OF EDUCATION`, `SCHOOL SYSTEM`, and `SCHOOL DISTRICT`.
 */
export function normalizeGaSchoolOrgName(org: string): string {
  const stripped = org
    .normalize('NFC')
    .replace(/\bBOARD\s+OF\s+EDUCATION\b/giu, '')
    .replace(/\bINDEPENDENT\s+SCHOOL\s+SYSTEM\b/giu, '')
    .replace(/\bSCHOOL\s+SYSTEM\b/giu, '')
    .replace(/\bSCHOOL\s+DISTRICT\b/giu, '')
    .replace(/\bPUBLIC\s+SCHOOLS?\b/giu, '')
    .replace(/\bCITY\s+SCHOOLS?\b/giu, '')
    .replace(/\bCOUNTY\s+SCHOOLS?\b/giu, 'county')
    .replace(/\s+/gu, ' ')
    .trim();
  return normalizeUnitName(stripped);
}

/**
 * Splits a single Open Georgia CSV line supporting both single-quoted (`'...'`, FY2024) and
 * double-quoted (`"..."`, FY2025+) fields so embedded commas inside titles like
 * `MEMBER, BOARD OF EDUCATION` are preserved intact.
 */
function splitMixedQuotedCsvLine(line: string): string[] {
  const fields: string[] = [];
  let current = '';
  let quote: "'" | '"' | null = null;

  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i] ?? '';
    if (quote !== null) {
      if (ch === quote) {
        if (line[i + 1] === quote) {
          current += quote;
          i += 1;
        } else {
          quote = null;
        }
      } else {
        current += ch;
      }
    } else if ((ch === "'" || ch === '"') && current.trim() === '') {
      quote = ch;
      current = '';
    } else if (ch === ',') {
      fields.push(current);
      current = '';
    } else {
      current += ch;
    }
  }
  fields.push(current);
  return fields;
}

/**
 * Parses raw CSV text from Open Georgia's SalaryTravelDataExport (no header, 6 columns:
 * `name, title, salary, travel, organization, fiscal_year`).
 * Discards employee names immediately; aggregates `MEMBER, BOARD OF EDUCATION` rows by district.
 */
export function parseGaOpenPayCsv(
  csvText: string,
  opts: { readonly fiscalYear?: number; readonly sourceUrl?: string } = {},
): GaOpenPayParseResult {
  const cleanText = csvText.replace(/^\uFEFF/u, '');
  const lines = cleanText.split(/\r?\n/u);

  const byOrg = new Map<string, { memberRows: number; paidCents: number[]; year: number | null }>();
  let matchedMemberRows = 0;

  for (const rawLine of lines) {
    if (rawLine.trim() === '') continue;
    const row = splitMixedQuotedCsvLine(rawLine);
    if (row.length < 6) continue;
    // Column 0 is employee name: intentionally never read or retained.
    const title = stripQuotes(row[1] ?? '');
    if (!MEMBER_TITLE_RE.test(title)) continue;

    const org = stripQuotes(row[4] ?? '');
    if (org === '') continue;

    const salaryCents = parseAmountCents(row[2] ?? '');
    const rowYearRaw = stripQuotes(row[5] ?? '');
    const rowYear = /^\d{4}$/u.test(rowYearRaw) ? Number.parseInt(rowYearRaw, 10) : null;

    matchedMemberRows += 1;
    let bucket = byOrg.get(org);
    if (bucket === undefined) {
      bucket = { memberRows: 0, paidCents: [], year: rowYear };
      byOrg.set(org, bucket);
    }
    bucket.memberRows += 1;
    if (salaryCents !== null && salaryCents > 0) {
      bucket.paidCents.push(salaryCents);
    }
  }

  const districts: GaSchoolBoardPaySummary[] = [];
  let districtsWithSharedAmount = 0;

  for (const [organization, group] of [...byOrg.entries()].sort((a, b) =>
    a[0].localeCompare(b[0]),
  )) {
    const fiscalYear = opts.fiscalYear ?? group.year ?? 2025;
    const sourceUrl = opts.sourceUrl ?? gaOpenPayExportUrl(fiscalYear);
    const paid = group.paidCents;
    let sharedAmountCents: number | null = null;

    if (paid.length >= 3) {
      const counts = new Map<number, number>();
      for (const amt of paid) {
        counts.set(amt, (counts.get(amt) ?? 0) + 1);
      }
      let topAmt: number | null = null;
      let topCount = 0;
      for (const [amt, count] of counts) {
        if (count > topCount) {
          topAmt = amt;
          topCount = count;
        }
      }
      if (topAmt !== null && topCount >= 3 && topCount * 2 > paid.length) {
        sharedAmountCents = topAmt;
        districtsWithSharedAmount += 1;
      }
    }

    const minPaidCents = paid.length > 0 ? Math.min(...paid) : null;
    const maxPaidCents = paid.length > 0 ? Math.max(...paid) : null;

    districts.push({
      state: 'GA',
      fiscalYear,
      organization,
      memberRows: group.memberRows,
      paidRows: paid.length,
      minPaidCents,
      maxPaidCents,
      sharedAmountCents,
      sourceUrl,
      quote:
        sharedAmountCents !== null
          ? `Open Georgia FY${String(fiscalYear)} Salary & Travel Export, ${organization}, Member, Board of Education: ${formatDollars(sharedAmountCents)} paid`
          : `Open Georgia FY${String(fiscalYear)} Salary & Travel Export, ${organization}: varying member pay (${String(paid.length)} paid rows)`,
    });
  }

  return { districts, matchedMemberRows, districtsWithSharedAmount };
}

/**
 * Resolves a Georgia OpenPay school organization name to a unique Census school district PID6.
 * Refuses ambiguous or unmatched names.
 */
export function resolveUniqueGaSchoolPid6(organization: string, units: UnitIndex): string | null {
  const target = normalizeGaSchoolOrgName(organization);
  if (target === '') return null;
  const matches: string[] = [];
  for (const [pid6, unit] of units.byPid6) {
    if (unit.kind !== 'school_district') continue;
    if (normalizeGaSchoolOrgName(unit.name) === target) {
      matches.push(pid6);
    }
  }
  return matches.length === 1 ? (matches[0] ?? null) : null;
}

/**
 * Converts GA OpenPay district summaries with a shared consensus amount into pipeline
 * `RegisterRecord` entries (reporting `paid_cents` since Open Georgia records fiscal-year paid
 * compensation rather than statutory rates).
 */
export function toGaOpenPayRegisterRecords(
  districts: readonly GaSchoolBoardPaySummary[],
  units: UnitIndex,
): { readonly records: RegisterRecord[]; readonly unmatched: number } {
  const records: RegisterRecord[] = [];
  let unmatched = 0;

  for (const district of districts) {
    if (district.sharedAmountCents === null) continue;
    const pid6 = resolveUniqueGaSchoolPid6(district.organization, units);
    if (pid6 === null) {
      unmatched += 1;
      continue;
    }
    // Emit two agreeing paid records when >=3 members shared the amount so downstream grouping
    // recognizes multi-holder consensus without retaining any employee identity.
    for (let i = 0; i < 2; i += 1) {
      records.push({
        year: district.fiscalYear,
        unit: { pid6 },
        position: 'Member, Board of Education',
        annual_observed: true,
        rate: null,
        paid_cents: district.sharedAmountCents,
        health_cents: null,
        retirement_cents: null,
        source_url: district.sourceUrl,
      });
    }
  }

  return { records, unmatched };
}

export const GA_OPEN_PAY_TITLE_MAP: readonly TitleMapRow[] = Object.freeze([
  { position: 'Member, Board of Education', office_type_id: 'school-board', title_contains: null },
]);

async function decodeZipCsv(bytes: Uint8Array): Promise<string> {
  const tmp = await toTempFile(Readable.from([bytes]), '.zip');
  try {
    const entries = await listZip(tmp.path);
    const target = entries.find((entry) => /\.(?:csv|txt)$/iu.test(entry.name)) ?? entries[0];
    if (target === undefined) return '';
    const stream = await openZipEntry(tmp.path, target.name);
    const chunks: Buffer[] = [];
    for await (const chunk of stream) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array));
    }
    // Open Georgia exports are latin-1 encoded.
    return Buffer.concat(chunks).toString('latin1');
  } finally {
    await tmp.remove();
  }
}

async function* gaOpenPayRows(
  ctx: RunContext,
  state: string,
  units: UnitIndex,
): AsyncIterable<RegisterRecord> {
  if (state !== 'GA') return;
  const editions = new Set<string>();
  for await (const info of ctx.bucket.list(bucketKeys.datasetPrefix(GA_OPEN_PAY_DATASET))) {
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
    const record = await readEditionRecord(ctx, GA_OPEN_PAY_DATASET, edition);
    const file = record?.files[0];
    if (record === null || file === undefined) continue;
    const key = bucketKeys.dataset(GA_OPEN_PAY_DATASET, edition, file.name);
    const bytes = await ctx.bucket.getBytes(key);
    if (bytes === null) throw new DatasetFileMissingError(key);
    const csvText = file.name.toLowerCase().endsWith('.zip')
      ? await decodeZipCsv(bytes)
      : Buffer.from(bytes).toString('latin1');
    const parsed = parseGaOpenPayCsv(csvText, {
      fiscalYear: Number(edition),
      sourceUrl: file.url ?? record.source_url,
    });
    yield* toGaOpenPayRegisterRecords(parsed.districts, units).records;
  }
}

export const gaOpenPayRegister: PayRegister = {
  id: GA_OPEN_PAY_DATASET,
  states: ['GA'],
  async fetch(ctx): Promise<RegisterEdition | null> {
    // Open Georgia publishes each fiscal year export around December of the fiscal year.
    const currentYear = Number(ctx.today.slice(0, 4));
    let newest: RegisterEdition | null = null;
    for (const fiscalYear of [currentYear - 1, currentYear]) {
      const edition = String(fiscalYear);
      const url = gaOpenPayExportUrl(fiscalYear);
      const result = await ensureDatasetFile(ctx, {
        dataset: GA_OPEN_PAY_DATASET,
        edition,
        url,
        file: `SalaryTravelDataExport${edition}.zip`,
        class: 'dataset',
        expectContentType: ZIP_TYPE,
        sourceUrl: url,
      });
      if (!('key' in result)) continue;
      const use = datasetEntry(ctx, GA_OPEN_PAY_DATASET, edition);
      newest = {
        edition: use.edition,
        downloaded_on: use.downloaded_on,
        source_url: use.source_url,
      };
    }
    return newest;
  },
  rows: (ctx, state, units) => gaOpenPayRows(ctx, state, units),
  titleMap: () => Promise.resolve(GA_OPEN_PAY_TITLE_MAP),
};
