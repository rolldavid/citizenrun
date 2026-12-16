// Statute cases (D-967, D-969) for an elected superintendent's 2032 and 2036 elections, worked by
// hand from ss. 100.031, 100.061, 99.061(2), 99.061(4)(a) and 99.095(3); no calendar for those years
// is published, and the 2028 window is not written. 2032: the general election is Tuesday
// 2 November (1 November is the first Monday); the primary, eleven weeks before, is Tuesday
// 17 August; the 71st day before it is Monday 7 June and the 67th Friday 11 June; the petition
// deadline, 28 days before qualifying opens, is Monday 10 May. 2036: the general election is
// Tuesday 4 November (3 November is the first Monday); the primary is Tuesday 19 August; qualifying
// runs from Monday 9 June to Friday 13 June; the petition deadline is Monday 12 May.
import type { StatuteCase } from '../../../testing/check-fixtures.ts';
import type { RulesFixture } from '../../../types.ts';
import { SECTION_99_061 } from './calendars.ts';
import { LIBERTY_SUPERINTENDENT } from './offices.ts';

const COUNTY =
  'at any time after noon of the 1st day for qualifying, which shall be the 71st day prior to the primary election, but not later than noon of the 67th day prior to the date of the primary election.';

function statuteCases(
  year: string,
  primary: string,
  general: string,
  opensOn: string,
  closesOn: string,
  petitionDue: string,
): readonly StatuteCase[] {
  const period = { opensOn, closesOn, closesTime: '12:00' } as const;
  return [
    {
      id: `fl-${year}-liberty-superintendent-party-primary-statute`,
      office: LIBERTY_SUPERINTENDENT,
      contest: { date: primary, kind: 'primary', party: 'republican' },
      expect: [{ track: 'party_primary', ...period, petitionDue }],
      quote: COUNTY,
      statute_case: true,
    },
    {
      id: `fl-${year}-liberty-superintendent-general-statute`,
      office: LIBERTY_SUPERINTENDENT,
      contest: { date: general, kind: 'general', party: null },
      expect: [
        { track: 'independent', ...period, petitionDue },
        { track: 'write_in', ...period, petitionDue: null },
      ],
      quote: COUNTY,
      statute_case: true,
    },
  ];
}

export const fixture: RulesFixture = {
  state: 'FL',
  source: SECTION_99_061,
  contests: [],
  cases: [
    ...statuteCases('2032', '2032-08-17', '2032-11-02', '2032-06-07', '2032-06-11', '2032-05-10'),
    ...statuteCases('2036', '2036-08-19', '2036-11-04', '2036-06-09', '2036-06-13', '2036-05-12'),
  ],
};
