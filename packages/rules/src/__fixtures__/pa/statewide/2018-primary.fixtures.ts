// The 2018 general primary of the statewide family's offices, as the Department of State's 2018
// Election Calendar states it (PIPE-rules-fixtures). The calendar's dates for Representative in
// Congress were later changed by court order, so no case of that office is taken from it.
import type { RulesFixture } from '../../../types.ts';
import { GOVERNOR, LIEUTENANT_GOVERNOR, STATE_HOUSE, STATE_SENATE, US_SENATE } from './offices.ts';
import type { FixtureOffice } from './offices.ts';

const DAYS = 'MAY 15, 2018 . . . . . . . GENERAL PRIMARY NOVEMBER 6, 2018 GENERAL ELECTION';
const OPENS =
  'First day to circulate and file nomination petitions . . . . . . . . .February 13';
const CLOSES =
  'Last day to circulate and file nomination petitions . . . . . . . . . . . . March 6';
const WITHDRAW =
  'MARCH 21 Last day for candidates who have filed nomination petitions for the primary election to withdraw, by 5:00 P .M .';

function contests(id: string, office: FixtureOffice): RulesFixture['contests'][number] {
  return {
    id: `pa-statewide-2018-${id}-contests`,
    office,
    year: 2018,
    expect: [
      { date: '2018-05-15', kind: 'primary', party: 'democratic' },
      { date: '2018-05-15', kind: 'primary', party: 'republican' },
      { date: '2018-11-06', kind: 'general', party: null },
    ],
    quote: DAYS,
  };
}

function primaryCase(id: string, office: FixtureOffice, party: string): RulesFixture['cases'][number] {
  return {
    id: `pa-statewide-2018-primary-${id}`,
    office,
    contest: { date: '2018-05-15', kind: 'primary', party },
    expect: [
      {
        track: 'party_primary',
        opensOn: '2018-02-13',
        petitionOpens: '2018-02-13',
        closesOn: '2018-03-06',
        petitionDue: '2018-03-06',
        withdrawalDeadline: '2018-03-21',
      },
    ],
    quote: `${OPENS} … ${CLOSES} … ${WITHDRAW}`,
  };
}

export const fixture: RulesFixture = {
  state: 'PA',
  source: {
    title: 'Pennsylvania Department of State, 2018 Election Calendar',
    url: 'https://www.pa.gov/content/dam/copapwp-pagov/en/dos/programs/voting-and-elections/running-for-office/election-calendars-archive/2018%20Election%20Calendar.pdf',
    retrievedOn: '2026-12-07',
    sha256: '5e2af94f0e297c9682a5e94c564621fa7733898bdd6db040fbc827aaee2d565b',
  },
  contests: [contests('governor', GOVERNOR), contests('state-house', STATE_HOUSE)],
  cases: [
    primaryCase('governor', GOVERNOR, 'democratic'),
    primaryCase('lieutenant-governor', LIEUTENANT_GOVERNOR, 'republican'),
    primaryCase('us-senate', US_SENATE, 'democratic'),
    primaryCase('state-senate', STATE_SENATE, 'republican'),
    primaryCase('state-house', STATE_HOUSE, 'democratic'),
  ],
};
