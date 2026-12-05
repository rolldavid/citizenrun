import type { RulesFixture } from '../../../types.ts';
import { REPRESENTATIVE, SENATOR_GROUP_A } from './offices.ts';

const PRIMARY = { date: '2026-06-23', kind: 'primary' } as const;
// 1 January 2026, New Year's Day, was a holiday: the first business day of January was 2 January.
const DECLARE =
  'Most candidates must declare candidacy between 8:00 a.m. on Friday, January 2, 2026 and 5:00 p.m. on Thursday, January 8, 2026. Late declarations cannot be accepted.';
const INTENT =
  'Most candidates must declare candidacy and intent to gather signatures between January 2, 2026 and 5:00 p.m. on January 8, 2026. Late declarations cannot be accepted.';

const OFFICES = [
  ['house', REPRESENTATIVE],
  ['senate', SENATOR_GROUP_A],
] as const;

export const fixture: RulesFixture = {
  state: 'UT',
  source: {
    title: 'State of Utah 2026 Candidate Manual',
    url: 'https://vote.utah.gov/wp-content/uploads/2025/12/2026-Candidate-Manual.pdf',
    retrievedOn: '2026-12-04',
    sha256: 'eb7ebf91f9bb441c8728ffeb305bf33a2cffc03846f132942f1aa04d9346f30b',
  },
  contests: [],
  cases: OFFICES.flatMap(([name, office]) => [
    {
      id: `ut-2026-primary-${name}-declaration`,
      office,
      contest: { ...PRIMARY, party: 'republican' },
      expect: [
        {
          track: 'party_primary',
          opensOn: '2026-01-02',
          closesOn: '2026-01-08',
          closesTime: '17:00',
        },
      ],
      quote: DECLARE,
    } as const,
    {
      id: `ut-2026-primary-${name}-intent`,
      office,
      contest: { ...PRIMARY, party: 'democratic' },
      expect: [{ track: 'party_primary', petitionOpens: '2026-01-02' }],
      quote: INTENT,
    } as const,
  ]),
};
