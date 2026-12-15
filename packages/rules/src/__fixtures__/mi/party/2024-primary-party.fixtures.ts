// The precinct delegates of both parties at the August 6, 2024 primary, from the Bureau of
// Elections' August - November 2024 Election Dates as Montcalm County publishes it: the affidavits of
// identity of May 7 (the thirteenth Tuesday before the primary) and the write-in declarations of
// August 2 (the Friday before).
import type { RulesFixture } from '../../../types.ts';
import { CALENDAR_2024, PRECINCT_DELEGATE } from './offices.ts';

const PRIMARY = 'August - November 2024 Election Dates August 6, 2024 Primary';
const ALLOCATION =
  'Monday, April 1, 2024 Deadline for county political party chairpersons to certify number of delegates per precinct to county election commissions. 168.623a';
const AFFIDAVIT =
  'Tuesday, May 7, 2024 4:00 p.m. Deadline for candidates for county convention delegate (precinct delegate) to file an Affidavit of Identity for the August primary. Filing submitted to the clerk of the county in which candidate resides. Withdrawal deadline elapses at 4 p.m. on May 10. (MCL 168.624a) 168.624';
const WRITE_IN =
  'Friday, August 2, 2024 4:00 p.m Deadline for write-in candidates who seek precinct delegate positions to file Declaration of Intent forms with the county clerk for the August primary. (As an alternative, candidates for precinct delegate may file form with appropriate precinct board on election day before the close of the polls.) 168.737a';

const TRACKS = [
  { track: 'party_primary', closesOn: '2024-05-07', closesTime: '16:00', withdrawalDeadline: '2024-05-10' },
  { track: 'write_in', closesOn: '2024-08-02', closesTime: '16:00' },
] as const;

export const fixture: RulesFixture = {
  state: 'MI',
  source: CALENDAR_2024,
  contests: [
    {
      id: 'mi-party-2024-precinct-delegate-contests',
      office: PRECINCT_DELEGATE,
      year: 2024,
      expect: [
        { date: '2024-08-06', kind: 'primary', party: 'democratic' },
        { date: '2024-08-06', kind: 'primary', party: 'republican' },
      ],
      quote: `${PRIMARY} … ${ALLOCATION}`,
    },
  ],
  cases: (['democratic', 'republican'] as const).map((party) => ({
    id: `mi-party-2024-precinct-delegate-${party}`,
    office: PRECINCT_DELEGATE,
    contest: { date: '2024-08-06', kind: 'primary', party },
    expect: TRACKS,
    quote: `${PRIMARY} … ${AFFIDAVIT} … ${WRITE_IN}`,
  })),
};
