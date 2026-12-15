// The State Board of Elections' 2022 calendar: the May 17, 2022 primary and the November 8 general
// election of the county officers; party candidates' nomination papers from November 3, 2021 to 4:00
// pm January 25, 2022, the deadline 2022 Ky. Acts ch. 1 (HB 172) set for that primary only; the
// independent candidate's statement of candidacy by 4:00 pm Friday April 1 and petition by 4:00 pm
// June 7, 2022.
import type { RulesFixture } from '../../../types.ts';
import { CALENDAR_2022, electedYear, electionDaysLine, openingLine, petitionLine } from './calendars.ts';
import { ADAIR_MAGISTRATES, WARREN_COUNTY_CLERK } from './offices.ts';

const OPENING = openingLine('Wednesday 11/3/21', 2022);
const PARTY_DEADLINE =
  'Tuesday 1/25 4:00 PM Candidate filing deadline: last day to file nomination papers for candidates who must run in primary to file a statement-of-candidacy form with the same office at which nomination papers are filed (changed by HB 172). ... KRS 118.165 ... Changed by HB 172 For 2022 ONLY';
const STATEMENT =
  'Friday 4/1 4:00 PM Last day for independent, political organization and political group candidates, except candidates for federal office and candidates for mayor or legislative body in cities of the home rule class participating in partisan elections, to file a statement-of-candidacy form with the same office at which nomination papers are filed (not later than April 1 preceding the day fixed by law for holding of regular elections for the offices sought). ... KRS 118.367(1)';

export const fixture: RulesFixture = {
  state: 'KY',
  source: CALENDAR_2022,
  contests: [
    {
      id: 'ky-2022-county-clerk-contests',
      office: WARREN_COUNTY_CLERK,
      year: 2022,
      expect: electedYear('2022-05-17', '2022-11-08'),
      quote: electionDaysLine('5/17', '11/8'),
    },
    {
      id: 'ky-2022-magistrates-contests',
      office: ADAIR_MAGISTRATES,
      year: 2022,
      expect: electedYear('2022-05-17', '2022-11-08'),
      quote: electionDaysLine('5/17', '11/8'),
    },
  ],
  cases: [
    {
      id: 'ky-2022-primary-warren-county-clerk',
      office: WARREN_COUNTY_CLERK,
      contest: { date: '2022-05-17', kind: 'primary', party: 'republican' },
      expect: [
        {
          track: 'party_primary',
          opensOn: '2021-11-03',
          closesOn: '2022-01-25',
          closesTime: '16:00',
        },
      ],
      quote: `${OPENING} ${PARTY_DEADLINE}`,
    },
    {
      id: 'ky-2022-general-warren-county-clerk-independent',
      office: WARREN_COUNTY_CLERK,
      contest: { date: '2022-11-08', kind: 'general', party: null },
      expect: [
        {
          track: 'independent',
          opensOn: '2021-11-03',
          closesOn: '2022-04-01',
          closesTime: '16:00',
          petitionOpens: '2021-11-03',
          petitionDue: '2022-06-07',
        },
      ],
      quote: `${OPENING} ${STATEMENT} ${petitionLine('6/7')}`,
    },
  ],
};
