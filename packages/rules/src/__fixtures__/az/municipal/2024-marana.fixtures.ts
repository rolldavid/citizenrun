// The Town of Marana's important dates for its 2024 election: nomination paperwork filed from
// March 2 to April 1 with the Town Clerk, the write-in nomination paperwork by June 20, the
// primary of July 30 and the general of November 5.
import type { RulesFixture } from '../../../types.ts';
import { MUNICIPAL_OFFICES, evenYearContests } from './offices.ts';

const PRIMARY = { date: '2024-07-30', kind: 'primary', party: null } as const;

export const fixture: RulesFixture = {
  state: 'AZ',
  source: {
    title: 'Town of Marana: 2024 Important Dates',
    url: 'https://www.maranaaz.gov/files/assets/cityofmarana/v/1/town-clerk/documents/2024importantdates.pdf',
    retrievedOn: '2026-12-08',
    sha256: '4e2f655e3001c323d791e93895cc7ca513db0966e1ab66ffe093b691b3478312',
  },
  contests: [
    {
      id: 'az-2024-muni-marana-town-council-contests',
      office: MUNICIPAL_OFFICES.townCouncil,
      year: 2024,
      expect: evenYearContests('2024-07-30', '2024-11-05'),
      quote: 'PRIMARY ELECTION DAY 07/30/2024 … GENERAL ELECTION DAY 11/05/2024',
    },
  ],
  cases: [
    {
      id: 'az-2024-muni-marana-nomination-town-council',
      office: MUNICIPAL_OFFICES.townCouncil,
      contest: PRIMARY,
      expect: [{ track: 'nonpartisan', closesOn: '2024-04-01' }],
      quote:
        'FIRST DAY to file nomination paperwork 03/02/2024 Town Clerk’s Office LAST DAY to file nomination paperwork 04/01/2024 Town Clerk’s Office',
    },
    {
      id: 'az-2024-muni-marana-write-in-town-council',
      office: MUNICIPAL_OFFICES.townCouncil,
      contest: PRIMARY,
      expect: [{ track: 'write_in', closesOn: '2024-06-20' }],
      quote: 'LAST DAY to file write-in nomination paperwork 06/20/2024 Town Clerk’s Office',
    },
  ],
};
