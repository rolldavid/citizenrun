// Cobb County's qualifying notice of February 6, 2026: the partisan primary of May 19, 2026, with
// candidate qualifying from 9:00 a.m. March 2 to noon March 6, 2026, for the solicitor-general and
// the county commission seats of Districts 1 and 3 among the partisan offices.
import type { RulesFixture } from '../../../types.ts';
import { COBB_2026 } from './calendars.ts';
import { COBB_COMMISSION, COBB_SOLICITOR_GENERAL } from './offices.ts';

const QUALIFYING =
  'On MAY 19, 2026, a partisan primary and a nonpartisan general election will be conducted. Candidate qualifying begins at 9:00 a.m. on MARCH 2, 2026, and ends at 12 Noon on MARCH 6, 2026.';
const PARTISAN =
  'Candidates for the following PARTISAN offices must qualify with their county political party and pay the set qualifying fee.';
const SEATS = 'County Commissioner, District 1 $1,728.82 • County Commissioner, District 3 $1,728.82';
const SOLICITOR = 'Solicitor General $6,853.87';

export const fixture: RulesFixture = {
  state: 'GA',
  source: COBB_2026,
  contests: [],
  cases: [
    {
      id: 'ga-2026-primary-cobb-commission',
      office: COBB_COMMISSION,
      contest: { date: '2026-05-19', kind: 'primary', party: 'republican' },
      expect: [
        {
          track: 'party_primary',
          opensOn: '2026-03-02',
          closesOn: '2026-03-06',
          closesTime: '12:00',
        },
      ],
      quote: `${QUALIFYING} ${PARTISAN} ${SEATS}`,
    },
    {
      id: 'ga-2026-primary-cobb-solicitor-general',
      office: COBB_SOLICITOR_GENERAL,
      contest: { date: '2026-05-19', kind: 'primary', party: 'democratic' },
      expect: [
        {
          track: 'party_primary',
          opensOn: '2026-03-02',
          closesOn: '2026-03-06',
          closesTime: '12:00',
        },
      ],
      quote: `${QUALIFYING} ${PARTISAN} ${SOLICITOR}`,
    },
  ],
};
