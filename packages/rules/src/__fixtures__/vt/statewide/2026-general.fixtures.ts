// The 2026 general election's filing dates of the statewide family's offices, as the Secretary of
// State's 2026 Elections Calendar states them (PIPE-rules-fixtures).
import type { RulesFixture } from '../../../types.ts';
import { CALENDAR_2026 } from './2026-primary.fixtures.ts';
import { PARTISAN_OFFICES } from './offices.ts';

const OPENS =
  'April 27 (Monday) … Independent candidates for November General Election – First day petitions and consent forms can be filed for the November General Election.';
const CLOSES =
  'August 6 (Thursday before election, 5 p.m.) Independent candidates for statewide office and General Assembly - Last day to turn in petition and consent forms to appear on the ballot in the November general election. Forms are due at the Secretary of State’s office before 5:00 p.m. on the Thursday before the primary election.';
const WITHDRAW =
  'August 21 (Friday, 10 days after the election) Candidates – Last day for validly nominated candidates to withdraw their names from the ballot by filing a written notice with the town clerk in the case of a justice of the peace, or with the Secretary of State in the case of all other offices by 5:00 p.m. (10 days following the primary).';
const WRITE_IN =
  'October 29 (Thursday) Write-In Candidates – Last day for write-in candidates for the General Assembly, state office, or any federal office in the general election to file a form affirming they want to have their votes listed in the election results next to their name.';
const GENERAL = 'November 3 (Tuesday) GENERAL ELECTION DAY';

export const fixture: RulesFixture = {
  state: 'VT',
  source: CALENDAR_2026,
  contests: [],
  cases: PARTISAN_OFFICES.map((office) => ({
    id: `vt-statewide-2026-general-${office.templateKey}`,
    office,
    contest: { date: '2026-11-03', kind: 'general', party: null },
    expect: [
      {
        track: 'independent',
        opensOn: '2026-04-27',
        closesOn: '2026-08-06',
        closesTime: '17:00',
        petitionDue: '2026-08-06',
        withdrawalDeadline: '2026-08-21',
      },
      { track: 'write_in', closesOn: '2026-10-29', closesTime: '17:00' },
    ],
    quote: `${OPENS} … ${CLOSES} … ${WITHDRAW} … ${WRITE_IN} … ${GENERAL}`,
  })),
};
