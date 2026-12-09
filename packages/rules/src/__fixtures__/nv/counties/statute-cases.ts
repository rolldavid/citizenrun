// Statute cases (D-967, D-969): the sheriff, the one nonpartisan county office, is elected only in
// the years of the 1922 cycle (NRS 248.010(2)), so the published calendars in reach hold two of its
// years (2022 and 2026). The 2030 declaration period is worked by hand from NRS 293.177(1)(b) and
// 293.202(1): the first Monday in March 2030 is March 4, the second Friday after it March 15, and
// the seventh day after it that is not a Saturday, a Sunday or a holiday is Tuesday, March 26. The
// second Tuesday in June 2030 is June 11. These dates are not published fixtures (D-380): each case
// is marked `statute_case: true`.
import type { StatuteCase } from '../../../testing/check-fixtures.ts';
import type { RulesFixture } from '../../../types.ts';
import { SHERIFF } from './offices.ts';

const DECLARATION =
  '(b) For all other candidates, the first Monday in March of the year in which the election is to be held and not later than 5 p.m. on the second Friday after the first Monday in March.';

const SHERIFF_2030: StatuteCase = {
  id: 'nv-2030-statute-primary-county-sheriff',
  office: SHERIFF,
  contest: { date: '2030-06-11', kind: 'primary', party: null },
  expect: [
    {
      track: 'nonpartisan',
      opensOn: '2030-03-04',
      closesOn: '2030-03-15',
      withdrawalDeadline: '2030-03-26',
    },
  ],
  quote: DECLARATION,
  statute_case: true,
};

const statute: RulesFixture = {
  state: 'NV',
  source: {
    title: 'Nevada Revised Statutes, chapter 293, NRS 293.177 (statute cases worked by hand)',
    url: 'https://www.leg.state.nv.us/NRS/NRS-293.html',
    retrievedOn: '2026-12-08',
    sha256: '4ce9599105f7005e65fec7d73faddc76d11bb692fda4ceedfd11db5cfea977af',
  },
  contests: [],
  cases: [SHERIFF_2030],
};

export const NV_COUNTIES_STATUTE_CASES: readonly RulesFixture[] = [statute];
