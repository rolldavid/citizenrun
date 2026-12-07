// A statute case (D-967, D-969) for the write-in certificate of a justice elected on 11 May 2032,
// worked by hand from W. Va. Code § 3-6-4a(c)(1): the 49th day before Tuesday 11 May 2032 is
// Tuesday 23 March 2032.
import type { StatuteCase } from '../../../testing/check-fixtures.ts';
import type { RulesFixture } from '../../../types.ts';
import { SUPREME_JUSTICE } from './offices.ts';

const cases: readonly StatuteCase[] = [
  {
    id: 'wv-2032-supreme-write-in-statute',
    office: SUPREME_JUSTICE,
    contest: { date: '2032-05-11', kind: 'general', party: null },
    expect: [{ track: 'write_in', closesOn: '2032-03-23', closesTime: null }],
    quote:
      'Except as provided in subdivision (2) of this subsection, the certificate of announcement for any office shall be received no later than the close of business on the forty-ninth day before the election at which the office is to be filled;',
    statute_case: true,
  },
];

export const fixture: RulesFixture = {
  state: 'WV',
  source: {
    title: 'West Virginia Code § 3-6-4a, on the Legislature’s code site',
    url: 'https://code.wvlegislature.gov/3-6-4a/',
    retrievedOn: '2026-12-07',
    sha256: 'a29f29e02c1514c913ff89b6a3191bb8f9c6df5eb034206bc6dc18bbee0d4084',
  },
  contests: [],
  cases,
};
