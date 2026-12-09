// The declaration of judges seeking retention at the November 5, 2024 general election, due on the
// Sunday six months before it and not moved.
import type { RulesFixture } from '../../../types.ts';
import { declarationCases } from './offices.ts';

const DECLARATION =
  'SUNDAY, MAY 5, 2024 JUDICIAL RETENTION Last day for judges seeking retention in office to file Declaration of Judicial Candidacy with the Secretary of State. (Illinois Constitution, Article VI, Section 12(d))';

export const fixture: RulesFixture = {
  state: 'IL',
  source: {
    title:
      'State of Illinois 2024 Election & Campaign Finance Calendar (Peoria County Election Commission copy)',
    url: 'https://www.peoriaelections.gov/DocumentCenter/View/899/2024-Election-Calendar',
    retrievedOn: '2026-12-08',
    sha256: 'a65109546168f09379502a61c6b33aa357e10ab60d8cbadff038f7e4760b9b01',
  },
  contests: [],
  cases: declarationCases('il-2024-retention-declaration', '2024-11-05', '2024-05-05', DECLARATION),
};
