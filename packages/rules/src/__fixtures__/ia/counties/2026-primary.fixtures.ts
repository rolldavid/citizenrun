// The county offices' June 2, 2026 primary, as Cedar County's filing notice publishes the county
// candidates' filing period (PIPE-rules-fixtures). No date of the year moved.
import type { ContestRef, RulesFixture } from '../../../types.ts';
import { CEDAR_2026_PRIMARY } from './calendars.ts';
import { COUNTY_OFFICES } from './offices.ts';

const PRIMARY: ContestRef = { date: '2026-06-02', kind: 'primary', party: 'republican' };

const FILING =
  'Candidates planning to run in the 2026 Primary Election may now pick up required filing paperwork in the Auditor\'s Office or access it online through our Election website. The candidate filing period begins March 2, 2026 and ends at 5:00 p.m. on Friday, March 20, 2026.';

export const fixture: RulesFixture = {
  state: 'IA',
  source: CEDAR_2026_PRIMARY,
  contests: [],
  cases: COUNTY_OFFICES.map((office) => ({
    id: `ia-2026-primary-${office.templateKey}`,
    office,
    contest: PRIMARY,
    expect: [
      {
        track: 'party_primary',
        opensOn: '2026-03-02',
        closesOn: '2026-03-20',
        closesTime: '17:00',
        petitionDue: '2026-03-20',
      },
    ],
    quote: FILING,
  })),
};
