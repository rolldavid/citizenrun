import type { RulesFixture } from '../../../types.ts';
import {
  ATTORNEY_GENERAL,
  GOVERNOR,
  REPRESENTATIVE,
  SENATOR_GROUP_B,
  STATE_AUDITOR,
  STATE_TREASURER,
} from './offices.ts';

const PRIMARY = { date: '2024-06-25', kind: 'primary' } as const;
const DECLARE =
  'You must declare candidacy between Tuesday, January 2, 2024 and 5:00 p.m. on Monday, January 8, 2024*. Late declarations cannot be accepted.';
const INTENT =
  '2. Declare intent to gather signatures between January 2, 2024 and 5:00 p.m. on January 8, 2024 when you declare candidacy (page 12).';

const OFFICES = [
  ['governor', GOVERNOR],
  ['attorney-general', ATTORNEY_GENERAL],
  ['auditor', STATE_AUDITOR],
  ['treasurer', STATE_TREASURER],
  ['house', REPRESENTATIVE],
  ['senate', SENATOR_GROUP_B],
] as const;

export const fixture: RulesFixture = {
  state: 'UT',
  source: {
    title: 'State of Utah 2024 Candidate Manual',
    url: 'https://vote.utah.gov/wp-content/uploads/2024/03/2024-Candidate-Manual-Digital-Version-6-1.pdf',
    retrievedOn: '2026-12-04',
    sha256: '186f8bff0f11197a2b4d801206af76d446e4456e83577db112ea439834eadc44',
  },
  contests: [],
  cases: OFFICES.flatMap(([name, office]) => [
    {
      id: `ut-2024-primary-${name}-declaration`,
      office,
      contest: { ...PRIMARY, party: 'republican' },
      expect: [
        {
          track: 'party_primary',
          opensOn: '2024-01-02',
          closesOn: '2024-01-08',
          closesTime: '17:00',
        },
      ],
      quote: DECLARE,
    } as const,
    {
      id: `ut-2024-primary-${name}-intent`,
      office,
      contest: { ...PRIMARY, party: 'democratic' },
      expect: [{ track: 'party_primary', petitionOpens: '2024-01-02' }],
      quote: INTENT,
    } as const,
  ]),
};
