// Statute cases (D-967, D-969) for the Superintendent of Public Instruction's 2032 write-in
// certificates, worked by hand from N.D.C.C. 16.1-12-02.2(1); no calendar for 2032 is published.
// The twenty-first day before the primary of Tuesday 8 June 2032 is Tuesday 18 May; the general is
// Tuesday 2 November 2032 (the first Monday is 1 November), and its twenty-first day before is
// Tuesday 12 October.
import type { StatuteCase } from '../../../testing/check-fixtures.ts';
import type { RulesFixture } from '../../../types.ts';
import { CODE_16_1_12 } from './calendars.ts';
import { SUPERINTENDENT } from './offices.ts';

const WRITE_IN =
  '1. An individual who intends to be a write-in candidate for president of the United States or for statewide or judicial district office at any election shall file a certificate of write-in candidacy with the secretary of state by four p.m. on the twenty-first day before the election.';

const cases: readonly StatuteCase[] = [
  {
    id: 'nd-2032-primary-superintendent-write-in-statute',
    office: SUPERINTENDENT,
    contest: { date: '2032-06-08', kind: 'primary', party: null },
    expect: [{ track: 'write_in', closesOn: '2032-05-18', closesTime: '16:00' }],
    quote: WRITE_IN,
    statute_case: true,
  },
  {
    id: 'nd-2032-general-superintendent-write-in-statute',
    office: SUPERINTENDENT,
    contest: { date: '2032-11-02', kind: 'general', party: null },
    expect: [{ track: 'write_in', closesOn: '2032-10-12', closesTime: '16:00' }],
    quote: WRITE_IN,
    statute_case: true,
  },
];

export const fixture: RulesFixture = {
  state: 'ND',
  source: CODE_16_1_12,
  contests: [],
  cases,
};
