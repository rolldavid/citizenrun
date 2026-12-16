// The Town of Salem's announcement of the offices elected in 2025 and its filing period (RSA 669:1,
// I; 669:19).
import type { RulesFixture } from '../../../types.ts';
import { townElectionParts } from './offices.ts';

const parts = townElectionParts(
  2025,
  { election: '2025-03-11', opens: '2025-01-22', closes: '2025-01-31' },
  {
    election: 'Election – Tuesday, March 11, 2025.',
    filing: 'Filing Period: Wednesday January 22, 2025, through Friday January 31, 2025.',
  },
  false,
);

export const fixture: RulesFixture = {
  state: 'NH',
  source: {
    title: 'Town of Salem: 2025 Local Offices To Be Elected & Filing Period Announcement',
    url: 'https://salemnh.gov/CivicAlerts.asp?AID=130',
    retrievedOn: '2026-12-16',
    sha256: '168938feb35448dd764e581baf06063a35f5989c45000159b83955d2121ceb2f',
  },
  contests: parts.contests,
  cases: parts.cases,
};
