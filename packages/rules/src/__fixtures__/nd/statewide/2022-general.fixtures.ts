// The Secretary of State's 2022 North Dakota Election Calendar (an archived copy of its own file,
// D-955): the primary of June 14 and the general of November 8, the petitions of 11 April, the
// independents' certificates of 6 September (the sixty-fourth day, 5 September, was Labor Day),
// and the write-in certificates.

import type { RulesFixture } from '../../../types.ts';
import { OFFICE, cases } from './offices.ts';
import type { Named } from './offices.ts';

const Y = 2022;
const STATEWIDE: Named = [OFFICE.SECRETARY_OF_STATE, OFFICE.ATTORNEY_GENERAL, OFFICE.TAX_COMMISSIONER, OFFICE.AGRICULTURE_COMMISSIONER, OFFICE.PSC, OFFICE.US_REPRESENTATIVE, OFFICE.US_SENATOR];
const LEGISLATIVE: Named = [OFFICE.SENATOR_ODD, OFFICE.REPRESENTATIVE_ODD];
const ALL: Named = [...STATEWIDE, ...LEGISLATIVE];
const GENERAL = { date: '2022-11-08', kind: 'general', party: null } as const;
const Q_IND =
  'Earliest day to begin circulating petitions ................................................. Friday, April 8, 2022 Last day to circulate and file petitions ...................... 4:00 p.m., Tuesday, September 6, 2022* * The 64th day falls on Labor Day making the next business day the last permissible filing day.';
const Q_IW =
  'Last day a candidate may withdraw .................. 4:00 p.m., Thursday, September 8, 2022* * The 64th day falls on Labor Day making the next business day the last permissible filing day.';
const Q_GWIS =
  'Last day to file Congressional, Statewide, or Judicial District Certificate of Write-In Candidacy ........................... 4:00 p.m., Tuesday, October 18, 2022';
const Q_GWIL =
  'Last day to file Legislative Certificate of Write-In Candidacy ............................. 4:00 p.m., Friday, November 4, 2022';

export const fixture: RulesFixture = {
  state: 'ND',
  source: {
    title: 'North Dakota Secretary of State, 2022 North Dakota Election Calendar (web.archive.org capture 20221027174209)',
    url: 'https://vip.sos.nd.gov/pdfs/Portals/electioncalendar.pdf',
    retrievedOn: '2026-12-14',
    sha256: '97920863b563b0047fd3400e124d68367ce231d8e39ef0914b52b2267cf5851d',
  },
  contests: [],
  cases: [
    ...cases(Y, GENERAL, ALL, 'independent', { track: 'independent', closesOn: '2022-09-06', closesTime: '16:00', petitionOpens: '2022-04-08' }, Q_IND),
    ...cases(Y, GENERAL, ALL, 'independent-withdrawal', { track: 'independent', withdrawalDeadline: '2022-09-08' }, Q_IW),
    ...cases(Y, GENERAL, STATEWIDE, 'general-write-in', { track: 'write_in', closesOn: '2022-10-18', closesTime: '16:00' }, Q_GWIS),
    ...cases(Y, GENERAL, LEGISLATIVE, 'general-write-in', { track: 'write_in', closesOn: '2022-11-04', closesTime: '16:00' }, Q_GWIL),
  ],
};
