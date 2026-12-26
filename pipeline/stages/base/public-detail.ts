// Per-state public finance & employment detail collector wired into `s01-base` (`runState` and
// `refreshBudgets`). Invokes the four Census/NCES detail readers (`mergeUnitFunctionSpending`,
// `readGovFinanceDetail` / `extractReportedFinanceFacts`, `readGovEmployment`, and
// `readSchoolFinanceDetail`) and writes validated, sorted NDJSON.gz files to the data bucket
// without altering bundle schema revisions or database tables.
import { IsoInstantSchema, SafeUrlSchema, SourceKeySchema } from '@citizenrun/shared';
import { z } from 'zod';
import { bucketKeys } from '../../lib/bucket.ts';
import { encodeNdjsonGz } from '../../lib/ndjson.ts';
import type { RunContext } from '../../lib/runner.ts';
import { readGovEmployment } from '../../sources/gov-employment.ts';
import type { GovEmploymentInputs } from '../../sources/gov-employment.ts';
import {
  extractReportedFinanceFacts,
  readGovFinanceDetail,
} from '../../sources/gov-finance-detail.ts';
import type { GovFinanceDetailInputs } from '../../sources/gov-finance-detail.ts';
import { mergeUnitFunctionSpending } from '../../sources/gov-finance.ts';
import type { GovFinanceInputs } from '../../sources/gov-finance.ts';
import { readSchoolFinanceDetail } from '../../sources/nces-f33-detail.ts';
import type { SchoolFinanceDetailResult } from '../../sources/nces-f33-detail.ts';
import { unitKey } from './jurisdictions.ts';

export const PublicFinanceDetailRowSchema = z.strictObject({
  jurisdiction_key: SourceKeySchema,
  source: z.enum(['census_finance_detail', 'census_function_trend', 'nces_f33_detail']),
  kind: z.string().min(1).max(60),
  code: z.string().min(1).max(60),
  category: z.string().min(1).max(80),
  label: z.string().min(1).max(200),
  year: z.int().min(1900).max(2100),
  amount_cents: z.int().min(0),
  source_url: SafeUrlSchema,
  checked_at: IsoInstantSchema,
});
export type PublicFinanceDetailRow = z.infer<typeof PublicFinanceDetailRowSchema>;

export const PublicEmploymentDetailRowSchema = z.strictObject({
  jurisdiction_key: SourceKeySchema,
  service: z.string().min(1).max(60),
  year: z.int().min(1900).max(2100),
  full_time: z.int().min(0),
  part_time: z.int().min(0),
  total: z.int().min(0),
  source_url: SafeUrlSchema,
  checked_at: IsoInstantSchema,
});
export type PublicEmploymentDetailRow = z.infer<typeof PublicEmploymentDetailRowSchema>;

export type PublicDetailCounts = {
  readonly financeDetailFacts: number;
  readonly functionSpendingRows: number;
  readonly schoolDetailItems: number;
  readonly employmentUnits: number;
  readonly employmentRows: number;
  readonly employmentUsed: readonly (readonly [string, string])[];
};

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

export function buildPublicFinanceDetailRows(input: {
  readonly fips: string;
  readonly pid6s: ReadonlySet<string>;
  readonly finance: GovFinanceInputs;
  readonly financeDetail: GovFinanceDetailInputs;
  readonly schoolDetail: SchoolFinanceDetailResult | null;
}): {
  readonly rows: PublicFinanceDetailRow[];
  readonly financeDetailFacts: number;
  readonly functionSpendingRows: number;
  readonly schoolDetailItems: number;
} {
  const rows: PublicFinanceDetailRow[] = [];
  const seen = new Set<string>();
  let financeDetailFacts = 0;
  let functionSpendingRows = 0;
  let schoolDetailItems = 0;

  // 1. Full Census Individual Unit File breakdown (spending functions, interest, taxes, aid, debt).
  for (const file of input.financeDetail.files) {
    const stateUnits = file.detail.units.get(input.fips);
    if (stateUnits === undefined) continue;
    for (const [pid6, unit] of stateUnits) {
      if (!input.pid6s.has(pid6)) continue;
      for (const fact of extractReportedFinanceFacts(unit, { excludeSchoolDistricts: true })) {
        const dedupeKey = `census_finance_detail|${pid6}|${fact.kind}|${fact.code}|${String(fact.year)}`;
        if (seen.has(dedupeKey)) continue;
        seen.add(dedupeKey);
        rows.push(
          PublicFinanceDetailRowSchema.parse({
            jurisdiction_key: unitKey(pid6),
            source: 'census_finance_detail',
            kind: fact.kind,
            code: fact.code,
            category: fact.category,
            label: fact.label,
            year: fact.year,
            amount_cents: fact.amountCents,
            source_url: file.spec.url,
            checked_at: file.checkedAt,
          }),
        );
        financeDetailFacts += 1;
      }
    }
  }

  // 2. Multi-year Census function spending across unit files (newest non-imputed year wins).
  const mergedFunctions = mergeUnitFunctionSpending(input.finance.unitFiles);
  for (const byFn of mergedFunctions.values()) {
    for (const fn of byFn.values()) {
      if (fn.fips !== input.fips || !input.pid6s.has(fn.pid6)) continue;
      if (fn.current.amountCents <= 0) continue;
      const dedupeKey = `census_function_trend|${fn.pid6}|${fn.functionCode}|${String(fn.current.year)}`;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);
      rows.push(
        PublicFinanceDetailRowSchema.parse({
          jurisdiction_key: unitKey(fn.pid6),
          source: 'census_function_trend',
          kind: 'spending_function',
          code: fn.functionCode,
          category: `function_${fn.functionCode}`,
          label: `function ${fn.functionCode}`,
          year: fn.current.year,
          amount_cents: fn.current.amountCents,
          source_url: fn.current.sourceUrl,
          checked_at: fn.current.checkedAt,
        }),
      );
      functionSpendingRows += 1;
    }
  }

  // 3. NCES / Census F-33 detailed school spending, revenue, and debt.
  if (input.schoolDetail !== null) {
    for (const item of input.schoolDetail.items) {
      if (!input.pid6s.has(item.pid6)) continue;
      if (item.fips !== null && item.fips !== input.fips) continue;
      const dedupeKey = `nces_f33_detail|${item.pid6}|${item.kind}|${item.column}|${String(item.year)}`;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);
      rows.push(
        PublicFinanceDetailRowSchema.parse({
          jurisdiction_key: unitKey(item.pid6),
          source: 'nces_f33_detail',
          kind: item.kind,
          code: item.column,
          category: item.category,
          label: item.label,
          year: item.year,
          amount_cents: item.amountCents,
          source_url:
            item.meta.source_url ??
            'https://www2.census.gov/programs-surveys/school-finances/tables/',
          checked_at: item.meta.checked_at,
        }),
      );
      schoolDetailItems += 1;
    }
  }

  rows.sort(
    (a, b) =>
      byteOrder(a.jurisdiction_key, b.jurisdiction_key) ||
      byteOrder(a.source, b.source) ||
      byteOrder(a.kind, b.kind) ||
      byteOrder(a.code, b.code) ||
      b.year - a.year,
  );
  return { rows, financeDetailFacts, functionSpendingRows, schoolDetailItems };
}

export function buildPublicEmploymentDetailRows(input: {
  readonly pid6s: ReadonlySet<string>;
  readonly employment: GovEmploymentInputs;
}): {
  readonly rows: PublicEmploymentDetailRow[];
  readonly employmentUnits: number;
} {
  const rows: PublicEmploymentDetailRow[] = [];
  let employmentUnits = 0;

  for (const [pid6, unit] of input.employment.merged) {
    if (!input.pid6s.has(pid6)) continue;
    let hadRow = false;
    if (unit.total !== null) {
      rows.push(
        PublicEmploymentDetailRowSchema.parse({
          jurisdiction_key: unitKey(pid6),
          service: 'total',
          year: unit.total.year,
          full_time: unit.total.fullTime,
          part_time: unit.total.partTime,
          total: unit.total.total,
          source_url: unit.total.sourceUrl,
          checked_at: unit.total.checkedAt,
        }),
      );
      hadRow = true;
    }
    for (const svc of unit.services.values()) {
      rows.push(
        PublicEmploymentDetailRowSchema.parse({
          jurisdiction_key: unitKey(pid6),
          service: svc.service,
          year: svc.year,
          full_time: svc.fullTime,
          part_time: svc.partTime,
          total: svc.total,
          source_url: svc.sourceUrl,
          checked_at: svc.checkedAt,
        }),
      );
      hadRow = true;
    }
    if (hadRow) employmentUnits += 1;
  }

  rows.sort(
    (a, b) =>
      byteOrder(a.jurisdiction_key, b.jurisdiction_key) ||
      byteOrder(a.service, b.service) ||
      b.year - a.year,
  );
  return { rows, employmentUnits };
}

/**
 * Collects public finance & employment detail for one state from all four federal detail readers
 * and writes compressed NDJSON.gz reports to the bucket when rows are available.
 */
export async function collectAndWritePublicDetail(
  ctx: RunContext,
  input: {
    readonly state: string;
    readonly fips: string;
    readonly pid6s: ReadonlySet<string>;
    readonly finance: GovFinanceInputs;
  },
): Promise<PublicDetailCounts> {
  const [financeDetail, schoolDetail, employment] = await Promise.all([
    readGovFinanceDetail(ctx),
    readSchoolFinanceDetail(ctx).catch(() => null),
    readGovEmployment(ctx).catch(() => ({ files: [], merged: new Map(), used: [] })),
  ]);

  const financeBuilt = buildPublicFinanceDetailRows({
    fips: input.fips,
    pid6s: input.pid6s,
    finance: input.finance,
    financeDetail,
    schoolDetail,
  });
  const employmentBuilt = buildPublicEmploymentDetailRows({
    pid6s: input.pid6s,
    employment,
  });

  if (financeBuilt.rows.length > 0 && !ctx.bucket.dryRun) {
    const bytes = encodeNdjsonGz(financeBuilt.rows);
    await ctx.bucket.putBytes(
      bucketKeys.publicDetail('finance', input.state),
      bytes,
      'application/gzip',
    );
  }
  if (employmentBuilt.rows.length > 0 && !ctx.bucket.dryRun) {
    const bytes = encodeNdjsonGz(employmentBuilt.rows);
    await ctx.bucket.putBytes(
      bucketKeys.publicDetail('employment', input.state),
      bytes,
      'application/gzip',
    );
  }

  ctx.log.info('public_detail.state', {
    state: input.state,
    finance_detail_facts: financeBuilt.financeDetailFacts,
    function_spending_rows: financeBuilt.functionSpendingRows,
    school_detail_items: financeBuilt.schoolDetailItems,
    employment_units: employmentBuilt.employmentUnits,
    employment_rows: employmentBuilt.rows.length,
  });

  return {
    financeDetailFacts: financeBuilt.financeDetailFacts,
    functionSpendingRows: financeBuilt.functionSpendingRows,
    schoolDetailItems: financeBuilt.schoolDetailItems,
    employmentUnits: employmentBuilt.employmentUnits,
    employmentRows: employmentBuilt.rows.length,
    employmentUsed: employment.used,
  };
}
