// The precinct delegates of both parties at the August 2, 2022 primary, from the Bureau of
// Elections' 2022 Michigan Election Dates booklet: the affidavits of identity of May 3 (the
// thirteenth Tuesday before the primary) and the write-in declarations of July 29 (the Friday before).
import type { RulesFixture } from '../../../types.ts';
import { CALENDAR_2022, PRECINCT_DELEGATE } from './offices.ts';

const PRIMARY = 'August 2, 2022 STATE PRIMARY ELECTION';
const ALLOCATION =
  'By March 1 Democratic and Republican state party chairpersons notify county and district committee chairs of county convention delegate (precinct delegate) allocation requirements. (168.623a)';
const AFFIDAVIT =
  'By 4:00 p.m., May 3, 2022 Candidates for county convention delegate (precinct delegate) file an Affidavit of Identity for the August primary. Filing submitted to the clerk of the county in which candidate resides. Withdrawal deadline elapses at 4:00 p.m. on May 6. (168.624, 624a)';
const WRITE_IN =
  'By 4:00 p.m., July 29, 2022 Write-in candidates who seek precinct delegate positions file Declaration of Intent forms with the county clerk for the August primary. (As an alternative, candidates for precinct delegate may file the Declaration of Intent form with appropriate precinct board on election day before the close of the polls.) (168.737a)';

const TRACKS = [
  { track: 'party_primary', closesOn: '2022-05-03', closesTime: '16:00', withdrawalDeadline: '2022-05-06' },
  { track: 'write_in', closesOn: '2022-07-29', closesTime: '16:00' },
] as const;

export const fixture: RulesFixture = {
  state: 'MI',
  source: CALENDAR_2022,
  contests: [
    {
      id: 'mi-party-2022-precinct-delegate-contests',
      office: PRECINCT_DELEGATE,
      year: 2022,
      expect: [
        { date: '2022-08-02', kind: 'primary', party: 'democratic' },
        { date: '2022-08-02', kind: 'primary', party: 'republican' },
      ],
      quote: `${ALLOCATION} … ${PRIMARY}`,
    },
  ],
  cases: (['democratic', 'republican'] as const).map((party) => ({
    id: `mi-party-2022-precinct-delegate-${party}`,
    office: PRECINCT_DELEGATE,
    contest: { date: '2022-08-02', kind: 'primary', party },
    expect: TRACKS,
    quote: `${AFFIDAVIT} … ${WRITE_IN} … ${PRIMARY}`,
  })),
};
