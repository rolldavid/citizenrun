import type { RulesFixture } from '../../../types.ts';
import { GOVERNOR, STATE_REPRESENTATIVE, STATE_SENATOR } from './offices.ts';

const PRIMARY = { date: '2022-06-07', kind: 'primary', party: 'republican' } as const;
// The last Tuesday of March 2022 was March 29; the withdrawal is two days after it.
const CIRCULATE =
  'Earliest day for June primary or independent candidates to circulate nominating petitions. (SDCL 12-6-8)';
const PETITIONS =
  'March 29 Last day to file primary election nominating petitions. Registered mail postmarked by the deadline accepted. (SDCL 12-6-4)';
const WITHDRAWAL =
  'March 31 Last day for candidates to file for withdrawal from the primary election - (ARSD 5:02:07:05, SDCL 12-6-8.1) (Two days after filing deadline)';

const OFFICES = [
  ['governor', GOVERNOR],
  ['senate', STATE_SENATOR],
  ['house', STATE_REPRESENTATIVE],
] as const;

export const fixture: RulesFixture = {
  state: 'SD',
  source: {
    title: '2022 South Dakota Election Calendar',
    url: 'https://sdsos.gov/elections-voting/assets/Archive/2022%20Assets/2022ElectionCALENDAR.pdf',
    retrievedOn: '2026-12-04',
    sha256: 'd86053df06894dc95bf343ea178996b4380a5a6ef7616f1a5e571595a9ef44f5',
  },
  contests: [],
  cases: OFFICES.flatMap(([name, office]) => [
    {
      id: `sd-2022-primary-${name}-circulate`,
      office,
      contest: PRIMARY,
      expect: [{ track: 'party_primary', petitionOpens: '2022-01-01' }],
      quote: CIRCULATE,
    } as const,
    {
      id: `sd-2022-primary-${name}-petition`,
      office,
      contest: PRIMARY,
      expect: [{ track: 'party_primary', closesOn: '2022-03-29', closesTime: '17:00' }],
      quote: PETITIONS,
    } as const,
    {
      id: `sd-2022-primary-${name}-withdrawal`,
      office,
      contest: PRIMARY,
      expect: [{ track: 'party_primary', withdrawalDeadline: '2022-03-31' }],
      quote: WITHDRAWAL,
    } as const,
  ]),
};
