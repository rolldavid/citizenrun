// Statute cases (D-967, D-969): the nomination certificate of a candidate with no party
// organization in a cycle after the last published calendar, worked by hand from W. Va. Code
// §§ 3-5-24(a) and 3-5-11(b)(2). The published years the holiday list reaches are 2024 and 2026 (the
// 2020 and 2022 guides print dates the 2026 calendar's practice does not follow, D-962, and the 2018
// guide lies before the list), so the 2030 general makes up the third year. No calendar publishes it
// yet (the 2028 and 2030 elections calendars are awaited), so it is not a published fixture
// (D-380): the case is marked `statute_case: true` and kept apart from WV_COUNTIES_FIXTURES.
import type { StatuteCase } from '../../../testing/check-fixtures.ts';
import type { RulesFixture } from '../../../types.ts';
import { COMMISSION } from './offices.ts';

const CERTIFICATE =
  'All certificates nominating candidates for office under section twenty-three of this article shall be filed not later than August 1 preceding the November general election';

// The general of 2030 is Tuesday, November 5 (the Tuesday next after the first Monday). August 1,
// 2030 is a Thursday, so § 2-2-1(e) leaves it; 84 days before the general is Tuesday, August 13.
const CASES: readonly StatuteCase[] = [
  {
    id: 'wv-2030-statute-general-county-commission',
    office: COMMISSION,
    contest: { date: '2030-11-05', kind: 'general', party: null },
    expect: [{ track: 'independent', closesOn: '2030-08-01', withdrawalDeadline: '2030-08-13' }],
    quote: CERTIFICATE,
    statute_case: true,
  },
];

const certificates: RulesFixture = {
  state: 'WV',
  source: {
    title: 'West Virginia Code § 3-5-24, the Legislature’s code page (statute cases worked by hand)',
    url: 'https://code.wvlegislature.gov/3-5-24/',
    retrievedOn: '2026-12-07',
    sha256: '8f0024c71cb3d69fea87b4fa876d4f4bfc069b652fd7917db8d2d3e4063fd32f',
  },
  contests: [],
  cases: CASES,
};

export const WV_COUNTIES_STATUTE_CASES: readonly RulesFixture[] = [certificates];
