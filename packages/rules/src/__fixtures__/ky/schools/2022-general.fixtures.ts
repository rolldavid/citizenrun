// The 2022 regular election: board of education candidates filed their petitions of nomination
// by 4 p.m. on June 7, 2022 (KRS 118.365(2) and (8)); write-in candidates declared by October 28.
import type { RulesFixture } from '../../../types.ts';
import { INDEPENDENT_MEMBER } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'KY',
  source: {
    title: 'Kentucky State Board of Elections: 2022 Kentucky Election Calendar',
    url: 'https://elect.ky.gov/Resources/Documents/2022%20Election%20Calendar.pdf',
    retrievedOn: '2026-12-14',
    sha256: '52b459802d72bc0bc84791bbac730d526ad4b350ae94e0b9cd7076539cc971f9',
  },
  contests: [
    {
      id: 'ky-2022-contests-school',
      office: INDEPENDENT_MEMBER,
      year: 2022,
      expect: [{ date: '2022-11-08', kind: 'general', party: null }],
      quote:
        '2022 KENTUCKY ELECTION CALENDAR … Tuesday 11/8 General Election Day (first Tuesday after first Monday in November).',
    },
  ],
  cases: [
    {
      id: 'ky-2022-school',
      office: INDEPENDENT_MEMBER,
      contest: { date: '2022-11-08', kind: 'general', party: null },
      expect: [
        {
          track: 'nonpartisan',
          closesOn: '2022-06-07',
          closesTime: '16:00',
          petitionOpens: '2021-11-03',
        },
        { track: 'write_in', closesOn: '2022-10-28', closesTime: '16:00' },
      ],
      quote:
        '2022 KENTUCKY ELECTION CALENDAR … NOVEMBER 2021 Wednesday 11/3/21 Earliest date for the affixing of signatures on candidate filing forms for an office on the ballot in 2022 (not prior to the first Wednesday after the first Monday in November of the year preceding the year the office will appear on the ballot). KRS 118.125(2) KRS 118.165 KRS 118.315(2) … Tuesday 6/7 4:00 PM Candidate filing deadline: last day to file any petition, certificate, statement, or nomination papers that must be filed by the first Tuesday after the first Monday in June preceding the election for the office sought. KRS 118.365 … Friday 10/28 4:00 PM Last day to file a declaration of intent to be a write-in candidate (on or before fourth Friday in October). KRS 117.265(2)',
    },
  ],
};
