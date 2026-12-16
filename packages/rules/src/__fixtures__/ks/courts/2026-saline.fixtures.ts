// Saline County's 2026 election information: the general election of Tuesday, November 3, at which
// "1 Kansas Supreme Court Justice", "6 Kansas Court of Appeals Judges" and the "28th Judicial
// District Judge (Retained)" stand.
import type { RulesFixture } from '../../../types.ts';
import { SALINE_2026, retainedYear } from './calendars.ts';
import { COURT_OF_APPEALS, SALINE_JUDGE, SUPREME_COURT } from './offices.ts';

const GENERAL = 'GENERAL ELECTION – Tuesday, November 3';

export const fixture: RulesFixture = {
  state: 'KS',
  source: SALINE_2026,
  contests: [SUPREME_COURT, COURT_OF_APPEALS, SALINE_JUDGE].map((office) => ({
    id: `ks-2026-${office.templateKey}-retention`,
    office,
    year: 2026,
    expect: retainedYear('2026-11-03'),
    quote: GENERAL,
  })),
  cases: [],
};
