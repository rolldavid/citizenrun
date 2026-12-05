import type { RulesFixture } from '../../../types.ts';
import { BOARD_OF_EQUALIZATION } from './offices.ts';

// The presidential primary of 2024 nominates no member of the Board of Equalization.
export const fixture: RulesFixture = {
  state: 'CA',
  source: {
    title: 'March 5, 2024, Presidential Primary Election Calendar',
    url: 'https://elections.cdn.sos.ca.gov/statewide-elections/2024-primary/section-05-primary-election-calendar.pdf',
    retrievedOn: '2026-12-02',
    sha256: 'c61f928dd531ba800147ca9d6e6ccfcde96b074e43d8182690386918fa437e0f',
  },
  contests: [
    {
      id: 'ca-2024-board-of-equalization-contests',
      office: BOARD_OF_EQUALIZATION,
      year: 2024,
      expect: [],
      quote:
        '32. DECLARATION OF CANDIDACY AND NOMINATION PAPERS — ALL VOTER-NOMINATED, NON-PRESIDENTIAL CANDIDATES Period in which all candidates for United States Senator, United States Representative in Congress, State Senator, and Member of the State Assembly must file a declaration of candidacy for office',
    },
  ],
  cases: [],
};
