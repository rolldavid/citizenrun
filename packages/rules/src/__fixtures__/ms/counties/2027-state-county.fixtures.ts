// The Secretary of State's 2026-2027 Election Calendar: no county officer is elected in 2026, and
// the county officers and the election commissioners stand at the 2027 elections it dates. It
// states no 2027 qualifying window, so it holds no filing case (PIPE-rules-fixtures; D-380).
import type { ContestRef, RulesFixture } from '../../../types.ts';
import { COMMISSIONER_DISTRICT_2, SHERIFF, SUPERVISORS } from './offices.ts';

const OFFICES_2026 =
  'Elected Offices for 2026 U.S. Senator (staggered 6 year term) U.S. House of Representatives Supreme Court Justices (staggered 8 year term) Court of Appeals Judges (staggered 8 year term) Chancery Court Judges Circuit Court Judges Levee Commissioners County Court Judges School Board Members (staggered terms)';
const ELECTION_2027 =
  '2027 Election August 3 ... Primary Election August 31 ... Primary Runoff Election November 2 ... General Election November 30 ... General Runoff Election';
const COUNTY_2027 =
  'County: Sheriff Chancery Clerk Circuit Clerk Tax Assessor Tax Collector Corner County Attorney Surveyor Supervisors Justice Court Judges Constables Election Commissioners';

const ELECTED: readonly ContestRef[] = [
  { date: '2027-08-03', kind: 'primary', party: 'democratic' },
  { date: '2027-08-03', kind: 'primary', party: 'republican' },
  { date: '2027-08-31', kind: 'primary_runoff', party: 'democratic' },
  { date: '2027-08-31', kind: 'primary_runoff', party: 'republican' },
  { date: '2027-11-02', kind: 'general', party: null },
];

export const fixture: RulesFixture = {
  state: 'MS',
  source: {
    title: 'Mississippi Secretary of State, Election Calendar 2026-2027',
    url: 'https://www.sos.ms.gov/sites/default/files/publications/Election%20Calendar_2026.pdf',
    retrievedOn: '2026-12-04',
    sha256: '181a7fbeacaa349c4bde0e6838e99cd3fa0abb220bf44e87a9d69e554637d0df',
  },
  contests: [
    { id: 'ms-2026-sheriff-not-up', office: SHERIFF, year: 2026, expect: [], quote: OFFICES_2026 },
    {
      id: 'ms-2026-supervisors-not-up',
      office: SUPERVISORS,
      year: 2026,
      expect: [],
      quote: OFFICES_2026,
    },
    {
      id: 'ms-2027-sheriff',
      office: SHERIFF,
      year: 2027,
      expect: ELECTED,
      quote: `${ELECTION_2027} ${COUNTY_2027}`,
    },
    {
      id: 'ms-2027-supervisors',
      office: SUPERVISORS,
      year: 2027,
      expect: ELECTED,
      quote: `${ELECTION_2027} ${COUNTY_2027}`,
    },
    {
      id: 'ms-2027-election-commissioner-district-2',
      office: COMMISSIONER_DISTRICT_2,
      year: 2027,
      expect: [
        { date: '2027-11-02', kind: 'general', party: null },
        { date: '2027-11-30', kind: 'general_runoff', party: null },
      ],
      quote: `${ELECTION_2027} ${COUNTY_2027}`,
    },
  ],
  cases: [],
};
