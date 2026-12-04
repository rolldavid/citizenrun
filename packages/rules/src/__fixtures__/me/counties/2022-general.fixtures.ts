// The county offices' 2022-11-08 general election, as the Secretary of State's 2022 Candidate's
// Guide to Ballot Access publishes its petition and write-in deadlines (PIPE-rules-fixtures).
// March 15, June 1 and the 60th day before each election fell on weekdays. One independent case per partisan county office type (R-016), and Somerset
// County's non-partisan commissioners, whose candidates file as non-party candidates do.
import type { RulesFixture } from '../../../types.ts';
import { GUIDE_2022 } from './calendars.ts';
import { CUMBERLAND_OFFICES, SOMERSET_DISTRICT_1 } from './offices.ts';

const QUOTE =
  'You may begin circulating petitions January 1, 2022, and they must be submitted by the applicable deadline for either primary (party) or non-party petitions. … Petitions must be filed with the Secretary of State on or before 5:00 p.m. on June 1, 2022. … Who has filed a “Declaration of Write-in Candidacy” no later than 60 days prior to the election, which is April 15, 2022 for the Primary Election and September 9, 2022 for the General Election.';
const SOMERSET =
  'Somerset County enacted a county charter in 2010. Under the provisions of this charter, county officers (except for District Attorney) are elected in a non-partisan election and appear only on the General Election ballot. Candidates follow the requirements for non-party candidates, except that the candidate does not have to be an unenrolled voter. … You may begin circulating petitions January 1, 2022, and they must be submitted by the applicable deadline for either primary (party) or non-party petitions. … Petitions must be filed with the Secretary of State on or before 5:00 p.m. on June 1, 2022. … Who has filed a “Declaration of Write-in Candidacy” no later than 60 days prior to the election, which is April 15, 2022 for the Primary Election and September 9, 2022 for the General Election.';
const GENERAL = { date: '2022-11-08', kind: 'general', party: null } as const;

export const fixture: RulesFixture = {
  state: 'ME',
  source: GUIDE_2022,
  contests: [],
  cases: [
    ...CUMBERLAND_OFFICES.map((office) => ({
      id: `me-2022-general-${office.officeTypeId}`,
      office,
      contest: GENERAL,
      expect: [
        {
          track: 'independent' as const,
          closesOn: '2022-06-01',
          closesTime: '17:00',
          petitionOpens: '2022-01-01',
          petitionDue: '2022-06-01',
        },
        { track: 'write_in' as const, closesOn: '2022-09-09' },
      ],
      quote: QUOTE,
    })),
    {
      id: 'me-2022-general-somerset-commissioner',
      office: SOMERSET_DISTRICT_1,
      contest: GENERAL,
      expect: [
        {
          track: 'nonpartisan',
          closesOn: '2022-06-01',
          closesTime: '17:00',
          petitionOpens: '2022-01-01',
          petitionDue: '2022-06-01',
        },
        { track: 'write_in', closesOn: '2022-09-09' },
      ],
      quote: SOMERSET,
    },
  ],
};
