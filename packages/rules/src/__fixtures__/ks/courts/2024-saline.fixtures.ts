// Saline County's 2024 election information: independent nominations by noon, Monday, August 5,
// and the general election of Tuesday, November 5, at which "Kansas Supreme Court Justices",
// "Kansas Court of Appeals Judges" and the "28th Judicial District Judge (Retained)" stand.
import type { RulesFixture } from '../../../types.ts';
import { SALINE_2024, retainedYear } from './calendars.ts';
import { COURT_OF_APPEALS, PARTISAN_FILERS, SALINE_JUDGE, SUPREME_COURT } from './offices.ts';

const GENERAL = 'GENERAL ELECTION – Tuesday, November 5';
const INDEPENDENT = 'Independent Nominations: Noon, Monday August 5';

export const fixture: RulesFixture = {
  state: 'KS',
  source: SALINE_2024,
  contests: [SUPREME_COURT, COURT_OF_APPEALS, SALINE_JUDGE].map((office) => ({
    id: `ks-2024-${office.templateKey}-retention`,
    office,
    year: 2024,
    expect: retainedYear('2024-11-05'),
    quote: GENERAL,
  })),
  cases: PARTISAN_FILERS.map((office) => ({
    id: `ks-2024-${office.templateKey}-general`,
    office,
    contest: { date: '2024-11-05', kind: 'general', party: null },
    expect: [
      { track: 'independent', closesOn: '2024-08-05', closesTime: '12:00', petitionDue: '2024-08-05' },
    ],
    quote: INDEPENDENT,
  })),
};
