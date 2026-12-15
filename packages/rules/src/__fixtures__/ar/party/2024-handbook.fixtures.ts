// The county committees at the March 5, 2024 preferential primary, from the State Board of Election
// Commissioners' 2024 handbook.
import type { RulesFixture } from '../../../types.ts';
import { CALHOUN_COMMITTEE_MEMBER, PULASKI_COMMITTEE_MEMBER } from './offices.ts';

const DATES =
  'March 5, 2024 Preferential Primary Election and Nonpartisan General Election April 2, 2024 General Primary (Runoff) Election … November 5, 2024 General Election and Nonpartisan General Runoff Election';
const PARTY =
  'The filing period for a political party candidate to be on the ballot in the March 5, 2024 Preferential Primary Election begins at noon on November 6, 2023 and ends at noon on November 14, 2023.';

export const fixture: RulesFixture = {
  state: 'AR',
  source: {
    title: 'Running for Public Office, 2024 Edition (State Board of Election Commissioners)',
    url: 'https://sbec.arkansas.gov/wp-content/uploads/2024_Running_for_Public_Office_for_UALR_8-23-23.pdf',
    retrievedOn: '2026-12-14',
    sha256: '1a439f56c5e7648ab78169e364a1cdb8a52a5eb9031e86ec1a9eb516ebbdc2a3',
  },
  contests: [
    {
      id: 'ar-2024-county-committee-contests',
      office: CALHOUN_COMMITTEE_MEMBER,
      year: 2024,
      expect: [
        { date: '2024-03-05', kind: 'primary', party: 'democratic' },
        { date: '2024-03-05', kind: 'primary', party: 'republican' },
      ],
      quote: DATES,
    },
  ],
  cases: [
    {
      id: 'ar-2024-primary-pulaski-committee-democratic',
      office: PULASKI_COMMITTEE_MEMBER,
      contest: { date: '2024-03-05', kind: 'primary', party: 'democratic' },
      expect: [
        {
          track: 'party_primary',
          opensOn: '2023-11-06',
          closesOn: '2023-11-14',
          closesTime: '12:00',
        },
      ],
      quote: PARTY,
    },
  ],
};
