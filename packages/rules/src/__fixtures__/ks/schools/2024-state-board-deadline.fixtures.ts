// The 2024 State Board of Education filing deadline, from the Secretary of State's press release of
// May 30, 2024. June 1, 2024 was a Saturday, so the deadline moved to noon on Monday, June 3
// (K.S.A. 25-1903(b)), and the same hour was the last to withdraw (K.S.A. 25-306a).
import type { RulesFixture } from '../../../types.ts';
import { STATE_BOARD_DISTRICT_2 } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'KS',
  source: {
    title: 'Press release: filing deadline reminder, May 30, 2024 (Kansas Secretary of State)',
    url: 'https://sos.ks.gov/media/press-releases/2024/05-30-24-schwab-issues-filing-deadline-reminder.html',
    retrievedOn: '2026-12-14',
    sha256: '631ec7d1cad41ec9f842aa64ee98c81dd406e4deae83b0e623d81607e1948ebf',
  },
  contests: [],
  cases: [
    {
      id: 'ks-2024-state-board-primary',
      office: STATE_BOARD_DISTRICT_2,
      contest: { date: '2024-08-06', kind: 'primary', party: 'democratic' },
      expect: [
        {
          track: 'party_primary',
          closesOn: '2024-06-03',
          closesTime: '12:00',
          withdrawalDeadline: '2024-06-03',
        },
      ],
      quote:
        'reminded candidates who are running for national, state, county, township, and precinct offices to file by 12:00 p.m. on Monday, June 3. … If a candidate has filed for office and wishes to withdraw, they must do so by submitting a signed and notarized written request by 12:00 p.m. on June 3.',
    },
  ],
};
