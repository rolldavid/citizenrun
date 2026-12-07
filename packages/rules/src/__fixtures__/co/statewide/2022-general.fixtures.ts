// The 2022 general election's unaffiliated petition and write-in dates, as the Elbert County
// Elections Office's 2022 candidate packet prints them for C.R.S. 1-4-802 and 1-4-1102(1).
import type { RulesFixture } from '../../../types.ts';
import { GOVERNOR, REPRESENTATIVE, SECRETARY_OF_STATE, SENATOR_GROUP_B } from './offices.ts';

const GENERAL = { date: '2022-11-08', kind: 'general', party: null } as const;
const UNAFFILIATED =
  'May begin circulating petitions May 19, 2022. (173 days before the general election) Petitions and Candidate Acceptance forms must be filed with County Clerk and Recorder no later than July 14, 2022. (117 days before the general election)';
const WRITE_IN = 'November 8 General – File by July 21, 2022. (110 days before a general election)';

const OFFICES = [
  ['governor', GOVERNOR],
  ['secretary-of-state', SECRETARY_OF_STATE],
  ['house', REPRESENTATIVE],
  ['senate', SENATOR_GROUP_B],
] as const;

export const fixture: RulesFixture = {
  state: 'CO',
  source: {
    title: 'Elbert County Elections Office, 2022 Candidate Packet',
    url: 'https://elbertcounty-co.gov/DocumentCenter/View/1723/2022-Elbert-County-Candidate-Packet-PDF',
    retrievedOn: '2026-12-07',
    sha256: '2439c5d96684cecf61dba2607468fc0239dac4dbc0eaa624a9713c1c8d00d91f',
  },
  contests: [],
  cases: OFFICES.flatMap(([name, office]) => [
    {
      id: `co-2022-general-${name}-unaffiliated`,
      office,
      contest: GENERAL,
      expect: [
        {
          track: 'independent',
          opensOn: null,
          closesOn: '2022-07-14',
          closesTime: null,
          petitionOpens: '2022-05-19',
          petitionDue: '2022-07-14',
        },
      ],
      quote: UNAFFILIATED,
    } as const,
    {
      id: `co-2022-general-${name}-write-in`,
      office,
      contest: GENERAL,
      expect: [{ track: 'write_in', closesOn: '2022-07-21' }],
      quote: WRITE_IN,
    } as const,
  ]),
};
