// The county committees at the May 24, 2022 preferential primary, from the State Board of Election
// Commissioners' 2022 handbook, as the Secretary of State publishes it.
import type { RulesFixture } from '../../../types.ts';
import { CALHOUN_COMMITTEE_MEMBER, PULASKI_COMMITTEE_MEMBER } from './offices.ts';

const DATES =
  'May 24, 2022 Preferential Primary Election and Nonpartisan General Election June 21, 2022 General Primary (Runoff) Election … November 8, 2022 General Election and Nonpartisan General Runoff Election';
const PARTY =
  'The filing period for a political party candidate to be on the ballot in the May 24, 2022 Preferential Primary Election begins at noon on February 22, 2022 and ends at noon on March 1, 2022.';

export const fixture: RulesFixture = {
  state: 'AR',
  source: {
    title: 'Running for Public Office, 2022 Edition (State Board of Election Commissioners)',
    url: 'https://www.sos.arkansas.gov/uploads/2022_Running_for_Public_Office_11-16-21.pdf',
    retrievedOn: '2026-12-14',
    sha256: 'f3f403c92a4d0a8667f590551d29189eb76a876d7b27615d520f84dfe5d7741c',
  },
  contests: [
    {
      id: 'ar-2022-county-committee-contests',
      office: PULASKI_COMMITTEE_MEMBER,
      year: 2022,
      expect: [
        { date: '2022-05-24', kind: 'primary', party: 'democratic' },
        { date: '2022-05-24', kind: 'primary', party: 'republican' },
      ],
      quote: DATES,
    },
  ],
  cases: [
    {
      id: 'ar-2022-primary-calhoun-committee-republican',
      office: CALHOUN_COMMITTEE_MEMBER,
      contest: { date: '2022-05-24', kind: 'primary', party: 'republican' },
      expect: [
        {
          track: 'party_primary',
          opensOn: '2022-02-22',
          closesOn: '2022-03-01',
          closesTime: '12:00',
        },
      ],
      quote: PARTY,
    },
  ],
};
