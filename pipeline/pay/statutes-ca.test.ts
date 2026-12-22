import { join } from 'node:path';
import { fragmentTemplateForTest } from '../templates/testing.ts';
import { repoRoot } from '../stages/shared/repo.ts';
import { beforeAll, describe, expect, it } from 'vitest';
import { officePay } from '../stages/expand/pay.ts';
import { cachedPayInForce, payForRules } from './appropriations.ts';
import { loadStatutePayFile } from './data-files.ts';
import type { StatutePayRow } from './schema.ts';

let rows: StatutePayRow[];
beforeAll(async () => {
  const file = await loadStatutePayFile('CA');
  if (!file) throw new Error('Missing California schedule');
  rows = file.entries.map((entry) => ({
    ...entry,
    state: 'CA',
    grounded: {
      pay: { grounded: true, reason: 'grounded', checked_at: '2026-12-20T00:00:00.000Z' },
    },
  }));
});

function rate(template: string, county: string | null, today = '2026-12-20', statute = rows) {
  return officePay({
    office: {
      source_key: 'fixture',
      jurisdiction_key: county === null ? 'state:CA' : 'census:fixture',
      jurisdiction_kind: county === null ? 'state' : 'county',
      special_district_function: null,
      unit_name: county ?? 'California',
      population: null,
      office_type_id: 'trial-judge',
      template_key: template,
      title: 'Fixture',
      placeholder: false,
    },
    template: [],
    county: null,
    inputs: { register: [], statute },
    now: new Date(today),
  });
}

describe('California Legislative Analyst’s Office trial court salary chart', () => {
  it('uses the final 2026-27 bar for the 57 county entries and the San Francisco county union', async () => {
    const { template } = await fragmentTemplateForTest(
      join(repoRoot(), 'data', 'templates', 'ca', 'courts.yaml'),
    );
    const courts = template.government_types
      .filter((u) => u.kind === 'county')
      .flatMap((u) => u.offices)
      .filter((o) => o.office_type === 'trial-judge' && !o.placeholder);
    const sf = template.statewide.find((o) => o.key === 'superior-court-san-francisco');
    if (!sf) throw new Error('Missing San Francisco county union');
    let seats = 0;
    for (const entry of [...courts, sf]) {
      const county =
        entry === sf
          ? null
          : (/^\^(.+ County)\$$/.exec(entry.applies_to?.name_pattern ?? '')?.[1] ?? '');
      const result = rate(entry.key, county);
      expect(result.columns.pay_annual_cents, entry.key).toBe(24_472_700);
      expect(result.conflicts).toEqual([]);
      const proof = result.meta['pay_annual_cents'];
      expect(proof?.quote).toContain('$200,042 $244,727');
      expect(proof?.source_url).toBe(
        'https://lao.ca.gov/handouts/crimjust/2026/New-Judgeships-Trial-Court-Judges-Salaries-Court-Facility-Projects-102126.pdf',
      );
      expect(proof?.rule_citation).toContain('2026-27 bar');
      expect(payForRules(24_472_700, proof?.source_url)).toBeNull();
      seats += entry.seats.count?.value ?? 0;
    }
    expect([courts.length, seats]).toEqual([57, 1755]);
  });
  it('leaves other courts, placeholders and unrecognized locations unpriced', () => {
    for (const [key, county] of [
      ['superior-court-judge', 'Alameda County'],
      ['superior-court-san-francisco', 'San Francisco County'],
      ['superior-court-alameda', null],
      ['superior-court-alameda', 'Unknown County'],
      ['superior-court-unknown', 'Alameda County'],
      ['court-of-appeal-district-1', null],
    ] as const)
      expect(rate(key, county).columns.pay_kind, key).toBeNull();
  });
  it('requires proof and observes both ends of the fiscal schedule including reused rows', () => {
    expect(
      rate(
        'superior-court-san-francisco',
        null,
        '2026-12-20',
        rows.map((r) => ({ ...r, grounded: {} })),
      ).columns.pay_kind,
    ).toBeNull();
    const meta = rate('superior-court-san-francisco', null).meta['pay_annual_cents'];
    for (const [day, active] of [
      ['2026-06-30', false],
      ['2026-07-01', true],
      ['2027-06-30', true],
      ['2027-07-01', false],
    ] as const) {
      expect(rate('superior-court-san-francisco', null, day).columns.pay_annual_cents).toBe(
        active ? 24_472_700 : null,
      );
      expect(cachedPayInForce(meta, day, 24_472_700)).toBe(active);
    }
  });
});
