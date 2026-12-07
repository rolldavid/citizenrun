// The May 12, 2026 primary election day, on which the county boards of education are elected: the
// Secretary of State's 2026 elections calendar.
import type { RulesFixture } from '../../../types.ts';
import { KANAWHA_BOARD } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'WV',
  source: {
    title:
      'West Virginia Secretary of State, Elections Division, 2026 Elections Calendar, revised July 27, 2026',
    url: 'https://sos.wv.gov/media/467/download?inline=',
    retrievedOn: '2026-12-07',
    sha256: '7300cac51a622452919660a96e13abd37e6597b076894943e59d39b060cd5363',
  },
  contests: [
    {
      id: 'wv-2026-board-of-education',
      office: KANAWHA_BOARD,
      year: 2026,
      expect: [{ date: '2026-05-12', kind: 'general', party: null }],
      quote: 'PRIMARY ELECTION – May 12, 2026 … Races on the ballot in 2026: … - Board of Education',
    },
  ],
  cases: [
    {
      id: 'wv-2026-primary-kanawhaBoardOfEducation',
      office: KANAWHA_BOARD,
      contest: { date: '2026-05-12', kind: 'general', party: null },
      expect: [
        {
          track: 'nonpartisan',
          opensOn: '2026-01-12',
          closesOn: '2026-01-31',
          closesTime: '12:00',
          withdrawalDeadline: '2026-02-17',
        },
        { track: 'write_in', closesOn: '2026-03-24' },
      ],
      quote:
        'January 12 - January 31, 2026 Candidate Filing Period Not earlier than 2nd Monday in January and not later than last Saturday in January preceding Primary Election … County Clerk’s office: 9:00 a.m. until 12:00 p.m. … February 17, 2026 Last Day for Candidate to Withdraw from Primary Election … March 24, 2026 Write-In Candidate Filing Deadline for Primary Election: … • Board of Education Member',
    },
  ],
};
