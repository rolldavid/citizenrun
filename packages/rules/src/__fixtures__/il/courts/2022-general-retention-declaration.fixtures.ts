// The declaration of judges seeking retention at the November 8, 2022 general election, due on the
// Sunday six months before it and not moved.
import type { RulesFixture } from '../../../types.ts';
import { declarationCases } from './offices.ts';

const DECLARATION =
  'SUNDAY, MAY 8, 2022 JUDICIAL RETENTION Last day for judges seeking retention in office to file a Declaration of Judicial Candidacy with the Secretary of State. (Illinois Constitution, Article VI, Section 12(d))';

export const fixture: RulesFixture = {
  state: 'IL',
  source: {
    title: 'State of Illinois 2022 Election & Campaign Finance Calendar (Menard County copy)',
    url: 'https://menardcountyil.gov/files/7616/4208/7064/2022ElectionCalendar_637752429002330261.pdf',
    retrievedOn: '2026-12-08',
    sha256: 'a3978eb522fb9b03ec705cfc999320bba293dd83228fe03bbe580ca66bcfac07',
  },
  contests: [],
  cases: declarationCases('il-2022-retention-declaration', '2022-11-08', '2022-05-08', DECLARATION),
};
