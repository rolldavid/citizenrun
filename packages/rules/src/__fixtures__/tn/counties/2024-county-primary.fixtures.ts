// Greene County's key dates for 2024: the county primary held, where a party called it, with the
// presidential preference primary on March 5, 2024; its qualifying deadline at noon on December 14,
// 2023 (the second Thursday in December) and its withdrawal deadline a week later. The county
// legislative body is not elected in 2024.
import type { RulesFixture } from '../../../types.ts';
import { GREENE_2024, electedYear } from './calendars.ts';
import { GREENE_COMMISSION, GREENE_MAYOR } from './offices.ts';

const HEADER =
  'Tuesday, March 5, 2024 Presidential Preference Primary (all counties) and County Primary Election (if called)';
const COUNTY =
  'County Primary Candidates Deadline to Call Primary Tuesday, June 20, 2023 First Day to Pick Up Petitions Monday, October 16, 2023 Qualifying Deadline Thursday, December 14, 2023, 12:00 Noon Withdrawal Deadline Thursday, December 21, 2023, 12:00 Noon';
const AUGUST =
  'Thursday, August 1, 2024 State and Federal Primary and State and County General Election';

export const fixture: RulesFixture = {
  state: 'TN',
  source: GREENE_2024,
  contests: [
    {
      id: 'tn-2024-county-office-contests',
      office: GREENE_MAYOR,
      year: 2024,
      expect: electedYear('2024-03-05', '2024-08-01'),
      quote: `${HEADER} ${AUGUST}`,
    },
    {
      id: 'tn-2024-county-commission-not-up',
      office: GREENE_COMMISSION,
      year: 2024,
      expect: [],
      quote: `${HEADER} ${AUGUST}`,
    },
  ],
  cases: [
    {
      id: 'tn-2024-county-primary-county-mayor',
      office: GREENE_MAYOR,
      contest: { date: '2024-03-05', kind: 'primary', party: 'democratic' },
      expect: [
        {
          track: 'party_primary',
          closesOn: '2023-12-14',
          closesTime: '12:00',
          withdrawalDeadline: '2023-12-21',
        },
      ],
      quote: `${HEADER} ${COUNTY}`,
    },
  ],
};
