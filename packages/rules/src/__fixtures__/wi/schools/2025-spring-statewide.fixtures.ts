// The Elections Commission's Type A notice of the 2025 spring election as the Town of Neva published
// it: the State Superintendent's nomination papers, circulated from December 1 and filed by 5 p.m.
// on the first Tuesday in January.
import type { RulesFixture } from '../../../types.ts';
import { STATE_SUPERINTENDENT } from './offices.ts';

const ELECTION =
  'An election is to be held in the towns, villages, cities, wards, and election districts of the State of Wisconsin, on Tuesday, April 1, 2025. The following officers are to be elected: Department of Public Instruction One (1) State Superintendent, for the term of four (4) years';
const FILING =
  'The first day to circulate nomination papers is December 1, 2024, and the final day for filing nomination papers is 5:00 p.m. on Tuesday, January 7, 2025.';

export const fixture: RulesFixture = {
  state: 'WI',
  source: {
    title: 'Town of Neva: Type A Notice of Spring Election, State of Wisconsin, April 1, 2025',
    url: 'https://townofnevawi.gov/wp-content/uploads/sites/3/2025/01/Type-A-Notice-Spring-2025-1.pdf',
    retrievedOn: '2026-12-14',
    sha256: '54b9b61c362263b9d4cc85eb70af19671777ef30271571defdc751e3df52ab8e',
  },
  contests: [
    {
      id: 'wi-2025-superintendent-spring',
      office: STATE_SUPERINTENDENT,
      year: 2025,
      expect: [{ date: '2025-04-01', kind: 'general', party: null }],
      quote: ELECTION,
    },
  ],
  cases: [
    {
      id: 'wi-2025-superintendent-papers',
      office: STATE_SUPERINTENDENT,
      contest: { date: '2025-04-01', kind: 'general', party: null },
      expect: [
        {
          track: 'nonpartisan',
          petitionOpens: '2024-12-01',
          petitionDue: '2025-01-07',
          closesOn: '2025-01-07',
          closesTime: '17:00',
        },
      ],
      quote: FILING,
    },
  ],
};
