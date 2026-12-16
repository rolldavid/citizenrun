// The judicial offices' 2024 elections, as the Secretary of State's 2024 calendar publishes the
// primary and general election days and the judicial offices on that year's ballot, and the
// general election's write-in certificate deadline (PIPE-rules-fixtures). A judgeship the
// calendar does not list has no contest that year. No-party offices have no independent
// nomination (16.1-12-02).
import type { RulesFixture } from '../../../types.ts';
import { CALENDAR_2024, electedYear } from './calendars.ts';
import { EAST_CENTRAL_2, EAST_CENTRAL_8, SOUTH_CENTRAL_9 } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'ND',
  source: CALENDAR_2024,
  contests: [
    {
      id: 'nd-2024-district-judge-east-central-8-contests',
      office: EAST_CENTRAL_8,
      year: 2024,
      expect: electedYear('2024-06-11', '2024-11-05'),
      quote: "June Election .......................................................................................... Tuesday, June 11, 2024 … General Election .............................................................................. Tuesday, November 5, 2024 … Judges of the District Court ................................................................6 year terms (exceptions noted below) … Judicial District Judgeship Number(s) … East Central 6 and 8 (term ends 12/31/26 for judgeship 6)",
    },
    {
      id: 'nd-2024-district-judge-south-central-9-contests',
      office: SOUTH_CENTRAL_9,
      year: 2024,
      expect: electedYear('2024-06-11', '2024-11-05'),
      quote: "June Election .......................................................................................... Tuesday, June 11, 2024 … General Election .............................................................................. Tuesday, November 5, 2024 … Judges of the District Court ................................................................6 year terms (exceptions noted below) … Judicial District Judgeship Number(s) … South Central 3, 4, and 9 (term ends 12/31/28 for judgeship 9)",
    },
    {
      id: 'nd-2024-district-judge-east-central-2-contests',
      office: EAST_CENTRAL_2,
      year: 2024,
      expect: [],
      quote: "June Election .......................................................................................... Tuesday, June 11, 2024 … General Election .............................................................................. Tuesday, November 5, 2024 … Judges of the District Court ................................................................6 year terms (exceptions noted below) … Judicial District Judgeship Number(s) … East Central 6 and 8 (term ends 12/31/26 for judgeship 6)",
    },
  ],
  cases: [
    {
      id: 'nd-2024-general-district-judge-east-central-8',
      office: EAST_CENTRAL_8,
      contest: { date: '2024-11-05', kind: 'general', party: null },
      expect: [{ track: 'write_in', closesOn: '2024-10-15', closesTime: '16:00' }],
      quote: "Last day to file Congressional, Statewide, or Judicial District … Certificate of Write-In Candidacy ........................... 4:00 p.m., Tuesday, October 15, 2024",
    },
  ],
};
