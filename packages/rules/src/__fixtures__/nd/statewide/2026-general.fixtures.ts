// The Secretary of State's 2026 North Dakota Election & Candidate Filing Information: the
// primary of June 9 and the general of November 3, the petitions of 6 April, the independents'
// certificates of 31 August and the write-in certificates of 19 May and 13 October.

import type { RulesFixture } from '../../../types.ts';
import { OFFICE, cases } from './offices.ts';
import type { Named } from './offices.ts';

const Y = 2026;
const STATEWIDE: Named = [OFFICE.SECRETARY_OF_STATE, OFFICE.ATTORNEY_GENERAL, OFFICE.TAX_COMMISSIONER, OFFICE.AGRICULTURE_COMMISSIONER, OFFICE.PSC, OFFICE.US_REPRESENTATIVE];
const LEGISLATIVE: Named = [OFFICE.SENATOR_ODD, OFFICE.REPRESENTATIVE_ODD];
const ALL: Named = [...STATEWIDE, ...LEGISLATIVE];
const GENERAL = { date: '2026-11-03', kind: 'general', party: null } as const;
const Q_IND =
  'Earliest Day to Begin Circulating Petitions Friday, April 3, 2026 Last day to File Petitions 4 p.m., Monday, August 31, 2026';
const Q_IW =
  'Last Day a Candidate May Withdraw 4 p.m., Wednesday, September 2, 2026';
const Q_GWIS =
  'Last Day to File for Write-In Candidacy 4 p.m., Tuesday, October 13, 2026';
const Q_GWIL =
  'Last Day to File for Write-In Candidacy 4 p.m., Tuesday, October 13, 2026';

export const fixture: RulesFixture = {
  state: 'ND',
  source: {
    title: 'North Dakota Secretary of State, 2026 North Dakota Election & Candidate Filing Information',
    url: 'https://www.sos.nd.gov/sites/www/files/documents/elections/election-candidate-filing-info.pdf',
    retrievedOn: '2026-12-14',
    sha256: '151231735ff6d0de6fdea9cd5e916ed832069a0dca34582fe38b01b608b8da07',
  },
  contests: [],
  cases: [
    ...cases(Y, GENERAL, ALL, 'independent', { track: 'independent', closesOn: '2026-08-31', closesTime: '16:00', petitionOpens: '2026-04-03' }, Q_IND),
    ...cases(Y, GENERAL, ALL, 'independent-withdrawal', { track: 'independent', withdrawalDeadline: '2026-09-02' }, Q_IW),
    ...cases(Y, GENERAL, STATEWIDE, 'general-write-in', { track: 'write_in', closesOn: '2026-10-13', closesTime: '16:00' }, Q_GWIS),
    ...cases(Y, GENERAL, LEGISLATIVE, 'general-write-in', { track: 'write_in', closesOn: '2026-10-13', closesTime: '16:00' }, Q_GWIL),
  ],
};
