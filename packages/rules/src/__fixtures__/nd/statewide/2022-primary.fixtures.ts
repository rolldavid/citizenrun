// The Secretary of State's 2022 North Dakota Election Calendar (an archived copy of its own file,
// D-955): the primary of June 14 and the general of November 8, the petitions of 11 April, the
// independents' certificates of 6 September (the sixty-fourth day, 5 September, was Labor Day),
// and the write-in certificates.

import type { RulesFixture } from '../../../types.ts';
import { OFFICE, cases, contestsOf, cycle } from './offices.ts';
import type { Named } from './offices.ts';

const Y = 2022;
const STATEWIDE: Named = [OFFICE.SECRETARY_OF_STATE, OFFICE.ATTORNEY_GENERAL, OFFICE.TAX_COMMISSIONER, OFFICE.AGRICULTURE_COMMISSIONER, OFFICE.PSC, OFFICE.US_REPRESENTATIVE, OFFICE.US_SENATOR];
const LEGISLATIVE: Named = [OFFICE.SENATOR_ODD, OFFICE.REPRESENTATIVE_ODD];
const ALL: Named = [...STATEWIDE, ...LEGISLATIVE];
const PRIMARY = { date: '2022-06-14', kind: 'primary', party: 'republican' } as const;
const Q_DATES =
  'June Election .......................................................................................... Tuesday, June 14, 2022 Federal, Statewide, District, and County Office Primary General Election .............................................................................. Tuesday, November 8, 2022';
const Q_PETITION =
  'Earliest day to begin circulating petitions .............................. Saturday, January 1, 2022 Earliest day to file petitions .................................................... Monday, January 3, 2022* Last day to file petitions .............................................. 4:00 p.m., Monday, April 11, 2022 *The first day to file petitions falls on a Saturday making the next business day the first permissible filing day.';
const Q_PW =
  'Last day a candidate may withdraw ........................4:00 p.m., Wednesday, April 13, 2022';
const Q_WIS =
  'Last day to file Congressional, Statewide, or Judicial District Certificate of Write-In Candidacy ................................. 4:00 p.m., Tuesday, May 24, 2022';
const Q_WIL =
  'Last day to file Legislative Certificate of Write-In Candidacy .................................... 4:00 p.m., Friday, June 10, 2022';

export const fixture: RulesFixture = {
  state: 'ND',
  source: {
    title: 'North Dakota Secretary of State, 2022 North Dakota Election Calendar (web.archive.org capture 20221027174209)',
    url: 'https://vip.sos.nd.gov/pdfs/Portals/electioncalendar.pdf',
    retrievedOn: '2026-12-14',
    sha256: '97920863b563b0047fd3400e124d68367ce231d8e39ef0914b52b2267cf5851d',
  },
  contests: [
    ...contestsOf(Y, ALL, cycle('2022-06-14', '2022-11-08'), Q_DATES),
  ],
  cases: [
    ...cases(Y, PRIMARY, ALL, 'party-primary', { track: 'party_primary', opensOn: '2022-01-03', closesOn: '2022-04-11', closesTime: '16:00', petitionOpens: '2022-01-01' }, Q_PETITION),
    ...cases(Y, PRIMARY, ALL, 'party-primary-withdrawal', { track: 'party_primary', withdrawalDeadline: '2022-04-13' }, Q_PW),
    ...cases(Y, PRIMARY, STATEWIDE, 'primary-write-in', { track: 'write_in', closesOn: '2022-05-24', closesTime: '16:00' }, Q_WIS),
    ...cases(Y, PRIMARY, LEGISLATIVE, 'primary-write-in', { track: 'write_in', closesOn: '2022-06-10', closesTime: '16:00' }, Q_WIL),
  ],
};
