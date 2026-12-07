// The 2024 primary's petition and write-in dates, from the Secretary of State's 2024 election
// calendar as the Fremont County Clerk and Recorder posts it (C.R.S. 1-4-801(5)(a), 1-4-1102(1)).
import type { RulesFixture } from '../../../types.ts';
import { REPRESENTATIVE, SENATOR_GROUP_B } from './offices.ts';

const PRIMARY = { date: '2024-06-25', kind: 'primary' } as const;
const PETITION_OPENS =
  'First day to circulate major party candidate petitions. (Not before third Tuesday in January)';
const PETITION_DUE =
  'Last day to file major party candidate petitions. (No later than third Tuesday in March)';
const WRITE_IN =
  'Last day a write-in candidate may file an Affidavit of Intent for the June 25th Primary Election. (By the close of business on the 67th day before the Primary Election)';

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
      id: `co-2024-primary-${name}-petition-opens`,
      office,
      contest: { ...PRIMARY, party: 'democratic' },
      expect: [{ track: 'party_primary', opensOn: null, petitionOpens: '2024-01-16' }],
      quote: PETITION_OPENS,
    } as const,
    {
      id: `co-2024-primary-${name}-petition-due`,
      office,
      contest: { ...PRIMARY, party: 'democratic' },
      expect: [
        { track: 'party_primary', closesOn: '2024-03-19', petitionDue: '2024-03-19' },
      ],
      quote: PETITION_DUE,
    } as const,
    {
      id: `co-2024-primary-${name}-write-in`,
      office,
      contest: { ...PRIMARY, party: 'republican' },
      expect: [{ track: 'write_in', closesOn: '2024-04-19' }],
      quote: WRITE_IN,
    } as const,
  ]),
};
