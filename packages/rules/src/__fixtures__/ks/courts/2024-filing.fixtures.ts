// The Secretary of State's release of 30 May 2024: state offices, district judges and district
// magistrate judges among them, file by noon on Monday, June 3, and a candidate withdraws by the
// same hour. June 1, 2024 was a Saturday, and 25-205(a) moves the deadline to the next day that is
// not a Saturday, Sunday or holiday.
import type { RulesFixture } from '../../../types.ts';
import { RELEASE_2024 } from './calendars.ts';
import { PARTISAN_FILERS } from './offices.ts';

const QUOTE =
  'reminded candidates who are running for national, state, county, township, and precinct offices to file by 12:00 p.m. on Monday, June 3. If a candidate has filed for office and wishes to withdraw, they must do so by submitting a signed and notarized written request by 12:00 p.m. on June 3.';

export const fixture: RulesFixture = {
  state: 'KS',
  source: RELEASE_2024,
  contests: [],
  cases: PARTISAN_FILERS.map((office) => ({
    id: `ks-2024-${office.templateKey}-primary`,
    office,
    contest: { date: '2024-08-06', kind: 'primary', party: 'democratic' },
    expect: [
      {
        track: 'party_primary',
        closesOn: '2024-06-03',
        closesTime: '12:00',
        petitionDue: '2024-06-03',
        withdrawalDeadline: '2024-06-03',
      },
    ],
    quote: QUOTE,
  })),
};
