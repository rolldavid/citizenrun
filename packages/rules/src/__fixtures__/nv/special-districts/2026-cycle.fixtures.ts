// The 2026 cycle from Douglas County's 2026 Non-Judicial Candidate Guide: the non-judicial period
// of 293.177, the withdrawal deadline of 293.202 and the primary and general election dates, run on
// a general improvement district trustee and the trustee of a district furnishing water.
import type { RulesFixture } from '../../../types.ts';
import { GID_TRUSTEE, GID_WATER_TRUSTEE } from './offices.ts';

const PRIMARY_2026 = { date: '2026-06-09', kind: 'primary', party: null } as const;
const GENERAL_2026 = { date: '2026-11-03', kind: 'general', party: null } as const;

const FILING =
  'to run for office from Monday, March 2, 2026, to Friday, March 13, 2026, from 9 a.m. – 5 p.m.';
const WITHDRAWAL =
  'The last day to withdraw candidacy or rescind withdrawal of candidacy is Tuesday, March 24, 2026.';
const ELECTIONS =
  'June 9, 2026 Tuesday 7:00 am - 7:00 pm Primary Election: Same Day Registration will be available. … November 3, 2026 Tuesday 7:00 am - 7:00 pm General Election: Same Day Registration will be available.';

const TRACK = {
  track: 'nonpartisan',
  opensOn: '2026-03-02',
  closesOn: '2026-03-13',
  closesTime: '17:00',
  withdrawalDeadline: '2026-03-24',
} as const;

export const fixture: RulesFixture = {
  state: 'NV',
  source: {
    title: 'Douglas County Clerk-Treasurer: 2026 Douglas County Non-Judicial Candidate Guide',
    url: 'https://cltr.douglascountynv.gov/UserFiles/Servers/Server_18102038/File/Elections/2026/non-judicial-candidate-Ppacket-2026.pdf',
    retrievedOn: '2026-12-08',
    sha256: '130ab42e469ca985102f4ee5d691e841ce1fc5b663736430f880137a178a1917',
  },
  contests: [
    {
      id: 'nv-2026-contests-gidTrustee',
      office: GID_TRUSTEE,
      year: 2026,
      expect: [PRIMARY_2026, GENERAL_2026],
      quote: ELECTIONS,
    },
    {
      id: 'nv-2026-contests-gidWaterTrustee',
      office: GID_WATER_TRUSTEE,
      year: 2026,
      expect: [PRIMARY_2026, GENERAL_2026],
      quote: ELECTIONS,
    },
  ],
  cases: [
    {
      id: 'nv-2026-primary-gidTrustee',
      office: GID_TRUSTEE,
      contest: PRIMARY_2026,
      expect: [TRACK],
      quote: `${FILING} … ${WITHDRAWAL}`,
    },
    {
      id: 'nv-2026-primary-gidWaterTrustee',
      office: GID_WATER_TRUSTEE,
      contest: PRIMARY_2026,
      expect: [TRACK],
      quote: `${FILING} … ${WITHDRAWAL}`,
    },
  ],
};
