// The county offices' June 28, 2022 primary, as the Larimer County Clerk and Recorder's 2022
// candidate qualifications publish the major-party petition dates (PIPE-rules-fixtures). The
// guide's write-in date for the primary (Sunday April 24, 2022) is not the 67th day 1-4-1102(1)
// counts, so it is not a fixture.
import type { RulesFixture } from '../../../types.ts';
import { LARIMER_GUIDE_2022 } from './calendars.ts';
import { GILPIN_OFFICES } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'CO',
  source: LARIMER_GUIDE_2022,
  contests: [],
  cases: GILPIN_OFFICES.map((office) => ({
    id: `co-2022-primary-${office.templateKey}`,
    office,
    contest: { date: '2022-06-28', kind: 'primary', party: 'republican' } as const,
    expect: [
      {
        track: 'party_primary',
        opensOn: '2022-01-18',
        closesOn: '2022-03-15',
        petitionOpens: '2022-01-18',
        petitionDue: '2022-03-15',
      } as const,
    ],
    quote:
      'Party petitions must not be circulated, nor any signatures be obtained prior to the third Tuesday in January (January 18, 2022). [C.R.S. 1-4-801(5)(a)] Petitions must be filed no later than the third Tuesday in March (March 15, 2022).',
  })),
};
