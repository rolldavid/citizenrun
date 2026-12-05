// Jefferson County's 2022 schedule: the May 3, 2022 county primary, its qualifying deadline at noon
// on February 17 (the third Thursday in February) and its withdrawal deadline a week later. The
// district attorney general of the 4th Judicial District is among the county primary's offices.
import type { RulesFixture } from '../../../types.ts';
import { JEFFERSON_2022, electedYear } from './calendars.ts';
import { JEFFERSON_DISTRICT_ATTORNEY, JEFFERSON_MAYOR } from './offices.ts';

const PRIMARY =
  'May 3, 2022 County Primary December 20, 2021 12:00 NOON February 17, 2022 12:00 NOON February 24, 2022';
const AUGUST = 'August 4, 2022 County General';
const DISTRICT_ATTORNEY = 'District Attorney General 4th Judicial District';

export const fixture: RulesFixture = {
  state: 'TN',
  source: JEFFERSON_2022,
  contests: [
    {
      id: 'tn-2022-county-mayor-elected',
      office: JEFFERSON_MAYOR,
      year: 2022,
      expect: electedYear('2022-05-03', '2022-08-04'),
      quote: `${PRIMARY} ${AUGUST}`,
    },
    {
      id: 'tn-2022-district-attorney-elected',
      office: JEFFERSON_DISTRICT_ATTORNEY,
      year: 2022,
      expect: electedYear('2022-05-03', '2022-08-04'),
      quote: `${PRIMARY} ${AUGUST} … May 3, 2022 County Primary Offices … ${DISTRICT_ATTORNEY}`,
    },
  ],
  cases: [
    {
      id: 'tn-2022-county-primary-county-mayor',
      office: JEFFERSON_MAYOR,
      contest: { date: '2022-05-03', kind: 'primary', party: 'republican' },
      expect: [
        {
          track: 'party_primary',
          closesOn: '2022-02-17',
          closesTime: '12:00',
          withdrawalDeadline: '2022-02-24',
        },
      ],
      quote: PRIMARY,
    },
    {
      id: 'tn-2022-county-primary-district-attorney',
      office: JEFFERSON_DISTRICT_ATTORNEY,
      contest: { date: '2022-05-03', kind: 'primary', party: 'democratic' },
      expect: [
        {
          track: 'party_primary',
          closesOn: '2022-02-17',
          closesTime: '12:00',
          withdrawalDeadline: '2022-02-24',
        },
      ],
      quote: `${PRIMARY} … May 3, 2022 County Primary Offices … ${DISTRICT_ATTORNEY}`,
    },
  ],
};
