import type { RulesFixture } from '../../../types.ts';
import { ATTORNEY_GENERAL, GOVERNOR, STATE_REPRESENTATIVE, STATE_SENATOR } from './offices.ts';

const GENERAL = { date: '2022-11-08', kind: 'general', party: null } as const;
// The last Tuesday of April 2022 was April 26.
const INDEPENDENT =
  'April 26 Last day for independent candidates to file nominating petitions with the Secretary of State or county auditor for all non-judicial offices. Registered mail postmarked by the deadline accepted. (SDCL 12-7-1) (Last Tuesday in April)';
const CIRCULATE =
  'Earliest day for June primary or independent candidates to circulate nominating petitions. (SDCL 12-6-8)';

const OFFICES = [
  ['governor', GOVERNOR],
  ['senate', STATE_SENATOR],
  ['house', STATE_REPRESENTATIVE],
  ['attorney-general', ATTORNEY_GENERAL],
] as const;

export const fixture: RulesFixture = {
  state: 'SD',
  source: {
    title: '2022 South Dakota Election Calendar',
    url: 'https://sdsos.gov/elections-voting/assets/Archive/2022%20Assets/2022ElectionCALENDAR.pdf',
    retrievedOn: '2026-12-04',
    sha256: 'd86053df06894dc95bf343ea178996b4380a5a6ef7616f1a5e571595a9ef44f5',
  },
  contests: [
    {
      id: 'sd-2022-attorney-general-contests',
      office: ATTORNEY_GENERAL,
      year: 2022,
      expect: [GENERAL],
      quote: 'November 8 GENERAL ELECTION DAY',
    },
  ],
  cases: OFFICES.flatMap(([name, office]) => [
    {
      id: `sd-2022-general-${name}-independent`,
      office,
      contest: GENERAL,
      expect: [{ track: 'independent', closesOn: '2022-04-26', closesTime: '17:00' }],
      quote: INDEPENDENT,
    } as const,
    {
      id: `sd-2022-general-${name}-circulate`,
      office,
      contest: GENERAL,
      expect: [{ track: 'independent', petitionOpens: '2022-01-01' }],
      quote: CIRCULATE,
    } as const,
  ]),
};
