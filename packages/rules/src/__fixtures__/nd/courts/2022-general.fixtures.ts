// The judicial offices' 2022 elections, as the Secretary of State's 2022 calendar publishes the
// primary and general election days and the judicial offices on that year's ballot, and the
// general election's write-in certificate deadline (PIPE-rules-fixtures). A judgeship the
// calendar does not list has no contest that year. No-party offices have no independent
// nomination (16.1-12-02).
import type { RulesFixture } from '../../../types.ts';
import { CALENDAR_2022, electedYear } from './calendars.ts';
import { EAST_CENTRAL_2, EAST_CENTRAL_8, SOUTH_CENTRAL_10, SUPREME } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'ND',
  source: CALENDAR_2022,
  contests: [
    {
      id: 'nd-2022-supreme-court-justice-contests',
      office: SUPREME,
      year: 2022,
      expect: electedYear('2022-06-14', '2022-11-08'),
      quote: "June Election .......................................................................................... Tuesday, June 14, 2022 … General Election .............................................................................. Tuesday, November 8, 2022 … Justice of the Supreme Court (statewide) ................................................................................... 10 year term",
    },
    {
      id: 'nd-2022-district-judge-east-central-2-contests',
      office: EAST_CENTRAL_2,
      year: 2022,
      expect: electedYear('2022-06-14', '2022-11-08'),
      quote: "June Election .......................................................................................... Tuesday, June 14, 2022 … General Election .............................................................................. Tuesday, November 8, 2022 … Judges of the District Court ................................................................6 year terms (exceptions noted below) … Judicial District Judgeship Number(s) … East Central 2, 3, and 4",
    },
    {
      id: 'nd-2022-district-judge-south-central-10-contests',
      office: SOUTH_CENTRAL_10,
      year: 2022,
      expect: electedYear('2022-06-14', '2022-11-08'),
      quote: "June Election .......................................................................................... Tuesday, June 14, 2022 … General Election .............................................................................. Tuesday, November 8, 2022 … Judges of the District Court ................................................................6 year terms (exceptions noted below) … Judicial District Judgeship Number(s) … South Central 2, 5, 6, and 10 (term ends 12/31/26 for judgeships 6 and 10)",
    },
    {
      id: 'nd-2022-district-judge-east-central-8-contests',
      office: EAST_CENTRAL_8,
      year: 2022,
      expect: [],
      quote: "June Election .......................................................................................... Tuesday, June 14, 2022 … General Election .............................................................................. Tuesday, November 8, 2022 … Judges of the District Court ................................................................6 year terms (exceptions noted below) … Judicial District Judgeship Number(s) … East Central 2, 3, and 4",
    },
  ],
  cases: [
    {
      id: 'nd-2022-general-supreme-court-justice',
      office: SUPREME,
      contest: { date: '2022-11-08', kind: 'general', party: null },
      expect: [{ track: 'write_in', closesOn: '2022-10-18', closesTime: '16:00' }],
      quote: "Last day to file Congressional, Statewide, or Judicial District … Certificate of Write-In Candidacy ........................... 4:00 p.m., Tuesday, October 18, 2022",
    },
  ],
};
