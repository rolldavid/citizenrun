// The 2024 judicial elections, as the State Board of Elections' 2024 Kentucky Election Calendar publishes them (PIPE-rules-fixtures).
import type { RulesFixture } from '../../../types.ts';
import { SUPREME_FIFTH } from './offices.ts';

const OPENS =
  'Wednesday 11/8/23 Earliest date for the affixing of signatures on candidate filing forms for an office on the ballot in 2024 (not prior to the first Wednesday after the first Monday in November of the year preceding the year the office will appear on the ballot).';
const CLOSES =
  'Friday 1/5 4:00 PM Candidate filing deadline: last day to file nomination papers for candidates who must run in primary to file a statement –of- candidacy form with the same office at which nomination papers are filed (first Friday following the first Monday in January).';
const PRIMARY = 'Tuesday 5/21 • Primary Election Day (first Tuesday after third Monday in May)';
const GENERAL =
  'Tuesday 11/5 • General Election Day (first Tuesday after first Monday in November).';

export const fixture: RulesFixture = {
  state: 'KY',
  source: {
    title: 'Kentucky State Board of Elections, 2024 Kentucky Election Calendar (Final Revision)',
    url: 'https://elect.ky.gov/Resources/Documents/2024%20Election%20Calendar%20(Final%20Revision)2.pdf',
    retrievedOn: '2026-12-14',
    sha256: '014fcbe046e652adfbdf2c17165f8c7c6cc427f4d3e81ebf255caad734c44e5a',
  },
  contests: [
    {
      id: 'ky-2024-supreme-contests',
      office: SUPREME_FIFTH,
      year: 2024,
      expect: [
        { date: '2024-05-21', kind: 'primary', party: null },
        { date: '2024-11-05', kind: 'general', party: null },
      ],
      quote: `${PRIMARY} … ${GENERAL}`,
    },
  ],
  cases: [
    {
      id: 'ky-2024-primary-supreme',
      office: SUPREME_FIFTH,
      contest: { date: '2024-05-21', kind: 'primary', party: null },
      expect: [
        {
          track: 'nonpartisan',
          opensOn: '2023-11-08',
          closesOn: '2024-01-05',
          closesTime: '16:00',
        },
      ],
      quote: `${OPENS} … ${CLOSES} … ${PRIMARY}`,
    },
  ],
};
