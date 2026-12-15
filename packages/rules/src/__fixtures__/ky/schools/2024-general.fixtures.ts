// The 2024 regular election: board of education candidates filed their petitions of nomination
// by 4 p.m. on June 4, 2024 (KRS 118.365(2) and (8)); write-in candidates declared by October 25.
import type { RulesFixture } from '../../../types.ts';
import { INDEPENDENT_MEMBER } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'KY',
  source: {
    title: 'Kentucky State Board of Elections: 2024 Kentucky Election Calendar',
    url: 'https://elect.ky.gov/Resources/Documents/2024%20Election%20Calendar.pdf',
    retrievedOn: '2026-12-14',
    sha256: 'da6f02ed690b02a3893d53b677ad959856b71df828053ca34fbb708807c084b5',
  },
  contests: [
    {
      id: 'ky-2024-contests-school',
      office: INDEPENDENT_MEMBER,
      year: 2024,
      expect: [{ date: '2024-11-05', kind: 'general', party: null }],
      quote:
        '2024 KENTUCKY ELECTION CALENDAR … NOVEMBER … Tuesday 11/5 • General Election Day (first Tuesday after first Monday in November).',
    },
  ],
  cases: [
    {
      id: 'ky-2024-school',
      office: INDEPENDENT_MEMBER,
      contest: { date: '2024-11-05', kind: 'general', party: null },
      expect: [
        {
          track: 'nonpartisan',
          closesOn: '2024-06-04',
          closesTime: '16:00',
          petitionOpens: '2023-11-08',
        },
        { track: 'write_in', closesOn: '2024-10-25', closesTime: '16:00' },
      ],
      quote:
        '2024 KENTUCKY ELECTION CALENDAR … NOVEMBER 2023 Wednesday 11/8/23 Earliest date for the affixing of signatures on candidate filing forms for an office on the ballot in 2023 (not prior to the first Wednesday after the first Monday in November of the year preceding the year the office will appear on the ballot). KRS 118.125(2) KRS 118.165 KRS 118.315(2) … JUNE … Tuesday 6/4 4:00 PM Candidate filing deadline: last day to file any petition, certificate, statement, or nomination papers that must be filed by the first Tuesday after the first Monday in June preceding the election for the office sought. KRS 118.365 … Friday 10/25 4:00 PM Last day to file a declaration of intent to be a write-in candidate (on or before fourth Friday in October). KRS 117.265(2)',
    },
  ],
};
