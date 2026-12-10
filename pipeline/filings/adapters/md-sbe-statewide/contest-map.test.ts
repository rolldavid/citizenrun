import { describe, expect, it } from 'vitest';
import { fixtureFilingRow } from '../../../testing/filings.ts';
import type { ParseContext } from '../../types.ts';
import { mdDistrictOf, mdOfficeCell } from '../md-sbe-common/contest.ts';
import { mdStatewideParseContext } from './__fixtures__/zz-parse-context.fixtures.ts';
import { MD_STATEWIDE_RULES, resolveOffice } from './contest-map.ts';

const ctx = mdStatewideParseContext;

/** A row of the 2026 general with the list's texts; every other field a fixture value. */
function row(
  officeText: string,
  districtText: string | null,
  jurisdictionText: string | null = null,
) {
  return fixtureFilingRow({
    office_text: officeText,
    district_text: districtText,
    jurisdiction_text: jurisdictionText,
    election_date: '2026-11-03',
  });
}

/** One case per rule: the texts of a row as the adapter writes them and the slug it places. */
const CASES: readonly {
  rule: string;
  texts: [string, string | null, string | null];
  slug: string;
}[] = [
  {
    rule: 'governor',
    texts: ['Governor / Lt. Governor', null, null],
    slug: 'md-governor-of-maryland',
  },
  {
    rule: 'lieutenant-governor',
    texts: ['Lt. Governor', null, null],
    slug: 'md-lieutenant-governor-of-maryland',
  },
  { rule: 'comptroller', texts: ['Comptroller', null, null], slug: 'md-comptroller-of-maryland' },
  {
    rule: 'attorney-general',
    texts: ['Attorney General', null, null],
    slug: 'md-attorney-general-of-maryland',
  },
  {
    rule: 'us-house',
    texts: [
      'Representative in Congress, Congressional District 4',
      'Congressional District 4',
      null,
    ],
    slug: 'md-maryland-u-s-representative-congressional-district-4',
  },
  {
    rule: 'state-senate',
    texts: ['State Senator, Legislative District 40', 'Legislative District 40', null],
    slug: 'md-maryland-state-senate-district-40',
  },
  {
    rule: 'state-house',
    texts: ['House of Delegates, Legislative District 2B', 'Legislative District 2B', null],
    slug: 'md-maryland-state-legislative-subdistrict-2b',
  },
  {
    rule: 'circuit-court-judge',
    texts: [
      'Judge of the Circuit Court, Judicial Circuit 3, Baltimore County',
      'Judicial Circuit 3',
      'Baltimore County',
    ],
    slug: 'md-judge-of-the-circuit-court-for-baltimore-county',
  },
  {
    rule: 'supreme-court-justice',
    texts: ['Justice Supreme Court of Maryland, Appellate Circuit 4', 'Appellate Circuit 4', null],
    slug: 'md-justice-of-the-supreme-court-of-maryland-fourth-appellate-judicial-circuit',
  },
  {
    rule: 'appellate-court-judge-at-large',
    texts: ['Judge Appellate Court of Maryland At Large', null, null],
    slug: 'md-judge-of-the-appellate-court-of-maryland-at-large',
  },
  {
    rule: 'appellate-court-judge',
    texts: ['Judge Appellate Court of Maryland, Appellate Circuit 4', 'Appellate Circuit 4', null],
    slug: 'md-judge-of-the-appellate-court-of-maryland-fourth-appellate-judicial-circuit',
  },
];

/** The fixture context with the Appellate Court's Fourth Circuit seat, which no row of the saved list holds. */
const withAppellateCircuit: ParseContext = {
  ...ctx,
  offices: [
    ...ctx.offices,
    {
      slug: 'md-judge-of-the-appellate-court-of-maryland-fourth-appellate-judicial-circuit',
      title: 'Judge of the Appellate Court of Maryland, Fourth Appellate Judicial Circuit',
      jurisdictionKey: 'state:MD',
      districtKey: 'county_union:MD:court-appellate-circuit-4',
      officeTypeId: 'state-appellate-judge',
      seats: 1,
      placeholder: false,
    },
  ],
};

describe('the Maryland statewide contest map', () => {
  it('has one case per rule', () => {
    expect(CASES.map((c) => c.rule)).toEqual(MD_STATEWIDE_RULES.map((rule) => rule.id));
  });

  for (const c of CASES) {
    it(`contest map: ${c.rule}`, () => {
      expect(resolveOffice(row(...c.texts), withAppellateCircuit)).toBe(c.slug);
    });
  }

  it('two offices match gives null', () => {
    const governor = ctx.offices.find((office) => office.slug === 'md-governor-of-maryland');
    if (governor === undefined) {
      throw new Error('the fixture context has no Governor');
    }
    // A second Governor with no election on the row's date, and the first's elections removed.
    const twice: ParseContext = {
      ...ctx,
      offices: [...ctx.offices, { ...governor, slug: 'md-second-governor-fixture' }],
      elections: ctx.elections.filter((election) => election.officeSlug !== governor.slug),
    };
    expect(resolveOffice(row('Governor / Lt. Governor', null), twice)).toBeNull();
  });

  it('a district the context lacks, a lettered Senate label and an office outside the rules give null', () => {
    expect(
      resolveOffice(
        row('House of Delegates, Legislative District 11', 'Legislative District 11'),
        ctx,
      ),
    ).toBeNull();
    expect(
      resolveOffice(row('State Senator, Legislative District 2B', 'Legislative District 2B'), ctx),
    ).toBeNull();
    expect(resolveOffice(row('House of Delegates', null), ctx)).toBeNull();
    expect(resolveOffice(row('Clerk of the Court of Appeals', null), ctx)).toBeNull();
    // A circuit judge with no county.
    expect(
      resolveOffice(
        row('Judge of the Circuit Court, Judicial Circuit 3', 'Judicial Circuit 3'),
        ctx,
      ),
    ).toBeNull();
  });

  it('reads the office cell and the district of the texts', () => {
    expect(mdOfficeCell('House of Delegates, Legislative District 2B')).toBe('house of delegates');
    expect(mdOfficeCell('Governor / Lt. Governor')).toBe('governor / lt. governor');
    expect(mdDistrictOf('Legislative District 2B')).toBe('2B');
    expect(mdDistrictOf('Councilmanic District a')).toBe('A');
    expect(mdDistrictOf('Appellate Circuit 4')).toBe('4');
    expect(mdDistrictOf('Municipality Cumberland Cu')).toBeNull();
    expect(mdDistrictOf(null)).toBeNull();
  });
});
