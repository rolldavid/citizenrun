// The 2022 guide: the certificate of announcement from January 10 to midnight on Saturday,
// January 29, 2022, the primary's withdrawal deadline and the general's write-in deadline. Its
// "no later than August 3, 2022" for candidates with no party organization is not a case: August 1,
// 2022 was a Monday, and the newest calendar governs (D-962).
import type { RulesFixture } from '../../../types.ts';
import { GUIDE_2022 } from './calendars.ts';
import { COUNTY_OFFICES } from './offices.ts';

const FILING =
  'For the 2022 election cycle, candidates must file a Certificate of Announcement during the following period: Monday, January 10, 2022 to midnight on Saturday, January 29, 2022.';
const WITHDRAW =
  'The last day to withdraw your name from the ballot and decline to run as a candidate for the office is February 15, 2022 (third Tuesday following close of candidate filing).';
const WRITE_IN =
  'The deadline to file a Write-In Candidate’s Certificate of Announcement for offices elected in the General Election: September 20, 2022';

export const fixture: RulesFixture = {
  state: 'WV',
  source: GUIDE_2022,
  contests: [],
  cases: COUNTY_OFFICES.flatMap((office) => [
    {
      id: `wv-2022-primary-${office.templateKey}`,
      office,
      contest: { date: '2022-05-10', kind: 'primary', party: 'democratic' } as const,
      expect: [
        {
          track: 'party_primary',
          opensOn: '2022-01-10',
          closesOn: '2022-01-29',
          closesTime: '23:59',
          withdrawalDeadline: '2022-02-15',
        },
      ],
      quote: `${FILING} ${WITHDRAW}`,
    },
    {
      id: `wv-2022-write-in-${office.templateKey}`,
      office,
      contest: { date: '2022-11-08', kind: 'general', party: null } as const,
      expect: [{ track: 'write_in', closesOn: '2022-09-20' }],
      quote: WRITE_IN,
    },
  ]),
};
