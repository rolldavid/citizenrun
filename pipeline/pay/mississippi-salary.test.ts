import { join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { dataDir } from '../lib/paths.ts';
import { entryOffices } from '../stages/expand/offices.ts';
import { fragmentTemplateForTest } from '../templates/testing.ts';
import type { StateTemplate } from '../templates/schema.ts';
import { cachedPayInForce } from './appropriations.ts';
import { MS_JUDICIAL } from './mississippi-salary.ts';

let template: StateTemplate;
beforeAll(async () => {
  template = (await fragmentTemplateForTest(join(dataDir(), 'templates', 'ms', 'courts.yaml')))
    .template;
});

function expand(today: string, grounded = true) {
  const now = new Date(today);
  const mark = {
    grounded,
    checked_at: now.toISOString(),
    text_sha256: null,
    reason: grounded ? ('grounded' as const) : ('refused' as const),
  };
  return template.statewide.flatMap(
    (entry) =>
      entryOffices(
        template,
        entry,
        'office',
        {
          jurisdictionKey: 'state:MS',
          jurisdictionName: 'Mississippi',
          jurisdictionKind: 'state',
          ownDistrictKey: 'tiger:state:28',
          exactViaKeys: [],
          placeGeoid: null,
          countyGeoid: null,
          population: null,
          party: null,
          statewide: true,
        },
        {
          out: {
            state: 'MS',
            schema_version: 1,
            template,
            grounded: { 'office.pay': mark, 'office.pay_range': mark },
            checked_at: now.toISOString(),
          },
          state: 'MS',
          today,
          now,
          rules: null,
          relevanceDefaults: new Map(),
          newestRetrievedOn: null,
          districtKeys: new Set(),
          unionPopulations: new Map(),
        },
      ).drafts,
  );
}

describe('Mississippi HB 1752 judicial pay', () => {
  it.each([
    ['2026-12-31', 17380000, 18149100, 16846700, 16934900, 15800000],
    ['2027-01-01', 18762500, 19417100, 17987100, 18262400, 17106300],
  ] as const)(
    'selects the associate and trial rates and the corresponding leadership bounds on %s',
    (today, supreme, chief, appeal, presiding, trial) => {
      const offices = expand(today);
      expect(offices.length).toBe(75);
      for (const { office, ref } of offices) {
        const officeId = ref.template_key ?? '';
        const isSupreme = officeId.startsWith('supreme-');
        const isAppeal = officeId.startsWith('court-of-appeals-');
        const expected = isSupreme
          ? supreme
          : isAppeal
            ? appeal
            : officeId === 'circuit-judge-district-21-subdistrict' && today < '2027-01-01'
              ? null
              : trial;
        expect(office.pay_annual_cents, officeId).toBe(expected);
        expect(ref.pay_range).toEqual(
          isSupreme
            ? { min_cents: supreme, max_cents: chief }
            : isAppeal
              ? { min_cents: appeal, max_cents: presiding }
              : null,
        );
        expect(ref.pay_annual_cents).toBeNull();
        if (expected === null) continue;
        const meta = office.field_meta['pay_annual_cents'];
        expect(meta?.rule_citation).toContain(today.slice(0, 4));
        expect(cachedPayInForce(meta, today, expected, office.office_type_id)).toBe(true);
        const other = today < '2027-01-01' ? '2027-01-01' : '2026-12-31';
        expect(cachedPayInForce(meta, other, expected, office.office_type_id)).toBe(false);
      }
    },
  );
  it('refuses the previous future-only proof, ungrounded changes and out-of-scope years', () => {
    expect(
      cachedPayInForce(
        {
          source_url: MS_JUDICIAL,
          quote:
            'From and after January 1, 2027: Chancery Judges, each........................... $171,063.00 Circuit Judges, each............................ $171,063.00',
        },
        '2026-12-20',
        17106300,
        'trial-judge',
      ),
    ).toBe(false);
    for (const rows of [expand('2026-06-30'), expand('2027-01-01', false)])
      expect(rows.every(({ office }) => office.pay_amount_cents === null)).toBe(true);
    // HB 1752 ("From and after January 1, 2027") carries no statutory end date.
    expect(expand('2028-01-01').every(({ office }) => office.pay_amount_cents !== null)).toBe(true);
  });
});
