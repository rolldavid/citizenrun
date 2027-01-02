import { join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { groundStatutes } from '../stages/s03-pay.ts';
import { fakeFetcher, fixtureContext } from '../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import { NE_BASE, NE_COURTS, NE_DISTRICT_ROLES } from './nebraska-salary.ts';
import { officePay } from '../stages/expand/pay.ts';
import type { DraftOfficeForPay } from '../stages/expand/pay.ts';
import { fragmentTemplateForTest } from '../templates/testing.ts';
import { cachedPayInForce, payForRules } from './appropriations.ts';
import { loadStatutePayFile } from './data-files.ts';
import type { StatutePayRow } from './schema.ts';

const checked = '2026-12-21T06:00:00.000Z';
let rows: StatutePayRow[];
beforeAll(async () => {
  const file = await loadStatutePayFile('NE');
  if (!file) throw new Error('Missing Nebraska judicial bases');
  const mark = { grounded: true, reason: 'grounded', checked_at: checked } as const;
  rows = file.entries.map((entry) => ({
    ...entry,
    state: 'NE',
    grounded: {
      ...(entry.pay !== null ? { pay: mark } : {}),
      ...(entry.pay_max !== null ? { pay_max: mark } : {}),
    },
  }));
});

function rate(
  template: string,
  type: string,
  today = checked,
  extra: Partial<DraftOfficeForPay> = {},
  statute = rows,
) {
  return officePay({
    office: {
      source_key: 'fixture',
      jurisdiction_key: 'state:NE',
      jurisdiction_kind: 'state',
      special_district_function: null,
      unit_name: 'Nebraska',
      population: null,
      office_type_id: type,
      template_key: template,
      title: 'Fixture',
      placeholder: false,
      ...extra,
    },
    template: [],
    county: null,
    inputs: { register: [], statute },
    now: new Date(today),
  });
}

describe('Nebraska court annual statutory percentages', () => {
  it('requires the dated statutory base and the percentage together on the chapter page', async () => {
    const file = await loadStatutePayFile('NE');
    const entries = (file?.entries ?? []).filter((r) => r.pay?.source_url === NE_COURTS);
    expect(entries).toHaveLength(3);
    const formulas = NE_DISTRICT_ROLES + ' ' + entries.map((r) => r.pay?.quote).join(' ');
    for (const [body, n] of [
      [NE_BASE + ' ' + formulas, 3],
      [NE_BASE.replace('2026', '2025') + ' ' + formulas, 0],
      [NE_BASE.replace('sixty-five', 'sixty-six') + ' ' + formulas, 0],
      [NE_BASE + ' ' + formulas.replace('ninety-two and one-half', 'ninety-one'), 2],
      [formulas, 0],
      [NE_BASE + ' ' + formulas.replace(NE_DISTRICT_ROLES, ''), 2],
      [NE_BASE, 0],
    ] as const) {
      const bucket = createMemoryBucket();
      const fetcher = fakeFetcher(bucket, { [NE_COURTS]: { body, contentType: 'text/plain' } });
      const ctx = fixtureContext({ bucket, fetcher, now: new Date(checked) });
      const result = await groundStatutes(ctx, 'NE', entries, { rows: [], pages: [] });
      expect(result.rows.filter((r) => r.grounded.pay?.grounded)).toHaveLength(n);
    }
  });
  it('rounds once to cents, including the county half-cent, and preserves both citations', async () => {
    const { template } = await fragmentTemplateForTest(
      join(import.meta.dirname, '../../data/templates/ne/courts.yaml'),
    );
    const groups = new Map<number, number>();
    for (const office of template.statewide) {
      const { columns, meta } = rate(office.key, office.office_type);
      const base =
        office.key === 'chief-justice-of-the-supreme-court' || office.key === 'supreme-court-judge'
          ? 23_185_765
          : office.key.startsWith('district-court-judge-') ||
              office.key.startsWith('separate-juvenile-court-judge-')
            ? 21_446_833
            : office.key.startsWith('county-court-judge-')
              ? 20_867_189
              : office.key === 'court-of-appeals-judge'
                ? 22_026_477
                : null;
      expect(columns.pay_annual_cents, office.key).toBe(base);
      if (base === null) continue;
      const proof = meta['pay_annual_cents'];
      if (base === 23_185_765) {
        expect(proof?.source_url).toBe(
          'https://nebraskalegislature.gov/laws/statutes.php?statute=24-201.01',
        );
        expect(proof?.rule_citation).toContain('§ 24-201.01');
        expect(proof?.quote).toContain('two hundred thirty-one thousand eight hundred fifty-seven');
      } else {
        expect(proof?.source_url).toBe(NE_COURTS);
        expect(proof?.rule_citation).toContain('§ 24-201.01 base of $231,857.65');
        expect(proof?.rule_citation).toContain(
          base === 21_446_833
            ? '§ 24-301.01, 92.5%'
            : base === 20_867_189
              ? '§ 24-513, 90%'
              : '§ 24-1101(3), 95%',
        );
        expect(proof?.quote).toContain('percent of the salary set');
        expect(payForRules(base, proof?.source_url)).toBeNull();
      }
      groups.set(base, (groups.get(base) ?? 0) + 1);
    }
    expect(groups).toEqual(
      new Map([
        [23_185_765, 2],
        [21_446_833, 15],
        [20_867_189, 12],
        [22_026_477, 1],
      ]),
    );
  });
  it('rejects wrong dates, roles, proof or amount, including in cached output', () => {
    const countyCourt = 'county-court-judge-12';
    const type = 'trial-judge';
    const proof = rate(countyCourt, type).meta['pay_amount_cents'];
    for (const [date, active] of [
      ['2026-06-30', false],
      ['2026-07-01', true],
      ['2027-06-30', true],
      ['2027-07-01', false],
    ] as const) {
      expect(rate(countyCourt, type, date).columns.pay_annual_cents).toBe(
        active ? 20_867_189 : null,
      );
      expect(cachedPayInForce(proof, date, 20_867_189, type)).toBe(active);
    }
    expect(cachedPayInForce(proof, '2026-12-21', 20_867_188, type)).toBe(false);
    expect(cachedPayInForce(proof, '2026-12-21', 20_867_189, 'state-appellate-judge')).toBe(false);
    for (const changed of [
      rows.map((r) => ({ ...r, grounded: {} })),
      rows.map((r) => ({ ...r, pay: r.pay ? { ...r.pay, amount_cents: 20_867_188 } : null })),
      rows.map((r) => ({
        ...r,
        pay: r.pay ? { ...r.pay, citation: 'different annual base' } : null,
      })),
      rows.map((r) => ({ ...r, key: 'ne-district-juvenile' })),
    ])
      expect(rate(countyCourt, type, checked, {}, changed).columns.pay_kind).toBeNull();
    expect(rate(countyCourt, type, checked, { placeholder: true }).columns.pay_kind).toBeNull();
    expect(
      rate(countyCourt, type, checked, { jurisdiction_key: 'state:KS' }).columns.pay_kind,
    ).toBeNull();
    expect(rate('county-court-judge-13', type).columns.pay_kind).toBeNull();
  });

  it('applies Nebraska statewide executive salaries (§§ 84-101.01, 84-201.01, 84-721) and the art. III § 7 legislative ceiling', () => {
    const executives = [
      ['governor', 'governor', 10_500_000, '84-101.01'],
      ['attorney-general', 'attorney-general', 9_500_000, '84-201.01'],
      ['secretary-of-state', 'secretary-of-state', 8_500_000, '84-721'],
      ['auditor-of-public-accounts', 'statewide-executive-other', 8_500_000, '84-721'],
      ['state-treasurer', 'state-treasurer', 8_500_000, '84-721'],
      ['lieutenant-governor', 'statewide-executive-other', 7_500_000, '84-721'],
    ] as const;
    for (const [templateKey, officeType, expectedCents, section] of executives) {
      const res = rate(templateKey, officeType);
      expect(res.conflicts, templateKey).toEqual([]);
      expect(res.columns.pay_annual_cents, templateKey).toBe(expectedCents);
      expect(res.meta['pay_annual_cents']?.source_url).toBe(
        `https://nebraskalegislature.gov/laws/statutes.php?statute=${section}`,
      );
    }

    const senator = rate('state-senate', 'state-senate');
    expect(senator.conflicts).toEqual([]);
    expect(senator.columns).toMatchObject({
      pay_kind: null,
      pay_annual_cents: null,
      pay_max_cents: 100_000,
      pay_max_period: 'month',
      pay_max_annual_cents: 1_200_000,
    });
    expect(senator.meta['pay_max_cents']?.source_url).toBe(
      'https://nebraskalegislature.gov/laws/articles.php?article=III-7',
    );
  });
});
