// A statute case (D-967, D-969) for the certificate of announcement of a justice elected on 11 May
// 2032, worked by hand from W. Va. Code § 3-5-7(c) and § 3-5-11(b)(1). Judges are elected in 2024,
// 2026 and 2028 at the nearest, so the published 2024 and 2026 calendars are the only two in reach
// whose years the federal holiday list serves. 1 January 2032 is a Thursday: the second Monday is
// 12 January and the last Saturday 31 January; the third Tuesday after it is 17 February.
import type { StatuteCase } from '../../../testing/check-fixtures.ts';
import type { RulesFixture } from '../../../types.ts';
import { SUPREME_JUSTICE } from './offices.ts';

const cases: readonly StatuteCase[] = [
  {
    id: 'wv-2032-supreme-certificate-statute',
    office: SUPREME_JUSTICE,
    contest: { date: '2032-05-11', kind: 'general', party: null },
    expect: [
      {
        track: 'nonpartisan',
        opensOn: '2032-01-12',
        closesOn: '2032-01-31',
        closesTime: '23:59',
        withdrawalDeadline: '2032-02-17',
      },
    ],
    quote:
      'The certificate of announcement shall be filed with the proper officer not earlier than the second Monday in January before the primary election day and not later than the last Saturday in January before the primary election day and must be received before midnight, eastern standard time, of that day or, if mailed, shall be postmarked by the United States Postal Service before that hour.',
    statute_case: true,
  },
];

export const fixture: RulesFixture = {
  state: 'WV',
  source: {
    title: 'West Virginia Code § 3-5-7, on the Legislature’s code site',
    url: 'https://code.wvlegislature.gov/3-5-7/',
    retrievedOn: '2026-12-07',
    sha256: 'c889e095607b1d10d7af9245b2ef85a340414c7bf56ee91ad06cb3b60283736e',
  },
  contests: [],
  cases,
};
