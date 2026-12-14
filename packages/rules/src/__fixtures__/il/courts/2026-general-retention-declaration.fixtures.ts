// The declaration of judges seeking retention at the November 3, 2026 general election, due on the
// Sunday six months before it and not moved.
import type { RulesFixture } from '../../../types.ts';
import { declarationCases } from './offices.ts';

const DECLARATION =
  'SUNDAY, MAY 3, 2026 JUDICIAL RETENTION Last day for judges seeking retention in office to file Declaration of Judicial Candidacy with the Secretary of State. (Illinois Constitution, Article VI, Section 12(d))';

export const fixture: RulesFixture = {
  state: 'IL',
  source: {
    title: 'State of Illinois 2026 Election & Campaign Finance Calendar (DeKalb County Clerk copy)',
    url: 'https://dekalbcountyclerkil.gov/wp-content/uploads/2026/07/2026electioncalendar_639195482386592052.pdf',
    retrievedOn: '2026-12-08',
    sha256: 'fe828624b53448a36389dc10f52080477ecd5d2709bac5f959a5ee607d01eb0d',
  },
  contests: [],
  cases: declarationCases('il-2026-retention-declaration', '2026-11-03', '2026-05-03', DECLARATION),
};
