// The Municipality of Anchorage's April 1, 2025 regular election, as the Municipal Clerk's notice of
// vacancies publishes it (PIPE-rules-fixtures): the Assembly seats to be filled and the filing period.
import type { RulesFixture } from '../../../types.ts';
import { ANCHORAGE_ASSEMBLY } from './offices.ts';

const ELECTION =
  'Notice is hereby given that the following offices will be filled at the Regular Municipal Election on APRIL 1, 2025.';
const FILING =
  'The period in which to file a declaration of candidacy will open JANUARY 10, 2025, at 8:00 a.m. and will close JANUARY 24, 2025, at 5:00 p.m.';

export const fixture: RulesFixture = {
  state: 'AK',
  source: {
    title: 'Municipality of Anchorage, Regular Election of April 1, 2025, Notice of Vacancies',
    url: 'https://www.muni.org/Documents/Departments/Muncipal%20Clerk/Media%20Center/2025%20Notice%20of%20Vacancy%20for%204-1-25%20Regular%20Election_FINAL.pdf',
    retrievedOn: '2026-12-15',
    sha256: 'db6f4974f9cc8e2ec83fb6c7f3286142190d94c57ec1f7e053a99674935f3ee5',
  },
  contests: [
    {
      id: 'ak-2025-anchorage-assembly-contests',
      office: ANCHORAGE_ASSEMBLY,
      year: 2025,
      expect: [{ date: '2025-04-01', kind: 'general', party: null }],
      quote: ELECTION,
    },
  ],
  cases: [
    {
      id: 'ak-2025-anchorage-assembly-declaration',
      office: ANCHORAGE_ASSEMBLY,
      contest: { date: '2025-04-01', kind: 'general', party: null },
      expect: [
        { track: 'nonpartisan', opensOn: '2025-01-10', closesOn: '2025-01-24', closesTime: '17:00' },
      ],
      quote: FILING,
    },
  ],
};
