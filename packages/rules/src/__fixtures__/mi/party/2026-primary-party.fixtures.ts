// The precinct delegates of both parties at the August 4, 2026 primary, from the Wayne County
// Clerk's August – November 2026 Election Dates: the affidavits of identity of May 5 (the thirteenth
// Tuesday before the primary) and the write-in declarations of July 31 (the Friday before).
import type { RulesFixture } from '../../../types.ts';
import { CALENDAR_2026, PRECINCT_DELEGATE } from './offices.ts';

const PRIMARY = 'August – November 2026 Election Dates August 4, 2026 – Primary';
const ALLOCATION =
  'Monday, March 2, 2026 Deadline for Democratic and Republican state party chairpersons to notify county and district committee chairs of county convention delegate (precinct delegate) allocation requirements. 168.623a';
const AFFIDAVIT =
  'Tuesday, May 5, 2026 4 p.m. Deadline for candidates for county convention delegate (precinct delegate) to file an Affidavit of Identity for the August Primary. Filing submitted to the clerk of the county in which candidate resides. Withdrawal deadline elapses at 4 p.m. on May 8. (MCL 168.624a) 168.624';
const WRITE_IN =
  'Friday, July 31, 2026 4 p.m. Deadline for write-in candidates who seek precinct delegate positions to file Declaration of Intent forms with the county clerk for the August Primary. (As an alternative, candidates for precinct delegate may file form with appropriate precinct board on Election Day before the close of the polls.) 168.737a';

const TRACKS = [
  { track: 'party_primary', closesOn: '2026-05-05', closesTime: '16:00', withdrawalDeadline: '2026-05-08' },
  { track: 'write_in', closesOn: '2026-07-31', closesTime: '16:00' },
] as const;

export const fixture: RulesFixture = {
  state: 'MI',
  source: CALENDAR_2026,
  contests: [
    {
      id: 'mi-party-2026-precinct-delegate-contests',
      office: PRECINCT_DELEGATE,
      year: 2026,
      expect: [
        { date: '2026-08-04', kind: 'primary', party: 'democratic' },
        { date: '2026-08-04', kind: 'primary', party: 'republican' },
      ],
      quote: `${PRIMARY} … ${ALLOCATION}`,
    },
  ],
  cases: (['democratic', 'republican'] as const).map((party) => ({
    id: `mi-party-2026-precinct-delegate-${party}`,
    office: PRECINCT_DELEGATE,
    contest: { date: '2026-08-04', kind: 'primary', party },
    expect: TRACKS,
    quote: `${PRIMARY} … ${AFFIDAVIT} … ${WRITE_IN}`,
  })),
};
