// The State committee seats at the May 17, 2022 general primary, from the Department of State's
// 2022 important dates, which give the State committee's window as the Supreme Court's order of
// March 16, 2022 set it.
import type { RulesFixture } from '../../../types.ts';
import { STATE_COMMITTEE_MEMBER } from './offices.ts';

const PRIMARY = 'May 17, 2022 GENERAL PRIMARY';
const WINDOW =
  'March 18, 2022 First day to circulate and file nomination petitions for Senator in the General Assembly, Representative in the General Assembly, and Member of State Committee … March 28, 2022 Last day to circulate and file nomination petitions for Senator in the General Assembly, Representative in the General Assembly, and Member of State Committee … March 31, 2022 Last day for withdrawal by candidates who filed nomination petitions for Senator in the General Assembly, Representative in the General Assembly, and Member of State Committee';

export const fixture: RulesFixture = {
  state: 'PA',
  source: {
    title: '2022 Pennsylvania Elections Important Dates (Department of State)',
    url: 'https://www.pa.gov/content/dam/copapwp-pagov/en/dos/programs/voting-and-elections/running-for-office/election-calendars-archive/2022-Election-Calendar.pdf',
    retrievedOn: '2026-12-07',
    sha256: '7f1eaaa38fda97e7fad4a634cad85b7674e7ef043466768ceac74f671a72939f',
  },
  contests: [
    {
      id: 'pa-2022-state-committee-contests',
      office: STATE_COMMITTEE_MEMBER,
      year: 2022,
      expect: [
        { date: '2022-05-17', kind: 'primary', party: 'democratic' },
        { date: '2022-05-17', kind: 'primary', party: 'republican' },
      ],
      quote: `Member of State Committee (which were set by Order of SCOPA on March 16, 2022) are indicated in blue. … ${PRIMARY}`,
    },
  ],
  cases: [
    {
      id: 'pa-2022-primary-stateCommitteeMember',
      office: STATE_COMMITTEE_MEMBER,
      contest: { date: '2022-05-17', kind: 'primary', party: 'republican' },
      expect: [
        {
          track: 'party_primary',
          opensOn: '2022-03-18',
          petitionOpens: '2022-03-18',
          closesOn: '2022-03-28',
          petitionDue: '2022-03-28',
          withdrawalDeadline: '2022-03-31',
        },
      ],
      quote: `${WINDOW} … ${PRIMARY}`,
    },
  ],
};
