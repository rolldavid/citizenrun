import type { RulesFixture } from '../../../types.ts';
import {
  ATTORNEY_GENERAL,
  GOVERNOR,
  PUBLIC_UTILITIES_COMMISSIONER,
  STATE_REPRESENTATIVE,
  STATE_SENATOR,
} from './offices.ts';

const GENERAL = { date: '2026-11-03', kind: 'general', party: null } as const;
// The last Tuesday of April 2026 was April 28.
const INDEPENDENT =
  'April 28 Last day for nominating petitions to be filed or postmarked by registered mail on behalf of an Independent candidate for any non-judicial office (SDCL 12-7-1).';
const CIRCULATE =
  'January 1, 2026 First day of nominating petition circulation for Primary Election candidates and Independent candidates (SDCL 12-6-4.1, 12-6-8).';

const OFFICES = [
  ['governor', GOVERNOR],
  ['senate', STATE_SENATOR],
  ['house', STATE_REPRESENTATIVE],
  ['attorney-general', ATTORNEY_GENERAL],
  ['commissioner', PUBLIC_UTILITIES_COMMISSIONER],
] as const;

export const fixture: RulesFixture = {
  state: 'SD',
  source: {
    title: '2026 South Dakota Election Calendar',
    url: 'https://www.sdsos.gov/elections-voting/assets/2026%20Documents/2026ElectionCALENDAR.pdf',
    retrievedOn: '2026-12-04',
    sha256: '510b3f5d082bec7256b50dc8ba32d496550743fc55e1ae37dc8e28a0e0873cc8',
  },
  contests: [
    {
      id: 'sd-2026-attorney-general-contests',
      office: ATTORNEY_GENERAL,
      year: 2026,
      expect: [GENERAL],
      quote: 'November 3 GENERAL ELECTION DAY',
    },
    {
      id: 'sd-2026-commissioner-contests',
      office: PUBLIC_UTILITIES_COMMISSIONER,
      year: 2026,
      expect: [GENERAL],
      quote: 'November 3 GENERAL ELECTION DAY',
    },
  ],
  cases: OFFICES.flatMap(([name, office]) => [
    {
      id: `sd-2026-general-${name}-independent`,
      office,
      contest: GENERAL,
      expect: [{ track: 'independent', closesOn: '2026-04-28', closesTime: '17:00' }],
      quote: INDEPENDENT,
    } as const,
    {
      id: `sd-2026-general-${name}-circulate`,
      office,
      contest: GENERAL,
      expect: [{ track: 'independent', petitionOpens: '2026-01-01' }],
      quote: CIRCULATE,
    } as const,
  ]),
};
