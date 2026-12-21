import { paySort } from '@citizenrun/shared';
import { beforeAll, describe, expect, it } from 'vitest';
import { officePay } from '../stages/expand/pay.ts';
import type { DraftOfficeForPay, OfficePayInput } from '../stages/expand/pay.ts';
import { loadStatutePayFile } from './data-files.ts';
import type { StatutePayRow } from './schema.ts';

let rows: StatutePayRow[];
const checked_at = '2026-12-20T00:00:00.000Z';
beforeAll(async () => {
  const file = await loadStatutePayFile('ND');
  if (!file) throw new Error('Missing North Dakota ceilings');
  rows = file.entries.map((entry) => ({
    ...entry,
    state: 'ND',
    grounded: { pay_max: { grounded: true, reason: 'grounded', checked_at } },
  }));
});

function result(
  template_key: string,
  extra: Partial<DraftOfficeForPay> = {},
  statute = rows,
  template: OfficePayInput['template'] = [],
) {
  return officePay({
    office: {
      source_key: 'fixture',
      jurisdiction_key: 'census:fixture',
      jurisdiction_kind: 'township',
      special_district_function: null,
      unit_name: 'Fixture Township',
      population: null,
      office_type_id:
        template_key === 'township-supervisors' ? 'township-board' : 'township-officer',
      template_key,
      title: 'Fixture',
      placeholder: false,
      ...extra,
    },
    template,
    county: null,
    inputs: { register: [], statute },
    now: new Date(checked_at),
  });
}

describe('North Dakota township compensation ceilings', () => {
  it.each([
    ['township-supervisors', '06'],
    ['township-clerk', '07'],
    ['township-treasurer', '08'],
  ])('binds %s to its own chapter as up to only', (template, chapter) => {
    const { columns, meta, years, conflicts } = result(template);
    expect(columns).toMatchObject({
      pay_max_cents: 10_000,
      pay_max_period: 'day',
      pay_max_annual_cents: 400_000,
      pay_kind: null,
      pay_amount_cents: null,
      pay_period: null,
      pay_annual_cents: null,
    });
    expect(
      paySort(columns.pay_annual_cents, columns.pay_kind, columns.pay_max_annual_cents ?? null),
    ).toEqual({ basis: 'up_to', cents: 400_000 });
    expect(years).toEqual([]);
    expect(conflicts).toEqual([]);
    const proof = meta['pay_max_cents'];
    expect(proof?.source_url).toBe('https://ndlegis.gov/cencode/t58c' + chapter + '.pdf');
    expect(proof?.quote).toContain('four thousand dollars in a calendar year');
    expect(proof?.quote).toContain('at each annual township meeting');
    expect(meta['pay_max_annual_cents']).toEqual(proof);
    expect(meta['pay_kind']).toBeUndefined();
  });
  it('does not grant an extra rate to a merged office, an assessor, or an unverified office', () => {
    for (const name of [
      'township-assessor',
      'township-clerk-treasurer',
      'clerk',
      'township-supervisor',
    ])
      expect(result(name).columns.pay_max_cents).toBeNull();
    expect(
      result('township-clerk', { jurisdiction_kind: 'city' }).columns.pay_max_cents,
    ).toBeNull();
    expect(
      result('township-clerk', { office_type_id: 'township-board' }).columns.pay_max_cents,
    ).toBeNull();
    expect(result('township-treasurer', { placeholder: true }).columns.pay_max_cents).toBeNull();
    expect(
      result(
        'township-clerk',
        {},
        rows.map((r) => ({ ...r, grounded: {} })),
      ).columns.pay_max_cents,
    ).toBeNull();
  });
  it('keeps actual local compensation separate and never applies a failed quote against it', () => {
    const local = (amount_cents: number) => [
      {
        kind: 'statute' as const,
        value: { kind: 'salary', amount_cents, period: 'year' },
        source_url: 'https://example.test/annual-meeting',
        quote: 'Fixture annual vote',
        rule_citation: 'Local annual meeting',
        checked_at,
      },
    ];
    const { columns } = result('township-clerk', {}, rows, local(300_000));
    expect(columns.pay_max_annual_cents).toBe(400_000);
    expect(
      paySort(columns.pay_annual_cents, columns.pay_kind, columns.pay_max_annual_cents ?? null),
    ).toEqual({ basis: 'annual', cents: 300_000 });
    const unchecked = rows.map((r) => ({
      ...r,
      grounded: { pay_max: { grounded: false, reason: 'ungrounded' as const, checked_at } },
    }));
    const after = result('township-clerk', {}, unchecked, local(410_000));
    expect(after.columns.pay_max_cents).toBeNull();
    expect(after.columns.pay_annual_cents).toBe(410_000);
    expect(after.conflicts).toEqual([]);
  });
});
