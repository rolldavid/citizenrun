// The 2021 regular city/school election in Jasper County's election page: the nomination period
// of August 23 to September 16, and the county auditor's statement that the school election is
// held in November of odd-numbered years (no regular school election in 2024 or 2026).
import type { RulesFixture } from '../../../types.ts';
import { SCHOOL_BOARD } from './offices.ts';

const ODD_YEARS =
  'School and City Elections are combined and held in November of odd-numbered years.';
const ELECTION = 'November 2, 2021 City/School Election';
const PERIOD =
  'The filing dates to turn in completed paperwork begins Monday, August 23, 2021 and ends at 5:00pm on Thursday, September 16, 2021 . Paperwork needs to submitted to the respective City Clerk or School Secretary.';

export const fixture: RulesFixture = {
  state: 'IA',
  source: {
    title: 'Jasper County Elections: 2021 City/School Election (November 2, 2021)',
    url: 'https://jaspercountyelections.iowa.gov/elections/info/2021_cityschool_election_2021_11_02/',
    retrievedOn: '2026-12-08',
    sha256: 'b790d1ec409d52cdc3400c5ba250e4c508ff156f850420f4afcb85a4d5d479c6',
  },
  contests: [
    {
      id: 'ia-2021-school-regular',
      office: SCHOOL_BOARD,
      year: 2021,
      expect: [{ date: '2021-11-02', kind: 'general', party: null }],
      quote: `${ELECTION} ${ODD_YEARS}`,
    },
    {
      id: 'ia-2024-school-none',
      office: SCHOOL_BOARD,
      year: 2024,
      expect: [],
      quote: ODD_YEARS,
    },
    {
      id: 'ia-2026-school-none',
      office: SCHOOL_BOARD,
      year: 2026,
      expect: [],
      quote: ODD_YEARS,
    },
  ],
  cases: [
    {
      id: 'ia-2021-school-board-jasper',
      office: SCHOOL_BOARD,
      contest: { date: '2021-11-02', kind: 'general', party: null },
      expect: [
        {
          track: 'nonpartisan',
          opensOn: '2021-08-23',
          closesOn: '2021-09-16',
          closesTime: '17:00',
        },
      ],
      quote: `${PERIOD} … ${ELECTION}`,
    },
  ],
};
