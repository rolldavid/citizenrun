// Unit budgets (PIPE-budgets, D-942 O-H, R-023): a school district keeps the newest school finance
// file's total; every other local unit takes its total expenditure computed from the
// Census Bureau's Individual Unit Files by the classification manual's item codes, once its
// state's computed local direct expenditure agrees with the Census Bureau's published total. A
// school district whose computed 2022 total differs from the 2022 school finance file keeps the
// published figure, with the computed one as the conflict of its proof (D-944).
import type { FieldMetaRow } from '@citizenrun/shared';
import { resolve } from '../../lib/confidence.ts';
import type { Evidence } from '../../lib/confidence.ts';
import { ConflictRowSchema, writeConflicts } from '../../lib/conflicts.ts';
import type { ConflictRow } from '../../lib/conflicts.ts';
import type { RunContext } from '../../lib/runner.ts';
import {
  CENSUS_YEAR,
  SCHOOL_FINANCE_2022,
  UNIT_FILE_LAYOUT,
  isUnitImputed,
  localDirectThousands,
  schoolKey,
  totalThousands,
} from '../../sources/gov-finance.ts';
import type { GovFinanceInputs, ReadUnitFile, UnitTotals } from '../../sources/gov-finance.ts';
import type { SchoolBudget } from '../../sources/school-finance.ts';
import { TOTAL_EXPENDITURE_CITATION } from './finance-items.ts';
import { unitKey } from './jurisdictions.ts';
import type { Check, UnitKind } from './listing.ts';

/** The aggregate check: computed against published local direct expenditure, per state. */
export const STATE_TOTAL_TOLERANCE = 0.005;
/** The method check: a school district's computed 2022 total against the 2022 school file. */
export const SCHOOL_CHECK_TOLERANCE = 0.01;
/** The blocking check of the run: every item code is classified. */
export const ITEM_CODES_CHECK = 'finance_item_codes';
/** How many differing PID6s a check's detail lists. */
const LISTED_MAX = 40;

export type Budget = { readonly cents: number; readonly year: number; readonly meta: FieldMetaRow };

/** True when `value` is more than `share` of `reference` away from it. */
export function differsBeyond(value: number, reference: number, share: number): boolean {
  return Math.abs(value - reference) > share * Math.abs(reference);
}

export type StateTotalCheck = {
  readonly passed: boolean;
  readonly computedThousands: number | null;
  readonly publishedThousands: number | null;
  /** The difference in per mille of the published figure, rounded; null when either is missing. */
  readonly diffPermille: number | null;
  readonly detail: string;
};

/**
 * The aggregate check of one state (PIPE-budgets step 4): within 0.5% of the published figure, the
 * state by level file's local total. The summary table's line 56, when read, is named in the
 * detail only: it adds local retirement systems the unit file does not carry.
 */
export function stateTotalCheck(
  computedThousands: number | null,
  publishedThousands: number | null,
  tableThousands: number | null = null,
): StateTotalCheck {
  if (computedThousands === null) {
    return {
      passed: false,
      computedThousands,
      publishedThousands,
      diffPermille: null,
      detail: 'no unit file of the census year was read',
    };
  }
  if (publishedThousands === null || publishedThousands <= 0) {
    return {
      passed: false,
      computedThousands,
      publishedThousands,
      diffPermille: null,
      detail: 'no published local direct expenditure',
    };
  }
  const diffPermille = Math.round(
    (1000 * Math.abs(computedThousands - publishedThousands)) / publishedThousands,
  );
  const passed = !differsBeyond(computedThousands, publishedThousands, STATE_TOTAL_TOLERANCE);
  return {
    passed,
    computedThousands,
    publishedThousands,
    diffPermille,
    detail: `local direct expenditure computed ${String(computedThousands)}, published ${String(publishedThousands)} thousand dollars: ${String(diffPermille)} per mille${tableThousands === null ? '' : `; summary table line 56, with local retirement systems: ${String(tableThousands)}`}`,
  };
}

/** One local unit of the listing, by PID6. */
export type BudgetUnit = { readonly pid6: string; readonly kind: UnitKind };

export type StateBudgetInput = {
  readonly state: string;
  readonly fips: string;
  readonly units: readonly BudgetUnit[];
  readonly finance: GovFinanceInputs;
  /** The school budgets of the newest school finance file, by PID6. */
  readonly schoolBudgets: ReadonlyMap<string, SchoolBudget>;
  readonly now: Date;
};

export type StateBudgets = {
  readonly budgets: ReadonlyMap<string, Budget>;
  /** Every disagreement kept (PIPE-budgets step 7), as conflict rows. */
  readonly conflicts: readonly ConflictRow[];
  readonly checks: readonly Check[];
  /** The coverage counters of the budgets, by name. */
  readonly counters: ReadonlyMap<string, number>;
  readonly stateTotal: StateTotalCheck;
};

/** The coverage counters the budget step owns: the refresh replaces exactly these. */
export const BUDGET_COUNTER = /^(finance_|budgets:)/;

/** The quote of a computed total, in the file's unit (thousands of dollars). */
const computedQuote = (unit: UnitTotals): string =>
  `PID6 ${unit.pid6}: total expenditure ${String(totalThousands(unit))} (${String(unit.year)})`;

function computedEvidence(file: ReadUnitFile, unit: UnitTotals): Evidence {
  return {
    kind: 'computed',
    value: totalThousands(unit) * UNIT_FILE_LAYOUT.centsPerUnit,
    source_url: file.spec.url,
    quote: computedQuote(unit),
    rule_citation: TOTAL_EXPENDITURE_CITATION,
    checked_at: file.checkedAt,
  };
}

/**
 * The budgets of one state's local units (PIPE-budgets steps 4 to 7): the aggregate check, the school
 * method check, the write rule, and the conflict rows. Pure: reads no clock and writes nothing.
 */
export function stateBudgets(input: StateBudgetInput): StateBudgets {
  const { finance, state, fips } = input;
  const counters = new Map<string, number>();
  const add = (name: string, by = 1) => counters.set(name, (counters.get(name) ?? 0) + by);
  for (const name of [
    'budgets:units',
    'budgets:with_budget',
    'budgets:computed',
    'budgets:school_file',
    'budgets:conflicts',
    'finance_school_checked',
    'finance_school_differs',
    'finance_no_expenditure_items',
    'finance_imputed_only',
    'finance_negative_total',
    'finance_conflict_refused',
  ]) {
    counters.set(name, 0);
  }

  // Step 4: the aggregate check, on the census year's file.
  const census = finance.unitFiles.find((file) => file.spec.year === CENSUS_YEAR) ?? null;
  const censusUnits = census?.sums.units.get(fips);
  const stateTotal = stateTotalCheck(
    census === null ? null : localDirectThousands(censusUnits),
    finance.aggregate?.localDirect.get(state) ?? null,
    finance.summary?.localDirect.get(state) ?? null,
  );
  counters.set('finance_state_failed', stateTotal.passed ? 0 : 1);
  if (stateTotal.diffPermille !== null) {
    counters.set('finance_state_diff_permille', stateTotal.diffPermille);
  }
  // A code no group places writes no computed figure anywhere (the run's blocking check).
  const codesKnown = finance.unknownCodes.length === 0;
  const computing = stateTotal.passed && codesKnown;

  // Step 5: the method check of school districts, on the census year.
  const differing = new Map<string, { computed: UnitTotals; published: number; printed: string }>();
  const school2022 = finance.school2022;
  for (const unit of input.units) {
    if (unit.kind !== 'school_district' || school2022 === null) continue;
    const computed = censusUnits?.get(unit.pid6);
    const published = school2022.totals.get(schoolKey(fips, unit.pid6));
    if (
      computed === undefined ||
      computed.expenditureItems === 0 ||
      isUnitImputed(computed) ||
      published === undefined
    ) {
      continue;
    }
    add('finance_school_checked');
    if (differsBeyond(totalThousands(computed), published.thousands, SCHOOL_CHECK_TOLERANCE)) {
      add('finance_school_differs');
      differing.set(unit.pid6, {
        computed,
        published: published.thousands,
        printed: published.printed,
      });
    }
  }

  // Step 6: the write rule.
  const budgets = new Map<string, Budget>();
  const conflicts: ConflictRow[] = [];
  for (const unit of input.units) {
    add('budgets:units');
    const school = unit.kind === 'school_district' ? input.schoolBudgets.get(unit.pid6) : undefined;
    if (school !== undefined) {
      budgets.set(unit.pid6, { cents: school.cents, year: school.year, meta: school.meta });
      add('budgets:school_file');
      continue;
    }
    if (!computing) continue;
    const differs = differing.get(unit.pid6);
    if (differs !== undefined && census !== null && school2022 !== null) {
      const published: Evidence = {
        kind: 'dataset',
        value: differs.published * UNIT_FILE_LAYOUT.centsPerUnit,
        source_url: SCHOOL_FINANCE_2022.url,
        quote: `PID6 ${unit.pid6}, TOTALEXP ${differs.printed}`,
        rule_citation: null,
        checked_at: school2022.checkedAt,
      };
      const computed = computedEvidence(census, differs.computed);
      const resolved = resolve('budget_cents', [published, computed], input.now, {
        keepSources: true,
      });
      if (typeof resolved.value === 'number' && resolved.meta !== null) {
        budgets.set(unit.pid6, { cents: resolved.value, year: CENSUS_YEAR, meta: resolved.meta });
        add('budgets:school_file');
        add('budgets:conflicts');
        conflicts.push({
          table: 'jurisdictions',
          row_key: unitKey(unit.pid6),
          field: 'budget_cents',
          chosen: {
            value: String(resolved.value),
            source_url: resolved.meta.source_url,
            checked_at: resolved.meta.checked_at,
          },
          others: (resolved.meta.conflict ?? []).map((other) => ({
            value: other.value,
            source_url: other.source_url,
            quote: other.quote,
            checked_at: other.checked_at,
          })),
        });
      }
      continue;
    }
    // The newest year whose file holds reported (non-imputed) expenditure for the unit.
    let found: { file: ReadUnitFile; unit: UnitTotals } | null = null;
    let listedWithout = false;
    let imputedOnly = false;
    for (const file of finance.unitFiles) {
      const totals = file.sums.units.get(fips)?.get(unit.pid6);
      if (totals === undefined) continue;
      if (totals.expenditureItems === 0) {
        listedWithout = true;
        continue;
      }
      if (isUnitImputed(totals)) {
        imputedOnly = true;
        continue;
      }
      found = { file, unit: totals };
      break;
    }
    if (found === null) {
      if (imputedOnly) add('finance_imputed_only');
      else if (listedWithout) add('finance_no_expenditure_items');
      continue;
    }
    // Expenditure is net of recoveries (section 5.1); a net negative total is no budget.
    if (totalThousands(found.unit) < 0) {
      add('finance_negative_total');
      continue;
    }
    const resolved = resolve(
      'budget_cents',
      [computedEvidence(found.file, found.unit)],
      input.now,
      {
        keepSources: true,
      },
    );
    if (typeof resolved.value === 'number' && resolved.meta !== null) {
      budgets.set(unit.pid6, { cents: resolved.value, year: found.unit.year, meta: resolved.meta });
      add('budgets:computed');
    }
  }
  counters.set('budgets:with_budget', budgets.size);
  counters.set(
    'finance_conflict_refused',
    conflicts.filter((row) => !ConflictRowSchema.safeParse(row).success).length,
  );

  const listed = [...differing.keys()].sort();
  const checks: Check[] = [
    {
      name: ITEM_CODES_CHECK,
      passed: codesKnown,
      detail: codesKnown
        ? `${String(finance.unitFiles.length)} unit files read, every item code classified`
        : `item codes not classified: ${finance.unknownCodes.join(' ')}`.slice(0, 2000),
    },
    { name: `finance_state_total:${state}`, passed: stateTotal.passed, detail: stateTotal.detail },
    {
      name: `finance_school_check:${state}`,
      passed: listed.length === 0,
      detail: `${String(counters.get('finance_school_checked') ?? 0)} school districts checked, ${String(listed.length)} beyond 1%${listed.length === 0 ? '' : `: ${listed.slice(0, LISTED_MAX).join(' ')}${listed.length > LISTED_MAX ? ' …' : ''}`}`,
    },
  ];
  return { budgets, conflicts, checks, counters, stateTotal };
}

/**
 * Replaces the state's `reports/conflicts/s01-base/<ST>.ndjson.gz` with the budget conflicts that
 * ConflictRowSchema accepts; the others stay in `field_meta.budget_cents.conflict` and are
 * counted (`finance_conflict_refused`).
 */
export async function writeBudgetConflicts(
  ctx: Pick<RunContext, 'bucket'>,
  state: string,
  rows: readonly ConflictRow[],
): Promise<{ written: number; refused: number }> {
  const accepted = rows.filter((row) => ConflictRowSchema.safeParse(row).success);
  const result = await writeConflicts(ctx, 's01-base', state, accepted);
  return { written: result.rows, refused: rows.length - accepted.length };
}
