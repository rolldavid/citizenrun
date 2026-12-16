// The 2024 handbook: the March 5, 2024 nonpartisan general election, held with the preferential
// primary, and the nonpartisan general runoff with the November 5 general election; the fee period
// from 3:00 p.m. November 6 to 3:00 p.m. November 14, 2023; petitions circulated from July 23, 2023
// and filed by noon September 21, 2023. The Chief Justice (Position 1) and every state district
// court position were on the 2024 ballot.
import type { RulesFixture } from '../../../types.ts';
import { HANDBOOK_2024, judicialYear } from './handbooks.ts';
import { CHIEF_JUSTICE, DISTRICT_JUDGE_19 } from './offices.ts';

const DATES =
  '2024 Election Dates March 5, 2024 Preferential Primary Election and Nonpartisan General Election April 2, 2024 General Primary (Runoff) Election March 5, 2024 or November 5, 2024 Annual School Election and Municipal Elections April 2, 2024 or December 3, 2024 School Runoff Election and Municipal Runoff Elections November 5, 2024 General Election and Nonpartisan General Runoff Election December 3, 2024 General Runoff Election';
const FILING =
  'The filing period for nonpartisan judicial and prosecutorial candidates seeking election at the March 5, 2024 Nonpartisan General Election and running by means of paying a filing fee begins at 3:00 p.m. on November 6, 2023 and ends at 3:00 p.m. on November 14, 2023. … A nonpartisan judicial or prosecutorial candidate seeking election at the March 5, 2024 Nonpartisan General Election and running by means of filing a petition may circulate a petition no earlier than July 23, 2023. … A nonpartisan judicial candidate seeking election at the March 5, 2024 Nonpartisan General Election and running by means of filing a petition must file between noon on September 14, 2023 and noon on September 21, 2023.';

function nonpartisanCase(
  id: string,
  office: RulesFixture['cases'][number]['office'],
): RulesFixture['cases'][number] {
  return {
    id,
    office,
    contest: { date: '2024-03-05', kind: 'primary', party: null },
    expect: [
      {
        track: 'nonpartisan',
        opensOn: '2023-11-06',
        closesOn: '2023-11-14',
        closesTime: '15:00',
        petitionOpens: '2023-07-23',
        petitionDue: '2023-09-21',
      },
    ],
    quote: FILING,
  };
}

export const fixture: RulesFixture = {
  state: 'AR',
  source: HANDBOOK_2024,
  contests: [
    {
      id: 'ar-2024-chief-justice-contests',
      office: CHIEF_JUSTICE,
      year: 2024,
      expect: judicialYear('2024-03-05', '2024-11-05'),
      quote: DATES,
    },
    {
      id: 'ar-2024-district-judge-19-contests',
      office: DISTRICT_JUDGE_19,
      year: 2024,
      expect: judicialYear('2024-03-05', '2024-11-05'),
      quote: DATES,
    },
  ],
  cases: [
    nonpartisanCase('ar-2024-nonpartisan-chief-justice', CHIEF_JUSTICE),
    nonpartisanCase('ar-2024-nonpartisan-district-judge-19', DISTRICT_JUDGE_19),
  ],
};
