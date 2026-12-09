// The Secretary of State's 2026 Primary Candidate Guide: the filing day of the declarations for
// nonpartisan judicial retention of every court, which the 2026 proclamation states for the
// Metropolitan Court alone.
import type { RulesFixture } from '../../../types.ts';
import { COURT_OF_APPEALS, DISTRICT_COURT_FIRST } from './offices.ts';

const RETENTION_DAY =
  'June 25, 2026: INDEPENDENT CANDIDATE, MINOR PARTY CANDIDATE, JUDICIAL RETENTION CANDIDATE AND GENERAL ELECTION WRITE-IN CANDIDATE … Declarations of candidacy for nonpartisan judicial retention for the Supreme Court, Court of Appeals, District Court, or Metropolitan Court shall be filed with the proper filing officer between 9:00 a.m. and 5:00 p.m.';

const RETENTION = { date: '2026-11-03', kind: 'retention', party: null } as const;
const JUNE_25 = { opensOn: '2026-06-25', closesOn: '2026-06-25', closesTime: '17:00' } as const;

export const fixture: RulesFixture = {
  state: 'NM',
  source: {
    title: 'Secretary of State, 2026 Primary Candidate Guide',
    url: 'https://www.sos.nm.gov/wp-content/uploads/2026/04/2026-Primary-Candidate-Guide_Final-.pdf',
    retrievedOn: '2026-12-07',
    sha256: 'a2930bb60f45fe7cc5422d898bf9fcf3b1d81f30c4c9f682ff6d8649448b3787',
  },
  contests: [],
  cases: [
    {
      id: 'nm-2026-court-of-appeals-retention',
      office: COURT_OF_APPEALS,
      contest: RETENTION,
      expect: [{ track: 'incumbent', ...JUNE_25 }],
      quote: RETENTION_DAY,
    },
    {
      id: 'nm-2026-district-court-1-retention',
      office: DISTRICT_COURT_FIRST,
      contest: RETENTION,
      expect: [{ track: 'incumbent', ...JUNE_25 }],
      quote: RETENTION_DAY,
    },
  ],
};
