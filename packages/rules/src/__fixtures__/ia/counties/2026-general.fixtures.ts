// The county offices' November 3, 2026 general election, as Cedar County's filing notice publishes
// the filing period of candidates nominated by petition (PIPE-rules-fixtures), the first general
// under 2025 Acts, ch 123's petition days. No date of the year moved.
import type { ContestRef, RulesFixture } from '../../../types.ts';
import { CEDAR_2026_GENERAL } from './calendars.ts';
import { COUNTY_OFFICES } from './offices.ts';

const GENERAL: ContestRef = { date: '2026-11-03', kind: 'general', party: null };

const FILING =
  'The candidate filing period begins March 2, 2026 and ends at 5:00 p.m. on Tuesday, June 2, 2026 for NPPO candidates, candidates nominated by petition, candidate for non-partisan offices, townships trustees and clerks, and Democratic and Republican parties\' nominations to fill ballot vacancies.';

export const fixture: RulesFixture = {
  state: 'IA',
  source: CEDAR_2026_GENERAL,
  contests: [],
  cases: COUNTY_OFFICES.map((office) => ({
    id: `ia-2026-general-${office.templateKey}`,
    office,
    contest: GENERAL,
    expect: [
      {
        track: 'independent',
        opensOn: '2026-03-02',
        closesOn: '2026-06-02',
        closesTime: '17:00',
        petitionDue: '2026-06-02',
      },
    ],
    quote: FILING,
  })),
};
