// The 2024 cycle from Douglas County's 2024 Non-Judicial Candidate Guide: general improvement
// district candidates file with the county clerk in the non-judicial period of 293.177, may withdraw
// by the seventh working day after it (293.202), and stand at the primary and general elections.
import type { RulesFixture } from '../../../types.ts';
import { GID_TRUSTEE } from './offices.ts';

const PRIMARY_2024 = { date: '2024-06-11', kind: 'primary', party: null } as const;
const GENERAL_2024 = { date: '2024-11-05', kind: 'general', party: null } as const;

export const fixture: RulesFixture = {
  state: 'NV',
  source: {
    title: 'Douglas County Clerk-Treasurer: 2024 Douglas County Non-Judicial Candidate Guide',
    url: 'https://cltr.douglascountynv.gov/UserFiles/Servers/Server_18102038/File/Elections/Candidates/2%20-%20Final%20Non-Judicial%20Candidate%20Packet%202024.pdf',
    retrievedOn: '2026-12-08',
    sha256: 'dc6140af03d18fb61d082baaae15909f8b568b1fe4862c869635330eb9a51768',
  },
  contests: [
    {
      id: 'nv-2024-contests-gidTrustee',
      office: GID_TRUSTEE,
      year: 2024,
      expect: [PRIMARY_2024, GENERAL_2024],
      quote:
        'June 11, 2024 Primary Election- Same Day Registration will be available. … November 5, 2024 General Election- Same day registration will be available.',
    },
  ],
  cases: [
    {
      id: 'nv-2024-primary-gidTrustee',
      office: GID_TRUSTEE,
      contest: PRIMARY_2024,
      expect: [
        {
          track: 'nonpartisan',
          opensOn: '2024-03-04',
          closesOn: '2024-03-15',
          closesTime: '17:00',
          withdrawalDeadline: '2024-03-26',
        },
      ],
      quote:
        'Non-judicial candidates may file to run for office from Monday, March 4, 2024, to Friday, March 15, 2024, 9:00 a.m. -5:00 p.m., except weekends and holidays. … The last day to withdraw candidacy or rescind withdrawal of candidacy is Tuesday, March 26, 2024. … Candidates for County offices, School District, Town Advisory Boards, and General Improvement Districts, file with the Douglas County Clerk’s office:',
    },
  ],
};
