// The 2024 judicial elections and magistrate retention filing, as the Secretary of State's 2024
// Idaho Election Calendar gives their dates (PIPE-rules-fixtures; D-955: the calendar is no longer
// online at its own address, so it was read from an archived copy of that address).
import type { RulesFixture } from '../../../types.ts';
import { CALENDAR_2024_URL, SUPREME_COURT_JUSTICE, magistrateAda } from './offices.ts';

const ELECTIONS =
  'May 21 PRIMARY ELECTION DAY. [§§34-102, 34-601, 34-211 and 34-1101, Idaho Code] … Nov. 5 GENERAL ELECTION DAY. [§§34-101, 34-211, 34-601, and 34-1101, Idaho Code]';
const FILING =
  'Mar. 4 – 15 Declaration of Candidacy Filing Period for the Primary Election. [§§34-704, 34-705, 34-708, 34-708A, and 34-1404, Idaho Code]';
const MAGISTRATES =
  'Aug. 7 Last Day for Magistrates to File a Declaration of Candidacy for the General Election. [§1-2220, Idaho Code]';
const MAGISTRATE = magistrateAda(2024, CALENDAR_2024_URL, MAGISTRATES);

export const fixture: RulesFixture = {
  state: 'ID',
  source: {
    title:
      'Idaho Secretary of State, 2024 Idaho Election Calendar (web.archive.org capture 20260304125701)',
    url: CALENDAR_2024_URL,
    retrievedOn: '2026-12-07',
    sha256: '06f98a888a025e63948797e11b9c8c4d408ae39ba5ab4e629cd9c1cf86bf246f',
  },
  contests: [
    {
      id: 'id-2024-supreme-court',
      office: SUPREME_COURT_JUSTICE,
      year: 2024,
      expect: [
        { date: '2024-05-21', kind: 'primary', party: null },
        { date: '2024-11-05', kind: 'general', party: null },
      ],
      quote: ELECTIONS,
    },
    {
      id: 'id-2024-magistrate-retention',
      office: MAGISTRATE,
      year: 2024,
      expect: [{ date: '2024-11-05', kind: 'retention', party: null }],
      quote: `${MAGISTRATES} … Nov. 5 GENERAL ELECTION DAY.`,
    },
  ],
  cases: [
    {
      id: 'id-2024-supreme-court-filing',
      office: SUPREME_COURT_JUSTICE,
      contest: { date: '2024-05-21', kind: 'primary', party: null },
      expect: [{ track: 'nonpartisan', opensOn: '2024-03-04', closesOn: '2024-03-15' }],
      quote: FILING,
    },
    {
      id: 'id-2024-magistrate-filing',
      office: MAGISTRATE,
      contest: { date: '2024-11-05', kind: 'retention', party: null },
      expect: [{ track: 'incumbent', opensOn: null, closesOn: '2024-08-07' }],
      quote: MAGISTRATES,
    },
  ],
};
