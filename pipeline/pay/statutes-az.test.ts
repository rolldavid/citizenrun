import { join } from 'node:path';
import { beforeAll, describe, it, expect } from 'vitest';
import { entryOffices } from '../stages/expand/offices.ts';
import { officePay } from '../stages/expand/pay.ts';
import { groundStatutes } from '../stages/s03-pay.ts';
import { repoRoot } from '../stages/shared/repo.ts';
import { fakeFetcher, fixtureContext } from '../templates/__fixtures__/zz-fake-fetcher.ts';
import { groundCited } from '../templates/ground.ts';
import { fragmentTemplateForTest } from '../templates/testing.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import {
  cachedPayInForce,
  maximumInForce,
  payForRules,
  payInForce,
  hasSalarySeries,
} from './appropriations.ts';
import {
  ARIZONA_COLUMNS,
  ARIZONA_JP_STATUTE,
  ARIZONA_PAY,
  arizonaJpTemplateRange,
} from './arizona-salary.ts';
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
      ...(entry.pay === null
        ? {}
        : { pay: { grounded: true, reason: 'grounded', checked_at: '2026-12-20T00:00:00.000Z' } }),
      ...(entry.pay_max === null
        ? {}
        : {
            pay_max: {
              grounded: true,
              reason: 'grounded',
              checked_at: '2026-12-20T00:00:00.000Z',
            },
          }),
      ...((entry.pay_min ?? null) === null
        ? {}
        : {
            pay_min: {
              grounded: true,
              reason: 'grounded',
              checked_at: '2026-12-20T00:00:00.000Z',
            },
          }),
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
    for (const date of ['2026-12-20', '2027-01-04']) {
      const lg = rate('lieutenant-governor', 'statewide-executive-other', date);
      expect(lg.columns.pay_kind, date).toBeNull();
      expect(lg.columns.pay_amount_cents, date).toBeNull();
      expect(lg.columns.pay_min_cents ?? null, date).toBeNull();
      expect(lg.columns.pay_max_cents, date).toBeNull();
    }
  });
  it('raises court template pay cleanly on 2027-01-01 without conflicting with statute rows', async () => {
    const { template } = await fragment('courts');
    const superior = template.government_types
      .flatMap((g) => g.offices)
      .find((o) => o.key === 'superior-court-judge-maricopa');
    const supreme = template.statewide.find((o) => o.key === 'supreme-court-justice');
    const appeals = template.statewide.find(
      (o) => o.key === 'court-of-appeals-division-1-maricopa-judge',
    );
    if (!superior || !supreme || !appeals) throw Error('missing Arizona court template entries');
    const expandEntry = (
      entry: typeof superior,
      today: string,
      county: boolean,
      grounded = true,
      statute: StatutePayRow[] = rows,
    ) => {
      const now = new Date(today + 'T12:00:00.000Z');
      const mark = {
        grounded,
        checked_at: now.toISOString(),
        text_sha256: null,
        reason: grounded ? ('grounded' as const) : ('refused' as const),
      };
      return entryOffices(
        template,
        entry,
        'office',
        {
          jurisdictionKey: county ? 'census:160815' : 'state:AZ',
          jurisdictionName: county ? 'Maricopa County' : 'Arizona',
          jurisdictionKind: county ? 'county' : 'state',
          ownDistrictKey: county ? 'tiger:county:04013' : 'tiger:state:04',
          exactViaKeys: [],
          placeGeoid: null,
          countyGeoid: county ? '04013' : null,
          population: null,
          party: null,
          statewide: !county,
        },
        {
          out: {
            state: 'AZ',
            schema_version: 1,
            template,
            grounded: { 'office.pay': mark },
            checked_at: now.toISOString(),
          },
          state: 'AZ',
          today,
          now,
          rules: null,
          relevanceDefaults: new Map(),
          newestRetrievedOn: null,
          districtKeys: new Set(),
          unionPopulations: new Map(),
          pay: { register: [], statute },
        },
      ).drafts[0];
    };

    for (const [entry, county, rate2026, rate2027] of [
      [supreme, false, 22_500_000, 23_500_000],
      [appeals, false, 21_000_000, 22_000_000],
      [superior, true, 20_000_000, 21_000_000],
    ] as const) {
      const dec31 = expandEntry(entry, '2026-12-31', county);
      const jan1 = expandEntry(entry, '2027-01-01', county);
      expect(dec31?.office.pay_annual_cents, entry.key).toBe(rate2026);
      expect(dec31?.payConflicts, entry.key).toEqual([]);
      expect(jan1?.office.pay_annual_cents, entry.key).toBe(rate2027);
      expect(jan1?.payConflicts, entry.key).toEqual([]);
      // Ungrounded template on 2027-01-01 never emits a stale 2026 rate or conflicts with s03-pay.
      const ungroundedWithStatute = expandEntry(entry, '2027-01-01', county, false, rows);
      expect(ungroundedWithStatute?.office.pay_annual_cents, entry.key).toBe(rate2027);
      expect(ungroundedWithStatute?.payConflicts, entry.key).toEqual([]);
      const ungroundedAlone = expandEntry(entry, '2027-01-01', county, false, []);
      expect(ungroundedAlone?.office.pay_annual_cents, entry.key).toBeNull();
      // Beyond 2027 the table carries no projection.
      expect(expandEntry(entry, '2028-01-01', county)?.office.pay_annual_cents).toBeNull();
    }
  });
  it('gives justices of the peace the A.R.S. § 22-125(D) 25%-70% range without setting pay', async () => {
    const jp2026 = rate('justice-of-the-peace', 'justice-of-the-peace', '2026-12-31', rows, true);
    expect(jp2026.columns).toMatchObject({
      pay_kind: null,
      pay_amount_cents: null,
      pay_period: null,
      pay_annual_cents: null,
      pay_min_cents: 5_000_000,
      pay_min_period: 'year',
      pay_min_annual_cents: 5_000_000,
      pay_max_cents: 14_000_000,
      pay_max_period: 'year',
      pay_max_annual_cents: 14_000_000,
    });
    expect(jp2026.meta['pay_min_cents']?.rule_citation).toContain('January 1, 2026');
    expect(jp2026.meta['pay_max_cents']?.rule_citation).toContain('January 1, 2026');

    const jp2027 = rate('justice-of-the-peace', 'justice-of-the-peace', '2027-01-01', rows, true);
    expect(jp2027.columns).toMatchObject({
      pay_kind: null,
      pay_amount_cents: null,
      pay_period: null,
      pay_annual_cents: null,
      pay_min_cents: 5_250_000,
      pay_min_period: 'year',
      pay_min_annual_cents: 5_250_000,
      pay_max_cents: 14_700_000,
      pay_max_period: 'year',
      pay_max_annual_cents: 14_700_000,
    });
    expect(jp2027.meta['pay_min_cents']?.rule_citation).toContain('January 1, 2027');
    expect(jp2027.meta['pay_max_cents']?.rule_citation).toContain('January 1, 2027');

    // Keeps the older check time between the JLBC superior court row and A.R.S. § 22-125.
    const olderBase = rows.map((r) =>
      r.key === 'az-superior-judge'
        ? {
            ...r,
            grounded: {
              pay: {
                grounded: true,
                reason: 'grounded' as const,
                checked_at: '2026-12-10T00:00:00.000Z',
              },
            },
          }
        : r,
    );
    const aged = rate(
      'justice-of-the-peace',
      'justice-of-the-peace',
      '2027-01-01',
      olderBase,
      true,
    );
    expect(aged.meta['pay_min_cents']?.checked_at).toBe('2026-12-10T00:00:00.000Z');
    expect(aged.meta['pay_max_cents']?.checked_at).toBe('2026-12-10T00:00:00.000Z');

    // Refuses JP bounds if either source is ungrounded, outside 2026-2027, non-county, or placeholder.
    const ungroundedBase = rows.map((r) =>
      r.key === 'az-superior-judge' ? { ...r, grounded: {} } : r,
    );
    const ungroundedJp = rows.map((r) =>
      r.key === 'az-justice-of-the-peace' ? { ...r, grounded: {} } : r,
    );
    for (const res of [
      rate('justice-of-the-peace', 'justice-of-the-peace', '2027-01-01', ungroundedBase, true),
      rate('justice-of-the-peace', 'justice-of-the-peace', '2027-01-01', ungroundedJp, true),
      rate('justice-of-the-peace', 'justice-of-the-peace', '2025-12-31', rows, true),
      rate('justice-of-the-peace', 'justice-of-the-peace', '2028-01-01', rows, true),
      rate('justice-of-the-peace', 'justice-of-the-peace', '2027-01-01', rows, false),
      rate(
        'justice-of-the-peace-placeholder',
        'justice-of-the-peace',
        '2027-01-01',
        rows,
        true,
        true,
      ),
    ]) {
      expect(res.columns.pay_min_cents ?? null).toBeNull();
      expect(res.columns.pay_max_cents).toBeNull();
    }

    expect(maximumInForce(ARIZONA_JP_STATUTE, '2025-12-31')).toBe(false);
    expect(maximumInForce(ARIZONA_JP_STATUTE, '2026-12-31')).toBe(true);
    expect(maximumInForce(ARIZONA_JP_STATUTE, '2027-01-01')).toBe(true);
    expect(maximumInForce(ARIZONA_JP_STATUTE, '2028-01-01')).toBe(false);

    // Template pay_range on justice-of-the-peace-placeholder matches the statutory schedule.
    const { template } = await fragment('courts');
    const jpEntry = template.government_types
      .flatMap((g) => g.offices)
      .find((o) => o.key === 'justice-of-the-peace-placeholder');
    expect(jpEntry?.pay_range).toMatchObject({
      min_cents: 5_000_000,
      max_cents: 14_000_000,
      source_url: ARIZONA_JP_STATUTE,
    });
    expect(arizonaJpTemplateRange(jpEntry?.pay_range?.quote, '2026-12-31')).toEqual({
      min_cents: 5_000_000,
      max_cents: 14_000_000,
    });
    expect(arizonaJpTemplateRange(jpEntry?.pay_range?.quote, '2027-01-01')).toEqual({
      min_cents: 5_250_000,
      max_cents: 14_700_000,
    });
    expect(arizonaJpTemplateRange(jpEntry?.pay_range?.quote, '2028-01-01')).toBeNull();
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
