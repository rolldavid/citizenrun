// Providence Charter § 202 elects the mayor every fourth year from 1982. The next cycle
// after 2026 has no published calendar yet. In 2030 the last Monday to Wednesday wholly
// within June are June 24–26. November 5 is the general election and September 10,
// eight Tuesdays before it, does not follow Labor Day (R.I. Gen. Laws §§ 17-18-5, 17-15-1).
import type { StatuteCase } from '../../../testing/check-fixtures.ts';
import type { RulesFixture } from '../../../types.ts';
import { PROVIDENCE_MAYOR } from './offices.ts';

const quote =
  'During the last consecutive Monday, Tuesday, and Wednesday in June in the even years';
const period = { opensOn: '2030-06-24', closesOn: '2030-06-26' };
const cases: readonly StatuteCase[] = [
  {
    id: 'ri-municipal-2030-primary-providence-mayor-statute',
    office: PROVIDENCE_MAYOR,
    contest: { date: '2030-09-10', kind: 'primary', party: 'democratic' },
    expect: [{ track: 'party_primary', ...period }],
    quote,
    statute_case: true,
  },
  {
    id: 'ri-municipal-2030-independent-providence-mayor-statute',
    office: PROVIDENCE_MAYOR,
    contest: { date: '2030-11-05', kind: 'general', party: null },
    expect: [{ track: 'independent', ...period }],
    quote,
    statute_case: true,
  },
];

export const fixture: RulesFixture = {
  state: 'RI',
  source: {
    title: 'R.I. Gen. Laws § 17-14-1, Declaration of candidacy',
    url: 'https://webserver.rilegislature.gov/Statutes/TITLE17/17-14/17-14-1.htm',
    retrievedOn: '2026-12-16',
    sha256: '3fbb503c6138fcb309212f18967e48d6b9babc23f01833ada0e26e9bc1ddcc3a',
  },
  contests: [],
  cases,
};
