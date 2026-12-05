import type { RulesFixture } from '../../../types.ts';
import { REPRESENTATIVE, SENATOR_GROUP_A } from './offices.ts';

const GENERAL = { date: '2026-11-03', kind: 'general', party: null } as const;
// 30 August 2026, the 65th calendar day before the general election, was a Sunday: the last
// business day at least 65 days before was Friday 28 August.
const WRITE_IN =
  'The deadline to declare write-in candidacy is 5:00 p.m. on August 28, 2026. Late declarations cannot be accepted.';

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
  cases: OFFICES.map(
    ([name, office]) =>
      ({
        id: `ut-2026-general-${name}-write-in`,
        office,
        contest: GENERAL,
        expect: [{ track: 'write_in', closesOn: '2026-08-28', closesTime: '17:00' }],
        quote: WRITE_IN,
      }) as const,
  ),
};
