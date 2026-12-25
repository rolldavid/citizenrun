import { BOfficeSchema } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { cachedPayInForce, payForRules } from '../pay/appropriations.ts';
import { ChamberEntrySchema, PayEntrySchema } from '../templates/schema.ts';
import {
  GROUNDED,
  UNGROUNDED,
  knownInput,
  zzTemplateOutput,
  district,
} from './s02-known.fixtures.ts';
import { buildKnownBodies } from './s02-known.ts';

const wy = {
  kind: 'salary',
  period: 'day',
  amount_cents: 15000,
  source_url: 'https://wyoleg.gov/statutes/compress/title28.pdf',
  quote:
    'Each member of the legislature shall receive one hundred fifty dollars ($150.00) per day as salary in addition to the mileage rate provided for in this subsection.',
  citation: 'W.S. 28-5-101(d)',
} as const;
const ut = {
  ...wy,
  amount_cents: 30100,
  source_url: 'https://le.utah.gov/interim/2026/pdf/00000488.pdf',
  quote:
    'Utah’s state legislators receive a daily salary of $301 per day for all authorized legislative days',
  citation: 'Utah Legislative Compensation Commission, page 7',
} as const;

describe('daily state legislative salary', () => {
  it.each([
    ['WY', '56', wy, '2027-12-31', '2028-01-01'],
    ['UT', '49', ut, '2027-03-31', '2027-04-01'],
  ] as const)(
    'requires current exact chamber proof for %s without annualizing',
    async (state, fips, schedule, last, after) => {
      const base = await zzTemplateOutput();
      const source = await knownInput({
        state,
        stateFips: fips,
        districts: [
          district(state, 'tiger:sldu:' + fips + '001', 'State Senate District 1'),
          district(state, 'tiger:sldl:' + fips + '001', 'State House District 1'),
        ],
      });
      const result = (today: string, mark = GROUNDED, pay: unknown = schedule) => {
        const legislature = base.template.legislature.map((chamber) =>
          ChamberEntrySchema.parse({ ...chamber, pay }),
        );
        const template = {
          ...base,
          state,
          template: { ...base.template, state, legislature },
          grounded: {
            ...base.grounded,
            'legislature.0.pay': mark,
            'legislature.1.pay': mark,
          },
        };
        return buildKnownBodies({ ...source, today, template });
      };
      const on = result(last);
      const members = on.offices.filter((row) =>
        ['state-house', 'state-senate'].includes(row.office_type_id),
      );
      expect(members.filter((row) => row.office_type_id === 'state-senate')).toHaveLength(1);
      expect(members.filter((row) => row.office_type_id === 'state-house')).toHaveLength(2);
      for (const row of members) {
        expect(BOfficeSchema.parse(row)).toMatchObject({
          pay_kind: 'salary',
          pay_period: 'day',
          pay_amount_cents: schedule.amount_cents,
          pay_annual_cents: null,
        });
        const proof = row.field_meta['pay_amount_cents'];
        expect(proof?.quote).toBe(schedule.quote);
        expect(row.field_meta['pay_annual_cents']).toBeUndefined();
        expect(cachedPayInForce(proof, last, null, row.office_type_id)).toBe(true);
        expect(cachedPayInForce(proof, after, null, row.office_type_id)).toBe(false);
        expect(cachedPayInForce(proof, last, null, 'sheriff')).toBe(false);
        expect(on.officeRefs.find((r) => r.slug === row.slug)?.pay_annual_cents).toBeNull();
      }
      expect(payForRules(schedule.amount_cents, schedule.source_url)).toBeNull();
      for (const off of [
        result(after),
        result(last, UNGROUNDED),
        result(last, GROUNDED, { ...schedule, amount_cents: 123 }),
        result(last, GROUNDED, { ...schedule, quote: 'A legislator may receive travel expenses.' }),
        result(last, GROUNDED, { ...schedule, period: 'year' }),
        result(last, GROUNDED, state === 'WY' ? ut : wy),
        result(last, GROUNDED, { ...schedule, source_url: 'https://example.test/unknown.pdf' }),
      ]) {
        for (const row of off.offices.filter((o) =>
          ['state-house', 'state-senate'].includes(o.office_type_id),
        )) {
          expect(row.pay_amount_cents).toBeNull();
          expect(row.pay_period).toBeNull();
        }
      }
    },
  );

  it('keeps general office templates, expense per diems and zero amounts out of the daily salary path', async () => {
    expect(PayEntrySchema.safeParse(wy).success).toBe(false);
    const chamber = (await zzTemplateOutput()).template.legislature[0];
    for (const pay of [
      { ...wy, kind: 'stipend' },
      { ...wy, kind: 'per_meeting' },
      { ...wy, amount_cents: 0 },
    ]) {
      expect(ChamberEntrySchema.safeParse({ ...chamber, pay }).success).toBe(false);
    }
  });
});
