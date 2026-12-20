import { join } from 'node:path';
import { beforeAll, describe, it, expect } from 'vitest';
import { officePay } from '../stages/expand/pay.ts';
import { groundStatutes } from '../stages/s03-pay.ts';
import { repoRoot } from '../stages/shared/repo.ts';
import { fakeFetcher, fixtureContext } from '../templates/__fixtures__/zz-fake-fetcher.ts';
import { groundCited } from '../templates/ground.ts';
import { fragmentTemplateForTest } from '../templates/testing.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import { cachedPayInForce, payForRules, payInForce, hasSalarySeries } from './appropriations.ts';
import { ARIZONA_PAY, ARIZONA_COLUMNS } from './arizona-salary.ts';
import { loadStatutePayFile } from './data-files.ts';
import type { StatutePayRow } from './schema.ts';

let rows: StatutePayRow[];
const fixture = (body: string) => {
  const bucket = createMemoryBucket();
  const fetcher = fakeFetcher(bucket, { [ARIZONA_PAY]: { body, contentType: 'text/plain' } });
  return fixtureContext({ bucket, fetcher, now: new Date('2026-12-20') });
};
const fragment = (family: string) =>
  fragmentTemplateForTest(join(repoRoot(), 'data', 'templates', 'az', family + '.yaml'));
beforeAll(async () => {
  const file = await loadStatutePayFile('AZ');
  if (!file) throw Error('missing Arizona rates');
  rows = file.entries.map((entry) => ({
    ...entry,
    state: 'AZ',
    grounded: {
      pay: { grounded: true, reason: 'grounded', checked_at: '2026-12-20T00:00:00.000Z' },
    },
  }));
});
function rate(
  template_key: string,
  office_type_id: string,
  date: string,
  statute = rows,
  county = office_type_id === 'trial-judge',
  placeholder = false,
) {
  return officePay({
    office: {
      source_key: 'fixture',
      jurisdiction_key: county ? 'census:000001' : 'state:AZ',
      jurisdiction_kind: county ? 'county' : 'state',
      special_district_function: null,
      unit_name: 'Fixture',
      population: null,
      office_type_id,
      template_key,
      title: 'Fixture',
      placeholder,
    },
    template: [],
    county: null,
    inputs: { register: [], statute },
    now: new Date(date),
  });
}
describe('JLBC elected official table, FY 2027, printed p. 426', () => {
  it('checks the actual regular legislative rate and does not derive filing fees from it', async () => {
    const { template } = await fragment('statewide');
    expect(template.legislature).toHaveLength(2);
    expect(hasSalarySeries(ARIZONA_PAY)).toBe(true);
    for (const chamber of template.legislature) {
      const pay = chamber.pay;
      if (!pay || !('kind' in pay)) throw Error('missing legislative pay');
      expect(pay).toMatchObject({
        kind: 'salary',
        period: 'year',
        amount_cents: 2400000,
        source_url: ARIZONA_PAY,
      });
      expect(cachedPayInForce(pay, '2027-01-01', 2400000, chamber.office_type)).toBe(true);
      expect(payForRules(pay.amount_cents, pay.source_url)).toBeNull();
      const marks = await groundCited(
        fixture('Legislators 24,000$ 24,000$ 24,000$ 24,000$'),
        [{ path: 'pay', node: pay }],
        { state: 'AZ', previous: null },
      );
      expect(marks['pay']?.grounded).toBe(true);
    }
  });
  it('prices both calendar columns in the actual court templates and rejects a stale cached amount', async () => {
    const { template } = await fragment('courts');
    const superior = template.government_types
      .flatMap((g) => g.offices)
      .filter((o) => o.key.startsWith('superior-court-judge-'));
    const appellate = template.statewide.filter((o) => o.office_type === 'state-appellate-judge');
    expect([superior.length, appellate.length]).toEqual([15, 5]);
    for (const o of [...superior, ...appellate]) {
      const cents =
        o.key === 'supreme-court-justice'
          ? 22500000
          : o.office_type === 'trial-judge'
            ? 20000000
            : 21000000;
      const first = rate(o.key, o.office_type, '2026-12-31');
      const second = rate(o.key, o.office_type, '2027-01-01');
      expect(first.columns.pay_annual_cents, o.key).toBe(cents);
      expect(second.columns.pay_annual_cents).toBe(cents + 1000000);
      const meta = first.meta['pay_annual_cents'];
      expect(meta?.rule_citation).toContain('January 1, 2026');
      expect(cachedPayInForce(meta, '2026-12-31', cents, o.office_type)).toBe(true);
      expect(cachedPayInForce(meta, '2027-01-01', cents, o.office_type)).toBe(false);
      expect(rate(o.key, o.office_type, '2028-01-01').columns.pay_annual_cents).toBeNull();
    }
  });
  it('keeps the unchanged executive columns scoped by exact office and excludes the lieutenant governor', async () => {
    const { template } = await fragment('statewide');
    const expected = new Map([
      ['governor', 9500000],
      ['secretary-of-state', 7000000],
      ['attorney-general', 9000000],
      ['state-treasurer', 7000000],
      ['state-mine-inspector', 5000000],
      ['corporation-commission', 7950000],
      ['superintendent-of-public-instruction', 8500000],
    ]);
    const entries = [
      ...template.statewide,
      ...(await fragment('schools')).template.statewide,
    ].filter((o) => expected.has(o.key));
    expect(entries).toHaveLength(7);
    for (const office of entries) {
      for (const date of ['2026-12-20', '2027-12-31'])
        expect(rate(office.key, office.office_type, date).columns.pay_annual_cents).toBe(
          expected.get(office.key),
        );
    }
    expect(
      rate('lieutenant-governor', 'statewide-executive-other', '2026-12-20').columns
        .pay_amount_cents,
    ).toBeNull();
  });
  it('refuses the wrong year header, ungrounded or altered evidence, other courts and placeholders', async () => {
    const file = await loadStatutePayFile('AZ');
    if (!file) throw Error('missing schedule');
    const line = 'Superior Court Judges 180,000$ 190,000$ 200,000$ 210,000$';
    for (const correct of [true, false]) {
      const body =
        (correct ? ARIZONA_COLUMNS : ARIZONA_COLUMNS.replace('2026', '2030')) + ' ' + line;
      const marks = await groundStatutes(fixture(body), 'AZ', file.entries, {
        rows: [],
        pages: [],
      });
      expect(marks.rows.find((r) => r.key === 'az-superior-judge')?.grounded.pay?.grounded).toBe(
        correct,
      );
    }
    const args = ['superior-court-judge-pima', 'trial-judge', '2026-12-20'] as const;
    for (const changed of [
      rows.map((r) => ({ ...r, grounded: {} })),
      rows.map((r) => ({ ...r, state: 'NM' })),
      rows.map((r) => ({ ...r, pay: r.pay ? { ...r.pay, amount_cents: 999 } : null })),
    ])
      expect(rate(...args, changed).columns.pay_annual_cents).toBeNull();
    expect(rate(...args, rows, false).columns.pay_kind).toBeNull();
    expect(rate(...args, rows, true, true).columns.pay_kind).toBeNull();
    expect(
      rate('justice-of-the-peace-placeholder', 'trial-judge', '2026-12-20').columns.pay_kind,
    ).toBeNull();
    expect(
      rate('supreme-court-chief-justice', 'state-appellate-judge', '2026-12-20').columns.pay_kind,
    ).toBeNull();
    expect(payInForce(ARIZONA_PAY, '2025-12-31')).toBe(false);
  });
});
