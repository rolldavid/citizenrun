import type { AllowedFilingRow } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { fixtureFilingRow } from '../../../testing/filings.ts';
import type { ParseContext } from '../../types.ts';
import { txParseContext } from './__fixtures__/zz-parse-context.fixtures.ts';
import { TX_SOS_CONTEST_RULES, resolveOffice } from './contest-map.ts';

/** A row whose office, district, jurisdiction, party and election date are given; every other field a fixture value. */
function row(
  officeText: string,
  districtText: string | null,
  jurisdictionText: string,
  party: string | null = null,
  electionDate = '2026-11-03',
): AllowedFilingRow {
  return fixtureFilingRow({
    office_text: officeText,
    district_text: districtText,
    jurisdiction_text: jurisdictionText,
    party,
    election_date: electionDate,
  });
}

// No Texas list has been read yet (the application answered with a challenge): each case is the
// `title` of an office of the parse context, with its county or `Texas` as the jurisdiction, and
// the slug it places. A list's own office texts replace these when the adapter is built on a list.
const CASES: readonly { rule: string; row: AllowedFilingRow; slug: string }[] = [
  {
    rule: 'us-senate',
    row: row('U.S. Senator', null, 'Texas'),
    slug: 'tx-texas-u-s-senator-class-2',
  },
  {
    rule: 'us-house',
    row: row('U.S. Representative, Congressional District 7', null, 'Texas'),
    slug: 'tx-texas-u-s-representative-congressional-district-7',
  },
  {
    rule: 'state-senate',
    row: row('State Senator, District 15', null, 'Texas'),
    slug: 'tx-texas-state-senate-district-15',
  },
  {
    rule: 'state-house',
    row: row('State Representative', 'District 134', 'Texas'),
    slug: 'tx-texas-state-house-district-134',
  },
  {
    rule: 'lieutenant-governor',
    row: row('Lieutenant Governor', null, 'Texas'),
    slug: 'tx-texas-lieutenant-governor',
  },
  { rule: 'governor', row: row('Governor', null, 'Texas'), slug: 'tx-texas-governor' },
  {
    rule: 'attorney-general',
    row: row('Attorney General', null, 'Texas'),
    slug: 'tx-texas-attorney-general',
  },
  {
    rule: 'comptroller',
    row: row('Comptroller of Public Accounts', null, 'Texas'),
    slug: 'tx-texas-comptroller-of-public-accounts',
  },
  {
    rule: 'general-land-office',
    row: row('Commissioner of the General Land Office', null, 'Texas'),
    slug: 'tx-texas-commissioner-of-the-general-land-office',
  },
  {
    rule: 'precinct-chair',
    row: row(
      'Harris County Democratic Party Precinct Chair',
      null,
      'Harris County',
      'democratic',
      '2026-03-03',
    ),
    slug: 'tx-harris-county-democratic-party-precinct-chair',
  },
  {
    rule: 'county-chair',
    row: row(
      'Harris County Republican Party County Chair',
      null,
      'Harris County',
      'republican',
      '2026-03-03',
    ),
    slug: 'tx-harris-county-republican-party-county-chair',
  },
  {
    rule: 'county-judge',
    row: row('Harris County Judge', null, 'Harris County'),
    slug: 'tx-harris-county-judge',
  },
  {
    rule: 'county-commissioner',
    row: row('Harris County Commissioner, Precinct 2', null, 'Harris County'),
    slug: 'tx-harris-county-commissioner-precinct-2',
  },
  {
    rule: 'county-clerk',
    row: row('Harris County Clerk', null, 'Harris County'),
    slug: 'tx-harris-county-clerk',
  },
  {
    rule: 'district-clerk',
    row: row('Harris County District Clerk', null, 'Harris County'),
    slug: 'tx-harris-county-district-clerk',
  },
  {
    rule: 'sheriff',
    row: row('Harris County Sheriff', null, 'Harris County'),
    slug: 'tx-harris-county-sheriff',
  },
  {
    rule: 'tax-assessor-collector',
    row: row('Harris County Tax Assessor-Collector', null, 'Harris County'),
    slug: 'tx-harris-county-tax-assessor-collector',
  },
];

describe('the Texas contest map', () => {
  for (const c of CASES) {
    it(`contest map: ${c.rule}`, () => {
      expect(resolveOffice(c.row, txParseContext)).toBe(c.slug);
    });
  }

  it('has one case per rule', () => {
    expect(CASES.map((c) => c.rule)).toEqual(TX_SOS_CONTEST_RULES.map((rule) => rule.id));
  });

  it('reads a district written in its own column and a county without "County"', () => {
    expect(
      resolveOffice(
        row('U.S. Representative', 'Congressional District 07', 'Texas'),
        txParseContext,
      ),
    ).toBe('tx-texas-u-s-representative-congressional-district-7');
    expect(resolveOffice(row('County Commissioner', 'Precinct 1', 'Harris'), txParseContext)).toBe(
      'tx-harris-county-commissioner-precinct-1',
    );
  });

  it('a row outside the rules keeps a null hint', () => {
    expect(
      resolveOffice(row('Fixture Office No Rule Reads', null, 'Texas'), txParseContext),
    ).toBeNull();
  });

  it('a county office on a row that names no county gives null', () => {
    expect(resolveOffice(row('County Judge', null, 'Texas'), txParseContext)).toBeNull();
  });

  it('two offices match gives null', () => {
    const governor = txParseContext.offices.find((office) => office.slug === 'tx-texas-governor');
    expect(governor).toBeDefined();
    if (governor === undefined) {
      return;
    }
    // A second governor office of the state with the same elections, added for the test beside
    // the real rows, so the election on the row's date does not tell them apart either.
    const copy = 'zz-fixture-second-governor';
    const twoOffices: ParseContext = {
      ...txParseContext,
      offices: [...txParseContext.offices, { ...governor, slug: copy }],
      elections: [
        ...txParseContext.elections,
        ...txParseContext.elections
          .filter((election) => election.officeSlug === governor.slug)
          .map((election) => ({ ...election, key: `${copy}|${election.date}`, officeSlug: copy })),
      ],
    };
    expect(resolveOffice(row('Governor', null, 'Texas'), twoOffices)).toBeNull();
  });

  it('two senate seats are told apart by the election on the row date, or not at all', () => {
    // Both seats are statewide offices of the type; only class 2 has an election on 2026-11-03,
    // only class 1 on 2030-11-05, and neither on 2027-11-02.
    expect(
      resolveOffice(row('U.S. Senator', null, 'Texas', null, '2030-11-05'), txParseContext),
    ).toBe('tx-texas-u-s-senator-class-1');
    expect(
      resolveOffice(row('U.S. Senator', null, 'Texas', null, '2027-11-02'), txParseContext),
    ).toBeNull();
  });
});
