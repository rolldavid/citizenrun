// The 2026 general election from the Secretary of State's 2026 election calendar (a saved
// copy of the published file, D-989, D-990): the unaffiliated petition's first and last days
// (C.R.S. 1-4-802(1)(d)(I), (1)(f)(I)) and the write-in affidavit's last day (1-4-1102(1)).
import type { RulesFixture } from '../../../types.ts';
import {
  ATTORNEY_GENERAL,
  GOVERNOR,
  LIEUTENANT_GOVERNOR,
  REPRESENTATIVE,
  SECRETARY_OF_STATE,
  SENATOR_GROUP_A,
  STATE_TREASURER,
} from './offices.ts';

const GENERAL = { date: '2026-11-03', kind: 'general', party: null } as const;
const UNAFFILIATED_OPENS =
  'First day an unaffiliated candidate may circulate or obtain signatures on a petition for nomination for the General Election. (No earlier than 173 days before the General Election)';
const UNAFFILIATED_DUE =
  'Deadline for unaffiliated candidates running for partisan postitions to file their petitions. (No later than 5:00 p.m. on the 117th day before the 2026 General Election)';
const WRITE_IN =
  'Last day for a write-in candidate to file an Affidavit of Intent for the 2026 General Election. (By the close of business on the 110th day before the General Election)';

const OFFICES = [
  ['governor', GOVERNOR],
  ['lieutenant-governor', LIEUTENANT_GOVERNOR],
  ['secretary-of-state', SECRETARY_OF_STATE],
  ['attorney-general', ATTORNEY_GENERAL],
  ['treasurer', STATE_TREASURER],
  ['house', REPRESENTATIVE],
  ['senate', SENATOR_GROUP_A],
] as const;

export const fixture: RulesFixture = {
  state: 'CO',
  source: {
    title: 'Secretary of State 2026 Election Calendar',
    url: 'https://www.coloradosos.gov/pubs/elections/calendars/2026ElectionCalendar.pdf',
    retrievedOn: '2026-12-06',
    sha256: '6cb2bd245f1376ebd919218c953d9f4f54a472f9e12ab6bd95924ba8a16042bc',
  },
  contests: [],
  cases: OFFICES.flatMap(([name, office]) => [
    {
      id: `co-2026-general-${name}-unaffiliated-opens`,
      office,
      contest: GENERAL,
      expect: [{ track: 'independent', opensOn: null, petitionOpens: '2026-05-14' }],
      quote: UNAFFILIATED_OPENS,
    } as const,
    {
      id: `co-2026-general-${name}-unaffiliated-due`,
      office,
      contest: GENERAL,
      expect: [
        { track: 'independent', closesOn: '2026-07-09', closesTime: '17:00', petitionDue: '2026-07-09' },
      ],
      quote: UNAFFILIATED_DUE,
    } as const,
    {
      id: `co-2026-general-${name}-write-in`,
      office,
      contest: GENERAL,
      expect: [{ track: 'write_in', closesOn: '2026-07-16' }],
      quote: WRITE_IN,
    } as const,
  ]),
};
