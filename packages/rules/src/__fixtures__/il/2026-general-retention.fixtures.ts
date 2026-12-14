// Judicial retention at the November 3, 2026 general election, with no primary.
import type { RulesFixture } from '../../types.ts';
import { RETAINED_CIRCUIT_JUDGE } from './offices.ts';

const RETENTION =
  'GENERAL ELECTION NOVEMBER 3, 2026 … TO BE ELECTED: … • Judicial Retention … SUNDAY, MAY 3, 2026 JUDICIAL RETENTION Last day for judges seeking retention in office to file Declaration of Judicial Candidacy with the Secretary of State. (Illinois Constitution, Article VI, Section 12(d))';

export const fixture: RulesFixture = {
  state: 'IL',
  source: {
    title: 'State of Illinois 2026 Election & Campaign Finance Calendar (DeKalb County Clerk copy)',
    url: 'https://dekalbcountyclerkil.gov/wp-content/uploads/2026/07/2026electioncalendar_639195482386592052.pdf',
    retrievedOn: '2026-12-02',
    sha256: 'fe828624b53448a36389dc10f52080477ecd5d2709bac5f959a5ee607d01eb0d',
  },
  contests: [
    {
      id: 'il-2026-retention-contests',
      office: RETAINED_CIRCUIT_JUDGE,
      year: 2026,
      expect: [{ date: '2026-11-03', kind: 'retention', party: null }],
      quote: RETENTION,
    },
  ],
  cases: [],
};
