// Statute cases (D-967, D-969): the 2024 county deadlines, worked by hand from the General Laws. The
// Secretary of the Commonwealth's 2024 calendar for district and county candidates is not in reach
// (its host answers a challenge page, and no copy of the 2024 guide was found on any official
// host), so these dates are not published fixtures (D-380): each case is marked
// `statute_case: true` and they are kept apart from MA_COUNTIES_FIXTURES. The last Tuesday in May
// 2024 was May 28, and the twenty-eighth day before it was Tuesday, April 30.
import type { StatuteCase } from '../../../testing/check-fixtures.ts';
import type { ContestRef, RulesFixture } from '../../../types.ts';
import { NORFOLK_OFFICES } from './offices.ts';

// M.G.L. c. 53, s. 48 (party candidates) and c. 53, s. 10 (every county candidate), as the
// Legislature's pages hold them.
const PARTY =
  'All certificates of nomination and nomination papers of candidates for the office of state representative, state senator, executive council, or county office shall be filed with the state secretary on or before the last Tuesday in May of the year in which a state election is to be held.';
const UNENROLLED =
  'All certificates of nomination and nomination papers of candidates for the office of state representative, state senator, executive council, or county office shall be filed with the state secretary on or before the last Tuesday in May of the year in which a state election is to be held.';

const PRIMARY_2024: ContestRef = { date: '2024-09-03', kind: 'primary', party: 'democratic' };
const GENERAL_2024: ContestRef = { date: '2024-11-05', kind: 'general', party: null };

const PARTY_CASES: readonly StatuteCase[] = NORFOLK_OFFICES.map((office) => ({
  id: `ma-2024-statute-primary-${office.officeTypeId}`,
  office,
  contest: PRIMARY_2024,
  expect: [
    { track: 'party_primary', closesOn: '2024-05-28', closesTime: '17:00', petitionDue: '2024-04-30' },
  ],
  quote: PARTY,
  statute_case: true,
}));

const UNENROLLED_CASES: readonly StatuteCase[] = NORFOLK_OFFICES.map((office) => ({
  id: `ma-2024-statute-general-${office.officeTypeId}`,
  office,
  contest: GENERAL_2024,
  expect: [
    { track: 'independent', closesOn: '2024-05-28', closesTime: '17:00', petitionDue: '2024-04-30' },
  ],
  quote: UNENROLLED,
  statute_case: true,
}));

const party: RulesFixture = {
  state: 'MA',
  source: {
    title: 'General Laws of Massachusetts, chapter 53, section 48 (statute cases worked by hand)',
    url: 'https://malegislature.gov/Laws/GeneralLaws/PartI/TitleVIII/Chapter53/Section48',
    retrievedOn: '2026-12-07',
    sha256: '3c1c545b18ccda4b275734d6d38aa51326ac026ca1d480dfa5d053251476eeed',
  },
  contests: [],
  cases: PARTY_CASES,
};

const unenrolled: RulesFixture = {
  state: 'MA',
  source: {
    title: 'General Laws of Massachusetts, chapter 53, section 10 (statute cases worked by hand)',
    url: 'https://malegislature.gov/Laws/GeneralLaws/PartI/TitleVIII/Chapter53/Section10',
    retrievedOn: '2026-12-07',
    sha256: '90fb18f98c81478992df66a12c84adce6015eba40ea7a27debf4f96247c56f71',
  },
  contests: [],
  cases: UNENROLLED_CASES,
};

export const MA_COUNTIES_STATUTE_CASES: readonly RulesFixture[] = [party, unenrolled];
