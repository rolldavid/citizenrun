// The Secretary of State's 2026 North Dakota Election & Candidate Filing Information: the
// primary of June 9 and the general of November 3, the petitions of 6 April, the independents'
// certificates of 31 August and the write-in certificates of 19 May and 13 October.

import type { RulesFixture } from '../../../types.ts';
import { OFFICE, cases, contestsOf, cycle } from './offices.ts';
import type { Named } from './offices.ts';

const Y = 2026;
const STATEWIDE: Named = [OFFICE.SECRETARY_OF_STATE, OFFICE.ATTORNEY_GENERAL, OFFICE.TAX_COMMISSIONER, OFFICE.AGRICULTURE_COMMISSIONER, OFFICE.PSC, OFFICE.US_REPRESENTATIVE];
const LEGISLATIVE: Named = [OFFICE.SENATOR_ODD, OFFICE.REPRESENTATIVE_ODD];
const ALL: Named = [...STATEWIDE, ...LEGISLATIVE];
const PRIMARY = { date: '2026-06-09', kind: 'primary', party: 'republican' } as const;
const Q_DATES =
  'Primary Election Tuesday, June 9, 2026 Federal, Statewide, District, and County Office Primary General Election Tuesday, November 3, 2026 Federal, Statewide, District, and County Office General';
const Q_PETITION =
  'Earliest Day to Begin Circulating Petitions Thursday, January 1, 2026 Earliest Day to File Petitions Friday, January 2, 2026 Last Day to File Petitions 4 p.m., Monday, April 6, 2026';
const Q_PW =
  'Last Day a Candidate May Withdraw 4 p.m., Wednesday, April 8, 2026';
const Q_WIS =
  'Last Day to File for Write-In Candidacy 4 p.m., Tuesday, May 19, 2026';
const Q_WIL =
  'Last Day to File for Write-In Candidacy 4 p.m., Tuesday, May 19, 2026';

export const fixture: RulesFixture = {
  state: 'ND',
  source: {
    title: 'North Dakota Secretary of State, 2026 North Dakota Election & Candidate Filing Information',
    url: 'https://www.sos.nd.gov/sites/www/files/documents/elections/election-candidate-filing-info.pdf',
    retrievedOn: '2026-12-14',
    sha256: '151231735ff6d0de6fdea9cd5e916ed832069a0dca34582fe38b01b608b8da07',
  },
  contests: [
    ...contestsOf(Y, ALL, cycle('2026-06-09', '2026-11-03'), Q_DATES),
  ],
  cases: [
    ...cases(Y, PRIMARY, ALL, 'party-primary', { track: 'party_primary', opensOn: '2026-01-02', closesOn: '2026-04-06', closesTime: '16:00', petitionOpens: '2026-01-01' }, Q_PETITION),
    ...cases(Y, PRIMARY, ALL, 'party-primary-withdrawal', { track: 'party_primary', withdrawalDeadline: '2026-04-08' }, Q_PW),
    ...cases(Y, PRIMARY, STATEWIDE, 'primary-write-in', { track: 'write_in', closesOn: '2026-05-19', closesTime: '16:00' }, Q_WIS),
    ...cases(Y, PRIMARY, LEGISLATIVE, 'primary-write-in', { track: 'write_in', closesOn: '2026-05-19', closesTime: '16:00' }, Q_WIL),
  ],
};
