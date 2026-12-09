// The 2022 judicial elections and magistrate retention filing, as the Secretary of State's 2022
// Idaho Election Calendar gives their dates (PIPE-rules-fixtures; D-955: the calendar is no longer
// online at its own address, so it was read from an archived copy of that address).
import type { RulesFixture } from '../../../types.ts';
import { CALENDAR_2022_URL, DISTRICT_JUDGE_4, SUPREME_COURT_JUSTICE, magistrateAda } from './offices.ts';

const ELECTIONS =
  'May 17 Election Day: Polling places — and the county clerk’s office — to be open 8 a.m.–8 p.m. … Nov. 8 Election Day: Polling places — and the county clerk’s office — to be open 8 a.m.–8 p.m.';
const FILING =
  'Feb. 28 Statewide Candidate Filing Begins: Candidates (including independents) who plan to run for precinct, state, or district office — during the May 17 and Nov. 8 elections — may begin filing declarations of candidacy with the secretary of state. … Mar. 11 Statewide Candidate Filing Deadline: Candidates (for precinct, state, or district office; including independents) must file a declaration of candidacy with the secretary of state by 5 p.m. — for the May 17 and Nov. 8 elections.';
const MAGISTRATES =
  'Aug. 10 Magistrate Candidate Filing Deadline: Magistrates who are up for retention — must file a declaration of candidacy with the county clerk — for the (Nov. 8) General Election.';
const MAGISTRATE = magistrateAda(2022, CALENDAR_2022_URL, MAGISTRATES);

export const fixture: RulesFixture = {
  state: 'ID',
  source: {
    title:
      'Idaho Secretary of State, 2022 Idaho Election Calendar (web.archive.org capture 20251021024502)',
    url: CALENDAR_2022_URL,
    retrievedOn: '2026-12-07',
    sha256: '51519c17fef9655106af0841da011862c82bf639a8c41bc663440c9fa6d4d4d9',
  },
  contests: [
    {
      id: 'id-2022-supreme-court',
      office: SUPREME_COURT_JUSTICE,
      year: 2022,
      expect: [
        { date: '2022-05-17', kind: 'primary', party: null },
        { date: '2022-11-08', kind: 'general', party: null },
      ],
      quote: ELECTIONS,
    },
    {
      id: 'id-2022-district-judge',
      office: DISTRICT_JUDGE_4,
      year: 2022,
      expect: [
        { date: '2022-05-17', kind: 'primary', party: null },
        { date: '2022-11-08', kind: 'general', party: null },
      ],
      quote: ELECTIONS,
    },
    {
      id: 'id-2022-magistrate-retention',
      office: MAGISTRATE,
      year: 2022,
      expect: [{ date: '2022-11-08', kind: 'retention', party: null }],
      quote: MAGISTRATES,
    },
  ],
  cases: [
    {
      id: 'id-2022-supreme-court-filing',
      office: SUPREME_COURT_JUSTICE,
      contest: { date: '2022-05-17', kind: 'primary', party: null },
      expect: [
        { track: 'nonpartisan', opensOn: '2022-02-28', closesOn: '2022-03-11', closesTime: '17:00' },
      ],
      quote: FILING,
    },
    {
      id: 'id-2022-district-judge-filing',
      office: DISTRICT_JUDGE_4,
      contest: { date: '2022-05-17', kind: 'primary', party: null },
      expect: [
        { track: 'nonpartisan', opensOn: '2022-02-28', closesOn: '2022-03-11', closesTime: '17:00' },
      ],
      quote: FILING,
    },
    {
      id: 'id-2022-magistrate-filing',
      office: MAGISTRATE,
      contest: { date: '2022-11-08', kind: 'retention', party: null },
      expect: [{ track: 'incumbent', opensOn: null, closesOn: '2022-08-10' }],
      quote: MAGISTRATES,
    },
  ],
};
