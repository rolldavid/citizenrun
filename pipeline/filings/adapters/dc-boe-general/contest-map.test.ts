import type { AllowedFilingRow } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { fixtureFilingRow } from '../../../testing/filings.ts';
import type { ParseContext } from '../../types.ts';
import { dcGeneralParseContext } from './__fixtures__/zz-parse-context.fixtures.ts';
import { DC_GENERAL_CONTEST_RULES, resolveOffice } from './contest-map.ts';

/** A row with the given heading as its office text, on the given election date. */
function row(office: string, date = '2026-11-03'): AllowedFilingRow {
  const ward = /^Ward (\d) /u.exec(office);
  return fixtureFilingRow({
    office_text: office,
    district_text: ward === null ? null : `Ward ${ward[1] ?? ''}`,
    jurisdiction_text: 'District of Columbia',
    election_date: date,
  });
}

/**
 * One case per rule, the heading as the saved list writes it (the fixture's rows) and the slug from
 * the parse-context fixture. The 2026 list has no at-large State Board of Education contest: its
 * case takes the heading the rule reads and the general of 2028, when the seat is up.
 */
const CASES: readonly { rule: string; office: string; date?: string; slug: string }[] = [
  {
    rule: 'delegate',
    office: 'Delegate to the House of Representatives',
    slug: 'dc-district-of-columbia-u-s-representative-delegate-district-at-large',
  },
  {
    rule: 'mayor',
    office: 'Mayor of the District of Columbia',
    slug: 'dc-mayor-of-the-district-of-columbia',
  },
  {
    rule: 'council-chair',
    office: 'Chairman of the Council of the District of Columbia',
    slug: 'dc-chairman-of-the-council-of-the-district-of-columbia',
  },
  {
    rule: 'council-at-large',
    office: 'At-Large Member of the Council',
    slug: 'dc-at-large-member-of-the-council-of-the-district-of-columbia',
  },
  {
    rule: 'council-ward',
    office: 'Ward 1 Member of the Council',
    slug: 'dc-district-of-columbia-ward-1',
  },
  {
    rule: 'attorney-general',
    office: 'Attorney General',
    slug: 'dc-attorney-general-for-the-district-of-columbia',
  },
  {
    rule: 'sboe-at-large',
    office: 'At-Large Member of the State Board of Education',
    date: '2028-11-07',
    slug: 'dc-district-of-columbia-state-board-of-education-at-large-member',
  },
  {
    rule: 'sboe-ward',
    office: 'Ward 5 Member of the State Board of Education',
    slug: 'dc-washington-city-state-board-of-education-ward-5',
  },
];

describe('dc-boe-general contest map', () => {
  it('has one case per rule', () => {
    expect(CASES.map((c) => c.rule)).toEqual(DC_GENERAL_CONTEST_RULES.map((r) => r.id));
  });

  for (const c of CASES) {
    it(`contest map: ${c.rule}`, () => {
      expect(resolveOffice(row(c.office, c.date), dcGeneralParseContext)).toBe(c.slug);
    });
  }

  it('two offices match gives null', () => {
    // A second mayor office of the District with no election on the row's date: the two cannot
    // be told apart by the election either.
    const [mayor] = dcGeneralParseContext.offices.filter((o) => o.officeTypeId === 'mayor');
    if (mayor === undefined) {
      expect.fail('the fixture has a mayor office');
    }
    const twice: ParseContext = {
      ...dcGeneralParseContext,
      offices: [...dcGeneralParseContext.offices, { ...mayor, slug: 'dc-fixture-second-mayor' }],
      elections: dcGeneralParseContext.elections.filter((e) => e.officeSlug !== mayor.slug),
    };
    expect(resolveOffice(row('Mayor of the District of Columbia'), twice)).toBeNull();
    // With the election back, the office that has it wins the tie.
    expect(
      resolveOffice(row('Mayor of the District of Columbia'), {
        ...twice,
        elections: dcGeneralParseContext.elections,
      }),
    ).toBe(mayor.slug);
  });

  it('the shadow delegation, an unknown heading and a ward no office has give null', () => {
    expect(resolveOffice(row('United States Senator'), dcGeneralParseContext)).toBeNull();
    expect(resolveOffice(row('United States Representative'), dcGeneralParseContext)).toBeNull();
    expect(resolveOffice(row('President of the United States'), dcGeneralParseContext)).toBeNull();
    expect(resolveOffice(row('Ward 8 Member of the Council'), dcGeneralParseContext)).toBeNull();
    expect(resolveOffice(row('Ward 9 Member of the Council'), dcGeneralParseContext)).toBeNull();
  });
});
