import type { ContestRef, RulesFixture } from '../../../types.ts';
import { GOVERNOR, PSC_NORTHERN, STATE_REPRESENTATIVE } from './offices.ts';

const DAYS =
  '2027 Election August 3............................................................Primary Election August 31..............................................Primary Runoff Election November 2......................................................General Election November 30........................................General Runoff Election';

/** The published 2027 dates; the calendar states no qualifying window, so no case is written. */
const FOUR_CONTESTS: readonly ContestRef[] = [
  { date: '2027-08-03', kind: 'primary', party: 'republican' },
  { date: '2027-08-03', kind: 'primary', party: 'democratic' },
  { date: '2027-08-31', kind: 'primary_runoff', party: 'republican' },
  { date: '2027-08-31', kind: 'primary_runoff', party: 'democratic' },
  { date: '2027-11-02', kind: 'general', party: null },
  { date: '2027-11-30', kind: 'general_runoff', party: null },
];

export const fixture: RulesFixture = {
  state: 'MS',
  source: {
    title: 'Election Calendar 2026-2027, Mississippi Secretary of State',
    url: 'https://www.sos.ms.gov/sites/default/files/publications/Election%20Calendar_2026.pdf',
    retrievedOn: '2026-12-04',
    sha256: '181a7fbeacaa349c4bde0e6838e99cd3fa0abb220bf44e87a9d69e554637d0df',
  },
  contests: [
    {
      id: 'ms-2027-governor-contests',
      office: GOVERNOR,
      year: 2027,
      expect: FOUR_CONTESTS,
      quote: DAYS,
    },
    {
      id: 'ms-2027-state-house-contests',
      office: STATE_REPRESENTATIVE,
      year: 2027,
      expect: FOUR_CONTESTS,
      quote: DAYS,
    },
    {
      id: 'ms-2027-psc-northern-contests',
      office: PSC_NORTHERN,
      year: 2027,
      expect: FOUR_CONTESTS,
      quote: DAYS,
    },
  ],
  cases: [],
};
