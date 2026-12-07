// The 2024 guide: the certificate of announcement from January 8 to midnight on Saturday,
// January 27, 2024, the primary's withdrawal deadline, the nomination certificate due August 1 (a
// Thursday) and the general's write-in deadline.
import type { RulesFixture } from '../../../types.ts';
import { GUIDE_2024 } from './calendars.ts';
import { COUNTY_OFFICES } from './offices.ts';

const FILING =
  'For the 2024 election cycle, candidates must file a Certificate of Announcement during the following period: Monday, January 8, 2024, to midnight on Saturday, January 27, 2024.';
const WITHDRAW =
  'The last day to withdraw your name from the ballot and decline to run as a candidate for the office is February 13, 2024 (third Tuesday following close of candidate filing).';
const NO_PARTY =
  'A candidate with no party organization must file his or her Certificate of Announcement, nominating certificates and filing fee with the appropriate office no later than August 1, 2024.';
const WRITE_IN = 'General Election write-in candidate deadline: September 17, 2024.';

export const fixture: RulesFixture = {
  state: 'WV',
  source: GUIDE_2024,
  contests: [],
  cases: COUNTY_OFFICES.flatMap((office) => [
    {
      id: `wv-2024-primary-${office.templateKey}`,
      office,
      contest: { date: '2024-05-14', kind: 'primary', party: 'republican' } as const,
      expect: [
        {
          track: 'party_primary',
          opensOn: '2024-01-08',
          closesOn: '2024-01-27',
          closesTime: '23:59',
          withdrawalDeadline: '2024-02-13',
        },
      ],
      quote: `${FILING} ${WITHDRAW}`,
    },
    {
      id: `wv-2024-general-${office.templateKey}`,
      office,
      contest: { date: '2024-11-05', kind: 'general', party: null } as const,
      expect: [
        { track: 'independent', closesOn: '2024-08-01' },
        { track: 'write_in', closesOn: '2024-09-17' },
      ],
      quote: `${NO_PARTY} ${WRITE_IN}`,
    },
  ]),
};
