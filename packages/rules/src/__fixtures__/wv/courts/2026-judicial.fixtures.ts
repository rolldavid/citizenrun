// The 2026 nonpartisan judicial election held with the primary: the Secretary of State's 2026
// elections calendar, with the candidate filing period, the last day to withdraw and the write-in
// deadline (PIPE-rules-fixtures). The 2026 ballot's Supreme Court seat is an unexpired term, a
// special election the part does not schedule, so only the Intermediate Court of Appeals is fixtured.
import type { RulesFixture } from '../../../types.ts';
import { APPEALS_JUDGE } from './offices.ts';

const ELECTION_DAY = { date: '2026-05-12', kind: 'general', party: null } as const;

export const fixture: RulesFixture = {
  state: 'WV',
  source: {
    title: 'West Virginia Secretary of State, 2026 Elections Calendar (revised July 27, 2026)',
    url: 'https://sos.wv.gov/media/467/download?inline=',
    retrievedOn: '2026-12-07',
    sha256: '7300cac51a622452919660a96e13abd37e6597b076894943e59d39b060cd5363',
  },
  contests: [
    {
      id: 'wv-2026-appeals-contests',
      office: APPEALS_JUDGE,
      year: 2026,
      expect: [ELECTION_DAY],
      quote:
        'PRIMARY ELECTION – May 12, 2026 GENERAL ELECTION – November 3, 2026 Races on the ballot in 2026: … - Judge of the Intermediate Court of Appeals',
    },
  ],
  cases: [
    {
      id: 'wv-2026-appeals-certificate',
      office: APPEALS_JUDGE,
      contest: ELECTION_DAY,
      expect: [
        {
          track: 'nonpartisan',
          opensOn: '2026-01-12',
          closesOn: '2026-01-31',
          closesTime: '23:59',
          withdrawalDeadline: '2026-02-17',
        },
        { track: 'write_in', closesOn: '2026-03-24' },
      ],
      quote:
        'January 12 - January 31, 2026 Candidate Filing Period Not earlier than 2nd Monday in January and not later than last Saturday in January preceding Primary Election, candidates for nomination or election in the Primary Election file certificates of announcement of candidacy and filing fee with: … Hours for in-person filing on the final day, January 31, 2026: • Secretary of State: 9:00 a.m. until 11:59 p.m. … February 17, 2026 Last Day for Candidate to Withdraw from Primary Election … March 24, 2026 Write-In Candidate Filing Deadline for Primary Election: • Judicial races … Eligible persons who seek to be elected by write-in votes to an office which is to be filled at the Primary Election shall file a write-in candidate’s certificate of announcement by the 49th day before the Primary Election.',
    },
  ],
};
