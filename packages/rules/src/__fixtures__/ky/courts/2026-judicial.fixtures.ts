// The 2026 judicial elections, as the State Board of Elections' 2026 Kentucky Election Calendar publishes them (PIPE-rules-fixtures).
import type { RulesFixture } from '../../../types.ts';
import { DISTRICT_FIRST, SUPREME_THIRD } from './offices.ts';

const OPENS =
  'Wednesday 11/5/25 Earliest date for the affixing of signatures on candidate filing forms for an office on the ballot in 2026 (not prior to the first Wednesday after the first Monday in November of the year preceding the year the office will appear on the ballot).';
const CLOSES =
  'Friday 1/9 4:00 PM Candidate filing deadline: last day to file nomination papers for candidates who must run in primary to file a statement of candidacy form with the same office at which nomination papers are filed (first Friday following the first Monday in January).';
const PRIMARY = 'Tuesday 5/19 • Primary Election Day (first Tuesday after third Monday in May)';
const GENERAL =
  'Tuesday 11/3 • General Election Day (first Tuesday after first Monday in November).';

const PRIMARY_CASE = {
  expect: [
    {
      track: 'nonpartisan',
      opensOn: '2025-11-05',
      closesOn: '2026-01-09',
      closesTime: '16:00',
    },
  ],
  contest: { date: '2026-05-19', kind: 'primary', party: null },
  quote: `${OPENS} … ${CLOSES} … ${PRIMARY}`,
} as const;

export const fixture: RulesFixture = {
  state: 'KY',
  source: {
    title:
      'Kentucky State Board of Elections, 2026 Kentucky Election Calendar (Final Version 10/6/2025)',
    url: 'https://elect.ky.gov/Resources/Documents/2026%20Election%20Calendar%20Final%20Version%2010_6_2025.pdf',
    retrievedOn: '2026-12-14',
    sha256: '432176ac6ded760f208596e34e360d173bbcd67e74ecdba33ee0e1155165b5ac',
  },
  contests: [
    {
      id: 'ky-2026-supreme-contests',
      office: SUPREME_THIRD,
      year: 2026,
      expect: [
        { date: '2026-05-19', kind: 'primary', party: null },
        { date: '2026-11-03', kind: 'general', party: null },
      ],
      quote: `${PRIMARY} … ${GENERAL}`,
    },
    {
      id: 'ky-2026-district-contests',
      office: DISTRICT_FIRST,
      year: 2026,
      expect: [
        { date: '2026-05-19', kind: 'primary', party: null },
        { date: '2026-11-03', kind: 'general', party: null },
      ],
      quote: `${PRIMARY} … ${GENERAL}`,
    },
  ],
  cases: [
    { id: 'ky-2026-primary-supreme', office: SUPREME_THIRD, ...PRIMARY_CASE },
    { id: 'ky-2026-primary-district', office: DISTRICT_FIRST, ...PRIMARY_CASE },
  ],
};
