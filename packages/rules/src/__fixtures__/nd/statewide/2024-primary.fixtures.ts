// The Secretary of State's 2024 North Dakota Election Calendar (an archived copy of its own file,
// D-955): the primary of June 11 and the general of November 5, the petitions of 8 April, the
// independents' certificates of 3 September (the sixty-fourth day, 2 September, was Labor Day),
// and the write-in certificates.

import type { RulesFixture } from '../../../types.ts';
import { OFFICE, cases, contestsOf, cycle } from './offices.ts';
import type { Named } from './offices.ts';

const Y = 2024;
const STATEWIDE: Named = [OFFICE.GOVERNOR, OFFICE.STATE_AUDITOR, OFFICE.STATE_TREASURER, OFFICE.INSURANCE_COMMISSIONER, OFFICE.PSC, OFFICE.US_REPRESENTATIVE, OFFICE.US_SENATOR];
const LEGISLATIVE: Named = [OFFICE.SENATOR_EVEN, OFFICE.REPRESENTATIVE_EVEN, OFFICE.REPRESENTATIVE_4A];
const ALL: Named = [...STATEWIDE, ...LEGISLATIVE];
const JOINT: Named = [OFFICE.LIEUTENANT_GOVERNOR];
const PRIMARY = { date: '2024-06-11', kind: 'primary', party: 'republican' } as const;
const Q_DATES =
  'June Election .......................................................................................... Tuesday, June 11, 2024 Federal, Statewide, District, and County Office Primary General Election .............................................................................. Tuesday, November 5, 2024';
const Q_PETITION =
  'Earliest day to begin circulating petitions ................................ Monday, January 1, 2024 Earliest day to file petitions ................................................... Tuesday, January 2, 2024* Last day to file petitions ................................................ 4:00 p.m., Monday, April 8, 2024 *The first day to file petitions falls on a state holiday making the next business day the first permissible filing day.';
const Q_PW =
  'Last day a candidate may withdraw ........................4:00 p.m., Wednesday, April 10, 2024';
const Q_WIS =
  'Last day to file Congressional, Statewide, or Judicial District Certificate of Write-In Candidacy ................................. 4:00 p.m., Tuesday, May 21, 2024';
const Q_WIL =
  'Last day to file Legislative Certificate of Write-In Candidacy ...................................... 4:00 p.m., Friday, June 7, 2024';

export const fixture: RulesFixture = {
  state: 'ND',
  source: {
    title: 'North Dakota Secretary of State, 2024 North Dakota Election Calendar (web.archive.org capture 20240723181852)',
    url: 'https://www.sos.nd.gov/sites/www/files/documents/elections/electioncalendar.pdf',
    retrievedOn: '2026-12-14',
    sha256: '10c1399418c7b2dd7cace2321abe9b93105f7e933e84fbe1d249578a210f8758',
  },
  contests: [
    ...contestsOf(Y, [...ALL, ...JOINT], cycle('2024-06-11', '2024-11-05'), Q_DATES),
  ],
  cases: [
    ...cases(Y, PRIMARY, ALL, 'party-primary', { track: 'party_primary', opensOn: '2024-01-02', closesOn: '2024-04-08', closesTime: '16:00', petitionOpens: '2024-01-01' }, Q_PETITION),
    ...cases(Y, PRIMARY, ALL, 'party-primary-withdrawal', { track: 'party_primary', withdrawalDeadline: '2024-04-10' }, Q_PW),
    ...cases(Y, PRIMARY, STATEWIDE, 'primary-write-in', { track: 'write_in', closesOn: '2024-05-21', closesTime: '16:00' }, Q_WIS),
    ...cases(Y, PRIMARY, LEGISLATIVE, 'primary-write-in', { track: 'write_in', closesOn: '2024-06-07', closesTime: '16:00' }, Q_WIL),
  ],
};
