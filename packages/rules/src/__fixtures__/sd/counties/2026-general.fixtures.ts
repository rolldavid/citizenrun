// The county offices' November 3, 2026 general election, as the Secretary of State's 2026 election
// calendar publishes the independent candidates' petition deadline (PIPE-rules-fixtures), for one
// office of each county office type.
import type { RulesFixture } from '../../../types.ts';
import { CALENDAR_2026 } from './calendars.ts';
import { COUNTY_OFFICES } from './offices.ts';

const QUOTE =
  'January 1, 2026 First day of nominating petition circulation for Primary Election candidates and Independent candidates (SDCL 12-6-4.1, 12-6-8). … April 28 Last day for nominating petitions to be filed or postmarked by registered mail on behalf of an Independent candidate for any non-judicial office (SDCL 12-7-1).';

export const fixture: RulesFixture = {
  state: 'SD',
  source: CALENDAR_2026,
  contests: [],
  cases: COUNTY_OFFICES.map((office) => ({
    id: `sd-2026-general-${office.templateKey}`,
    office,
    contest: { date: '2026-11-03', kind: 'general', party: null },
    expect: [
      {
        track: 'independent',
        petitionOpens: '2026-01-01',
        closesOn: '2026-04-28',
        petitionDue: '2026-04-28',
      },
    ],
    quote: QUOTE,
  })),
};
