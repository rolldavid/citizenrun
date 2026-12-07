// The 2024 general election's unaffiliated petition and write-in dates, from the Secretary of
// State's 2024 election calendar as the Fremont County Clerk and Recorder posts it (C.R.S. 1-4-802,
// 1-4-1102(1)).
import type { RulesFixture } from '../../../types.ts';
import { REPRESENTATIVE, SENATOR_GROUP_B } from './offices.ts';

const GENERAL = { date: '2024-11-05', kind: 'general', party: null } as const;
const UNAFFILIATED_OPENS =
  'First day an unaffiliated candidate may circulate or obtain signatures on a petition for nomination for the 2024 General Election. (No more than 173 days before the general election)';
const UNAFFILIATED_DUE =
  'Last day to file an unaffiliated candidate nomination petition. (117 days before the 2024 General Election)';
const WRITE_IN =
  'Last day for a write-in candidate to file an Affidavit of Intent for the 2024 General Election. (By the close of business on the 110th day before the General Election)';

const OFFICES = [
  ['house', REPRESENTATIVE],
  ['senate', SENATOR_GROUP_B],
] as const;

export const fixture: RulesFixture = {
  state: 'CO',
  source: {
    title: 'Secretary of State 2024 Election Calendar (Fremont County Clerk and Recorder copy)',
    url: 'https://fremontcountyco.gov/files/clerk-and-recorder/2024electioncalendar.pdf',
    retrievedOn: '2026-12-07',
    sha256: '2495ffcd1b4887d6cbde52bc811e106af91b65c91d633a092441e569b70f121c',
  },
  contests: [],
  cases: OFFICES.flatMap(([name, office]) => [
    {
      id: `co-2024-general-${name}-unaffiliated-opens`,
      office,
      contest: GENERAL,
      expect: [{ track: 'independent', opensOn: null, petitionOpens: '2024-05-16' }],
      quote: UNAFFILIATED_OPENS,
    } as const,
    {
      id: `co-2024-general-${name}-unaffiliated-due`,
      office,
      contest: GENERAL,
      expect: [
        { track: 'independent', closesOn: '2024-07-11', petitionDue: '2024-07-11' },
      ],
      quote: UNAFFILIATED_DUE,
    } as const,
    {
      id: `co-2024-general-${name}-write-in`,
      office,
      contest: GENERAL,
      expect: [{ track: 'write_in', closesOn: '2024-07-18' }],
      quote: WRITE_IN,
    } as const,
  ]),
};
