// The 2024 June primary of the statewide family's offices, as the Erie County Board of Elections'
// 2024 State and Local Political Calendar states it (PIPE-rules-fixtures). No statewide executive
// office is elected in 2024. Member of Congress is not a case here: L. 2024, ch. 93 opened its
// designating petitions on February 29, which this calendar's general first day does not state;
// the State Board's 2024 calendar does, and its fixture carries the case.
import type { RulesFixture } from '../../../types.ts';
import {
  STATE_HOUSE,
  STATE_SENATE,
  US_SENATE,
  contestsOf,
  primaryCase,
} from './offices.ts';
import type { FixtureOffice } from './offices.ts';

const DAYS = 'Primary Election- June 25 General Election- November 5';
const DESIGNATING =
  'Feb 27 First day for signing designating petitions. §6-134(4) Apr 1-4 Dates for filing designating petitions. §6-158(1) … Apr 8 Last day to accept or decline a designation. §6-158(2)';
const OTB =
  'Mar 19 First day for signing OTB petitions. §6-164 Apr 11 Last day to file OTB petitions. §6-158(4)';

const PRIMARY = '2024-06-25';
const GENERAL = '2024-11-05';

function primary(id: string, office: FixtureOffice, party: string): RulesFixture['cases'][number] {
  return primaryCase(
    `ny-statewide-2024-primary-${id}`,
    office,
    PRIMARY,
    party,
    {
      track: 'party_primary',
      petitionOpens: '2024-02-27',
      opensOn: '2024-04-01',
      closesOn: '2024-04-04',
      petitionDue: '2024-04-04',
      withdrawalDeadline: '2024-04-08',
    },
    {
      track: 'write_in',
      petitionOpens: '2024-03-19',
      closesOn: '2024-04-11',
      petitionDue: '2024-04-11',
    },
    `${DAYS} … ${DESIGNATING} … ${OTB}`,
  );
}

export const fixture: RulesFixture = {
  state: 'NY',
  source: {
    title: 'Erie County Board of Elections, 2024 State and Local Political Calendar',
    url: 'https://elections.erie.gov/pdfs/2024%20Political%20Calendar.pdf',
    retrievedOn: '2026-12-07',
    sha256: 'df82bd812664d2e4e2c97e917b871c2fa2dab61def6fea079265fb20c2ed7f31',
  },
  contests: [
    contestsOf('ny-statewide-2024-us-senate-contests', US_SENATE, PRIMARY, GENERAL, DAYS),
    contestsOf('ny-statewide-2024-state-senate-contests', STATE_SENATE, PRIMARY, GENERAL, DAYS),
  ],
  cases: [
    primary('us-senate', US_SENATE, 'democratic'),
    primary('state-senate', STATE_SENATE, 'republican'),
    primary('state-house', STATE_HOUSE, 'working_families'),
  ],
};
