import { describe, expect, it } from 'vitest';
import { currentStatuteRows, officePay } from '../stages/expand/pay.ts';
import type { DraftOfficeForPay, PayInputs } from '../stages/expand/pay.ts';
import { cachedPayInForce } from './appropriations.ts';
import { loadStatutePayFile } from './data-files.ts';
import { StatutePayRowSchema } from './schema.ts';
import type { StatuteMark, StatutePayRow } from './schema.ts';
import { WA_ADJUSTMENT } from './washington-service.ts';

const file = await loadStatutePayFile('WA');
if (!file) throw new Error('Missing WA statute file');
const mark: StatuteMark = {
  grounded: true,
  checked_at: '2026-12-20T00:00:00.000Z',
  reason: 'grounded',
};
const earlier = { ...mark, checked_at: '2026-12-16T01:00:00.000Z' };
const schedules = file.entries
  .filter((e) => e.service_basis)
  .map((entry) =>
    StatutePayRowSchema.parse({
      ...entry,
      state: 'WA',
      grounded: { pay: mark, service_basis: earlier },
    }),
  );

const fire: DraftOfficeForPay = {
  source_key: 'fixture',
  jurisdiction_key: 'census:999999',
  jurisdiction_kind: 'special_district',
  special_district_function: '24 - LOCAL FIRE PROTECTION',
  template_key: 'fire-commissioner',
  office_type_id: 'fire-district-board',
  unit_name: 'Fixture Fire Protection District',
  title: 'Fixture Fire Protection District Commissioner',
  population: null,
  placeholder: false,
};
const water: DraftOfficeForPay = {
  ...fire,
  template_key: 'water-sewer-commissioner',
  office_type_id: 'water-district-board',
  special_district_function: '91 - WATER SUPPLY UTILITY',
  unit_name: 'Fixture Water District',
  title: 'Fixture Water District Commissioner',
};
function check(
  office: DraftOfficeForPay,
  statute: readonly StatutePayRow[] = schedules,
  day = '2026-12-20',
  register: PayInputs['register'] = [],
) {
  return officePay({
    office,
    template: [],
    county: null,
    inputs: { register, statute },
    now: new Date(day),
  });
}
describe('Washington official service days', () => {
  it.each([fire, water])(
    'requires a separate office entitlement and pays no annual equivalent for $template_key',
    (office) => {
      const result = check(office);
      expect(result.columns).toMatchObject({
        pay_kind: 'stipend',
        pay_period: 'day',
        pay_amount_cents: 16_100,
        pay_annual_cents: null,
        pay_max_cents: null,
      });
      const meta = result.meta['pay_amount_cents'];
      expect(meta).toMatchObject({
        source_url: WA_ADJUSTMENT,
        checked_at: earlier.checked_at,
        confidence: 'medium',
        rule_citation: expect.stringContaining('waiver'),
      });
      expect(result.meta['pay_annual_cents']).toBeUndefined();
      expect(result.counts['pay_two_sources']).toBe(0);
      expect(check(office, schedules, '2023-12-31').columns.pay_amount_cents).toBeNull();
      expect(check(office, schedules, '2024-01-01').columns.pay_amount_cents).toBe(16_100);
      expect(check(office, schedules, '2028-12-31').columns.pay_amount_cents).toBe(16_100);
      expect(check(office, schedules, '2029-01-01').columns.pay_amount_cents).toBeNull();
      expect(cachedPayInForce(meta, '2029-01-01', null, office.office_type_id)).toBe(false);
      const current = schedules.find((r) => r.office_types.includes(office.office_type_id));
      if (!current?.service_basis || !current.pay) throw new Error('Missing schedule');
      const stale = {
        ...current,
        service_basis: { ...current.service_basis, quote: 'Old statute text' },
      };
      for (const row of [
        { ...current, grounded: { pay: mark } },
        { ...current, grounded: { service_basis: mark } },
        { ...current, state: 'OR' },
        { ...current, pay: { ...current.pay, amount_cents: 15_000 } },
        {
          ...current,
          pay: { ...current.pay, quote: current.pay.quote.replace('shall be', 'may be') },
        },
        {
          ...current,
          service_basis: {
            ...current.service_basis,
            quote: current.service_basis.quote.replace('shall', 'may'),
          },
        },
      ])
        expect(check(office, [row]).columns.pay_amount_cents).toBeNull();
      const refreshed = currentStatuteRows([stale], file, 'WA');
      expect(check(office, refreshed.rows).columns.pay_amount_cents).toBeNull();
      expect(check(office, refreshed.rows).columns.pay_max_cents).toBe(16_100);
      expect(StatutePayRowSchema.safeParse({ ...current, service_basis: undefined }).success).toBe(
        false,
      );
    },
  );
  it('requires all the district identifiers and the exact ordinary office', () => {
    for (const office of [
      { ...fire, placeholder: true },
      { ...fire, title: 'Fixture Fire Protection District Ex Officio Commissioner' },
      { ...fire, special_district_function: null },
      { ...fire, template_key: 'fire-commissioner-deputy' },
      {
        ...fire,
        unit_name: 'Fixture Regional Fire Authority',
        title: 'Fixture Regional Fire Authority Commissioner',
      },
      { ...water, office_type_id: 'irrigation-board' },
      { ...water, special_district_function: '24 - LOCAL FIRE PROTECTION' },
      {
        ...water,
        unit_name: 'Fixture Irrigation Water District',
        title: 'Fixture Irrigation Water District Commissioner',
      },
      { ...water, title: 'Fixture Water District Secretary' },
    ])
      expect(check(office).columns.pay_amount_cents).toBeNull();
  });
  it('leaves a district-specific amount to its own source', () => {
    const result = check(fire, schedules, '2026-12-20', [
      {
        register: 'fixture',
        year: 2026,
        jurisdiction_key: fire.jurisdiction_key,
        office_type_id: fire.office_type_id,
        title_contains: null,
        position: 'Fire Commissioner',
        rows_reported: 1,
        pay: { kind: 'stipend', period: 'day', amount_cents: 12_000 },
        benefits: null,
        source_url: 'https://example.test/fixture',
        quote: 'Commissioner $120 per day',
        checked_at: mark.checked_at,
      },
    ]);
    expect(result.columns.pay_amount_cents).toBe(12_000);
    expect(result.counts['pay_from_statute_file']).toBe(0);
  });
});
