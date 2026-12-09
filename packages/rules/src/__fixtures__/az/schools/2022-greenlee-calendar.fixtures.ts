// Greenlee County's 2022 Election Dates: the nomination paper window before the August 2 primary
// and the write-in deadlines of the primary and the November 8 general, at which the Superintendent
// of Public Instruction was elected.
import type { RulesFixture } from '../../../types.ts';
import { STATE_SUPERINTENDENT } from './offices.ts';

const WINDOW = 'Candidate Nomination Petitions & Papers March 7, 2022 – April 4, 2022';
const PRIMARY = { date: '2022-08-02', kind: 'primary', party: 'republican' } as const;
const GENERAL = { date: '2022-11-08', kind: 'general', party: null } as const;

export const fixture: RulesFixture = {
  state: 'AZ',
  source: {
    title: 'Greenlee County Elections, 2022 Election Dates',
    url: 'https://greenlee.az.gov/wp-content/uploads/2020/07/2022-Election-Dates-1.pdf',
    retrievedOn: '2026-12-08',
    sha256: '10e40054710f3abe3c1674f837a59d0762fad4a134ff85b3288b417fbfaec0b3',
  },
  contests: [],
  cases: [
    {
      id: 'az-2022-state-superintendent-primary',
      office: STATE_SUPERINTENDENT,
      contest: PRIMARY,
      expect: [
        {
          track: 'party_primary',
          opensOn: '2022-03-07',
          closesOn: '2022-04-04',
          closesTime: '17:00',
        },
        { track: 'write_in', closesOn: '2022-06-23' },
      ],
      quote: `${WINDOW} … Last Day to File Nomination Papers for Write-In Candidates June 23, 2022 … PRIMARY ELECTION DAY August 2, 2022`,
    },
    {
      id: 'az-2022-state-superintendent-general',
      office: STATE_SUPERINTENDENT,
      contest: GENERAL,
      expect: [
        {
          track: 'independent',
          opensOn: '2022-03-07',
          closesOn: '2022-04-04',
          closesTime: '17:00',
        },
        { track: 'write_in', closesOn: '2022-09-29' },
      ],
      quote: `${WINDOW} … Last Day to File Nomination Papers for Write-In Candidates September 29, 2022 … GENERAL ELECTION DAY November 8, 2022`,
    },
  ],
};
