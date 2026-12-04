// The county offices' 2024-11-05 general election, as the Secretary of State's 2024 Candidate's
// Guide to Ballot Access publishes its petition and write-in deadlines (PIPE-rules-fixtures).
// June 1, 2024 was a Saturday, so the non-party petitions were due Monday 3 June (21-A M.R.S. §6). One independent case per partisan county office type (R-016), and Somerset
// County's non-partisan commissioners, whose candidates file as non-party candidates do.
import type { RulesFixture } from '../../../types.ts';
import { GUIDE_2024 } from './calendars.ts';
import { CUMBERLAND_OFFICES, SOMERSET_DISTRICT_1 } from './offices.ts';

const QUOTE =
  'You may begin circulating petitions January 1, 2024, and they must be submitted by the applicable deadline … Petitions must be filed with the Secretary of State on or before 5:00 p.m. on June 3, 2024. … Who has filed a "Declaration of Write-In Candidacy" no later than 70 days prior to the election in question: o By 5 p.m. on Tuesday, April 2, 2024 for the June 11 , 2024 Primary Election; and o By 5 p.m. on Tuesday, August 27, 2024 for the November 5, 2024 General Election.';
const SOMERSET =
  'Somerset County enacted a county charter in 2010. Under the provisions of this charter, county officers (with the exception of District Attorney) are elected in a non-partisan election and appear only on the General Election ballot. Cand idates follow the requirements for non-party candidates, except that the candidate does not have to be an unenrolled voter. … You may begin circulating petitions January 1, 2024, and they must be submitted by the applicable deadline … Petitions must be filed with the Secretary of State on or before 5:00 p.m. on June 3, 2024. … Who has filed a "Declaration of Write-In Candidacy" no later than 70 days prior to the election in question: o By 5 p.m. on Tuesday, April 2, 2024 for the June 11 , 2024 Primary Election; and o By 5 p.m. on Tuesday, August 27, 2024 for the November 5, 2024 General Election.';
const GENERAL = { date: '2024-11-05', kind: 'general', party: null } as const;

export const fixture: RulesFixture = {
  state: 'ME',
  source: GUIDE_2024,
  contests: [],
  cases: [
    ...CUMBERLAND_OFFICES.map((office) => ({
      id: `me-2024-general-${office.officeTypeId}`,
      office,
      contest: GENERAL,
      expect: [
        {
          track: 'independent' as const,
          closesOn: '2024-06-03',
          closesTime: '17:00',
          petitionOpens: '2024-01-01',
          petitionDue: '2024-06-03',
        },
        { track: 'write_in' as const, closesOn: '2024-08-27' },
      ],
      quote: QUOTE,
    })),
    {
      id: 'me-2024-general-somerset-commissioner',
      office: SOMERSET_DISTRICT_1,
      contest: GENERAL,
      expect: [
        {
          track: 'nonpartisan',
          closesOn: '2024-06-03',
          closesTime: '17:00',
          petitionOpens: '2024-01-01',
          petitionDue: '2024-06-03',
        },
        { track: 'write_in', closesOn: '2024-08-27' },
      ],
      quote: SOMERSET,
    },
  ],
};
