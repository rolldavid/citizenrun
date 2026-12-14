// The 2022 judicial elections, as the State Board of Elections' 2022 Kentucky Election Calendar publishes them (PIPE-rules-fixtures).
import type { RulesFixture } from '../../../types.ts';
import { CIRCUIT_FIRST } from './offices.ts';

const OPENS =
  'Wednesday 11/3/21 Earliest date for the affixing of signatures on candidate filing forms for an office on the ballot in 2022 (not prior to the first Wednesday after the first Monday in November of the year preceding the year the office will appear on the ballot).';
const CLOSES =
  'Tuesday 1/25 4:00 PM Candidate filing deadline: last day to file nomination papers for candidates who must run in primary to file a statement –of- candidacy form with the same office at which nomination papers are filed (changed by HB 172).';
const PRIMARY = 'Tuesday 5/17 … Primary Election Day (first Tuesday after third Monday in May)';
const GENERAL =
  'Tuesday 11/8 … General Election Day (first Tuesday after first Monday in November).';

export const fixture: RulesFixture = {
  state: 'KY',
  source: {
    title: 'Kentucky State Board of Elections, 2022 Kentucky Election Calendar',
    url: 'https://elect.ky.gov/Resources/Documents/2022%20Election%20Calendar.pdf',
    retrievedOn: '2026-12-14',
    sha256: '52b459802d72bc0bc84791bbac730d526ad4b350ae94e0b9cd7076539cc971f9',
  },
  contests: [
    {
      id: 'ky-2022-circuit-contests',
      office: CIRCUIT_FIRST,
      year: 2022,
      expect: [
        { date: '2022-05-17', kind: 'primary', party: null },
        { date: '2022-11-08', kind: 'general', party: null },
      ],
      quote: `${PRIMARY} … ${GENERAL}`,
    },
  ],
  cases: [
    {
      id: 'ky-2022-primary-circuit',
      office: CIRCUIT_FIRST,
      contest: { date: '2022-05-17', kind: 'primary', party: null },
      expect: [
        {
          track: 'nonpartisan',
          opensOn: '2021-11-03',
          closesOn: '2022-01-25',
          closesTime: '16:00',
        },
      ],
      quote: `${OPENS} … ${CLOSES} … ${PRIMARY}`,
    },
  ],
};
