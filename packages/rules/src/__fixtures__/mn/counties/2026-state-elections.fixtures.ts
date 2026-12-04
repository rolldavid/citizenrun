// The county offices' 2026 dates, as the Secretary of State's 2026 counties calendar publishes
// them (PIPE-rules-fixtures).
import type { RulesFixture } from '../../../types.ts';
import { COUNTY_SHERIFF } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'MN',
  source: {
    title:
      'Office of the Minnesota Secretary of State, 2026 Minnesota Counties Calendar (updated 2/13/2026)',
    url: 'https://www.sos.mn.gov/media/imefeepr/counties-elections-calendar.pdf',
    retrievedOn: '2026-12-04',
    sha256: 'c6e5928832c13228428574bdd07b720dc4e0156d153263c5fb5a33cc61c2d64e',
  },
  contests: [
    {
      id: 'mn-2026-county-sheriff-elections',
      office: COUNTY_SHERIFF,
      year: 2026,
      expect: [
        { date: '2026-08-11', kind: 'primary', party: null },
        { date: '2026-11-03', kind: 'general', party: null },
      ],
      quote:
        'Tuesday, August 11, 2026 Tuesday, August 11, 2026 STATE PRIMARY ELECTION DAY: The second Tuesday in August. … Tuesday, November 3, 2026 Tuesday, November 3, 2026 STATE GENERAL ELECTION DAY: First Tuesday after the first Monday in November.',
    },
  ],
  cases: [
    {
      id: 'mn-2026-county-sheriff-affidavit',
      office: COUNTY_SHERIFF,
      contest: { date: '2026-08-11', kind: 'primary', party: null },
      expect: [
        {
          track: 'nonpartisan',
          opensOn: '2026-05-19',
          closesOn: '2026-06-02',
          withdrawalDeadline: '2026-06-04',
        },
      ],
      quote:
        'Tuesday, May 19, 2026 Tuesday, June 2, 2026 Candidate filing period for federal, state, county, soil and water conservation districts, cities with a primary and school districts with a primary (known as the early filing period). … opens 84 days before election and closes 70 days before election. … Thursday, June 4, 2026 Thursday, June 4, 2026 Last day for (early filing) candidates to withdraw. Candidates may withdraw until 5:00 p.m. by filing an Affidavit of Withdrawal - within 2 days after filing closes.',
    },
    {
      id: 'mn-2026-county-sheriff-write-in',
      office: COUNTY_SHERIFF,
      contest: { date: '2026-11-03', kind: 'general', party: null },
      expect: [{ track: 'write_in', closesOn: '2026-10-15' }],
      quote:
        'Thursday, October 15, 2026 Thursday, October 15, 2026 Last day for write-in candidates for county, state, federal, judicial office, who wishes to have write-in votes to be counted, to file a written request with filing officer. … no later than 5:00 p.m. the 19th day before the general election.',
    },
  ],
};
