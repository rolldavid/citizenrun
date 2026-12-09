import type { AllowedFilingRow } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { fixtureFilingRow } from '../../../testing/filings.ts';
import type { ParseContext } from '../../types.ts';
import { dcAncParseContext } from './__fixtures__/zz-parse-context.fixtures.ts';
import { DC_ANC_CONTEST_RULES, resolveOffice } from './contest-map.ts';

const PREFIX = 'dc-washington-city-advisory-neighborhood-commissioner-single-member-district-';

/** A row of the given single member district as the list writes it. */
function row(smd: string, date = '2026-11-03'): AllowedFilingRow {
  return fixtureFilingRow({
    office_text: `Advisory Neighborhood Commissioner ${smd}`,
    district_text: smd,
    jurisdiction_text: 'District of Columbia',
    election_date: date,
  });
}

/** One case per rule, the district as the saved list writes it and the slug from the parse-context fixture. */
const CASES: readonly { rule: string; smd: string; slug: string }[] = [
  { rule: 'anc-smd', smd: '1A01', slug: `${PREFIX}1a01` },
  { rule: 'anc-cross-ward', smd: '3/4G01', slug: `${PREFIX}3g01` },
];

describe('dc-boe-anc contest map', () => {
  it('has one case per rule', () => {
    expect(CASES.map((c) => c.rule)).toEqual(DC_ANC_CONTEST_RULES.map((r) => r.id));
  });

  for (const c of CASES) {
    it(`contest map: ${c.rule}`, () => {
      expect(resolveOffice(row(c.smd), dcAncParseContext)).toBe(c.slug);
    });
  }

  it('a commission across two wards is matched as written first', () => {
    expect(resolveOffice(row('6/8F05'), dcAncParseContext)).toBe(`${PREFIX}6-8f05`);
  });

  it('two offices match gives null', () => {
    const [office] = dcAncParseContext.offices.filter((o) => o.slug === `${PREFIX}1a01`);
    if (office === undefined) {
      expect.fail('the fixture has the 1A01 office');
    }
    const twice: ParseContext = {
      ...dcAncParseContext,
      offices: [...dcAncParseContext.offices, { ...office, slug: 'dc-fixture-second-1a01' }],
      elections: dcAncParseContext.elections.filter((e) => e.officeSlug !== office.slug),
    };
    expect(resolveOffice(row('1A01'), twice)).toBeNull();
  });

  it('a district no office has, and other text, give null', () => {
    expect(resolveOffice(row('8Z01'), dcAncParseContext)).toBeNull();
    expect(resolveOffice(row('9/9Z01'), dcAncParseContext)).toBeNull();
    expect(
      resolveOffice(
        fixtureFilingRow({ office_text: 'Attorney General', election_date: '2026-11-03' }),
        dcAncParseContext,
      ),
    ).toBeNull();
  });
});
