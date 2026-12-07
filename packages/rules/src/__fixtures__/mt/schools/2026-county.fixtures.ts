// Sweet Grass County's Election Filing Fees & Deadlines for 2026, posted by its clerk and recorder:
// the primary and general election days and the declaration for nomination of a county office,
// the superintendent of schools among them.
import type { RulesFixture } from '../../../types.ts';
import { COUNTY_SUPERINTENDENT } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'MT',
  source: {
    title: 'Sweet Grass County Clerk & Recorder, Election Filing Fees & Deadlines (2026)',
    url: 'https://sgcountymt.gov/government-departments/county-govt/clerk-recorder/elections/filing-fees-deadlines/',
    retrievedOn: '2026-12-07',
    sha256: '62997a83f425baa019251c86dae4e17c8715cf5fcaf95331a713d3b34c0da08b',
  },
  contests: [
    {
      id: 'mt-2026-county-superintendent',
      office: COUNTY_SUPERINTENDENT,
      year: 2026,
      expect: [
        { date: '2026-06-02', kind: 'primary', party: 'democratic' },
        { date: '2026-06-02', kind: 'primary', party: 'libertarian' },
        { date: '2026-06-02', kind: 'primary', party: 'republican' },
        { date: '2026-11-03', kind: 'general', party: null },
      ],
      quote: 'Primary Election – June 2, 2026 • General Election – November 3, 2026',
    },
  ],
  cases: [
    {
      id: 'mt-2026-county-superintendent-declaration',
      office: COUNTY_SUPERINTENDENT,
      contest: { date: '2026-06-02', kind: 'primary', party: 'republican' },
      expect: [
        {
          track: 'party_primary',
          opensOn: '2026-02-17',
          closesOn: '2026-03-04',
          closesTime: '17:00',
        },
      ],
      quote:
        'First day to File – February 17, 2026 • Last day to File – 5:00 pm on March 4, 2026 • Declaration for Nomination for County office is available through the Clerk and Recorder’s office. Declarations are due no later than 5:00 p.m. on March 4, 2026',
    },
  ],
};
