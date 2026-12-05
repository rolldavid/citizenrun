// The county offices' 2022 dates, as the Secretary of State's 2022 counties calendar publishes
// them (PIPE-rules-fixtures).
import type { RulesFixture } from '../../../types.ts';
import { COUNTY_SHERIFF } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'MN',
  source: {
    title:
      'Office of the Minnesota Secretary of State, 2022 Minnesota Counties Elections Calendar (updated 1/24/2022)',
    url: 'https://sos.mn.gov/media/4719/2022-counties-elections-calendar.pdf',
    retrievedOn: '2026-12-04',
    sha256: 'd075c996181f4d94c934c82a030a5fd89b43b86f7742bbb26e90ee44d7dc487b',
  },
  contests: [
    {
      id: 'mn-2022-county-sheriff-elections',
      office: COUNTY_SHERIFF,
      year: 2022,
      expect: [
        { date: '2022-08-09', kind: 'primary', party: null },
        { date: '2022-11-08', kind: 'general', party: null },
      ],
      quote:
        'August 09, 2022 Tuesday August 09, 2022 Tuesday STATE PRIMARY DAY: County: The second Tuesday in August. … November 08, 2022 Tuesday November 08, 2022 Tuesday STATE GENERAL ELECTION DAY: County: The first Tuesday after the first Monday in November.',
    },
  ],
  cases: [
    {
      id: 'mn-2022-county-sheriff-affidavit',
      office: COUNTY_SHERIFF,
      contest: { date: '2022-08-09', kind: 'primary', party: null },
      expect: [
        {
          track: 'nonpartisan',
          opensOn: '2022-05-17',
          closesOn: '2022-05-31',
          withdrawalDeadline: '2022-06-02',
        },
      ],
      quote:
        'May 17, 2022 Tuesday May 31, 2022 Tuesday County: Federal, state and county (including SWCD) offices State Election cycle "early" filing period. … June 02, 2022 Thursday June 02, 2022 Thursday County: Last day for candidates who filed by June 5th for a State Primary ballot office to withdraw by 5:00 p.m. - no later than two days after the last day for filing for the office.',
    },
    {
      id: 'mn-2022-county-sheriff-write-in',
      office: COUNTY_SHERIFF,
      contest: { date: '2022-11-08', kind: 'general', party: null },
      expect: [{ track: 'write_in', closesOn: '2022-11-01' }],
      quote:
        'November 01, 2022 Tuesday November 01, 2022 Tuesday County: Last day for a candidate for county, state, judicial or federal office who wants write-in votes for their name counted on State General ballots must file a written request with the filing officer.',
    },
  ],
};
