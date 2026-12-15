// The Municipality of Anchorage's April 7, 2026 regular election, as the Municipal Clerk's notice of
// vacancies publishes it (PIPE-rules-fixtures): the Assembly seats to be filled and the filing period.
import type { RulesFixture } from '../../../types.ts';
import { ANCHORAGE_ASSEMBLY } from './offices.ts';

const ELECTION =
  'Notice is hereby given that the following offices will be filled at the Regular Municipal Election on APRIL 7, 2026.';
const FILING =
  'The period in which to file a declaration of candidacy will open JANUARY 16, 2026, at 8:00 a.m. and will close JANUARY 30, 2026, at 5:00 p.m.';

export const fixture: RulesFixture = {
  state: 'AK',
  source: {
    title: 'Municipality of Anchorage, Regular Election of April 7, 2026, Notice of Vacancies',
    url: 'https://www.muni.org/Documents/Departments/Muncipal%20Clerk/Media%20Center/2026%20Notice%20of%20Vacancy%20for%204-7-26%20Regular%20Election.pdf',
    retrievedOn: '2026-12-15',
    sha256: '45ab95e5c74ed51c9c73db0dcab25ad90a18addc913476b1b978d92c6e85f973',
  },
  contests: [
    {
      id: 'ak-2026-anchorage-assembly-contests',
      office: ANCHORAGE_ASSEMBLY,
      year: 2026,
      expect: [{ date: '2026-04-07', kind: 'general', party: null }],
      quote: ELECTION,
    },
  ],
  cases: [
    {
      id: 'ak-2026-anchorage-assembly-declaration',
      office: ANCHORAGE_ASSEMBLY,
      contest: { date: '2026-04-07', kind: 'general', party: null },
      expect: [
        { track: 'nonpartisan', opensOn: '2026-01-16', closesOn: '2026-01-30', closesTime: '17:00' },
      ],
      quote: FILING,
    },
  ],
};
