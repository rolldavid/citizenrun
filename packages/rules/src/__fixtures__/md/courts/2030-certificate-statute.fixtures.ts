// A statute case (D-967, D-969) for an orphans' court judge's certificate of candidacy for the
// gubernatorial primary of 25 June 2030, worked by hand from Election Law §§ 5-303(a)(1), 5-502(a)
// and 1-301(b). Orphans' court judges are elected only in gubernatorial years (Md. Const. art. XVII,
// § 2), so the 2022 and 2026 calendars are the only two in reach whose years the federal holiday list
// serves (2018's runs in the state test). 1 February 2030 is a Friday, so the last Tuesday in
// February is the 26th; ten days after it is Friday 8 March, a business day. 1 June 2030 is a
// Saturday, so the fourth Tuesday in June is the 25th.
import type { StatuteCase } from '../../../testing/check-fixtures.ts';
import type { RulesFixture } from '../../../types.ts';
import { ORPHANS_COURT_JUDGE } from './offices.ts';

const cases: readonly StatuteCase[] = [
  {
    id: 'md-2030-orphans-court-certificate-statute',
    office: ORPHANS_COURT_JUDGE,
    contest: { date: '2030-06-25', kind: 'primary', party: 'democratic' },
    expect: [
      {
        track: 'party_primary',
        closesOn: '2030-02-26',
        closesTime: '21:00',
        withdrawalDeadline: '2030-03-08',
      },
    ],
    quote:
      '(1) in the year in which the Governor is elected, a certificate of candidacy shall be filed not later than 9 p.m. on the last Tuesday in February in the year in which the primary election will be held; and',
    statute_case: true,
  },
];

export const fixture: RulesFixture = {
  state: 'MD',
  source: {
    title: 'Maryland Code, Election Law § 5-303, on the General Assembly’s statute text site',
    url: 'https://mgaleg.maryland.gov/mgawebsite/Laws/StatuteText?article=gel&section=5-303&enactments=false',
    retrievedOn: '2026-12-07',
    sha256: '48ec72fbe2ce9538441cefbdbdcd88bf6dcc061b7c57cb81d24330a212f88da4',
  },
  contests: [],
  cases,
};
