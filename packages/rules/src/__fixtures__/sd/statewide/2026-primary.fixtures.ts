import type { RulesFixture } from '../../../types.ts';
import { GOVERNOR, STATE_REPRESENTATIVE, STATE_SENATOR } from './offices.ts';

// The 2026 primary was held under 12-6-4 as it stood before SL 2026, ch 35 took effect on July 1,
// 2026: the last Tuesday of March 2026 was March 31, and the first Thursday after it April 2.
const PRIMARY = { date: '2026-06-02', kind: 'primary', party: 'libertarian' } as const;
const CIRCULATE =
  'January 1, 2026 First day of nominating petition circulation for Primary Election candidates and Independent candidates (SDCL 12-6-4.1, 12-6-8).';
const PETITIONS =
  'March 31 Last day for Primary Election nominating petitions to be filed or postmarked by registered mail (SDCL 12-6-4).';
const WITHDRAWAL =
  'April 2 Last day for a candidate’s request to have their name withdrawn from the Primary Election ballot to be filed or postmarked by registered mail (SDCL 12-6-8.1, ARSD 5:02:07:05).';

const OFFICES = [
  ['governor', GOVERNOR],
  ['senate', STATE_SENATOR],
  ['house', STATE_REPRESENTATIVE],
] as const;

export const fixture: RulesFixture = {
  state: 'SD',
  source: {
    title: '2026 South Dakota Election Calendar',
    url: 'https://www.sdsos.gov/elections-voting/assets/2026%20Documents/2026ElectionCALENDAR.pdf',
    retrievedOn: '2026-12-04',
    sha256: '510b3f5d082bec7256b50dc8ba32d496550743fc55e1ae37dc8e28a0e0873cc8',
  },
  contests: [],
  cases: OFFICES.flatMap(([name, office]) => [
    {
      id: `sd-2026-primary-${name}-circulate`,
      office,
      contest: PRIMARY,
      expect: [{ track: 'party_primary', petitionOpens: '2026-01-01' }],
      quote: CIRCULATE,
    } as const,
    {
      id: `sd-2026-primary-${name}-petition`,
      office,
      contest: PRIMARY,
      expect: [{ track: 'party_primary', closesOn: '2026-03-31', closesTime: '17:00' }],
      quote: PETITIONS,
    } as const,
    {
      id: `sd-2026-primary-${name}-withdrawal`,
      office,
      contest: PRIMARY,
      expect: [{ track: 'party_primary', withdrawalDeadline: '2026-04-02' }],
      quote: WITHDRAWAL,
    } as const,
  ]),
};
