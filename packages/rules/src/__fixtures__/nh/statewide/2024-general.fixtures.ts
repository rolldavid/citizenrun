// The 2024 state general election's declaration of intent and nomination papers of the statewide
// family's offices, as the Secretary of State's 2024 political calendar states them
// (PIPE-rules-fixtures): read from the web.archive.org capture of the Secretary of State's own page
// (D-955), whose host refuses automated requests.
import type { RulesFixture } from '../../../types.ts';
import { PARTISAN_OFFICES } from './offices.ts';

export const CALENDAR_2024: RulesFixture['source'] = {
  title:
    'New Hampshire Secretary of State, 2024-2025 Political Calendar (web.archive.org capture 20231209140239)',
  url: 'https://www.sos.nh.gov/elections/2024-2025-political-calendar',
  retrievedOn: '2026-12-16',
  sha256: '496e671c6d9a1ba1aa526ce87cf32acde97dcf04b903ed215046f66a5639f55b',
};

const PERIOD =
  'June 5 - 14 Filing period for all offices for state primary election. RSA 655:14; 652:20';
const INTENT =
  'Filing period for declarations of intent for all candidates who wish to file nomination papers to run as independents in general election. All candidates filing declarations of intent shall file with the Secretary of State. RSA 655:14-a, 17-a, 17-b, 17-c, 40-45';
const LAST =
  'June 14 5:00 p.m. – Filing a declaration of candidacy or a declaration of intent with the Secretary of State on the last day of the filing period, must be done in person. RSA 655:15, 16, 652:20; 655:43, II';
const PAPERS =
  'August 7 5:00 p.m. - Deadline for persons or political organizations to file nomination papers with supervisors of the checklist for certification for placement on the general election ballot.';
const DATES = 'STATE PRIMARY ELECTION – September 10, 2024 GENERAL ELECTION – November 5, 2024';

export const fixture: RulesFixture = {
  state: 'NH',
  source: CALENDAR_2024,
  contests: [],
  cases: PARTISAN_OFFICES.map((office) => ({
    id: `nh-statewide-2024-general-${office.templateKey}`,
    office,
    contest: { date: '2024-11-05', kind: 'general', party: null },
    expect: [
      {
        track: 'independent',
        opensOn: '2024-06-05',
        closesOn: '2024-06-14',
        closesTime: '17:00',
        petitionDue: '2024-08-07',
      },
    ],
    quote: `${PERIOD} … ${INTENT} … ${LAST} … ${PAPERS} … ${DATES}`,
  })),
};
