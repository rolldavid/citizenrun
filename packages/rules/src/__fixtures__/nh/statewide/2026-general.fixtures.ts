// The 2026 state general election's declaration of intent and nomination papers of the statewide
// family's offices, as the Secretary of State's 2026 political calendar states them
// (PIPE-rules-fixtures): read from the web.archive.org capture of the Secretary of State's own page
// (D-955), whose host refuses automated requests.
import type { RulesFixture } from '../../../types.ts';
import { PARTISAN_OFFICES } from './offices.ts';

export const CALENDAR_2026: RulesFixture['source'] = {
  title:
    'New Hampshire Secretary of State, 2026-2027 Political Calendar (web.archive.org capture 20260216142253)',
  url: 'https://www.sos.nh.gov/sites/g/files/ehbemt561/files/inline-documents/sonh/political-calendar-2026-2027-tops-pages-of-calendar-landscape_0.pdf',
  retrievedOn: '2026-12-16',
  sha256: '04dc2e3e727918700badc18814c362665f2c405c4cc207c4c82368a80c88aad8',
};

const PERIOD =
  'June 3 - 12 Filing period for all offices for state primary election. RSA 655:14; 652:20';
const INTENT =
  'Filing period for declarations of intent for all candidates who wish to file nomination papers to run as independents in general election.';
const LAST =
  'June 12 5:00 p.m. – Filing a declaration of candidacy or a declaration of intent with the Secretary of State on the last day of the filing period, must be done in person.';
const PAPERS =
  'August 5 5:00 p.m. - Deadline for persons or political organizations to file nomination papers with supervisors of the checklist for certification for placement on the general election ballot.';
const DATES = 'STATE PRIMARY ELECTION – September 8, 2026 GENERAL ELECTION – November 3, 2026';

export const fixture: RulesFixture = {
  state: 'NH',
  source: CALENDAR_2026,
  contests: [],
  cases: PARTISAN_OFFICES.map((office) => ({
    id: `nh-statewide-2026-general-${office.templateKey}`,
    office,
    contest: { date: '2026-11-03', kind: 'general', party: null },
    expect: [
      {
        track: 'independent',
        opensOn: '2026-06-03',
        closesOn: '2026-06-12',
        closesTime: '17:00',
        petitionDue: '2026-08-05',
      },
    ],
    quote: `${PERIOD} … ${INTENT} … ${LAST} … ${PAPERS} … ${DATES}`,
  })),
};
