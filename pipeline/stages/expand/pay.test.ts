import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { BOfficeSchema } from '@citizenrun/shared';
import { laRules } from '@citizenrun/rules/states/la';
import { ncRules } from '@citizenrun/rules/states/nc';
import { txRules } from '@citizenrun/rules/states/tx';
import { vaRules } from '@citizenrun/rules/states/va';
import { waRules } from '@citizenrun/rules/states/wa';
import type { StateRules } from '@citizenrun/rules';
import { describe, expect, it } from 'vitest';
import { office as officeFixture } from '../../bundle/testing/rows.ts';
import { canonicalJson } from '../../lib/confidence.ts';
import type { Evidence } from '../../lib/confidence.ts';
import type { PayRegisterRow, StatuteMark, StatutePayRow } from '../../pay/schema.ts';
import { loadPilotUnits, runPilotExpansion } from '../pilots/harness.ts';
import { repoRoot } from '../shared/repo.ts';
import {
  NO_PAY_INPUTS,
  attachGraduatedPay,
  employmentPartTimeMark,
  officePay,
  officePayYearRows,
  registerPayYears,
  statuteApplies,
} from './pay.ts';
import type { DraftOfficeForPay, PayInputs } from './pay.ts';
import type { MergedUnitStaff } from '../../sources/gov-employment.ts';

const NOW = new Date('2026-12-06T12:00:00.000Z');
const CHECKED = '2026-12-01T00:00:00.000Z';
const REGISTER_URL = 'https://example.test/zz/register/2025.csv';
const STATUTE_URL = 'https://example.test/zz/pay-code';
const TEMPLATE_URL = 'https://example.test/zz/code';
const GROUNDED: StatuteMark = { grounded: true, checked_at: CHECKED, reason: 'grounded' };
const UNGROUNDED: StatuteMark = { grounded: false, checked_at: CHECKED, reason: 'ungrounded' };

const OFFICE: DraftOfficeForPay = {
  source_key: 'zz-fixture-city-council',
  jurisdiction_key: 'census:990002',
  jurisdiction_kind: 'city',
  special_district_function: null,
  unit_name: 'Fixture City',
  population: 2000,
  office_type_id: 'city-council',
  title: 'Fixture City Council',
  placeholder: false,
};

function registerRow(extra: Partial<PayRegisterRow> = {}): PayRegisterRow {
  return {
    register: 'zz-register',
    year: 2025,
    jurisdiction_key: OFFICE.jurisdiction_key,
    office_type_id: OFFICE.office_type_id,
    title_contains: null,
    position: 'Council Member',
    rows_reported: 3,
    pay: { kind: 'salary', amount_cents: 60_000, period: 'month' },
    benefits: null,
    source_url: REGISTER_URL,
    quote: 'Council Member, 2025: rate $600 per month',
    checked_at: CHECKED,
    ...extra,
  };
}

const NARROW: StatutePayRow['applies_to'] = {
  jurisdiction_kind: 'city',
  special_district_functions: null,
  name_pattern: null,
  population_min: null,
  population_max: null,
};

function statuteRow(extra: Partial<StatutePayRow> = {}): StatutePayRow {
  return {
    key: 'zz-council-pay',
    office_types: ['city-council'],
    applies_to: NARROW,
    pay: null,
    pay_max: null,
    benefits: null,
    full_time: null,
    hours_per_week: null,
    note: null,
    state: 'ZZ',
    grounded: {},
    ...extra,
  };
}

function statutePay(amount: number, period: 'year' | 'month' | 'meeting', mark = GROUNDED) {
  return statuteRow({
    pay: {
      kind: 'salary',
      amount_cents: amount,
      period,
      source_url: STATUTE_URL,
      quote: 'Fixture text: each council member receives a salary.',
      citation: 'Fixture Code 3-1',
    },
    grounded: { pay: mark },
  });
}

function run(
  inputs: PayInputs,
  extra: { office?: Partial<DraftOfficeForPay>; template?: Evidence[] } = {},
) {
  return officePay({
    office: { ...OFFICE, ...extra.office },
    template: extra.template ?? [],
    county: null,
    inputs,
    now: NOW,
  });
}

describe('officePay', () => {
  it('suppresses only the superseded annual rate while preserving history and benefits', () => {
    const old = registerRow({
      year: 2024,
      pay: { kind: 'salary', amount_cents: 720000, period: 'year' },
      benefits: { health: true, retirement: false },
      quote: 'Council Member, 2024: rate $7,200 per year',
    });
    const newer = registerRow({
      year: 2025,
      pay: null,
      quote: 'Council Member, 2025: no single annual pay rate established',
    });
    const base = run({ register: [old], statute: [] });
    const result = run({ register: [newer, old], statute: [] });
    expect(result.years).toEqual(base.years);
    expect(result.years.map((row) => row.year)).toEqual([2024]);
    expect(result.columns.pay_amount_cents).toBeNull();
    expect(result.columns.benefits).toEqual(['health']);
    expect(result.counts['pay_from_register']).toBe(0);
    for (const other of [
      { register: 'other' },
      { title_contains: 'Council' },
      { position: 'Council President' },
      { rows_reported: 2 },
      { year: 2027 },
      { jurisdiction_key: 'census:990003' },
    ]) {
      expect(
        run({ register: [old, { ...newer, ...other }], statute: [] }).columns.pay_amount_cents,
      ).toBe(720000);
    }
    expect(
      run({ register: [old, newer], statute: [statutePay(800000, 'year')] }).columns
        .pay_amount_cents,
    ).toBe(800000);
    expect(
      run({ register: [old, newer, { ...old, year: 2026 }], statute: [] }).columns.pay_amount_cents,
    ).toBe(720000);
  });

  it('a register alone', () => {
    const out = run({ register: [registerRow()], statute: [] });
    expect(out.columns).toMatchObject({
      pay_kind: 'salary',
      pay_amount_cents: 60_000,
      pay_period: 'month',
      pay_annual_cents: 720_000,
    });
    const meta = out.meta['pay_amount_cents'];
    expect(meta).toMatchObject({ confidence: 'medium', source_url: REGISTER_URL });
    expect(meta?.quote).toBe('Council Member, 2025: rate $600 per month');
    for (const field of ['pay_kind', 'pay_period', 'pay_annual_cents']) {
      expect(out.meta[field], field).toEqual(meta);
    }
    expect(out.counts).toMatchObject({
      pay_from_register: 1,
      pay_from_statute_file: 0,
      pay_conflict: 0,
    });
    expect(out.conflicts).toEqual([]);
  });

  it('keeps a register daily stipend and its proof without annualizing it', () => {
    const rate = registerRow({
      pay: { kind: 'stipend', amount_cents: 12000, period: 'day' },
      quote: 'Council Member, 2025: rate $120 per day of service',
    });
    const out = run({ register: [rate], statute: [] });
    expect(out.columns).toMatchObject({
      pay_kind: 'stipend',
      pay_period: 'day',
      pay_amount_cents: 12000,
      pay_annual_cents: null,
    });
    expect(out.meta['pay_amount_cents']?.quote).toBe(rate.quote);
    expect(out.meta['pay_annual_cents']).toBeUndefined();
    expect(out.meta['pay_period']).toEqual(out.meta['pay_amount_cents']);
    expect(out.years).toMatchObject([
      { period: 'day', amount_cents: 12000, year: 2025, quote: rate.quote },
    ]);
  });

  it('register and statute agree', () => {
    const out = run({ register: [registerRow()], statute: [statutePay(720_000, 'year')] });
    // The register (rank 7) gives the stated form.
    expect(out.columns).toMatchObject({ pay_amount_cents: 60_000, pay_period: 'month' });
    expect(out.meta['pay_amount_cents']).toMatchObject({
      confidence: 'high',
      source_url: REGISTER_URL,
      second_source_url: STATUTE_URL,
    });
    expect(out.counts).toMatchObject({
      pay_from_register: 1,
      pay_from_statute_file: 1,
      pay_two_sources: 1,
      pay_conflict: 0,
    });
  });

  it('register and statute disagree', () => {
    const out = run({ register: [registerRow()], statute: [statutePay(800_000, 'year')] });
    expect(out.columns.pay_amount_cents).toBe(60_000);
    const meta = out.meta['pay_amount_cents'];
    expect(meta?.confidence).toBe('medium');
    expect(meta?.conflict).toEqual([
      {
        value: canonicalJson({ kind: 'salary', annual_cents: 800_000 }),
        source_url: STATUTE_URL,
        quote: 'Fixture text: each council member receives a salary.',
        checked_at: CHECKED,
      },
    ]);
    expect(out.conflicts).toEqual([
      {
        table: 'offices',
        row_key: OFFICE.source_key,
        field: 'pay_amount_cents',
        chosen: { value: '720000', source_url: REGISTER_URL, checked_at: CHECKED },
        others: [
          {
            value: '800000',
            source_url: STATUTE_URL,
            quote: 'Fixture text: each council member receives a salary.',
            checked_at: CHECKED,
          },
        ],
      },
    ]);
    expect(out.counts['pay_conflict']).toBe(1);
  });

  it('a statutory floor (pay_min) is never pay, and real pay below the floor is preserved with a conflict', () => {
    const floorRow = statuteRow({
      key: 'zz-council-floor',
      pay_min: {
        amount_cents: 1_000_000,
        period: 'year',
        annual_floor_cents: 1_000_000,
        source_url: STATUTE_URL,
        quote: 'Fixture text: minimum annual salary is $10,000.',
        citation: 'ZZ Code § 201',
      },
      grounded: { pay_min: GROUNDED },
    });
    const floorOnly = run({ register: [], statute: [floorRow] });
    expect(floorOnly.columns).toMatchObject({
      pay_kind: null,
      pay_amount_cents: null,
      pay_period: null,
      pay_annual_cents: null,
      pay_min_cents: 1_000_000,
      pay_min_period: 'year',
      pay_min_annual_cents: 1_000_000,
    });
    expect(floorOnly.meta['pay_min_cents']).toMatchObject({
      source_url: STATUTE_URL,
      confidence: 'medium',
    });
    expect(floorOnly.counts['pay_min_known']).toBe(1);

    // Real register pay ($7,200/yr) below the $10,000/yr statutory floor is NEVER dropped;
    // the discrepancy is recorded as a conflict row and counter alongside the observed pay.
    const belowFloor = run({ register: [registerRow()], statute: [floorRow] });
    expect(belowFloor.columns).toMatchObject({
      pay_kind: 'salary',
      pay_amount_cents: 60_000,
      pay_annual_cents: 720_000,
      pay_min_cents: 1_000_000,
    });
    expect(belowFloor.counts['pay_from_register']).toBe(1);
    expect(belowFloor.counts['pay_below_min']).toBe(1);
    expect(belowFloor.conflicts).toHaveLength(1);
    expect(belowFloor.conflicts[0]?.field).toBe('pay_min_cents');

    // Register pay ($12,000/yr) at or above the floor is kept alongside pay_min with no conflict.
    const aboveFloor = run({
      register: [registerRow({ pay: { kind: 'salary', amount_cents: 100_000, period: 'month' } })],
      statute: [floorRow],
    });
    expect(aboveFloor.columns).toMatchObject({
      pay_amount_cents: 100_000,
      pay_annual_cents: 1_200_000,
      pay_min_cents: 1_000_000,
    });
    expect(aboveFloor.conflicts).toEqual([]);
  });

  it('unnamed boards retain register pay and graduated boards recover pay via attachGraduatedPay', () => {
    const councilRow = registerRow({
      office_type_id: 'city-council',
      title_contains: 'Council',
      position: 'Council Member',
    });
    // Unnamed board whose title equals its unit_name (no "Council" suffix) still matches generic board fragment.
    const unnamed = run(
      { register: [councilRow], statute: [] },
      {
        office: {
          office_type_id: 'city-council',
          unit_name: 'Fixture City',
          title: 'Fixture City',
        },
      },
    );
    expect(unnamed.columns.pay_amount_cents).toBe(60_000);
    expect(unnamed.columns.pay_annual_cents).toBe(720_000);

    // Non-board multi-office buckets still require strict title_contains matching.
    const clerkRow = registerRow({
      office_type_id: 'city-officer',
      title_contains: 'clerk',
      position: 'City Clerk',
    });
    expect(
      run(
        { register: [clerkRow], statute: [] },
        {
          office: {
            office_type_id: 'city-officer',
            unit_name: 'Fixture City',
            title: 'Fixture City',
          },
        },
      ).columns.pay_amount_cents,
    ).toBeNull();

    // A board that graduated out of placeholder status recovers its register pay and pay years.
    const graduated = attachGraduatedPay({
      state: 'ZZ',
      offices: [
        officeFixture('zz-fixture-city-council', {
          jurisdiction_key: OFFICE.jurisdiction_key,
          office_type_id: 'city-council',
          title: 'Fixture City',
          placeholder: false,
        }),
      ],
      units: new Map([
        [
          OFFICE.jurisdiction_key,
          { kind: 'city', name: 'Fixture City', population: 2000, functionName: null },
        ],
      ]),
      pay: { register: [councilRow], statute: [], authorityRules: [], lawRules: [] },
      now: NOW,
    });
    expect(graduated.graduatedWithPay).toBe(1);
    expect(graduated.offices[0]?.pay_annual_cents).toBe(720_000);
    expect(graduated.payYears).toHaveLength(1);
  });

  it('omits an ungrounded pay_min so the expanded office row satisfies BOfficeSchema', () => {
    for (const grounded of [{ pay_min: UNGROUNDED }, {}] as const) {
      const ungroundedFloor = statuteRow({
        key: 'zz-council-floor-ungrounded',
        pay_min: {
          amount_cents: 11_010_800,
          period: 'year',
          annual_floor_cents: 11_010_800,
          source_url: STATUTE_URL,
          quote: 'Fixture text: minimum annual salary.',
          citation: 'ZZ Code § 202',
        },
        grounded,
      });
      const out = run({ register: [], statute: [ungroundedFloor] });
      expect(out.columns.pay_min_cents).toBeUndefined();
      expect(out.columns.pay_min_period).toBeUndefined();
      expect(out.columns.pay_min_annual_cents).toBeUndefined();
      expect(out.meta['pay_min_cents']).toBeUndefined();
      expect(out.counts['pay_min_known']).toBe(0);
      const parsed = BOfficeSchema.parse(
        officeFixture(OFFICE.source_key, {
          ...out.columns,
          field_meta: out.meta,
        }),
      );
      expect(parsed.pay_min_cents ?? null).toBeNull();
    }
  });

  it('monthly against yearly', () => {
    const out = run({
      register: [registerRow({ pay: { kind: 'salary', amount_cents: 50_000, period: 'month' } })],
      statute: [statutePay(600_000, 'year')],
    });
    expect(out.meta['pay_amount_cents']?.confidence).toBe('high');
    expect(out.meta['pay_amount_cents']?.conflict).toBeUndefined();
    expect(out.columns).toMatchObject({ pay_amount_cents: 50_000, pay_annual_cents: 600_000 });
  });

  it('a maximum is not pay', () => {
    const out = run({
      register: [],
      statute: [
        statuteRow({
          pay_max: {
            amount_cents: 12_800,
            period: 'day',
            annual_cap_cents: 1_228_800,
            source_url: STATUTE_URL,
            quote: 'Fixture text: not more than 128 dollars for each day of service.',
            citation: 'Fixture Code 2-2',
          },
          grounded: { pay_max: GROUNDED },
        }),
      ],
    });
    expect(out.columns).toMatchObject({
      pay_max_cents: 12_800,
      pay_max_period: 'day',
      pay_max_annual_cents: 1_228_800,
      pay_kind: null,
      pay_amount_cents: null,
      pay_period: null,
      pay_annual_cents: null,
    });
    expect(out.meta['pay_max_cents']).toMatchObject({
      confidence: 'medium',
      source_url: STATUTE_URL,
    });
    expect(out.meta['pay_max_period']).toEqual(out.meta['pay_max_cents']);
    expect(out.meta['pay_amount_cents']).toBeUndefined();
    expect(out.counts['pay_max_known']).toBe(1);
  });

  it('a monthly maximum is twelve months a year; a per-meeting one has no yearly cap', () => {
    const max = (period: 'month' | 'meeting') =>
      statuteRow({
        pay_max: {
          amount_cents: 10_000,
          period,
          annual_cap_cents: null,
          source_url: STATUTE_URL,
          quote: 'Fixture text: not more than 100 dollars.',
          citation: 'Fixture Code 2-7',
        },
        grounded: { pay_max: GROUNDED },
      });
    expect(run({ register: [], statute: [max('month')] }).columns.pay_max_annual_cents).toBe(
      120_000,
    );
    expect(
      run({ register: [], statute: [max('meeting')] }).columns.pay_max_annual_cents,
    ).toBeNull();
  });

  it('pay above its maximum', () => {
    const out = run({
      register: [
        registerRow({ pay: { kind: 'per_meeting', amount_cents: 15_000, period: 'meeting' } }),
      ],
      statute: [
        statuteRow({
          pay_max: {
            amount_cents: 10_000,
            period: 'meeting',
            annual_cap_cents: null,
            source_url: STATUTE_URL,
            quote: 'Fixture text: not more than 100 dollars for each meeting.',
            citation: 'Fixture Code 2-8',
          },
          grounded: { pay_max: GROUNDED },
        }),
      ],
    });
    expect(out.columns).toMatchObject({
      pay_kind: null,
      pay_amount_cents: null,
      pay_period: null,
      pay_annual_cents: null,
      pay_max_cents: 10_000,
    });
    expect(out.meta['pay_amount_cents']).toBeUndefined();
    expect(out.conflicts).toEqual([
      {
        table: 'offices',
        row_key: OFFICE.source_key,
        field: 'pay_max_cents',
        chosen: { value: '10000', source_url: STATUTE_URL, checked_at: CHECKED },
        others: [
          {
            value: '15000',
            source_url: REGISTER_URL,
            quote: 'Council Member, 2025: rate $600 per month',
            checked_at: CHECKED,
          },
        ],
      },
    ]);
    expect(out.counts).toMatchObject({ pay_above_max: 1, pay_from_register: 0 });
  });

  it('a pay within its maximum, or of another period, stays', () => {
    const daily = statuteRow({
      pay_max: {
        amount_cents: 1,
        period: 'day',
        annual_cap_cents: null,
        source_url: STATUTE_URL,
        quote: 'Fixture text: one cent a day.',
        citation: 'Fixture Code 2-9',
      },
      grounded: { pay_max: GROUNDED },
    });
    expect(run({ register: [registerRow()], statute: [daily] }).columns.pay_amount_cents).toBe(
      60_000,
    );
  });

  it('benefits need both parts', () => {
    const cite = (value: boolean, text: string) => ({
      value,
      source_url: STATUTE_URL,
      quote: text,
      citation: 'Fixture Code 2-4',
    });
    const retirementOnly = run({
      register: [],
      statute: [
        statuteRow({
          benefits: {
            health: null,
            retirement: cite(true, 'Fixture text: a member of the system.'),
          },
          grounded: { 'benefits.retirement': GROUNDED },
        }),
      ],
    });
    expect(retirementOnly.columns.benefits).toBeNull();
    expect(retirementOnly.meta['benefits']).toBeUndefined();
    expect(retirementOnly.counts['benefits_partial']).toBe(1);
    const both = run({
      register: [],
      statute: [
        statuteRow({
          benefits: {
            health: cite(false, 'Fixture text: no health coverage.'),
            retirement: cite(true, 'Fixture text: a member of the system.'),
          },
          grounded: { 'benefits.health': GROUNDED, 'benefits.retirement': GROUNDED },
        }),
      ],
    });
    expect(both.columns.benefits).toEqual(['retirement']);
    expect(both.meta['benefits']).toMatchObject({ confidence: 'medium', source_url: STATUTE_URL });
    expect(both.counts['benefits_known']).toBe(1);
  });

  it('a register that knows both benefits sets them', () => {
    const out = run({
      register: [registerRow({ benefits: { health: true, retirement: true } })],
      statute: [],
    });
    expect(out.columns.benefits).toEqual(['health', 'retirement']);
    expect(out.meta['benefits']?.source_url).toBe(REGISTER_URL);
  });

  it('full-time and hours come from the statute, and hours never from full-time', () => {
    const fullTime = run({
      register: [],
      statute: [
        statuteRow({
          full_time: {
            value: true,
            source_url: STATUTE_URL,
            quote: 'Fixture text: a full-time office.',
            citation: 'Fixture Code 2-1',
          },
          grounded: { full_time: GROUNDED },
        }),
      ],
    });
    expect(fullTime.columns).toMatchObject({ full_time: true, hours_per_week: null });
    expect(fullTime.counts['full_time_known']).toBe(1);
    const hours = run({
      register: [],
      statute: [
        statuteRow({
          hours_per_week: {
            value: 40,
            source_url: STATUTE_URL,
            quote: 'Fixture text: at least 40 hours a week.',
            citation: 'Fixture Code 2-5',
          },
          grounded: { hours_per_week: GROUNDED },
        }),
      ],
    });
    expect(hours.columns.hours_per_week).toBe(40);
    expect(hours.meta['hours_per_week']?.confidence).toBe('medium');
  });

  it('an ungrounded statute pay reads Low with its URL', () => {
    const out = run({ register: [], statute: [statutePay(720_000, 'year', UNGROUNDED)] });
    expect(out.columns.pay_amount_cents).toBe(720_000);
    expect(out.meta['pay_amount_cents']).toMatchObject({
      confidence: 'low',
      source_url: STATUTE_URL,
      quote: null,
    });
  });

  it('title fragments', () => {
    const clerkRow = registerRow({
      office_type_id: 'city-officer',
      title_contains: 'clerk',
      position: 'City Clerk',
    });
    const office = (title: string) => ({ office_type_id: 'city-officer', title });
    expect(
      run({ register: [clerkRow], statute: [] }, { office: office('Fixture City Clerk') }).columns
        .pay_amount_cents,
    ).toBe(60_000);
    expect(
      run({ register: [clerkRow], statute: [] }, { office: office('Fixture City Treasurer') })
        .columns.pay_amount_cents,
    ).toBeNull();
  });

  it('only each register’s newest year joins', () => {
    const out = run({
      register: [
        registerRow({ year: 2024, pay: { kind: 'salary', amount_cents: 1, period: 'year' } }),
        registerRow(),
      ],
      statute: [],
    });
    expect(out.columns.pay_amount_cents).toBe(60_000);
    expect(out.conflicts).toEqual([]);
    // Every year is kept apart, as the register states it.
    expect(out.years.map((year) => [year.year, year.period, year.amount_cents])).toEqual([
      [2024, 'year', 1],
      [2025, 'month', 60_000],
    ]);
  });

  it('placeholders take nothing', () => {
    const out = run(
      { register: [registerRow()], statute: [statutePay(720_000, 'year')] },
      { office: { placeholder: true } },
    );
    expect(Object.values(out.columns).every((value) => value === null)).toBe(true);
    expect(out.meta).toEqual({});
    expect(out.conflicts).toEqual([]);
    expect(out.years).toEqual([]);
  });

  it('the template entry alone keeps the proof stage 4 has always written', () => {
    const template: Evidence = {
      kind: 'template_default',
      value: { kind: 'salary', amount_cents: 8_000_000, period: 'year' },
      source_url: TEMPLATE_URL,
      quote: 'Fixture text: the sheriff receives an annual salary of 80,000 dollars.',
      rule_citation: 'ZZ Fixture Code 7',
      checked_at: CHECKED,
    };
    const out = run(NO_PAY_INPUTS, { template: [template] });
    // An ungrounded cited value keeps its quote at Low, as citedMeta writes it.
    expect(out.meta['pay_amount_cents']).toEqual({
      source_url: TEMPLATE_URL,
      quote: template.quote,
      confidence: 'low',
      checked_at: CHECKED,
      rule_citation: 'ZZ Fixture Code 7',
    });
    expect(out.columns.pay_annual_cents).toBe(8_000_000);
  });
});

describe('registerPayYears', () => {
  const LATER = '2026-12-03T00:00:00.000Z';

  it('gives one year per year and period, as stated, from the registers of the office', () => {
    const years = registerPayYears(
      [
        registerRow({ year: 2019, quote: 'Council Member, 2019: rate $500 per month' }),
        registerRow({
          year: 2018,
          pay: { kind: 'salary', amount_cents: 6_000_000, period: 'year' },
        }),
        registerRow({ year: 2020, pay: null }),
        registerRow({ year: 2021, office_type_id: 'mayor' }),
        registerRow({ year: 2022, jurisdiction_key: 'census:990003' }),
        registerRow({ year: 2023, title_contains: 'clerk' }),
      ],
      OFFICE,
    );
    expect(years).toEqual([
      {
        year: 2018,
        period: 'year',
        amount_cents: 6_000_000,
        basis: 'register',
        source_url: REGISTER_URL,
        quote: 'Council Member, 2025: rate $600 per month',
        checked_at: CHECKED,
      },
      {
        year: 2019,
        period: 'month',
        amount_cents: 60_000,
        basis: 'register',
        source_url: REGISTER_URL,
        quote: 'Council Member, 2019: rate $500 per month',
        checked_at: CHECKED,
      },
    ]);
  });

  it('takes the register checked last for a year two registers state, then the register id', () => {
    const a = registerRow({ register: 'zz-a', year: 2019, checked_at: CHECKED });
    const b = registerRow({
      register: 'zz-b',
      year: 2019,
      checked_at: LATER,
      pay: { kind: 'salary', amount_cents: 61_000, period: 'month' },
    });
    expect(registerPayYears([a, b], OFFICE).map((year) => year.amount_cents)).toEqual([61_000]);
    expect(registerPayYears([b, a], OFFICE).map((year) => year.amount_cents)).toEqual([61_000]);
    const c = { ...b, register: 'zz-c', checked_at: CHECKED };
    expect(registerPayYears([c, a], OFFICE).map((year) => year.amount_cents)).toEqual([60_000]);
    expect(registerPayYears([a, c], OFFICE).map((year) => year.amount_cents)).toEqual([60_000]);
  });

  it('keys each row by office, year and period', () => {
    const rows = officePayYearRows(
      'zz-fixture-city-council',
      registerPayYears([registerRow({ year: 2018 })], OFFICE),
    );
    expect(rows).toEqual([
      {
        source_key: 'zz-fixture-city-council|2018|month',
        office_key: 'zz-fixture-city-council',
        year: 2018,
        period: 'month',
        amount_cents: 60_000,
        basis: 'register',
        source_url: REGISTER_URL,
        quote: 'Council Member, 2025: rate $600 per month',
        checked_at: CHECKED,
      },
    ]);
  });
});

describe('statuteApplies', () => {
  it('matches the unit kind, the special district function, the name and the population', () => {
    const fire: DraftOfficeForPay = {
      ...OFFICE,
      jurisdiction_kind: 'special_district',
      special_district_function: '24 - Fire protection',
      unit_name: 'Fixture Fire District',
      population: null,
    };
    const applies = (extra: Partial<StatutePayRow['applies_to']>, office = fire) =>
      statuteApplies({ ...NARROW, jurisdiction_kind: 'special_district', ...extra }, office);
    expect(applies({ special_district_functions: ['fire protection'] })).toBe(true);
    expect(applies({ special_district_functions: ['library'] })).toBe(false);
    expect(applies({ name_pattern: '^Fixture .* District$' })).toBe(true);
    expect(applies({ name_pattern: '^Other' })).toBe(false);
    expect(applies({ population_min: 1 })).toBe(false);
    expect(applies({ jurisdiction_kind: 'county' })).toBe(false);
    expect(statuteApplies({ ...NARROW, population_max: 2500 }, OFFICE)).toBe(true);
    expect(statuteApplies({ ...NARROW, population_max: 1999 }, OFFICE)).toBe(false);
  });
});

describe('Census employment part-time mark (rules A, B, C and exclusions)', () => {
  const CENSUS_URL =
    'https://www2.census.gov/programs-surveys/apes/datasets/2022/2022%20COG-E%20Individual%20Unit%20Files.zip';

  function unitStaff(
    pid6: string,
    opts: {
      total?: { fullTime: number; partTime: number } | null;
      govAdmin?: { fullTime: number; partTime: number } | null;
    },
  ): ReadonlyMap<string, MergedUnitStaff> {
    const entry = (c: { fullTime: number; partTime: number }) => ({
      fullTime: c.fullTime,
      partTime: c.partTime,
      total: c.fullTime + c.partTime,
      year: 2022,
      dataset: 'gov-employment',
      sourceUrl: CENSUS_URL,
      checkedAt: CHECKED,
    });
    const total = opts.total === null || opts.total === undefined ? null : entry(opts.total);
    const govAdmin =
      opts.govAdmin === null || opts.govAdmin === undefined ? null : entry(opts.govAdmin);
    return new Map([
      [
        pid6,
        {
          stateCode: '24',
          type: 2,
          pid6,
          total,
          totalHistory: total === null ? [] : [total],
          govAdmin,
          govAdminHistory: govAdmin === null ? [] : [govAdmin],
          services: new Map(),
          serviceHistory: new Map(),
        },
      ],
    ]);
  }

  it('marks multi-seat boards part-time under Rule A, Rule B (line 029 zero FT), and Rule C (line 029 FT < seats)', () => {
    // Rule A: whole unit reports 0 full-time and >= 1 part-time
    const ruleA = run(
      {
        register: [],
        statute: [],
        employment: unitStaff('990002', { total: { fullTime: 0, partTime: 8 }, govAdmin: null }),
      },
      {
        office: {
          office_type_id: 'township-board',
          title: 'Fixture Township Board of Supervisors',
          seats: 3,
          body_size: 3,
        },
      },
    );
    expect(ruleA.columns.full_time).toBe(false);
    expect(ruleA.counts['full_time_known']).toBe(1);
    expect(ruleA.meta['full_time']?.source_url).toBe(CENSUS_URL);
    expect(ruleA.meta['full_time']?.quote).toContain('function 000: 0 full-time, 8 part-time');

    // Rule B: unit has full-time employees overall, but line 029 reports 0 full-time on a multi-seat council
    const ruleB = run(
      {
        register: [],
        statute: [],
        employment: unitStaff('990002', {
          total: { fullTime: 25, partTime: 10 },
          govAdmin: { fullTime: 0, partTime: 5 },
        }),
      },
      {
        office: {
          office_type_id: 'city-council',
          title: 'Fixture City Council',
          seats: 4,
          body_size: 4,
        },
      },
    );
    expect(ruleB.columns.full_time).toBe(false);
    expect(ruleB.meta['full_time']?.quote).toContain('function 029: 0 full-time, 5 part-time');

    // Rule B also applies to an unsized multi-seat board whose seat_count_known is false
    const unsizedBoard = employmentPartTimeMark(
      {
        ...OFFICE,
        office_type_id: 'city-council',
        title: 'Fixture City Governing Body',
        seats: 1,
        body_size: null,
        seat_count_known: false,
      },
      unitStaff('990002', {
        total: { fullTime: 10, partTime: 4 },
        govAdmin: { fullTime: 0, partTime: 5 },
      }),
    );
    expect(unsizedBoard?.rule).toBe('line_029_zero_full_time');

    // Rule C: line 029 reports fewer full-time workers than the board's known seats (>= 3)
    const ruleC = run(
      {
        register: [],
        statute: [],
        employment: unitStaff('990002', {
          total: { fullTime: 40, partTime: 15 },
          govAdmin: { fullTime: 2, partTime: 1 },
        }),
      },
      {
        office: {
          office_type_id: 'county-commission',
          title: 'Fixture County Board of Commissioners',
          seats: 5,
          body_size: 5,
        },
      },
    );
    expect(ruleC.columns.full_time).toBe(false);
    expect(ruleC.meta['full_time']?.quote).toContain('function 029: 2 full-time, 1 part-time');

    // When line 029 full-time >= board seats, Rule C does NOT mark part-time
    const notPartTime = run(
      {
        register: [],
        statute: [],
        employment: unitStaff('990002', {
          total: { fullTime: 40, partTime: 15 },
          govAdmin: { fullTime: 5, partTime: 1 },
        }),
      },
      {
        office: {
          office_type_id: 'county-commission',
          title: 'Fixture County Board of Commissioners',
          seats: 5,
          body_size: 5,
        },
      },
    );
    expect(notPartTime.columns.full_time).toBeNull();
  });

  it('never overrides an explicit statutory full_time value', () => {
    const res = run(
      {
        register: [],
        statute: [
          statuteRow({
            full_time: {
              value: true,
              source_url: STATUTE_URL,
              quote: 'Fixture statute: council members serve full time.',
              citation: 'Fixture Code 4-2',
            },
            grounded: { full_time: GROUNDED },
          }),
        ],
        employment: unitStaff('990002', {
          total: { fullTime: 0, partTime: 6 },
          govAdmin: { fullTime: 0, partTime: 5 },
        }),
      },
      { office: { office_type_id: 'city-council', seats: 5, body_size: 5 } },
    );
    expect(res.columns.full_time).toBe(true);
    expect(res.meta['full_time']?.source_url).toBe(STATUTE_URL);
  });

  it('strictly excludes mayors, one-seat supervisors, constables, tax collectors, justices, sheriffs, prosecutors, and judges from line 029', () => {
    const line029Only = unitStaff('990002', {
      total: { fullTime: 12, partTime: 8 },
      govAdmin: { fullTime: 0, partTime: 5 },
    });
    const zeroTotalAnd029 = unitStaff('990002', {
      total: { fullTime: 0, partTime: 8 },
      govAdmin: { fullTime: 0, partTime: 5 },
    });

    // Mayor and one-seat supervisor MUST NEVER be marked by line 029
    const line029Excluded: Partial<DraftOfficeForPay>[] = [
      { office_type_id: 'mayor', title: 'Fixture City Mayor', seats: 1, body_size: 1 },
      {
        office_type_id: 'township-board',
        title: 'Fixture Township Supervisor',
        seats: 1,
        body_size: 1,
      },
      {
        office_type_id: 'township-board',
        title: 'Fixture Town First Selectman',
        seats: 1,
        body_size: 1,
      },
    ];
    for (const office of line029Excluded) {
      const res = run({ register: [], statute: [], employment: line029Only }, { office });
      expect(res.columns.full_time, office.title).toBeNull();
    }

    // Constables, tax collectors, justices of the peace, sheriffs, prosecutors/DAs, and judges
    // MUST NEVER be marked part-time even when whole-unit total is 0 full-time!
    const universallyExcluded: Partial<DraftOfficeForPay>[] = [
      {
        office_type_id: 'township-officer',
        title: 'Fixture Township Constable',
        seats: 1,
        body_size: 1,
      },
      {
        office_type_id: 'city-officer',
        title: 'Fixture City Tax Collector',
        seats: 1,
        body_size: 1,
      },
      {
        office_type_id: 'county-treasurer',
        title: 'Fixture County Tax Collector',
        seats: 1,
        body_size: 1,
      },
      {
        office_type_id: 'justice-of-the-peace',
        title: 'Fixture Precinct Justice of the Peace',
        seats: 1,
        body_size: 1,
      },
      { office_type_id: 'township-officer', title: 'Fixture Town Justice', seats: 1, body_size: 1 },
      { office_type_id: 'sheriff', title: 'Fixture County Sheriff', seats: 1, body_size: 1 },
      {
        office_type_id: 'district-attorney',
        title: 'Fixture County District Attorney',
        seats: 1,
        body_size: 1,
      },
      {
        office_type_id: 'city-officer',
        title: 'Fixture Municipal Prosecutor',
        seats: 1,
        body_size: 1,
      },
      {
        office_type_id: 'trial-judge',
        title: 'Fixture County Circuit Judge',
        seats: 1,
        body_size: 1,
      },
      {
        office_type_id: 'state-appellate-judge',
        title: 'Fixture Appellate Judge',
        seats: 1,
        body_size: 1,
      },
      {
        office_type_id: 'county-row-other',
        title: 'Fixture County Constable',
        seats: 1,
        body_size: 1,
      },
      {
        office_type_id: 'township-board',
        title: 'Fixture Town First Selectman',
        seats: 1,
        body_size: 1,
      },
    ];
    for (const office of universallyExcluded) {
      const label = office.title ?? office.office_type_id ?? 'office';
      const resA = run({ register: [], statute: [], employment: zeroTotalAnd029 }, { office });
      expect(resA.columns.full_time, `Rule A/B/C ${label}`).toBeNull();
      const resB = run({ register: [], statute: [], employment: line029Only }, { office });
      expect(resB.columns.full_time, `Line 029 ${label}`).toBeNull();
    }
  });
});

/**
 * The pilots' offices as stage 4 wrote them before the pay join existed: the SHA-256 of the
 * canonical JSON of each pilot's offices, captured from the code of the previous commit with the
 * same inputs, today and now. Texas's was captured again from its family folder once its office
 * families were added and its party primaries came to elect outright, and again once its counties
 * template named its criminal district attorneys, county attorneys and county surveyors. North
 * Carolina's was captured again after its district attorneys gained G.S. 163-1(a) term starts and
 * updated G.S. 7A-61 quotes. Virginia's, North Carolina's and Texas's were captured again when a
 * party seat came to say how it is filled by its own law, or not at all: nothing else differs.
 * Louisiana's was captured again after La. R.S. 33:381 municipal cycle inheritance added elected
 * chiefs of police and excluded appointive R.S. 33:381(C) units.
 */
const PILOT_DIGESTS: Readonly<Record<string, readonly [StateRules, number, string]>> = {
  la: [laRules, 131, '9f79640c439b6a0c61ef45b3a28da5392d6b3418c00ce732ef08b2e97e469fb0'],
  va: [vaRules, 44, 'a310ac55b0787f4b0ce9e325f3871b8880c3b112ec2831f2c8e04904d8157d35'],
  nc: [ncRules, 113, '1e9d117a1978600f63c9a2ce71a7ac5ee293c1a42a2986c24d23d88f4d0ab4dd'],
  tx: [txRules, 337, '355095b796432583a1da4eb0c0d6b142001efdd11b28a9b6f01023f015b3049e'],
  wa: [waRules, 140, '60c9b0fb79f5517a4b10d2e395b217a8e80f4b0fd6b7b6d824cc31cddbb25604'],
};

describe('the pilots', () => {
  it('pilots unchanged with no inputs', async () => {
    for (const [state, [rules, offices, digest]] of Object.entries(PILOT_DIGESTS)) {
      const units = await loadPilotUnits(
        join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', state),
      );
      const out = await runPilotExpansion({
        templatePath: join(
          repoRoot(),
          'data',
          'templates',
          state === 'tx' ? 'tx' : `${state}.yaml`,
        ),
        rules,
        units,
        today: '2026-11-16',
        now: new Date('2026-11-16T12:00:00.000Z'),
      });
      expect(out.expand.offices, state).toHaveLength(offices);
      const sha = createHash('sha256').update(canonicalJson(out.expand.offices)).digest('hex');
      expect(sha, state).toBe(digest);
      expect(out.expand.conflicts, state).toEqual([]);
    }
  }, 120_000);
});
