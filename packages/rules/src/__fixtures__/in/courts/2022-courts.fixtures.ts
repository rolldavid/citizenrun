// The 2022 primary and general election of judicial offices, as the Indiana Election Division's
// 2022 Election Calendar publishes them on its own host (PIPE-rules-fixtures).
import type { RulesFixture } from '../../../types.ts';
import {
  ALLEN_SUPERIOR_JUDGE,
  CIRCUIT_JUDGE,
  SMALL_CLAIMS_JUDGE,
  SUPREME_COURT_JUSTICE,
  inYear,
} from './offices.ts';

const OFFICES =
  'Judges of circuit and superior court in several counties; Marion County township small claims judges';
const RETENTION =
  'Voters will vote on the retention of justices of the Indiana Supreme Court, a judge of the Indiana Court of Appeals, and local judges in several counties';
const PRIMARY = 'TUESDAY, MAY 3, 2022 PRIMARY ELECTION DAY';
const GENERAL = 'TUESDAY, NOVEMBER 8, 2022 GENERAL ELECTION DAY (IC 3-10-2-1)';
const FIRST_DAY =
  'WEDNESDAY, JANUARY 5, 2022 CAN First day a major party candidate for U.S. Senate in the 2022 primary election may file a petition of nomination';
const FIRST_DAY_JUDICIAL =
  'CAN First day an individual may file a declaration of candidacy with the secretary of state as a major party candidate for nomination to a federal office, a state legislative office, a judicial or prosecuting attorney office by a major political party at the 2022 primary election.';
const LAST_DAY =
  'CAN DEADLINE, by noon, Indianapolis time, for a major party candidate for U.S. Representative, state legislative office, judicial office or prosecuting attorney to file a declaration of candidacy with the Indiana Election Division for the 2022 primary election.';
const WITHDRAWAL =
  'FRIDAY, FEBRUARY 11, 2022 CAN DEADLINE, by noon, for an individual to withdraw a declaration of candidacy for the primary. (IC 3-8-2-20)';
const ALLEN_FIRST_DAY =
  'CAN First day an individual may file a declaration of candidacy with the Indiana Election Division for election to the Allen County superior court or the Vanderburgh County superior court at the 2022 general election.';
const ALLEN_LAST_DAY =
  'CAN DEADLINE, by noon, Indianapolis time, for an individual to file a declaration of candidacy for election to the Allen County Superior Court, Vanderburgh County Superior Court, or Vanderburgh Circuit Court at the 2022 general election.';
const PETITION =
  'THURSDAY, JUNE 30, 2022 CAN DEADLINE, by noon, to file a petition of nomination to place an independent candidate or minor party candidate (other than a Libertarian Party candidate) on the 2022 ballot for election to federal, statewide, state legislative, or a judicial office with the appropriate county voter registration office for verification of the signatures on the petition.';
const PETITION_FILED =
  'CAN DEADLINE, by noon, for an independent or minor party candidate (other than a Libertarian Party candidate) nominated by petition for a federal, statewide, state legislative, or judicial office to file the petition of nomination with the Indiana Election Division following verification of petition signatures.';
const WRITE_IN =
  'CAN DEADLINE, by noon, for a person to file a declaration of intent to be a write-in candidate for a federal office, state office, state legislative office, or a judicial office with the Indiana Election Division. The name of a write-in candidate may not be placed on the general election ballot. (Transferred from Sunday July 3, 2022; IC 3-8-2-2.5; IC 3-8-2-4; IC 3-8-2-5)';

export const fixture: RulesFixture = {
  state: 'IN',
  source: {
    title: 'Indiana Election Division, 2022 Indiana Election Calendar: Election Administrator’s Edition',
    url: 'https://www.in.gov/sos/elections/files/2022-Election-Calendar-Election-Administrators-Edition.FINAL.pdf',
    retrievedOn: '2026-12-07',
    sha256: '5c433a536b5330ddbddb1b5ac2e83b810b760c229db030cccf66504e9be0788e',
  },
  contests: [
    {
      id: 'in-2022-circuit-contests',
      office: inYear(CIRCUIT_JUDGE, 2022),
      year: 2022,
      expect: [
        { date: '2022-05-03', kind: 'primary', party: 'democratic' },
        { date: '2022-05-03', kind: 'primary', party: 'republican' },
        { date: '2022-11-08', kind: 'general', party: null },
      ],
      quote: `${OFFICES} … ${PRIMARY} … ${GENERAL}`,
    },
    {
      id: 'in-2022-small-claims-contests',
      office: SMALL_CLAIMS_JUDGE,
      year: 2022,
      expect: [
        { date: '2022-05-03', kind: 'primary', party: 'democratic' },
        { date: '2022-05-03', kind: 'primary', party: 'republican' },
        { date: '2022-11-08', kind: 'general', party: null },
      ],
      quote: `${OFFICES} … ${PRIMARY} … ${GENERAL}`,
    },
    {
      id: 'in-2022-allen-contests',
      office: inYear(ALLEN_SUPERIOR_JUDGE, 2022),
      year: 2022,
      expect: [{ date: '2022-11-08', kind: 'general', party: null }],
      quote: `${ALLEN_LAST_DAY} … ${GENERAL}`,
    },
    {
      id: 'in-2022-supreme-retention',
      office: SUPREME_COURT_JUSTICE,
      year: 2022,
      expect: [{ date: '2022-11-08', kind: 'retention', party: null }],
      quote: `${RETENTION} … ${GENERAL}`,
    },
  ],
  cases: [
    {
      id: 'in-2022-primary-circuit',
      office: inYear(CIRCUIT_JUDGE, 2022),
      contest: { date: '2022-05-03', kind: 'primary', party: 'democratic' },
      expect: [
        {
          track: 'party_primary',
          opensOn: '2022-01-05',
          closesOn: '2022-02-04',
          closesTime: '12:00',
          withdrawalDeadline: '2022-02-11',
        },
      ],
      quote: `${FIRST_DAY} … ${FIRST_DAY_JUDICIAL} … FRIDAY, FEBRUARY 4, 2022 … ${LAST_DAY} … ${WITHDRAWAL}`,
    },
    {
      id: 'in-2022-general-circuit',
      office: inYear(CIRCUIT_JUDGE, 2022),
      contest: { date: '2022-11-08', kind: 'general', party: null },
      expect: [
        { track: 'independent', petitionDue: '2022-06-30', closesOn: '2022-07-15', closesTime: '12:00' },
        { track: 'write_in', closesOn: '2022-07-05', closesTime: '12:00' },
      ],
      quote: `${PETITION} … TUESDAY, JULY 5, 2022 … ${WRITE_IN} … FRIDAY, JULY 15, 2022 … ${PETITION_FILED}`,
    },
    {
      id: 'in-2022-general-allen',
      office: inYear(ALLEN_SUPERIOR_JUDGE, 2022),
      contest: { date: '2022-11-08', kind: 'general', party: null },
      expect: [
        { track: 'nonpartisan', opensOn: '2022-01-05', closesOn: '2022-02-04', closesTime: '12:00' },
        { track: 'write_in', closesOn: '2022-07-05', closesTime: '12:00' },
      ],
      quote: `${FIRST_DAY} … ${ALLEN_FIRST_DAY} … FRIDAY, FEBRUARY 4, 2022 … ${ALLEN_LAST_DAY} … TUESDAY, JULY 5, 2022 … ${WRITE_IN}`,
    },
  ],
};
