// The 2026 judicial elections and magistrate retention filing, as the Secretary of State's 2026
// Election Calendar (revised 08/06/2026) gives their dates (PIPE-rules-fixtures).
import type { RulesFixture } from '../../../types.ts';
import {
  CALENDAR_2026_URL,
  DISTRICT_JUDGE_4,
  SUPREME_COURT_JUSTICE,
  magistrateAda,
} from './offices.ts';

const ELECTIONS =
  'MAY 19 Election Day: Polling places — and the county clerk’s office — to be open 8 a.m.–8 p.m. … NOV. 3 Election Day: Polling places — and the county clerk’s office — to be open 8 a.m.–8 p.m.';
const FILING =
  'FEB. 23 – 27 Candidate Filing Period for Federal, State, Legislative, and Judicial Offices: Candidates may file declarations of candidacy with the Secretary of State beginning at 8 a.m. on Monday and must be filed by no later than 5:00 p.m. on the last day of the filing period. [§34-704, Idaho Code]';
const MAGISTRATES =
  'AUG. 17 – 28 Magistrate Judges and Nonpartisan Candidate Filing Window: Candidates may file nomination petitions with the clerk of the political subdivison beginning at 8 a.m on Monday and must be filed by 5:00pm on the last day of the filing period. [§34-1404, Idaho Code]';
const MAGISTRATE = magistrateAda(2026, CALENDAR_2026_URL, MAGISTRATES);

export const fixture: RulesFixture = {
  state: 'ID',
  source: {
    title: 'Idaho Secretary of State, 2026 Election Calendar (revised 08/06/2026)',
    url: CALENDAR_2026_URL,
    retrievedOn: '2026-12-07',
    sha256: 'b99375459dc098005553bae8200d7b72d43d0213fab153ba17360c755f556cc8',
  },
  contests: [
    {
      id: 'id-2026-supreme-court',
      office: SUPREME_COURT_JUSTICE,
      year: 2026,
      expect: [
        { date: '2026-05-19', kind: 'primary', party: null },
        { date: '2026-11-03', kind: 'general', party: null },
      ],
      quote: ELECTIONS,
    },
    {
      id: 'id-2026-district-judge',
      office: DISTRICT_JUDGE_4,
      year: 2026,
      expect: [
        { date: '2026-05-19', kind: 'primary', party: null },
        { date: '2026-11-03', kind: 'general', party: null },
      ],
      quote: ELECTIONS,
    },
    {
      id: 'id-2026-magistrate-retention',
      office: MAGISTRATE,
      year: 2026,
      expect: [{ date: '2026-11-03', kind: 'retention', party: null }],
      quote: `${MAGISTRATES} … NOV. 3 Election Day`,
    },
  ],
  cases: [
    {
      id: 'id-2026-supreme-court-filing',
      office: SUPREME_COURT_JUSTICE,
      contest: { date: '2026-05-19', kind: 'primary', party: null },
      expect: [
        { track: 'nonpartisan', opensOn: '2026-02-23', closesOn: '2026-02-27', closesTime: '17:00' },
      ],
      quote: FILING,
    },
    {
      id: 'id-2026-district-judge-filing',
      office: DISTRICT_JUDGE_4,
      contest: { date: '2026-05-19', kind: 'primary', party: null },
      expect: [
        { track: 'nonpartisan', opensOn: '2026-02-23', closesOn: '2026-02-27', closesTime: '17:00' },
      ],
      quote: FILING,
    },
    {
      id: 'id-2026-magistrate-filing',
      office: MAGISTRATE,
      contest: { date: '2026-11-03', kind: 'retention', party: null },
      expect: [
        { track: 'incumbent', opensOn: '2026-08-17', closesOn: '2026-08-28', closesTime: '17:00' },
      ],
      quote: MAGISTRATES,
    },
  ],
};
