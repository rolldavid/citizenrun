// The Secretary of State's 2024-2025 Political Calendar (RSA 652:21), read from the web.archive.org
// capture 20250621011216 of the Secretary of State's own page: the town election of 12 March 2024 and
// the filing period of 24 January to 2 February for offices on the non-partisan ballot, which a school
// district electing on that day uses (RSA 671:19).
import type { RulesFixture } from '../../../types.ts';
import { OYSTER_RIVER_BOARD, SCHOOL_BOARD } from './offices.ts';

export const SOURCE_2024_2025: RulesFixture['source'] = {
  title:
    'New Hampshire Secretary of State, 2024-2025 Political Calendar (web.archive.org capture 20250621011216)',
  url: 'https://www.sos.nh.gov/elections/2024-2025-political-calendar',
  retrievedOn: '2026-12-16',
  sha256: 'a3604a9e1658c2e0dece3f99ac53838fb5622089d3b3e11faa95141a786a2e10',
};

const PERIOD =
  'January 24 – February 2 Filing period for town offices in towns using non-partisan ballot system. Any candidate filing on last day must file in person. Clerks must be available between 3:00 - 5:00 p.m. on last day of filing period. RSA 669:19; 652:20';

export const fixture: RulesFixture = {
  state: 'NH',
  source: SOURCE_2024_2025,
  contests: [
    {
      id: 'nh-2024-town-schoolBoard-contests',
      office: SCHOOL_BOARD,
      year: 2024,
      expect: [{ date: '2024-03-12', kind: 'general', party: null }],
      quote: 'TOWN ELECTION – March 12, 2024',
    },
    {
      id: 'nh-2024-town-oysterRiverBoard-contests',
      office: OYSTER_RIVER_BOARD,
      year: 2024,
      expect: [{ date: '2024-03-12', kind: 'general', party: null }],
      quote: 'SB2 TOWN ELECTION - March 12, 2024',
    },
  ],
  cases: [
    {
      id: 'nh-2024-town-schoolBoard',
      office: SCHOOL_BOARD,
      contest: { date: '2024-03-12', kind: 'general', party: null },
      expect: [
        {
          track: 'nonpartisan',
          opensOn: '2024-01-24',
          closesOn: '2024-02-02',
          closesTime: '17:00',
          withdrawalDeadline: '2024-02-02',
        },
      ],
      quote: PERIOD,
    },
  ],
};
