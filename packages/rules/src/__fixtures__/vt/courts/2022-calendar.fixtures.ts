// The judicial offices' 2022 elections as the Secretary of State's 2022 elections calendar publishes
// them: the county judges' primary of 9 August and general election of 8 November, with the first
// and last days of major party primary petitions and of independent candidates' petitions, and the
// justices of the peace's general election. The justices' independent filing days of 2022 follow
// the text 2025, No. 70 replaced and are not a case of the rule declared from 2025 (D-888).
import type { RulesFixture } from '../../../types.ts';
import { CALENDAR_2022, electedYear, generalOnly } from './calendars.ts';
import { COUNTY_JUDGES, JUSTICE_OF_THE_PEACE } from './offices.ts';

const DAYS =
  'August 9 (Tuesday) STATEWIDE PRIMARY ELECTION DAY A primary election shall be held on the second Tuesday in August in each even numbered year for the nomination of candidates of major political parties for all offices to be voted for at the succeeding general election … November 8 (Tuesday) GENERAL ELECTION DAY General election is held on the first Tuesday after the first Monday in November, in even numbered years.';
const JP_DAY =
  'except candidates for president and vice president of the United States, their electors, and justices of the peace. 17 V.S.A. 2351 … November 8 (Tuesday) GENERAL ELECTION DAY General election is held on the first Tuesday after the first Monday in November, in even numbered years.';
const PRIMARY =
  'April 25 (Monday) Major party candidates for August primary- First day to file petitions and consent forms for candidates who wish to be on the ballot for a major party primary. 17 V.S.A. 2356. … May 26 (Thursday) Major party candidates for August primary- Last day primary petitions and consent form for candidates who wish to be on the ballot for a major party primary 17 V.S.A. 2356. Must be filed by 5:00 p.m.';
const INDEPENDENT =
  'Independent candidates for November General Election (including presidential candidates)- First day petitions and consent forms can be filed for the November General Election. 17 V.S.A. 2402(d). … August 4 (Thursday) Independent candidates for statewide office, general assembly, and county offices- Last day to turn in petition and consent forms to appear on the ballot in the November general election (5:00 p.m. the Thursday prior to the primary at the Secretary of State’s Office).';

export const fixture: RulesFixture = {
  state: 'VT',
  source: CALENDAR_2022,
  contests: [
    ...COUNTY_JUDGES.map((office) => ({
      id: `vt-2022-contests-${office.templateKey}`,
      office,
      year: 2022,
      expect: electedYear('2022-08-09', '2022-11-08'),
      quote: DAYS,
    })),
    {
      id: 'vt-2022-contests-justices-of-the-peace',
      office: JUSTICE_OF_THE_PEACE,
      year: 2022,
      expect: generalOnly('2022-11-08'),
      quote: JP_DAY,
    },
  ],
  cases: COUNTY_JUDGES.flatMap((office) => [
    {
      id: `vt-2022-primary-${office.templateKey}`,
      office,
      contest: { date: '2022-08-09', kind: 'primary' as const, party: 'democratic' },
      expect: [
        {
          track: 'party_primary' as const,
          opensOn: '2022-04-25',
          closesOn: '2022-05-26',
          closesTime: '17:00',
          petitionDue: '2022-05-26',
        },
      ],
      quote: PRIMARY,
    },
    {
      id: `vt-2022-general-${office.templateKey}`,
      office,
      contest: { date: '2022-11-08', kind: 'general' as const, party: null },
      expect: [
        {
          track: 'independent' as const,
          opensOn: '2022-04-25',
          closesOn: '2022-08-04',
          closesTime: '17:00',
          petitionDue: '2022-08-04',
        },
      ],
      quote: INDEPENDENT,
    },
  ]),
};
