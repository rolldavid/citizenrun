import type { RulesFixture } from '../../../types.ts';
import { STATE_REPRESENTATIVE, STATE_SENATOR } from './offices.ts';

const PRIMARY = { date: '2024-06-04', kind: 'primary', party: 'democratic' } as const;
// The last Tuesday of March 2024 was March 26; the withdrawal is two days after it.
const CIRCULATE =
  'Earliest day for June primary or independent candidates to circulate nominating petitions. (SDCL 12-6-8)';
const PETITIONS =
  'March 26 Last day to file primary election nominating petitions. Registered mail postmarked by the deadline accepted. (SDCL 12-6-4)';
const WITHDRAWAL =
  'March 28 Last day for candidates to file for withdrawal from the primary election - (ARSD 5:02:07:05, SDCL 12-6-8.1) (Two days after filing deadline)';

const OFFICES = [
  ['senate', STATE_SENATOR],
  ['house', STATE_REPRESENTATIVE],
] as const;

export const fixture: RulesFixture = {
  state: 'SD',
  source: {
    title: '2024 South Dakota Election Calendar',
    url: 'https://sdsos.gov/elections-voting/assets/Archive/2024%20Assets/2024ElectionCALENDAR.pdf',
    retrievedOn: '2026-12-04',
    sha256: 'a76f631d0fb4b9c2321bf930dde61c14630f4aa7a66da3ba88327e9845977083',
  },
  contests: [],
  cases: OFFICES.flatMap(([name, office]) => [
    {
      id: `sd-2024-primary-${name}-circulate`,
      office,
      contest: PRIMARY,
      expect: [{ track: 'party_primary', petitionOpens: '2024-01-01' }],
      quote: CIRCULATE,
    } as const,
    {
      id: `sd-2024-primary-${name}-petition`,
      office,
      contest: PRIMARY,
      expect: [{ track: 'party_primary', closesOn: '2024-03-26', closesTime: '17:00' }],
      quote: PETITIONS,
    } as const,
    {
      id: `sd-2024-primary-${name}-withdrawal`,
      office,
      contest: PRIMARY,
      expect: [{ track: 'party_primary', withdrawalDeadline: '2024-03-28' }],
      quote: WITHDRAWAL,
    } as const,
  ]),
};
