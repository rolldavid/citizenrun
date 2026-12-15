// The Frederic School District's notice of the 2024 spring election: a school board member's
// declaration of candidacy and campaign registration, due at 5 p.m. on the first Tuesday in January.
import type { RulesFixture } from '../../../types.ts';
import { SCHOOL_BOARD } from './offices.ts';

const ELECTION =
  'An election is to be held in the Frederic School District, on Tuesday, April 2, 2024.';
const FILING =
  'A Campaign Registration Statement and a Declaration of Candidacy, must be filed no later than 5:00 p.m., on Tuesday, January 2, 2024, in the school District office.';

export const fixture: RulesFixture = {
  state: 'WI',
  source: {
    title: 'Frederic School District: Type A Notice of Spring Election, April 2, 2024',
    url: 'https://www.fredericsd.org/district/Board_of_Education/2024%20Type%20A%20School%20spring.pdf',
    retrievedOn: '2026-12-14',
    sha256: 'a55f2af9705f70874caa1c7de409484c4ad042545904ff070d24949a642329cf',
  },
  contests: [
    {
      id: 'wi-2024-school-spring-frederic',
      office: SCHOOL_BOARD,
      year: 2024,
      expect: [{ date: '2024-04-02', kind: 'general', party: null }],
      quote: ELECTION,
    },
  ],
  cases: [
    {
      id: 'wi-2024-school-declaration-frederic',
      office: SCHOOL_BOARD,
      contest: { date: '2024-04-02', kind: 'general', party: null },
      expect: [{ track: 'nonpartisan', closesOn: '2024-01-02', closesTime: '17:00' }],
      quote: FILING,
    },
  ],
};
