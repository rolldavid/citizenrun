import type { RulesFixture } from '../../../types.ts';
import { DELEGATE, GOVERNOR, SENATOR, US_REPRESENTATIVE, US_SENATOR } from './offices.ts';

// The Secretary of State's 2020 Running for Office Guide, as the Monongalia County Clerk publishes
// it: the deadlines of a candidate of no party and of a write-in candidate for the general.
const NO_PARTY =
  'Deadline: A candidate with no party organization must file his or her Certificate of Announcement, nominating certificates and filing fee with the appropriate office no later than July 31, 2020.';
const WRITE_IN =
  'The deadline to file a Write-In Candidate’s Certificate of Announcement for offices elected in the General Election: September 15, 2020';

const GENERAL = { date: '2020-11-03', kind: 'general', party: null } as const;

type Case = RulesFixture['cases'][number];

function noParty(name: string, office: Case['office']): Case {
  return {
    id: `wv-2020-${name}-independent`,
    office,
    contest: GENERAL,
    expect: [{ track: 'independent', closesOn: '2020-07-31', closesTime: null }],
    quote: NO_PARTY,
  };
}

function writeIn(name: string, office: Case['office']): Case {
  return {
    id: `wv-2020-${name}-write-in`,
    office,
    contest: GENERAL,
    expect: [{ track: 'write_in', closesOn: '2020-09-15', closesTime: null }],
    quote: WRITE_IN,
  };
}

export const fixture: RulesFixture = {
  state: 'WV',
  source: {
    title: '2020 West Virginia Running for Office Guide',
    url: 'https://monongaliacountyclerk.com/myfiles/forms/2020_Running_for_Office_Guide.pdf',
    retrievedOn: '2026-12-07',
    sha256: '13c10e02644c2f9c46695b15a76763863cf97998b39c8f74ba16e08ef57c2a21',
  },
  contests: [],
  cases: [
    noParty('governor', GOVERNOR),
    noParty('senate', SENATOR),
    noParty('house', DELEGATE),
    noParty('us-house', US_REPRESENTATIVE),
    noParty('us-senate', US_SENATOR),
    writeIn('senate', SENATOR),
    writeIn('house', DELEGATE),
  ],
};
