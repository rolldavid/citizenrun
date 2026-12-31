import { describe, expect, it } from 'vitest';
import type { AllowedFilingRow } from '@citizenrun/shared';
import type { ParseContext } from '../../filings/types.ts';
import { resolveOffice } from '../state-results/contest-maps/in.ts';
import {
  IN_TOWN_COUNCIL_2027_FILING_CHECKS,
  parseInTownCouncilRosterEntries,
  reconcileInTownCouncilWinners,
} from './in-town-councils.ts';

function mockRow(overrides: Partial<AllowedFilingRow>): AllowedFilingRow {
  return {
    name: 'Elena Brooks',
    first_name: 'Elena',
    middle_name: null,
    last_name: 'Brooks',
    suffix: null,
    office_text: 'Sample Town Council',
    district_text: null,
    jurisdiction_text: null,
    party: null,
    filed_on: null,
    status: 'filed',
    election_date: '2026-11-03',
    source_url: 'https://example.invalid/in-filings',
    ...overrides,
  };
}

describe('Indiana town council contest map, ENR reconciliation, and direct roster guards', () => {
  it('resolves Town Board wording and county-scoped unique prefixes while quarantining township collisions', () => {
    const parse: ParseContext = {
      state: 'IN',
      today: '2026-12-29',
      checkedAt: '2026-12-29T00:00:00.000Z',
      districts: [],
      tracks: [],
      officeholders: [],
      elections: [],
      jurisdictions: [
        {
          key: 'tiger:county:18165',
          kind: 'county',
          name: 'Vermillion County',
          parentKey: 'state:IN',
        },
        { key: 'tiger:county:18171', kind: 'county', name: 'Warren County', parentKey: 'state:IN' },
        {
          key: 'tiger:county:18153',
          kind: 'county',
          name: 'Sullivan County',
          parentKey: 'state:IN',
        },
        { key: 'tiger:county:18019', kind: 'county', name: 'Clark County', parentKey: 'state:IN' },
        {
          key: 'census:126089',
          kind: 'city',
          name: 'Fairview Park town',
          parentKey: 'tiger:county:18165',
        },
        {
          key: 'census:163691',
          kind: 'city',
          name: 'State Line City town',
          parentKey: 'tiger:county:18171',
        },
        {
          key: 'census:190115',
          kind: 'city',
          name: 'Farmersburg town',
          parentKey: 'tiger:county:18153',
        },
        {
          key: 'census:163483',
          kind: 'city',
          name: 'Borden town',
          parentKey: 'tiger:county:18019',
        },
      ],
      offices: [
        {
          slug: 'in-fairview-park-town-council',
          jurisdictionKey: 'census:126089',
          officeTypeId: 'city-council',
          title: 'Fairview Park Town Council',
          districtKey: 'tiger:place:1822576',
          seats: 5,
          placeholder: false,
        },
        {
          slug: 'in-state-line-city-town-council',
          jurisdictionKey: 'census:163691',
          officeTypeId: 'city-council',
          title: 'State Line City Town Council',
          districtKey: 'tiger:place:1872764',
          seats: 5,
          placeholder: false,
        },
        {
          slug: 'in-farmersburg-town-council',
          jurisdictionKey: 'census:190115',
          officeTypeId: 'city-council',
          title: 'Farmersburg Town Council',
          districtKey: 'tiger:place:1822738',
          seats: 5,
          placeholder: false,
        },
        {
          slug: 'in-borden-town-council',
          jurisdictionKey: 'census:163483',
          officeTypeId: 'city-council',
          title: 'Borden Town Council',
          districtKey: 'tiger:place:1806634',
          seats: 5,
          placeholder: false,
        },
      ],
    };

    expect(
      resolveOffice(
        mockRow({ office_text: 'Fairview Town Council', jurisdiction_text: 'Vermillion County' }),
        parse,
      ),
    ).toBe('in-fairview-park-town-council');

    expect(
      resolveOffice(
        mockRow({ office_text: 'State Line Town Council', jurisdiction_text: 'Warren County' }),
        parse,
      ),
    ).toBe('in-state-line-city-town-council');

    expect(
      resolveOffice(
        mockRow({ office_text: 'Farmersburg Town Board', jurisdiction_text: 'Sullivan County' }),
        parse,
      ),
    ).toBe('in-farmersburg-town-council');

    // Borden town council title paired with Wood Township jurisdiction must be quarantined.
    expect(
      resolveOffice(
        mockRow({ office_text: 'Borden Town Council', jurisdiction_text: 'Wood Township' }),
        parse,
      ),
    ).toBeNull();
  });

  it('enforces Certified=T, deduplicates multi-county Edinburgh, and quarantines Borden/Albany/prefix holds', () => {
    const audits = reconcileInTownCouncilWinners([
      // Multi-county Edinburgh repeated across Bartholomew, Johnson, Shelby (Certified=T)
      {
        electionDate: '2023-11-07',
        certifiedFlag: 'T',
        county: 'Bartholomew',
        jurisdictionUnit: 'Edinburgh',
        officeTitle: 'Edinburgh Town Council',
        officeCategory: 'Town Council Member',
        printedSeats: 3,
        candidateName: 'Elena Brooks',
        won: true,
        sourceUrl: 'https://enr.indianavoters.in.gov/site/download/AllOfficeResults.csv',
      },
      {
        electionDate: '2023-11-07',
        certifiedFlag: 'T',
        county: 'Johnson',
        jurisdictionUnit: 'Edinburgh',
        officeTitle: 'Edinburgh Town Council',
        officeCategory: 'Town Council Member',
        printedSeats: 3,
        candidateName: 'Elena Brooks',
        won: true,
        sourceUrl: 'https://enr.indianavoters.in.gov/site/download/AllOfficeResults.csv',
      },
      {
        electionDate: '2023-11-07',
        certifiedFlag: 'T',
        county: 'Shelby',
        jurisdictionUnit: 'Edinburgh',
        officeTitle: 'Edinburgh Town Council',
        officeCategory: 'Town Council Member',
        printedSeats: 3,
        candidateName: 'Elena Brooks',
        won: true,
        sourceUrl: 'https://enr.indianavoters.in.gov/site/download/AllOfficeResults.csv',
      },
      // Uncertified 2026 Edinburgh winner (Certified=F)
      {
        electionDate: '2026-11-03',
        certifiedFlag: 'F',
        county: 'Johnson',
        jurisdictionUnit: 'Edinburgh',
        officeTitle: 'Edinburgh Town Council',
        officeCategory: 'Town Council Member',
        printedSeats: 2,
        candidateName: 'Jordan Mercer',
        won: true,
        sourceUrl: 'https://enr.indianavoters.in.gov/site/download/AllOfficeResults.csv',
      },
      // Borden category conflict (Township Board + Wood unit)
      {
        electionDate: '2026-11-03',
        certifiedFlag: 'F',
        county: 'Clark',
        jurisdictionUnit: 'Wood',
        officeTitle: 'Borden Town Council',
        officeCategory: 'Township Board Member',
        printedSeats: 3,
        candidateName: 'Sam Rivera',
        won: true,
        sourceUrl: 'https://enr.indianavoters.in.gov/site/download/AllOfficeResults.csv',
      },
      // Abbreviated prefix Fairview -> Fairview Park
      {
        electionDate: '2026-11-03',
        certifiedFlag: 'F',
        county: 'Vermillion',
        jurisdictionUnit: 'Fairview',
        officeTitle: 'Fairview Town Council',
        officeCategory: 'Town Council Member',
        printedSeats: 5,
        candidateName: 'Avery Patel',
        won: true,
        sourceUrl: 'https://enr.indianavoters.in.gov/site/download/AllOfficeResults.csv',
      },
      // Contested Albany cross-county disagreement
      {
        electionDate: '2022-11-08',
        certifiedFlag: 'T',
        county: 'Delaware',
        jurisdictionUnit: 'Albany',
        officeTitle: 'Albany Town Council',
        officeCategory: 'Town Council Member',
        printedSeats: 2,
        candidateName: 'Riley Chen',
        won: true,
        sourceUrl: 'https://enr.indianavoters.in.gov/site/download/AllOfficeResults.csv',
      },
      {
        electionDate: '2022-11-08',
        certifiedFlag: 'T',
        county: 'Randolph',
        jurisdictionUnit: 'Albany',
        officeTitle: 'Albany Town Council',
        officeCategory: 'Town Council Member',
        printedSeats: 2,
        candidateName: 'Morgan Diaz',
        won: true,
        sourceUrl: 'https://enr.indianavoters.in.gov/site/download/AllOfficeResults.csv',
      },
    ]);

    const byName = new Map(audits.map((a) => [a.candidateName, a]));
    expect(byName.get('Elena Brooks')?.status).toBe('certified_winner');
    expect(byName.get('Elena Brooks')?.counties).toEqual(['Bartholomew', 'Johnson', 'Shelby']);
    expect(byName.get('Jordan Mercer')?.status).toBe('hold_uncertified');
    expect(byName.get('Sam Rivera')?.status).toBe('hold_category_conflict');
    expect(byName.get('Avery Patel')?.status).toBe('hold_abbreviated_prefix');
    expect(byName.get('Riley Chen')?.status).toBe('hold_cross_county_mismatch');
    expect(byName.get('Morgan Diaz')?.status).toBe('hold_cross_county_mismatch');
  });

  it('parses direct Indiana town rosters without inferring missing districts from emails and honors term floor', () => {
    const parsed = parseInTownCouncilRosterEntries(
      [
        {
          rawName: 'Elena Brooks, President',
          seatLabel: 'At-Large',
          termRangeText: '1/1/2024 - 12/31/2027',
        },
        { rawName: 'Jordan Mercer', seatLabel: 'At-Large', termRangeText: '1/1/2023 - 12/31/2026' },
        { rawName: 'district3@example.invalid', seatLabel: 'District 3', termRangeText: null },
        { rawName: 'Morgan Former', seatLabel: 'At-Large', termRangeText: '1/1/2020 - 12/31/2023' },
      ],
      {
        townName: 'Edinburgh',
        county: 'Johnson',
        sourceUrl: 'https://example.invalid/town_council',
        readOn: '2026-12-29',
      },
    );

    expect(parsed.rows.map((r) => [r.holder?.full, r.seat, r.termEnd])).toEqual([
      ['Elena Brooks', 'At-Large', '2027-12-31'],
      ['Jordan Mercer', 'At-Large', '2026-12-31'],
    ]);
    expect(parsed.skippedUnreadableOrContact).toBe(1);
    expect(IN_TOWN_COUNCIL_2027_FILING_CHECKS.filingOpens).toBe('2027-01-06');
    expect(IN_TOWN_COUNCIL_2027_FILING_CHECKS.primaryCloses).toBe('2027-02-05');
  });
});
