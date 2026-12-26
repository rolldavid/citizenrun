import { describe, it, expect } from 'vitest';
import { groundStatutes } from '../stages/s03-pay.ts';
import { currentStatuteRows, officePay, type DraftOfficeForPay } from '../stages/expand/pay.ts';
import { fakeFetcher, fixtureContext } from '../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import { StatutePayEntrySchema } from './data-files.ts';
import { citedParts, StatutePayRowSchema, type StatutePayRow } from './schema.ts';

const url = 'https://billstatus.ls.state.ms.us/documents/2025/html/SB/2600-2699/SB2657SG.htm';
const now = new Date('2026-12-21T12:00:00Z');
const citation = 'Test service rule';
const rate = { kind: 'entitlement', period: 'day', citation };
const schedule = {
  source_url: url,
  effective_from: '2025-07-01',
  review_through: '2027-12-31',
  base: {
    ...rate,
    amount_cents: 11000,
    condition: 'Qualifying service',
    quote: 'One Hundred Ten Dollars ($110.00)',
  },
  alternate: {
    ...rate,
    amount_cents: 16500,
    condition: 'Election day',
    quote: 'One Hundred Sixty-five Dollars ($165.00)',
  },
  supplement: {
    ...rate,
    kind: 'up_to',
    amount_cents: 3500,
    period: 'election',
    condition: 'By board authorization',
    quote: 'not to exceed Thirty-five Dollars ($35.00) per election',
  },
  effective: { quote: 'July 1, 2025', citation },
  eligibility: { quote: 'shall not receive any compensation', citation },
  limits: { quote: 'only one (1) per diem payment', citation },
  claim: { quote: 'sign personally a certification', citation },
  expenses: { quote: 'mileage reimbursement', citation },
};
const entry = StatutePayEntrySchema.parse({
  key: 'ms-county-election-commissioners',
  office_types: ['county-clerk'],
  applies_to: {
    jurisdiction_kind: 'county',
    template_key_pattern: '^election-commissioner-district-[1-5]$',
    special_district_functions: null,
    name_pattern: null,
    population_min: null,
    population_max: null,
  },
  pay: null,
  pay_max: null,
  service_schedule: schedule,
  benefits: null,
  full_time: null,
  hours_per_week: null,
  note: null,
});
const text = citedParts(entry)
  .map(([, node]) => node.quote)
  .join('\n');
const districtTemplate = (district: number) => 'election-commissioner-district-' + String(district);
const office: DraftOfficeForPay = {
  state: 'MS',
  jurisdiction_kind: 'county',
  office_type_id: 'county-clerk',
  title: 'Fixture County Election Commissioner, District 1',
  template_key: districtTemplate(1),
  unit_name: 'Fixture County',
  source_key: 'fixture',
  jurisdiction_key: 'census:999999',
  special_district_function: null,
  population: null,
  placeholder: false,
};
async function checked(body = text) {
  const bucket = createMemoryBucket();
  const fetcher = fakeFetcher(bucket, { [url]: { body, contentType: 'text/plain' } });
  const g = await groundStatutes(fixtureContext({ bucket, fetcher, now }), 'MS', [entry], {
    rows: [],
    pages: [],
  });
  const row = g.rows[0];
  if (!row) throw Error('expected statutory fixture');
  expect(fetcher.requests).toHaveLength(1);
  return row;
}
function join(rows: readonly StatutePayRow[], extra: Partial<DraftOfficeForPay> = {}, at = now) {
  return officePay({
    office: { ...office, ...extra },
    now: at,
    template: [],
    county: null,
    inputs: { register: [], statute: rows },
  });
}
describe('conditional service rates', () => {
  it('reads a legacy row and keeps service schedules distinct from every flat field', async () => {
    const { service_schedule: removed, ...legacy } = entry;
    expect(removed).toBeDefined();
    expect(StatutePayRowSchema.parse({ ...legacy, state: 'MS', grounded: {} })).toEqual({
      ...legacy,
      state: 'MS',
      grounded: {},
    });
    for (const change of [
      {
        pay: {
          kind: 'salary',
          period: 'year',
          amount_cents: 11000,
          source_url: url,
          citation,
          quote: 'salary',
        },
      },
      {
        pay_max: {
          amount_cents: 16500,
          annual_cap_cents: null,
          period: 'day',
          source_url: url,
          citation,
          quote: 'cap',
        },
      },
      {
        service_schedule: {
          ...schedule,
          supplement: { ...schedule.supplement, kind: 'entitlement' },
        },
      },
    ])
      expect(StatutePayEntrySchema.safeParse({ ...entry, ...change }).success).toBe(false);
    const out = join([await checked()]);
    expect(out.serviceSchedule?.schedule).toEqual(schedule);
    expect(Object.keys(out.serviceSchedule?.proof ?? {})).toHaveLength(8);
    expect(out.counts).toMatchObject({
      service_schedule_verified: 1,
      pay_from_statute_file: 0,
      pay_max_known: 0,
    });
    expect(out.columns).toMatchObject({
      pay_kind: null,
      pay_amount_cents: null,
      pay_period: null,
      pay_annual_cents: null,
      pay_max_cents: null,
      pay_max_period: null,
      pay_max_annual_cents: null,
    });
    expect(out.meta).toEqual({});
    expect(out.years).toEqual([]);
  });
  it('honors the declared legacy encoding without dropping punctuation', async () => {
    const bucket = createMemoryBucket();
    const body = Buffer.from(
      '<meta charset="windows-1252"><body>' + text.replaceAll(' ', '\xa0') + '</body>',
      'latin1',
    );
    const fetcher = fakeFetcher(bucket, { [url]: { body, contentType: 'text/html' } });
    const out = await groundStatutes(fixtureContext({ bucket, fetcher, now }), 'MS', [entry], {
      rows: [],
      pages: [],
    });
    expect(join(out.rows).serviceSchedule?.schedule).toEqual(schedule);
  });
  it('requires all independent parts, preserved punctuation and one fresh check', async () => {
    const row = await checked();
    for (const [part] of citedParts(row)) {
      const grounded = Object.fromEntries(
        Object.entries(row.grounded).filter(([name]) => name !== part),
      );
      expect(join([{ ...row, grounded }]).serviceSchedule).toBeUndefined();
    }
    const mismatch = await checked(text.replace('$110.00', '$11000'));
    expect(mismatch.grounded.base?.grounded).toBe(false);
    expect(join([mismatch]).serviceSchedule).toBeUndefined();
    expect(
      join([
        {
          ...row,
          grounded: {
            ...row.grounded,
            base: { grounded: true, reason: 'carried', checked_at: now.toISOString() },
          },
        },
      ]).serviceSchedule,
    ).toBeUndefined();
    for (const at of ['2026-12-21T11:00Z', '2026-12-24T16:00Z', '2028-01-01T00:00Z'])
      expect(join([row], {}, new Date(at)).serviceSchedule).toBeUndefined();
    const fresh2027 = new Date('2027-01-01T00:00:00Z');
    const row2027: StatutePayRow = {
      ...row,
      grounded: Object.fromEntries(
        Object.entries(row.grounded).map(([part, proof]) => [
          part,
          { ...proof, checked_at: '2026-12-31T13:00:00.000Z' },
        ]),
      ),
    };
    expect(join([row2027], {}, fresh2027).serviceSchedule?.schedule).toEqual(schedule);
    expect(join([row2027], {}, new Date('2028-01-01T00:00:00Z')).serviceSchedule).toBeUndefined();
  });
  it('does not attach to other roles, ambiguous entries, or a withdrawn or altered source', async () => {
    const row = await checked();
    expect(join([row, row]).serviceSchedule).toBeUndefined();
    for (const changes of [
      { state: 'AL' },
      { template_key: districtTemplate(2) },
      { unit_name: 'Another County' },
      { title: 'Fixture County Clerk' },
      { jurisdiction_kind: 'city' },
      { placeholder: true },
      { office_type_id: 'county-row-other' },
    ])
      expect(join([row], changes).serviceSchedule).toBeUndefined();
    expect(currentStatuteRows([row], null, 'MS').rows).toHaveLength(0);
    const changed = StatutePayEntrySchema.parse({
      ...entry,
      service_schedule: { ...schedule, base: { ...schedule.base, amount_cents: 3500 } },
    });
    expect(join([{ ...row, ...changed }]).serviceSchedule).toBeUndefined();
    expect(
      currentStatuteRows([row], { schema_version: 1, state: 'MS', entries: [changed] }, 'MS')
        .unmarkedParts,
    ).toBe(8);
  });

  it('verifies Pennsylvania second-class township auditor and Ohio township service schedules', async () => {
    const { loadStatutePayFile } = await import('./data-files.ts');
    const paFile = await loadStatutePayFile('PA');
    const paEntry = paFile?.entries.find((e) => e.key === 'pa-second-class-township-auditors');
    expect(paEntry).toBeDefined();
    if (!paEntry) return;
    expect(paEntry.service_schedule?.base.amount_cents).toBe(1000);
    expect(paEntry.service_schedule?.base.period).toBe('hour');
    const paAt = new Date('2027-01-15T12:00:00Z');
    const paGrounded: StatutePayRow = StatutePayRowSchema.parse({
      ...paEntry,
      state: 'PA',
      grounded: Object.fromEntries(
        citedParts(paEntry).map(([part]) => [
          part,
          { grounded: true, reason: 'grounded', checked_at: paAt.toISOString() },
        ]),
      ),
    });
    const paOut = officePay({
      office: {
        ...office,
        state: 'PA',
        jurisdiction_kind: 'township',
        office_type_id: 'township-officer',
        template_key: 'township-auditors',
        title: 'Fixture township Auditor',
        unit_name: 'Fixture township',
      },
      now: paAt,
      template: [],
      county: null,
      inputs: { register: [], statute: [paGrounded] },
    });
    expect(paOut.serviceSchedule?.schedule.base.amount_cents).toBe(1000);
    expect(paOut.serviceSchedule?.schedule.alternate.amount_cents).toBe(1800);

    const ohFile = await loadStatutePayFile('OH');
    const ohFiscal = ohFile?.entries.find((e) => e.key === 'oh-township-fiscal-officer');
    const ohTrustees = ohFile?.entries.find((e) => e.key === 'oh-township-trustees');
    expect(ohFiscal).toBeDefined();
    expect(ohTrustees).toBeDefined();
    if (!ohFiscal || !ohTrustees) return;
    expect(ohFiscal.service_schedule?.base.amount_cents).toBe(1_276_300);
    expect(ohTrustees.service_schedule?.base.amount_cents).toBe(4_724);
    for (const [e, tpl, type] of [
      [ohFiscal, 'township-fiscal-officer', 'township-officer'],
      [ohTrustees, 'township-trustee', 'township-board'],
    ] as const) {
      const row = StatutePayRowSchema.parse({
        ...e,
        state: 'OH',
        grounded: Object.fromEntries(
          citedParts(e).map(([part]) => [
            part,
            { grounded: true, reason: 'grounded', checked_at: paAt.toISOString() },
          ]),
        ),
      });
      const res = officePay({
        office: {
          ...office,
          state: 'OH',
          jurisdiction_kind: 'township',
          office_type_id: type,
          template_key: tpl,
          title: 'Fixture township Officer',
          unit_name: 'Fixture township',
        },
        now: paAt,
        template: [],
        county: null,
        inputs: { register: [], statute: [row] },
      });
      expect(res.serviceSchedule?.schedule).toEqual(e.service_schedule);
    }
  });
});
