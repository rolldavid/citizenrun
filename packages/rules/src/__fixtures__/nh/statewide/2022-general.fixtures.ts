// The 2022 state general election's declaration of intent and nomination papers of the statewide
// family's offices, as the Secretary of State's 2022 political calendar states them
// (PIPE-rules-fixtures): read from the web.archive.org capture of the Secretary of State's own page
// (D-955), whose host refuses automated requests.
import type { RulesFixture } from '../../../types.ts';
import { PARTISAN_OFFICES } from './offices.ts';

export const CALENDAR_2022: RulesFixture['source'] = {
  title:
    'New Hampshire Secretary of State, 2022-2023 Political Calendar (web.archive.org capture 20230928021613)',
  url: 'https://www.sos.nh.gov/elections/2022-2023-political-calendar',
  retrievedOn: '2026-12-16',
  sha256: 'd6c07fefd2f5923e265e567f235d42cad31ee54bede9271dfce7504bd9ffd0e0',
};

const PERIOD =
  'June 1-10 Filing period for all offices for state primary election. RSA 655:14; 652:20';
const INTENT =
  'Filing period for declarations of intent for all candidates who wish to file nomination papers to run as independents in general election. All candidates filing declarations of intent shall file with the Secretary of State. RSA 655:14-a, 17-a, 17-b, 17-c, 40-45';
const LAST =
  'June 10 5:00 p.m. If a person must file a declaration of candidacy or a declaration of intent with the Secretary of State and is filing on the last day of the filing period, he or she must do so in person. RSA 655:15, 16, 652:20; 655:43, II';
const PAPERS =
  'August 10 5:00 p.m. Deadline for persons or political organizations to file nomination papers with supervisors of the checklist for certification for placement on the general election ballot.';
const DATES = 'STATE PRIMARY ELECTION – September 13, 2022 GENERAL ELECTION – November 8, 2022';

export const fixture: RulesFixture = {
  state: 'NH',
  source: CALENDAR_2022,
  contests: [],
  cases: PARTISAN_OFFICES.map((office) => ({
    id: `nh-statewide-2022-general-${office.templateKey}`,
    office,
    contest: { date: '2022-11-08', kind: 'general', party: null },
    expect: [
      {
        track: 'independent',
        opensOn: '2022-06-01',
        closesOn: '2022-06-10',
        closesTime: '17:00',
        petitionDue: '2022-08-10',
      },
    ],
    quote: `${PERIOD} … ${INTENT} … ${LAST} … ${PAPERS} … ${DATES}`,
  })),
};
