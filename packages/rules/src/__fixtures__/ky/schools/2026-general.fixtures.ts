// The 2026 regular election: board of education candidates filed their petitions of nomination
// by 4 p.m. on June 2, 2026 (KRS 118.365(2) and (8)); write-in candidates declared by the fourth
// Monday in August, the certification deadline of KRS 118.215(1)(b) (2025 Ky. Acts ch. 125).
import type { RulesFixture } from '../../../types.ts';
import { INDEPENDENT_MEMBER } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'KY',
  source: {
    title:
      'Kentucky State Board of Elections: 2026 Kentucky Election Calendar (Final Version 10/6/2025)',
    url: 'https://elect.ky.gov/Resources/Documents/2026%20Election%20Calendar%20Final%20Version%2010_6_2025.pdf',
    retrievedOn: '2026-12-14',
    sha256: '432176ac6ded760f208596e34e360d173bbcd67e74ecdba33ee0e1155165b5ac',
  },
  contests: [
    {
      id: 'ky-2026-contests-school',
      office: INDEPENDENT_MEMBER,
      year: 2026,
      expect: [{ date: '2026-11-03', kind: 'general', party: null }],
      quote:
        '2026 KENTUCKY ELECTION CALENDAR … NOVEMBER Tuesday 11/3 • General Election Day (first Tuesday after first Monday in November).',
    },
  ],
  cases: [
    {
      id: 'ky-2026-school',
      office: INDEPENDENT_MEMBER,
      contest: { date: '2026-11-03', kind: 'general', party: null },
      expect: [
        {
          track: 'nonpartisan',
          closesOn: '2026-06-02',
          closesTime: '16:00',
          petitionOpens: '2025-11-05',
        },
        { track: 'write_in', closesOn: '2026-08-24', closesTime: '16:00' },
      ],
      quote:
        '2026 KENTUCKY ELECTION CALENDAR … NOVEMBER 2025 Wednesday 11/5/25 Earliest date for the affixing of signatures on candidate filing forms for an office on the ballot in 2026 (not prior to the first Wednesday after the first Monday in November of the year preceding the year the office will appear on the ballot). KRS 118.125(2) KRS 118.165 KRS 118.315(2) … JUNE … Tuesday 6/2 4:00 PM Candidate filing deadline: last day to file any petition, certificate, statement, or nomination papers that must be filed by the first Tuesday after the first Monday in June preceding the election for the office sought. KRS 118.365 … Monday 8/24 4:00 PM The last day to file a declaration of intent to be a write-in candidate (on or before fourth Monday in August). … KRS 117.265(2) KRS 118.215 (1)(b) *',
    },
  ],
};
