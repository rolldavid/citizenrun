// The county offices' 2026-11-03 general election, as the Secretary of State's 2026 Candidate's
// Guide to Ballot Access publishes its petition and write-in deadlines (PIPE-rules-fixtures).
// March 15, 2026 was a Sunday, so the primary petitions were due Monday 16 March (21-A M.R.S. §6). One independent case per partisan county office type (R-016), and Somerset
// County's non-partisan commissioners, whose candidates file as non-party candidates do.
import type { RulesFixture } from '../../../types.ts';
import { GUIDE_2026 } from './calendars.ts';
import { CUMBERLAND_OFFICES, SOMERSET_DISTRICT_1 } from './offices.ts';

const QUOTE =
  'You may begin circulating petitions on January 1, 2026, and they must be submitted by the applicable deadline. … Petitions must be filed with the Secretary of State on or before 5:00 p.m. on June 1, 2026. … Who has filed a “Declaration of Write-In Candidacy” no later than 70 days prior to the election in question: o By 5 p.m. on Tuesday, March 31, 2026 for the June 9, 2026 Primary Election; or o By 5 p.m. on Tuesday, August 25, 2026 for the November 3, 2026 General Election.';
const SOMERSET =
  'Somerset County\'s county officers (apart from District Attorney) are elected in non-partisan elections and appear only on the general election ballot. Cand idates follow the requirements for non-party candidates, except they do not have to be an unenrolled voter. … You may begin circulating petitions on January 1, 2026, and they must be submitted by the applicable deadline. … Petitions must be filed with the Secretary of State on or before 5:00 p.m. on June 1, 2026. … Who has filed a “Declaration of Write-In Candidacy” no later than 70 days prior to the election in question: o By 5 p.m. on Tuesday, March 31, 2026 for the June 9, 2026 Primary Election; or o By 5 p.m. on Tuesday, August 25, 2026 for the November 3, 2026 General Election.';
const GENERAL = { date: '2026-11-03', kind: 'general', party: null } as const;

export const fixture: RulesFixture = {
  state: 'ME',
  source: GUIDE_2026,
  contests: [],
  cases: [
    ...CUMBERLAND_OFFICES.map((office) => ({
      id: `me-2026-general-${office.officeTypeId}`,
      office,
      contest: GENERAL,
      expect: [
        {
          track: 'independent' as const,
          closesOn: '2026-06-01',
          closesTime: '17:00',
          petitionOpens: '2026-01-01',
          petitionDue: '2026-06-01',
        },
        { track: 'write_in' as const, closesOn: '2026-08-25', closesTime: '17:00' },
      ],
      quote: QUOTE,
    })),
    {
      id: 'me-2026-general-somerset-commissioner',
      office: SOMERSET_DISTRICT_1,
      contest: GENERAL,
      expect: [
        {
          track: 'nonpartisan',
          closesOn: '2026-06-01',
          closesTime: '17:00',
          petitionOpens: '2026-01-01',
          petitionDue: '2026-06-01',
        },
        { track: 'write_in', closesOn: '2026-08-25', closesTime: '17:00' },
      ],
      quote: SOMERSET,
    },
  ],
};
