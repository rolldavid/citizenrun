// The county offices' 2024 filing dates, as the Secretary of State's 2024 county calendar
// publishes them (PIPE-rules-fixtures). County board districts were on the 2024 ballot.
import type { RulesFixture } from '../../../types.ts';
import { COUNTY_COMMISSIONER } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'MN',
  source: {
    title:
      'Office of the Minnesota Secretary of State, 2024 Minnesota County Elections Calendar (updated 1/24/2024)',
    url: 'https://sos.mn.gov/media/5216/counties-elections-calendar.pdf',
    retrievedOn: '2026-12-04',
    sha256: '1df560e9e3de273b763b3d99c659dae9be2ff85a30f48bb95f997d2a2f64bae3',
  },
  contests: [],
  cases: [
    {
      id: 'mn-2024-county-commissioner-affidavit',
      office: COUNTY_COMMISSIONER,
      contest: { date: '2024-08-13', kind: 'primary', party: null },
      expect: [
        {
          track: 'nonpartisan',
          opensOn: '2024-05-21',
          closesOn: '2024-06-04',
          withdrawalDeadline: '2024-06-06',
        },
      ],
      quote:
        'May 21, 2024 Tuesday June 04, 2024 Tuesday Candidate filing period for federal, state, county, soil and water conservation districts, cities with a primary and school districts with a primary (known as the early filing period) - opens 84 days before election and closes 70 days before election. … June 06, 2024 Thursday June 06, 2024 Thursday Last day for (early filing) candidates to withdraw. Candidates may withdraw until 5:00 p.m. by filing an Affidavit of Withdrawal - within 2 days after filing closes.',
    },
    {
      id: 'mn-2024-county-commissioner-write-in',
      office: COUNTY_COMMISSIONER,
      contest: { date: '2024-11-05', kind: 'general', party: null },
      expect: [{ track: 'write_in', closesOn: '2024-10-29' }],
      quote:
        'October 29, 2024 Tuesday October 29, 2024 Tuesday Last day for write-in candidates for county, state, federal, judicial office, who wishes to have write-in votes to be counted, to file a written request with filing officer. … no later than 5:00 p.m. the 7th day before the general election.',
    },
  ],
};
