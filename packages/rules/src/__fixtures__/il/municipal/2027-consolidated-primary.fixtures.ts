// The February 23, 2027 consolidated primary, Chicago's election of its mayor, clerk, treasurer and
// alderpersons, with the runoff at the April 6, 2027 consolidated election: nonpartisan municipal
// papers 127 to 120 days before the primary and the write-in declaration 61 days before it.
import type { RulesFixture } from '../../../types.ts';
import { CHICAGO_OFFICES, chicagoCases } from './offices.ts';

const ELECTIONS =
  'For the Tuesday, February 23, 2027, Consolidated Primary Election the candidate filing period for established party candidates and nonpartisan municipalities is Monday, October 19, 2026 – Monday, October 26, 2026. Petition circulation begins on July 28, 2026. For the Tuesday, April 6, 2027, Consolidated Election the candidate filing period for new political parties, independent and nonpartisan candidates is Monday, November 16, 2026 – Monday, November 23, 2026.';
const WRITE_IN =
  'Important Dates for the February 23, 2027 Consolidated Primary Election … Thursday, December 24: Last day to file a notarized Declaration of Intent to be a Write–in Candidate';

const CONTEST = { date: '2027-02-23', kind: 'primary', party: null } as const;
const EXPECT = [
  { date: '2027-02-23', kind: 'primary', party: null },
  { date: '2027-04-06', kind: 'general', party: null },
] as const;

export const fixture: RulesFixture = {
  state: 'IL',
  source: {
    title: 'Cook County Clerk: 2027 Candidate Information',
    url: 'https://www.cookcountyclerkil.gov/elections/candidates-and-elected-officials/2027-info-candidates',
    retrievedOn: '2026-12-02',
    sha256: '67a67861789209dd587d9ecd90a800ea686412b01793b5997dd41a5699e5b507',
  },
  contests: [
    {
      id: 'il-2027-muni-chicago-mayor-contests',
      office: CHICAGO_OFFICES.mayor,
      year: 2027,
      expect: EXPECT,
      quote: ELECTIONS,
    },
    {
      id: 'il-2027-muni-chicago-alderperson-contests',
      office: CHICAGO_OFFICES.alderperson,
      year: 2027,
      expect: EXPECT,
      quote: ELECTIONS,
    },
  ],
  cases: [
    ...chicagoCases(
      'il-2027-muni-nonpartisan',
      CONTEST,
      [{ track: 'nonpartisan', opensOn: '2026-10-19', closesOn: '2026-10-26' }],
      ELECTIONS,
    ),
    ...chicagoCases(
      'il-2027-muni-write-in',
      CONTEST,
      [{ track: 'write_in', closesOn: '2026-12-24' }],
      WRITE_IN,
    ),
  ],
};
