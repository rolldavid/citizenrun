import { join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { entryOffices } from '../stages/expand/offices.ts';
import { officePay } from '../stages/expand/pay.ts';
import type { DraftOfficeForPay } from '../stages/expand/pay.ts';
import { fragmentTemplateForTest } from '../templates/testing.ts';
import { cachedPayInForce, payForRules } from './appropriations.ts';
import { loadStatutePayFile } from './data-files.ts';
import type { StatutePayRow } from './schema.ts';

let rows: StatutePayRow[];
beforeAll(async () => {
  const file = await loadStatutePayFile('MD');
  if (!file) throw Error('Missing Maryland schedules');
  rows = file.entries.map((entry) => ({
    ...entry,
    state: 'MD',
    grounded: {
      pay: { grounded: true, reason: 'grounded', checked_at: '2026-12-20T12:00:00.000Z' },
    },
  }));
});

function rate(
  template: string,
  type: string,
  day: string,
  extra: Partial<DraftOfficeForPay> = {},
  statute = rows,
) {
  return officePay({
    office: {
      source_key: 'fixture',
      jurisdiction_key: 'state:MD',
      jurisdiction_kind: 'state',
      special_district_function: null,
      unit_name: 'Maryland',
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
    now: new Date(day),
  });
}

const source = 'https://mgaleg.maryland.gov/2026RS/Chapters_noln/JR_2_sj0002f.pdf';

describe('Maryland 2026 Joint Resolution 2', () => {
  it('selects only ordinary elected state and circuit seats from the courts fragment', async () => {
    const { template } = await fragmentTemplateForTest(
      join(import.meta.dirname, '../../data/templates/md/courts.yaml'),
      { stubKinds: { municipality: 'city' } },
    );
    const paid = { supreme: 0, appellate: 0, circuit: 0 };
    for (const entry of template.statewide) {
      const result = rate(entry.key, entry.office_type, '2026-12-20');
      if (entry.office_type !== 'state-appellate-judge') {
        expect(result.columns.pay_annual_cents).toBeNull();
        continue;
      }
      const supreme = entry.title.startsWith('Justice of the Supreme Court');
      expect(result.columns.pay_annual_cents).toBe(supreme ? 24_233_300 : 22_953_300);
      expect(result.meta['pay_annual_cents']?.source_url).toBe(source);
      if (supreme) paid.supreme++;
      else paid.appellate++;
    }
    for (const group of template.government_types) {
      const city = group.key === 'municipality';
      for (const entry of group.offices) {
        const result = rate(entry.key, entry.office_type, '2026-12-20', {
          jurisdiction_kind: city ? 'city' : 'county',
          jurisdiction_key: 'fixture',
          unit_name: city ? 'Baltimore city' : 'Fixture County',
        });
        const circuit = entry.title.startsWith('Judge of the Circuit Court for ');
        expect(result.columns.pay_annual_cents, entry.key).toBe(circuit ? 22_033_300 : null);
        if (circuit) paid.circuit++;
      }
    }
    expect(paid).toEqual({ supreme: 7, appellate: 8, circuit: 24 });
  });

  it('requires grounded office evidence and expires the same amount on fresh and cached expansion', () => {
    const key = 'appellate-court-judge-at-large';
    const type = 'state-appellate-judge';
    const proof = rate(key, type, '2026-12-20').meta['pay_annual_cents'];
    expect(proof?.quote).toContain('Judge 223,633 229,533');
    expect(payForRules(22_953_300, source)).toBeNull();
    for (const [day, valid] of [
      ['2026-06-30', false],
      ['2026-07-01', true],
      ['2027-06-30', true],
      ['2027-07-01', false],
    ] as const) {
      expect(rate(key, type, day).columns.pay_annual_cents).toBe(valid ? 22_953_300 : null);
      expect(cachedPayInForce(proof, day, 22_953_300, type)).toBe(valid);
    }
    const unverified = rows.map((row) => ({ ...row, grounded: {} }));
    expect(rate(key, type, '2026-12-20', {}, unverified).columns.pay_annual_cents).toBeNull();
    expect(rate('supreme-court-justice-8', type, '2026-12-20').columns.pay_annual_cents).toBeNull();
    expect(
      rate(key, type, '2026-12-20', { jurisdiction_key: 'state:VA' }).columns.pay_annual_cents,
    ).toBeNull();
    expect(
      rate('circuit-judge-baltimore-city', 'trial-judge', '2026-12-20', {
        jurisdiction_kind: 'county',
      }).columns.pay_annual_cents,
    ).toBeNull();
  });
});

describe('Calvert County 2026 chapter 574', () => {
  it('applies the ordinary commissioner rate only for the verified term and two templates', () => {
    const county = {
      jurisdiction_kind: 'county',
      jurisdiction_key: 'fixture',
      unit_name: 'Calvert County',
    };
    const type = 'county-commission';
    for (const template of ['calvert-commissioners', 'calvert-commissioners-at-large']) {
      for (const [day, valid] of [
        ['2026-12-14', false],
        ['2026-12-15', true],
        ['2030-12-16', true],
        ['2030-12-17', false],
      ] as const) {
        const result = rate(template, type, day, county);
        expect(result.columns.pay_amount_cents).toBe(valid ? 5_300_000 : null);
        if (valid) expect(result.meta['pay_annual_cents']?.quote).toContain('year] $53,000.');
      }
      expect(
        rate(template, type, '2026-12-20', { ...county, unit_name: 'Other County' }).columns
          .pay_amount_cents,
      ).toBeNull();
      expect(
        rate(
          template,
          type,
          '2026-12-20',
          county,
          rows.map((r) => ({ ...r, grounded: {} })),
        ).columns.pay_amount_cents,
      ).toBeNull();
    }
    expect(
      rate('calvert-commissioners-president', type, '2026-12-20', county).columns.pay_amount_cents,
    ).toBeNull();
  });

  it('never applies the 2027 rate from a cached template or a mixed-term board', async () => {
    const { template } = await fragmentTemplateForTest(
      join(import.meta.dirname, '../../data/templates/md/schools.yaml'),
    );
    const entry = template.government_types
      .flatMap((g) => g.offices)
      .find((o) => o.key === 'calvert-board-of-education');
    if (!entry?.pay || !('kind' in entry.pay)) throw Error('Missing Calvert salary');
    const stated = entry.pay;
    const expand = (today: string, amount = stated.amount_cents, grounded = true) => {
      const now = new Date(today);
      const mark = {
        grounded,
        checked_at: now.toISOString(),
        text_sha256: null,
        reason: grounded ? ('grounded' as const) : ('refused' as const),
      };
      return entryOffices(
        template,
        { ...entry, pay: { ...stated, amount_cents: amount } },
        'office',
        {
          jurisdictionKey: 'census:123456',
          jurisdictionName: 'Calvert County Public Schools',
          jurisdictionKind: 'school_district',
          ownDistrictKey: 'fixture',
          exactViaKeys: [],
          placeGeoid: null,
          countyGeoid: null,
          population: null,
          party: null,
          statewide: false,
        },
        {
          out: {
            state: 'MD',
            schema_version: 1,
            template,
            grounded: { 'office.pay': mark },
            checked_at: now.toISOString(),
          },
          state: 'MD',
          today,
          now,
          rules: null,
          relevanceDefaults: new Map(),
          newestRetrievedOn: null,
          districtKeys: new Set(),
          unionPopulations: new Map(),
        },
      ).drafts[0]?.office;
    };
    const current = expand('2026-12-31');
    expect(current?.pay_annual_cents).toBe(550_000);
    const proof = current?.field_meta['pay_annual_cents'];
    expect(proof?.quote).toContain('$5,500 as compensation for calendar year 2026');
    expect(cachedPayInForce(proof, '2026-12-31', 550_000, 'school-board')).toBe(true);
    expect(cachedPayInForce(proof, '2026-12-31', 750_000, 'school-board')).toBe(false);
    expect(cachedPayInForce(proof, '2027-01-01', 550_000, 'school-board')).toBe(true);
    expect(cachedPayInForce(proof, '2027-04-01', 550_000, 'school-board')).toBe(false);
    expect(expand('2026-12-31', 750_000)?.pay_annual_cents).toBeNull();
    expect(expand('2026-12-31', 550_000, false)?.pay_annual_cents).toBeNull();
    expect(expand('2027-01-01')?.pay_annual_cents).toBe(550_000);
    // Carried forward with its covered 2026 period on expansion until a uniform replacement lands.
    expect(expand('2027-04-01')?.pay_annual_cents).toBe(550_000);
    expect(payForRules(550_000, stated.source_url)).toBeNull();
  });
});
