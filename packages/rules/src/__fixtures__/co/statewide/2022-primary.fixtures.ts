// The 2022 primary's petition and write-in dates, as the Elbert County Elections Office's 2022
// candidate packet prints them for C.R.S. 1-4-801(5)(a) and 1-4-1102(1).
import type { RulesFixture } from '../../../types.ts';
import { GOVERNOR, REPRESENTATIVE, SECRETARY_OF_STATE, SENATOR_GROUP_B } from './offices.ts';

const PRIMARY = { date: '2022-06-28', kind: 'primary' } as const;
const PETITION =
  'May begin circulating petitions January 18, 2022. (Third Tuesday in January) Petitions and candidate forms must be filed with County Clerk no later than March 15, 2022. (Third Tuesday in March)';
const WRITE_IN = 'June 28 Primary – File by April 22, 2022. (67 days before a primary election)';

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
      id: `co-2022-primary-${name}-petition`,
      office,
      contest: { ...PRIMARY, party: 'republican' },
      expect: [
        {
          track: 'party_primary',
          opensOn: null,
          closesOn: '2022-03-15',
          petitionOpens: '2022-01-18',
          petitionDue: '2022-03-15',
        },
      ],
      quote: PETITION,
    } as const,
    {
      id: `co-2022-primary-${name}-write-in`,
      office,
      contest: { ...PRIMARY, party: 'democratic' },
      expect: [{ track: 'write_in', closesOn: '2022-04-22' }],
      quote: WRITE_IN,
    } as const,
  ]),
};
