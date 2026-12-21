// The Town of Salem's notice of its 2024 candidacy filing period and its March 2024 town election
// (RSA 669:1, I; 669:19).
import type { RulesFixture } from '../../../types.ts';
import { townElectionParts } from './offices.ts';

const parts = townElectionParts(
  2024,
  { election: '2024-03-12', opens: '2024-01-24', closes: '2024-02-02' },
  {
    election: 'Election: March 12, 2024.',
    filing:
      'Filing Period: January 24, 2024, through February 02, 2024, at the Town Clerk’s Office',
  },
  false,
);

export const fixture: RulesFixture = {
  state: 'NH',
  source: {
    title:
      'Town of Salem: Town Candidacy Filing Period Begins January 24, 2024, through February 2, 2024',
    url: 'https://news.salemnh.gov/town-candidacy-filing-period-begins-january-24-2024-through-february-2-2024/',
    retrievedOn: '2026-12-16',
    sha256: 'a779adb76a525573e03f1a5f6ea5149d58ea20ef9be0ad19a9d3b050b5c8286a',
  },
  contests: parts.contests,
  cases: parts.cases,
};
