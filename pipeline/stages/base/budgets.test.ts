import { describe, expect, it } from 'vitest';
import { bucketKeys } from '../../lib/bucket.ts';
import { ConflictRowSchema } from '../../lib/conflicts.ts';
import { readNdjsonGz } from '../../lib/ndjson.ts';
import { SCHOOL_FINANCE_2022, UNIT_FILES } from '../../sources/gov-finance.ts';
import type {
  GovFinanceInputs,
  ReadUnitFile,
  UnitFileSpec,
  UnitTotals,
} from '../../sources/gov-finance.ts';
import type { SchoolBudget } from '../../sources/school-finance.ts';
import { SCHOOL_FINANCE_URL } from '../../sources/school-finance.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  BUDGET_COUNTER,
  differsBeyond,
  stateBudgets,
  stateTotalCheck,
  writeBudgetConflicts,
} from './budgets.ts';
import type { BudgetUnit } from './budgets.ts';
import { TOTAL_EXPENDITURE_CITATION } from './finance-items.ts';

const NOW = new Date('2026-12-06T12:00:00.000Z');
const FILE_DAY = '2026-11-26T00:00:00.000Z';
const FIPS = '10';

const spec = (year: number): UnitFileSpec => {
  const found = UNIT_FILES.find((file) => file.year === year);
  if (found === undefined) throw new Error(`no unit file of ${String(year)}`);
  return found;
};

/** A hand-made unit's sums, in thousands of dollars. */
function unit(
  pid6: string,
  type: number,
  direct: number,
  intergovernmental = 0,
  year = 2022,
  expenditureItems = 1,
  imputed?: { readonly imputedThousands: number; readonly imputedItems: number },
): UnitTotals {
  return {
    id: `${FIPS}${String(type)}001${pid6}`,
    fips: FIPS,
    type,
    pid6,
    year,
    directThousands: direct,
    intergovernmentalThousands: intergovernmental,
    expenditureItems,
    ...(imputed ?? {}),
  };
}

function unitFile(year: number, units: readonly UnitTotals[]): ReadUnitFile {
  return {
    spec: spec(year),
    checkedAt: FILE_DAY,
    sums: {
      units: new Map([[FIPS, new Map(units.map((totals) => [totals.pid6, totals]))]]),
      unknownCodes: [],
      lines: units.length,
      unlisted: 0,
    },
  };
}

/**
 * The 2022 local units sum to `100_000 + offset` thousand dollars of direct expenditure: the
 * county 55,005 + offset, the cities 39,000 and -5, the three school districts 1,000, 2,000 and
 * 3,000. The state government's own line does not count. The published local total of the state by
 * level file is 100,000; the summary table's line 56 is 140,000.
 */
function finance(offset: number, change?: (inputs: GovFinanceInputs) => GovFinanceInputs) {
  const inputs: GovFinanceInputs = {
    unitFiles: [
      unitFile(2024, [unit('990002', 2, 42_000, 0, 2024), unit('990003', 3, 700, 0, 2024)]),
      unitFile(2022, [
        unit('227523', 0, 99_999),
        unit('990001', 1, 55_005 + offset),
        unit('990002', 2, 39_000, 1000),
        unit('990004', 4, 0, 0, 2022, 0),
        unit('990006', 2, -5),
        unit('990101', 5, 1000, 5),
        unit('990102', 5, 2000),
        unit('990103', 5, 3000),
      ]),
    ],
    unknownCodes: [],
    aggregate: { localDirect: new Map([['DE', 100_000]]), checkedAt: FILE_DAY },
    // The summary table's line 56 adds local retirement systems: never the check's reference.
    summary: { localDirect: new Map([['DE', 140_000]]), checkedAt: FILE_DAY },
    school2022: {
      // 990101 within 1% of its computed 1,005; 990102 5% above its computed 2,000.
      totals: new Map([
        ['10990101', { thousands: 1000, printed: '1000' }],
        ['10990102', { thousands: 2100, printed: '2100' }],
        ['10990103', { thousands: 9000, printed: '9000' }],
      ]),
      checkedAt: FILE_DAY,
    },
    used: [],
  };
  return change === undefined ? inputs : change(inputs);
}

const UNITS: readonly BudgetUnit[] = [
  { pid6: '990001', kind: 'county' },
  { pid6: '990002', kind: 'city' },
  { pid6: '990003', kind: 'township' },
  { pid6: '990004', kind: 'special_district' },
  { pid6: '990005', kind: 'city' },
  { pid6: '990006', kind: 'city' },
  { pid6: '990101', kind: 'school_district' },
  { pid6: '990102', kind: 'school_district' },
  { pid6: '990103', kind: 'school_district' },
];

const SCHOOL_META = {
  source_url: SCHOOL_FINANCE_URL,
  quote: 'PID6 990103, TOTALEXP 1234',
  confidence: 'medium',
  checked_at: '2026-11-20T00:00:00.000Z',
} as const;
const FY2024: ReadonlyMap<string, SchoolBudget> = new Map([
  ['990103', { cents: 123_400_000, year: 2024, meta: SCHOOL_META }],
]);

const run = (offset: number, change?: (inputs: GovFinanceInputs) => GovFinanceInputs) =>
  stateBudgets({
    state: 'DE',
    fips: FIPS,
    units: UNITS,
    finance: finance(offset, change),
    schoolBudgets: FY2024,
    now: NOW,
  });

const computedMeta = (pid6: string, thousands: number, year: number) => ({
  source_url: spec(year).url,
  quote: `PID6 ${pid6}: total expenditure ${String(thousands)} (${String(year)})`,
  confidence: 'medium',
  checked_at: FILE_DAY,
  rule_citation: TOTAL_EXPENDITURE_CITATION,
});

describe('budgets: the aggregate check', () => {
  it('a state 0.4% off its published total writes computed budgets', () => {
    const result = run(400);
    expect(result.stateTotal).toMatchObject({
      passed: true,
      computedThousands: 100_400,
      publishedThousands: 100_000,
      diffPermille: 4,
    });
    expect(result.checks.find((check) => check.name === 'finance_state_total:DE')?.passed).toBe(
      true,
    );
    expect(result.counters.get('finance_state_failed')).toBe(0);
    expect(result.counters.get('finance_state_diff_permille')).toBe(4);
    // 55,405 thousand dollars is 5,540,500,000 cents, with the census year and the manual.
    expect(result.budgets.get('990001')).toEqual({
      cents: 5_540_500_000,
      year: 2022,
      meta: computedMeta('990001', 55_405, 2022),
    });
  });

  it('a state 0.6% off writes no computed budget and is counted, keeping the school file', () => {
    const result = run(600);
    expect(result.stateTotal).toMatchObject({ passed: false, diffPermille: 6 });
    expect(result.checks.find((check) => check.name === 'finance_state_total:DE')).toMatchObject({
      passed: false,
      detail: expect.stringContaining('computed 100600, published 100000') as unknown,
    });
    expect(
      result.checks.find((check) => check.name === 'finance_state_total:DE')?.detail,
    ).toContain('summary table line 56, with local retirement systems: 140000');
    expect(result.counters.get('finance_state_failed')).toBe(1);
    expect(result.counters.get('finance_state_diff_permille')).toBe(6);
    expect([...result.budgets.keys()]).toEqual(['990103']);
    expect(result.counters.get('budgets:computed')).toBe(0);
    expect(result.conflicts).toEqual([]);
  });

  it('0.5% is the bound, and a state with no published figure or no census file fails', () => {
    expect(stateTotalCheck(100_500, 100_000).passed).toBe(true);
    expect(stateTotalCheck(100_501, 100_000).passed).toBe(false);
    expect(stateTotalCheck(99_500, 100_000).passed).toBe(true);
    expect(stateTotalCheck(100_000, null)).toMatchObject({ passed: false, diffPermille: null });
    expect(stateTotalCheck(null, 100_000)).toMatchObject({ passed: false, diffPermille: null });
    const noAggregate = run(0, (inputs) => ({ ...inputs, aggregate: null }));
    expect(noAggregate.counters.get('finance_state_failed')).toBe(1);
    expect(noAggregate.counters.has('finance_state_diff_permille')).toBe(false);
    expect([...noAggregate.budgets.keys()]).toEqual(['990103']);
    // Without the summary table the check stands on the state by level file alone.
    const noSummary = run(0, (inputs) => ({ ...inputs, summary: null }));
    expect(noSummary.stateTotal).toMatchObject({ passed: true, diffPermille: 0 });
    expect(noSummary.stateTotal.detail).not.toContain('line 56');
    expect(differsBeyond(101, 100, 0.01)).toBe(false);
    expect(differsBeyond(102, 100, 0.01)).toBe(true);
  });
});

describe('budgets: the write rule', () => {
  const result = run(0);

  it('a school district with a row in the newest school finance file keeps it', () => {
    expect(result.budgets.get('990103')).toEqual({
      cents: 123_400_000,
      year: 2024,
      meta: SCHOOL_META,
    });
  });

  it('a school district within 1% of the 2022 school file takes the computed total', () => {
    // 1,000 direct and 5 intergovernmental: 1,005 against the file's 1,000.
    expect(result.budgets.get('990101')).toEqual({
      cents: 100_500_000,
      year: 2022,
      meta: computedMeta('990101', 1005, 2022),
    });
  });

  it('a school district beyond 1% takes the 2022 school figure with the computed one as its conflict', () => {
    const conflict = {
      value: '200000000',
      source_url: spec(2022).url,
      quote: 'PID6 990102: total expenditure 2000 (2022)',
      checked_at: FILE_DAY,
    };
    expect(result.budgets.get('990102')).toEqual({
      cents: 210_000_000,
      year: 2022,
      meta: {
        source_url: SCHOOL_FINANCE_2022.url,
        quote: 'PID6 990102, TOTALEXP 2100',
        confidence: 'medium',
        checked_at: FILE_DAY,
        conflict: [conflict],
      },
    });
    expect(result.conflicts).toEqual([
      {
        table: 'jurisdictions',
        row_key: 'census:990102',
        field: 'budget_cents',
        chosen: { value: '210000000', source_url: SCHOOL_FINANCE_2022.url, checked_at: FILE_DAY },
        others: [conflict],
      },
    ]);
    expect(result.counters.get('finance_school_checked')).toBe(3);
    expect(result.counters.get('finance_school_differs')).toBe(2);
    expect(result.checks.find((check) => check.name === 'finance_school_check:DE')).toEqual({
      name: 'finance_school_check:DE',
      passed: false,
      detail: '3 school districts checked, 2 beyond 1%: 990102 990103',
    });
  });

  it('a unit takes the newest year whose file holds it', () => {
    expect(result.budgets.get('990002')).toEqual({
      cents: 4_200_000_000,
      year: 2024,
      meta: computedMeta('990002', 42_000, 2024),
    });
    expect(result.budgets.get('990003')?.year).toBe(2024);
  });

  it('a unit missing from the files, or with no expenditure line, or a net negative total, stays null', () => {
    expect(result.budgets.has('990005')).toBe(false);
    expect(result.budgets.has('990004')).toBe(false);
    expect(result.budgets.has('990006')).toBe(false);
    expect(result.counters.get('finance_no_expenditure_items')).toBe(1);
    expect(result.counters.get('finance_negative_total')).toBe(1);
  });

  it('counts the budgets by how they were found', () => {
    expect(Object.fromEntries(result.counters)).toMatchObject({
      'budgets:units': 9,
      'budgets:with_budget': 6,
      'budgets:computed': 4,
      'budgets:school_file': 2,
      'budgets:conflicts': 1,
    });
    for (const name of result.counters.keys()) expect(name).toMatch(BUDGET_COUNTER);
  });

  it('excludes imputed-only units and selects an older reported year over a newer imputed year', () => {
    const imputed = run(0, (inputs) => ({
      ...inputs,
      unitFiles: [
        unitFile(2024, [
          // 990002 is Census-imputed in 2024, but reported in 2022 -> 2022 reported must win!
          unit('990002', 2, 42_000, 0, 2024, 2, { imputedThousands: 42_000, imputedItems: 2 }),
          // 990003 is Census-imputed in 2024 and absent in 2022 -> must stay empty (null)!
          unit('990003', 3, 700, 0, 2024, 1, { imputedThousands: 700, imputedItems: 1 }),
        ]),
        unitFile(2022, [
          unit('227523', 0, 99_999),
          // 990001 is Census-imputed in 2022 and absent in 2024 -> stays excluded from budgets,
          // while still counting toward the 2022 state local direct aggregate total (100,000).
          unit('990001', 1, 55_005, 0, 2022, 3, { imputedThousands: 55_005, imputedItems: 3 }),
          unit('990002', 2, 39_000, 1000, 2022, 2, { imputedThousands: 0, imputedItems: 0 }),
          unit('990004', 4, 0, 0, 2022, 0),
          unit('990006', 2, -5),
          unit('990101', 5, 1000, 5),
          unit('990102', 5, 2000),
          unit('990103', 5, 3000),
        ]),
      ],
    }));
    // State total check still passes because imputed units remain in the state aggregate sum.
    expect(imputed.stateTotal.passed).toBe(true);
    // Older 2022 reported figure (39,000 + 1,000 = 40,000 thousand) beats newer 2024 imputed figure.
    expect(imputed.budgets.get('990002')).toEqual({
      cents: 4_000_000_000,
      year: 2022,
      meta: computedMeta('990002', 40_000, 2022),
    });
    // Units whose only available years are imputed have no published budget.
    expect(imputed.budgets.has('990001')).toBe(false);
    expect(imputed.budgets.has('990003')).toBe(false);
    expect(imputed.counters.get('finance_imputed_only')).toBe(2);
  });

  it('an item code the table lacks writes no computed budget and fails the run check', () => {
    const unknown = run(0, (inputs) => ({ ...inputs, unknownCodes: ['Z99'] }));
    expect(unknown.checks.find((check) => check.name === 'finance_item_codes')).toEqual({
      name: 'finance_item_codes',
      passed: false,
      detail: 'item codes not classified: Z99',
    });
    expect([...unknown.budgets.keys()]).toEqual(['990103']);
    expect(result.checks.find((check) => check.name === 'finance_item_codes')?.passed).toBe(true);
  });
});

describe('budgets: the conflict rows', () => {
  it('writes the rows the conflicts schema accepts and counts the others', async () => {
    const bucket = createMemoryBucket();
    const { conflicts } = run(0);
    const dated = {
      table: 'jurisdictions' as const,
      row_key: 'census:990001',
      field: 'since',
      chosen: { value: '2022-01-01', source_url: null, checked_at: FILE_DAY },
      others: [{ value: '2021-01-01', source_url: null, quote: null, checked_at: FILE_DAY }],
    };
    const rows = [...conflicts, dated];
    const accepted = rows.filter((row) => ConflictRowSchema.safeParse(row).success);
    const written = await writeBudgetConflicts({ bucket }, 'DE', rows);
    expect(written.written + written.refused).toBe(rows.length);
    expect(written.written).toBe(accepted.length);
    const stored = await bucket.getStream(bucketKeys.conflictsReport('s01-base', 'DE'));
    if (stored === null) throw new Error('the conflicts file is written');
    const read = [];
    for await (const row of readNdjsonGz(stored.body, ConflictRowSchema)) read.push(row);
    expect(read).toHaveLength(accepted.length);
    expect(read).toContainEqual(dated);
  });
});
