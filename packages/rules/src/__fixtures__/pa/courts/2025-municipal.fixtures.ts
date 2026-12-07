// The court contests and filing windows of 2025's municipal primary and election, as the
// Department of State's calendar on its own host publishes them (PIPE-rules-fixtures).
import type { ContestRef, RulesFixture } from '../../../types.ts';
import { COMMON_PLEAS_ALLEGHENY, DISTRICT_JUDGE_ALLEGHENY, SUPERIOR_COURT } from './offices.ts';

const CONTESTS = 'Tuesday, May 20, 2025 Municipal Primary Municipal Primary. Polls shall remain open continuously between the hours of 7:00 AM and 8:00 PM. … Tuesday, November 4, 2025 Municipal Election Municipal Election. Polls shall remain open continuously between the hours of 7:00 AM and 8:00 PM. … Monday, January 6, 2025 Deadline to File Judicial Declaration of Candidacy for Retention By this date, elected judges seeking retention in 2025 must file their declarations of candidacy for retention election in the office of the Secretary of the Commonwealth.';
const PETITIONS = 'First day to circulate and file nomination petitions ........................................................ February 18 … Last day to circulate and file nomination petitions. Petitions must be received no later than 5:00 PM in the office of the Secretary of the Commonwealth, or no later than the ordinary closing hour of any county board of elections office, as the case may be. … Last day for withdrawal by candidates who filed nomination petitions ......................... March 26';
const PAPERS = 'First day to circulate and file nomination papers.............................................................. March 12 … Friday, August 1, 2025 Deadline to Circulate and File Nomination Papers Last day to circulate and file nomination papers nominating minor political party candidates or political body candidates (including independent candidates) under the provisions of Sections 912.2 and 951 of the Election Code, 25 P.S. §§ 2872.2 and 2911. Papers must be received no later than 5:00 PM in the office of the Secretary of the Commonwealth, or no later than the ordinary closing hour of any county board of elections office, as the case may be. … Last day for withdrawal by candidates nominated by nomination papers ................... August 8';

const PRIMARIES: readonly ContestRef[] = [
  { date: '2025-05-20', kind: 'primary', party: 'democratic' },
  { date: '2025-05-20', kind: 'primary', party: 'republican' },
];
const ELECTION: ContestRef = { date: '2025-11-04', kind: 'general', party: null };
const RETENTION: ContestRef = { date: '2025-11-04', kind: 'retention', party: null };

export const fixture: RulesFixture = {
  state: 'PA',
  source: {
    title: 'Department of State, 2025 Municipal Election Calendar',
    url: 'https://www.pa.gov/content/dam/copapwp-pagov/en/dos/programs/voting-and-elections/running-for-office/2025/2025-municipal-election-calendar.pdf',
    retrievedOn: '2026-12-07',
    sha256: '96d4feb191cffc4fd363c312b967413ae671e329b9eb95f7852c17be532ae0bd',
  },
  contests: [
    {
      id: 'pa-2025-superior-court-contests',
      office: SUPERIOR_COURT,
      year: 2025,
      expect: [...PRIMARIES, ELECTION, RETENTION],
      quote: CONTESTS,
    },
    {
      id: 'pa-2025-common-pleas-allegheny-contests',
      office: COMMON_PLEAS_ALLEGHENY,
      year: 2025,
      expect: [...PRIMARIES, ELECTION, RETENTION],
      quote: CONTESTS,
    },
    {
      id: 'pa-2025-district-judge-contests',
      office: DISTRICT_JUDGE_ALLEGHENY,
      year: 2025,
      expect: [...PRIMARIES, ELECTION],
      quote: CONTESTS,
    },
  ],
  cases: [
    {
      id: 'pa-2025-superior-court-petitions',
      office: SUPERIOR_COURT,
      contest: { date: '2025-05-20', kind: 'primary', party: 'democratic' },
      expect: [
        { track: 'party_primary', opensOn: '2025-02-18', petitionOpens: '2025-02-18', closesOn: '2025-03-11', petitionDue: '2025-03-11', closesTime: '17:00', withdrawalDeadline: '2025-03-26' },
      ],
      quote: PETITIONS,
    },
    {
      id: 'pa-2025-superior-court-papers',
      office: SUPERIOR_COURT,
      contest: ELECTION,
      expect: [
        { track: 'independent', opensOn: '2025-03-12', petitionOpens: '2025-03-12', closesOn: '2025-08-01', petitionDue: '2025-08-01', closesTime: '17:00', withdrawalDeadline: '2025-08-08' },
      ],
      quote: PAPERS,
    },
    {
      id: 'pa-2025-common-pleas-allegheny-petitions',
      office: COMMON_PLEAS_ALLEGHENY,
      contest: { date: '2025-05-20', kind: 'primary', party: 'republican' },
      expect: [
        { track: 'party_primary', opensOn: '2025-02-18', petitionOpens: '2025-02-18', closesOn: '2025-03-11', petitionDue: '2025-03-11', closesTime: '17:00', withdrawalDeadline: '2025-03-26' },
      ],
      quote: PETITIONS,
    },
    {
      id: 'pa-2025-common-pleas-allegheny-papers',
      office: COMMON_PLEAS_ALLEGHENY,
      contest: ELECTION,
      expect: [
        { track: 'independent', opensOn: '2025-03-12', petitionOpens: '2025-03-12', closesOn: '2025-08-01', petitionDue: '2025-08-01', closesTime: '17:00', withdrawalDeadline: '2025-08-08' },
      ],
      quote: PAPERS,
    },
  ],
};
