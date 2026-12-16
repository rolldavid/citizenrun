// The 2022 State Board of Education filing deadline, from the Secretary of State's press release of
// June 7, 2022: the member districts were established after May 10, so candidates filed by noon on
// Friday, June 10 (K.S.A. 25-205(h)(2)), and the same hour was the last to withdraw.
import type { RulesFixture } from '../../../types.ts';
import { STATE_BOARD_DISTRICT_1 } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'KS',
  source: {
    title: 'Press release: filing deadline reminder, June 7, 2022 (Kansas Secretary of State)',
    url: 'https://sos.ks.gov/media/press-releases/2022/06-07-22-schwab-issues-filing-deadline-reminder.html',
    retrievedOn: '2026-12-14',
    sha256: 'f657e4c36ee65c4124911322a3adac48b1243a571960d0e54a22debdbb185bd0',
  },
  contests: [],
  cases: [
    {
      id: 'ks-2022-state-board-primary',
      office: STATE_BOARD_DISTRICT_1,
      contest: { date: '2022-08-02', kind: 'primary', party: 'republican' },
      expect: [
        {
          track: 'party_primary',
          closesOn: '2022-06-10',
          closesTime: '12:00',
          withdrawalDeadline: '2022-06-10',
        },
      ],
      quote:
        'reminded candidates who are running for the United States House of Representatives, Kansas House of Representatives, or State Board of Education to file by 12:00 p.m. (noon) on Friday, June 10, 2022. … The deadline for a candidate to withdraw from United States House of Representatives, Kansas House of Representatives, or State Board of Education races is also 12:00 p.m. (noon) on June 10, 2022.',
    },
  ],
};
