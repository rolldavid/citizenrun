// The county offices' November 8, 2022 general election, as the Larimer County Clerk and
// Recorder's 2022 candidate qualifications publish the unaffiliated candidates' petition dates
// (PIPE-rules-fixtures). The guide gives no date for the general election's write-in affidavit.
import type { RulesFixture } from '../../../types.ts';
import { LARIMER_GUIDE_2022 } from './calendars.ts';
import { GILPIN_OFFICES } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'CO',
  source: LARIMER_GUIDE_2022,
  contests: [],
  cases: GILPIN_OFFICES.map((office) => ({
    id: `co-2022-general-${office.templateKey}-unaffiliated`,
    office,
    contest: { date: '2022-11-08', kind: 'general', party: null } as const,
    expect: [
      {
        track: 'independent',
        opensOn: '2022-05-19',
        closesOn: '2022-07-14',
        closesTime: '15:00',
        petitionOpens: '2022-05-19',
        petitionDue: '2022-07-14',
      } as const,
    ],
    quote:
      'No petition to nominate an unaffiliated candidate shall be circulated or any signatures obtained thereon earlier than 173 days before the general election. (May 19, 2022) [C.R.S. 1-4-802(1)(d)(I)] Petitions (for unaffiliated candidates) shall be filed no later than 3:00 p.m. on the 117th day before the general election. (July 14, 2022)',
  })),
};
