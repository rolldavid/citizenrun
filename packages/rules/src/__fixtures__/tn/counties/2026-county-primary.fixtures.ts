// Greene County's key dates for 2026: the May 5, 2026 county primary, its qualifying deadline at
// noon on February 19 (the third Thursday in February) and its withdrawal deadline a week later.
// One party-primary case per county office type of the fragment (R-016).
import type { RulesFixture } from '../../../types.ts';
import { GREENE_2026, electedYear } from './calendars.ts';
import { GREENE_COMMISSION, GREENE_MAYOR, GREENE_OFFICES } from './offices.ts';

const HEADER = 'Tuesday, May 5, 2026 - State and County Primary Election';
const QUALIFYING =
  'Qualifying Deadline* Thursday, February 19, 2026, 12:00 Noon * This qualifying deadline applies to primary candidates, candidates nominated by caucus, and independent candidates for the offices on the May primary ballot. Withdrawal Deadline Thursday, February 26, 2026, 12:00 Noon';
const AUGUST = 'Thursday, August 6, 2026 - Primary and General Election';

export const fixture: RulesFixture = {
  state: 'TN',
  source: GREENE_2026,
  contests: [
    {
      id: 'tn-2026-county-office-contests',
      office: GREENE_MAYOR,
      year: 2026,
      expect: electedYear('2026-05-05', '2026-08-06'),
      quote: `${HEADER} ${AUGUST}`,
    },
    {
      id: 'tn-2026-county-commission-elected',
      office: GREENE_COMMISSION,
      year: 2026,
      expect: electedYear('2026-05-05', '2026-08-06'),
      quote: `${HEADER} ${AUGUST}`,
    },
  ],
  cases: GREENE_OFFICES.map((office) => ({
    id: `tn-2026-county-primary-${office.templateKey}`,
    office,
    contest: { date: '2026-05-05', kind: 'primary', party: 'republican' } as const,
    expect: [
      {
        track: 'party_primary',
        closesOn: '2026-02-19',
        closesTime: '12:00',
        withdrawalDeadline: '2026-02-26',
      },
    ],
    quote: `${HEADER} ${QUALIFYING}`,
  })),
};
