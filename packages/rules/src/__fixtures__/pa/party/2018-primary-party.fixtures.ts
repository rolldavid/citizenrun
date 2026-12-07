// The State committee seats at the May 15, 2018 general primary, from the Department of State's
// 2018 election calendar, whose table of offices filed with the Secretary names the State committee.
import type { RulesFixture } from '../../../types.ts';
import { STATE_COMMITTEE_MEMBER } from './offices.ts';

const OFFICES = '6 . Member of State Committee $25 100 … GENERAL PRIMARY … May 15';
const WINDOW =
  'FEBRUARY 13 First legal day to circulate and FILE nomination petitions . … MARCH 6 Last day to circulate and FILE nomination petitions . … MARCH 21 Last day for candidates who have filed nomination petitions for the primary election to withdraw, by 5:00 P .M .';

export const fixture: RulesFixture = {
  state: 'PA',
  source: {
    title: '2018 Pennsylvania Elections Important Dates to Remember (Department of State)',
    url: 'https://www.pa.gov/content/dam/copapwp-pagov/en/dos/programs/voting-and-elections/running-for-office/election-calendars-archive/2018%20Election%20Calendar.pdf',
    retrievedOn: '2026-12-07',
    sha256: '5e2af94f0e297c9682a5e94c564621fa7733898bdd6db040fbc827aaee2d565b',
  },
  contests: [
    {
      id: 'pa-2018-state-committee-contests',
      office: STATE_COMMITTEE_MEMBER,
      year: 2018,
      expect: [
        { date: '2018-05-15', kind: 'primary', party: 'democratic' },
        { date: '2018-05-15', kind: 'primary', party: 'republican' },
      ],
      quote: OFFICES,
    },
  ],
  cases: [
    {
      id: 'pa-2018-primary-stateCommitteeMember',
      office: STATE_COMMITTEE_MEMBER,
      contest: { date: '2018-05-15', kind: 'primary', party: 'democratic' },
      expect: [
        {
          track: 'party_primary',
          opensOn: '2018-02-13',
          petitionOpens: '2018-02-13',
          closesOn: '2018-03-06',
          petitionDue: '2018-03-06',
          withdrawalDeadline: '2018-03-21',
        },
      ],
      quote: `${WINDOW} … ${OFFICES}`,
    },
  ],
};
