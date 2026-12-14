// The 2022 handbook: the May 24, 2022 nonpartisan general election, held with the preferential
// primary, and the nonpartisan general runoff with the November 8 general election; the fee period
// from 3:00 p.m. February 22 to 3:00 p.m. March 1, 2022; petitions circulated from November 8, 2021
// and filed by noon January 7, 2022. Positions 2, 6 and 7 of the Supreme Court and sixteen circuit
// divisions, three of them in the Sixth Judicial Circuit, were on the 2022 ballot.
import type { RulesFixture } from '../../../types.ts';
import { HANDBOOK_2022, judicialYear } from './handbooks.ts';
import { CIRCUIT_JUDGE_SIXTH, JUSTICE_POSITION_7 } from './offices.ts';

const DATES =
  '2022 Election Dates May 24, 2022 Preferential Primary Election and Nonpartisan General Election June 21, 2022 General Primary (Runoff) Election August 9, 2022 City Administrator Form of Government Primary Election May 24, 2022 or November 8, 2022 Annual School Election* June 21, 2022 or December 6, 2022 School Runoff Election* November 8, 2022 General Election and Nonpartisan General Runoff Election December 6, 2022 General Runoff Election';
const FILING =
  'The filing period for nonpartisan judicial and prosecutorial candidates seeking election at the May 24, 2022 Nonpartisan General Election and running by means of paying a filing fee begins at 3:00 p.m. on February 22, 2022 and ends at 3:00 p.m. on March 1, 2022. … A nonpartisan judicial or prosecutorial candidate seeking election at the May 24, 2022 Nonpartisan General Election and running by means of filing a petition may circulate a petition no earlier than November 8, 2021. … A nonpartisan judicial candidate seeking election at the May 24, 2022 Nonpartisan General Election and running by means of filing a petition must file between noon on December 31, 2021 and noon on January 7, 2022.';

function nonpartisanCase(
  id: string,
  office: RulesFixture['cases'][number]['office'],
): RulesFixture['cases'][number] {
  return {
    id,
    office,
    contest: { date: '2022-05-24', kind: 'primary', party: null },
    expect: [
      {
        track: 'nonpartisan',
        opensOn: '2022-02-22',
        closesOn: '2022-03-01',
        closesTime: '15:00',
        petitionOpens: '2021-11-08',
        petitionDue: '2022-01-07',
      },
    ],
    quote: FILING,
  };
}

export const fixture: RulesFixture = {
  state: 'AR',
  source: HANDBOOK_2022,
  contests: [
    {
      id: 'ar-2022-supreme-court-position-7-contests',
      office: JUSTICE_POSITION_7,
      year: 2022,
      expect: judicialYear('2022-05-24', '2022-11-08'),
      quote: DATES,
    },
    {
      id: 'ar-2022-circuit-judge-sixth-contests',
      office: CIRCUIT_JUDGE_SIXTH,
      year: 2022,
      expect: judicialYear('2022-05-24', '2022-11-08'),
      quote: DATES,
    },
  ],
  cases: [
    nonpartisanCase('ar-2022-nonpartisan-circuit-judge-sixth', CIRCUIT_JUDGE_SIXTH),
    nonpartisanCase('ar-2022-nonpartisan-supreme-court-position-7', JUSTICE_POSITION_7),
  ],
};
