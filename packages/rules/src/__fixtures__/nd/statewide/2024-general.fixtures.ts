// The Secretary of State's 2024 North Dakota Election Calendar (an archived copy of its own file,
// D-955): the primary of June 11 and the general of November 5, the petitions of 8 April, the
// independents' certificates of 3 September (the sixty-fourth day, 2 September, was Labor Day),
// and the write-in certificates.

import type { RulesFixture } from '../../../types.ts';
import { OFFICE, cases } from './offices.ts';
import type { Named } from './offices.ts';

const Y = 2024;
const STATEWIDE: Named = [OFFICE.GOVERNOR, OFFICE.STATE_AUDITOR, OFFICE.STATE_TREASURER, OFFICE.INSURANCE_COMMISSIONER, OFFICE.PSC, OFFICE.US_REPRESENTATIVE, OFFICE.US_SENATOR];
const LEGISLATIVE: Named = [OFFICE.SENATOR_EVEN, OFFICE.REPRESENTATIVE_EVEN, OFFICE.REPRESENTATIVE_4A];
const ALL: Named = [...STATEWIDE, ...LEGISLATIVE];
const GENERAL = { date: '2024-11-05', kind: 'general', party: null } as const;
const Q_IND =
  'Earliest day to begin circulating petitions ................................................. Friday, April 5, 2024 Last day to circulate and file petitions ...................... 4:00 p.m., Tuesday, September 3, 2024* * The 64th day falls on Labor Day making the next business day the last permissible filing day.';
const Q_IW =
  'Last day a candidate may withdraw .................. 4:00 p.m., Thursday, September 5, 2024* * The 64th day falls on Labor Day making the next business day the last permissible filing day.';
const Q_GWIS =
  'Last day to file Congressional, Statewide, or Judicial District Certificate of Write-In Candidacy ........................... 4:00 p.m., Tuesday, October 15, 2024';
const Q_GWIL =
  'Last day to file Legislative Certificate of Write-In Candidacy ............................. 4:00 p.m., Friday, November 1, 2024';

export const fixture: RulesFixture = {
  state: 'ND',
  source: {
    title: 'North Dakota Secretary of State, 2024 North Dakota Election Calendar (web.archive.org capture 20240723181852)',
    url: 'https://www.sos.nd.gov/sites/www/files/documents/elections/electioncalendar.pdf',
    retrievedOn: '2026-12-14',
    sha256: '10c1399418c7b2dd7cace2321abe9b93105f7e933e84fbe1d249578a210f8758',
  },
  contests: [],
  cases: [
    ...cases(Y, GENERAL, ALL, 'independent', { track: 'independent', closesOn: '2024-09-03', closesTime: '16:00', petitionOpens: '2024-04-05' }, Q_IND),
    ...cases(Y, GENERAL, ALL, 'independent-withdrawal', { track: 'independent', withdrawalDeadline: '2024-09-05' }, Q_IW),
    ...cases(Y, GENERAL, STATEWIDE, 'general-write-in', { track: 'write_in', closesOn: '2024-10-15', closesTime: '16:00' }, Q_GWIS),
    ...cases(Y, GENERAL, LEGISLATIVE, 'general-write-in', { track: 'write_in', closesOn: '2024-11-01', closesTime: '16:00' }, Q_GWIL),
  ],
};
