// The Secretary of State's 2022-2023 Political Calendar (RSA 652:21), read from the web.archive.org
// capture 20231020163829 of the Secretary of State's own page: the town election of 8 March 2022 and
// the filing period of 19 to 28 January for offices on the non-partisan ballot, which a school
// district electing on that day uses (RSA 671:19).
import type { RulesFixture } from '../../../types.ts';
import { SCHOOL_BOARD } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'NH',
  source: {
    title:
      'New Hampshire Secretary of State, 2022-2023 Political Calendar (web.archive.org capture 20231020163829)',
    url: 'https://www.sos.nh.gov/elections/2022-2023-political-calendar',
    retrievedOn: '2026-12-16',
    sha256: 'fd86fb84c18d3625046815aca7042b7168e54d5cf60a6e4cbce596f32bd6e760',
  },
  contests: [
    {
      id: 'nh-2022-town-schoolBoard-contests',
      office: SCHOOL_BOARD,
      year: 2022,
      expect: [{ date: '2022-03-08', kind: 'general', party: null }],
      quote: 'TOWN ELECTION – March 8, 2022',
    },
  ],
  cases: [
    {
      id: 'nh-2022-town-schoolBoard',
      office: SCHOOL_BOARD,
      contest: { date: '2022-03-08', kind: 'general', party: null },
      expect: [
        {
          track: 'nonpartisan',
          opensOn: '2022-01-19',
          closesOn: '2022-01-28',
          closesTime: '17:00',
          withdrawalDeadline: '2022-01-28',
        },
      ],
      quote:
        'January 19-January 28 Filing period for town offices in towns using non-partisan ballot system. Any candidate filing on last day must file in person. Clerks must be available between 3p.m. and 5 p.m. on last day of filing period. RSA 669:19; 652:20',
    },
  ],
};
