import type { RulesFixture } from '../../../types.ts';
import {
  PUBLIC_UTILITIES_COMMISSIONER,
  STATE_REPRESENTATIVE,
  STATE_SENATOR,
} from './offices.ts';

const GENERAL = { date: '2024-11-05', kind: 'general', party: null } as const;
// The last Tuesday of April 2024 was April 30.
const INDEPENDENT =
  'April 30 Last day for independent candidates to file nominating petitions with the Secretary of State or county auditor for all non-judicial offices. Registered mail postmarked by the deadline will be considered filed on time. (SDCL 12-7-1) (Last Tuesday in April)';
const CIRCULATE =
  'Earliest day for June primary or independent candidates to circulate nominating petitions. (SDCL 12-6-8)';

const OFFICES = [
  ['senate', STATE_SENATOR],
  ['house', STATE_REPRESENTATIVE],
  ['commissioner', PUBLIC_UTILITIES_COMMISSIONER],
] as const;

export const fixture: RulesFixture = {
  state: 'SD',
  source: {
    title: '2024 South Dakota Election Calendar',
    url: 'https://sdsos.gov/elections-voting/assets/Archive/2024%20Assets/2024ElectionCALENDAR.pdf',
    retrievedOn: '2026-12-04',
    sha256: 'a76f631d0fb4b9c2321bf930dde61c14630f4aa7a66da3ba88327e9845977083',
  },
  contests: [
    {
      id: 'sd-2024-commissioner-contests',
      office: PUBLIC_UTILITIES_COMMISSIONER,
      year: 2024,
      expect: [GENERAL],
      quote: 'November 5 GENERAL ELECTION DAY',
    },
  ],
  cases: OFFICES.flatMap(([name, office]) => [
    {
      id: `sd-2024-general-${name}-independent`,
      office,
      contest: GENERAL,
      expect: [{ track: 'independent', closesOn: '2024-04-30', closesTime: '17:00' }],
      quote: INDEPENDENT,
    } as const,
    {
      id: `sd-2024-general-${name}-circulate`,
      office,
      contest: GENERAL,
      expect: [{ track: 'independent', petitionOpens: '2024-01-01' }],
      quote: CIRCULATE,
    } as const,
  ]),
};
