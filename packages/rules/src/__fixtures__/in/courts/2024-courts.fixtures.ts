// The 2024 primary and general election of judicial offices, as the Indiana Election Division's
// 2024 Election Calendar publishes them on its own host (PIPE-rules-fixtures).
import type { RulesFixture } from '../../../types.ts';
import {
  ALLEN_SUPERIOR_JUDGE,
  CIRCUIT_JUDGE,
  SMALL_CLAIMS_JUDGE,
  SUPREME_COURT_JUSTICE,
  inYear,
} from './offices.ts';

const OFFICES = 'Judges of Circuit and Superior court in several counties';
const RETENTION =
  'Voters will vote on the retention of justices of the Indiana Supreme Court, judges of the Indiana Court of Appeals, and local judges in several counties';
const PRIMARY = 'TUESDAY, MAY 7, 2024 PRIMARY ELECTION DAY';
const GENERAL = 'GENERAL ELECTION DAY TUESDAY, NOVEMBER 5, 2024 (IC 3-10-2-1)';
const FIRST_DAY =
  'WEDNESDAY, JANUARY 10, 2024 … CAN First day an individual may file a declaration of candidacy with the secretary of state as a major party candidate for nomination to a federal office, a state office, a state legislative office, or a judicial office by a major political party at the 2024 primary election.';
const LAST_DAY =
  'FRIDAY, FEBRUARY 9, 2024 … CAN DEADLINE, by noon, Indianapolis time, for a major party candidate for U.S. Representative, state legislative office, or judicial office to file a declaration of candidacy with the Indiana Election Division for the 2024 primary election.';
const WITHDRAWAL =
  'FRIDAY, FEBRUARY 16, 2024 CAN DEADLINE, by noon, for an individual (other than a candidate for President of the United States in the Democratic or Republic primary) to withdraw a declaration of candidacy for the primary. (IC 3-8-2-20)';
const ALLEN_FIRST_DAY =
  'CAN First day an individual may file a declaration of candidacy with the Indiana Election Division for election to the Allen County superior court or the Vanderburgh County superior court at the 2024 general election.';
const ALLEN_LAST_DAY =
  'CAN DEADLINE, by noon, Indianapolis time, for an individual to file a declaration of candidacy for election to the Allen County Superior Court, Vanderburgh County Superior Court, or Vanderburgh Circuit Court at the 2024 general election.';
const PETITION =
  'MONDAY, JULY 1, 2024 … CAN DEADLINE, by noon, to file a petition of nomination to place an independent candidate or minor party candidate (other than a Libertarian Party candidate) on the 2024 ballot for election to federal, statewide, state legislative, or a judicial office with the appropriate county voter registration office for verification of the signatures on the petition. … (Transferred from Sunday, June 30, 2024)';
const WRITE_IN =
  'WEDNESDAY, JULY 3, 2024 … CAN DEADLINE, by noon, for a person to file a declaration of intent to be a write-in candidate for a federal office, state office, state legislative office, or a judicial office with the Indiana Election Division.';
const PETITION_FILED =
  'CAN DEADLINE, by noon, for an independent or minor party candidate (other than a Libertarian Party candidate) nominated by petition for a federal, statewide, state legislative, or judicial office to file the petition of nomination with the Indiana Election Division following verification of petition signatures.';
const WITHDRAWALS =
  "MONDAY, JULY 15, 2024 CAN DEADLINE, by noon, for a write-in candidate to file a notice of withdrawal in the same office where the declaration of intent to be a write-in candidate had previously been filed. … CAN DEADLINE, by noon, for a candidate nominated at the primary election, a party convention, or by petition of nomination to withdraw from the general election ballot for any reason.";

export const fixture: RulesFixture = {
  state: 'IN',
  source: {
    title: 'Indiana Election Division, 2024 Indiana Election Calendar: Election Administrator’s Edition',
    url: 'https://www.in.gov/sos/elections/files/2024-Election-Calendar-Election-Administrators-Edition.FINAL.pdf',
    retrievedOn: '2026-12-07',
    sha256: 'fbcf5da31c243e945d38bd7d7b65d8fe01d8dbb0aea8c18d517c285cc50c3245',
  },
  contests: [
    {
      id: 'in-2024-circuit-contests',
      office: inYear(CIRCUIT_JUDGE, 2024),
      year: 2024,
      expect: [
        { date: '2024-05-07', kind: 'primary', party: 'democratic' },
        { date: '2024-05-07', kind: 'primary', party: 'republican' },
        { date: '2024-11-05', kind: 'general', party: null },
      ],
      quote: `${OFFICES} … ${PRIMARY} … ${GENERAL}`,
    },
    {
      // The 2024 calendar's offices on the ballot name no Marion County small claims judge.
      id: 'in-2024-small-claims-contests',
      office: SMALL_CLAIMS_JUDGE,
      year: 2024,
      expect: [],
      quote: `In 2024, Indiana voters will elect individuals to serve in the following offices: … ${OFFICES} …`,
    },
    {
      id: 'in-2024-allen-contests',
      office: inYear(ALLEN_SUPERIOR_JUDGE, 2024),
      year: 2024,
      expect: [{ date: '2024-11-05', kind: 'general', party: null }],
      quote: `${ALLEN_LAST_DAY} … ${GENERAL}`,
    },
    {
      id: 'in-2024-supreme-retention',
      office: SUPREME_COURT_JUSTICE,
      year: 2024,
      expect: [{ date: '2024-11-05', kind: 'retention', party: null }],
      quote: `${RETENTION} … ${GENERAL}`,
    },
  ],
  cases: [
    {
      id: 'in-2024-primary-circuit',
      office: inYear(CIRCUIT_JUDGE, 2024),
      contest: { date: '2024-05-07', kind: 'primary', party: 'republican' },
      expect: [
        {
          track: 'party_primary',
          opensOn: '2024-01-10',
          closesOn: '2024-02-09',
          closesTime: '12:00',
          withdrawalDeadline: '2024-02-16',
        },
      ],
      quote: `${FIRST_DAY} … ${LAST_DAY} … ${WITHDRAWAL}`,
    },
    {
      id: 'in-2024-general-circuit',
      office: inYear(CIRCUIT_JUDGE, 2024),
      contest: { date: '2024-11-05', kind: 'general', party: null },
      expect: [
        {
          track: 'independent',
          petitionDue: '2024-07-01',
          closesOn: '2024-07-15',
          closesTime: '12:00',
          withdrawalDeadline: '2024-07-15',
        },
        {
          track: 'write_in',
          closesOn: '2024-07-03',
          closesTime: '12:00',
          withdrawalDeadline: '2024-07-15',
        },
      ],
      quote: `${PETITION} … ${WRITE_IN} … ${WITHDRAWALS} … ${PETITION_FILED}`,
    },
    {
      id: 'in-2024-general-allen',
      office: inYear(ALLEN_SUPERIOR_JUDGE, 2024),
      contest: { date: '2024-11-05', kind: 'general', party: null },
      expect: [
        { track: 'nonpartisan', opensOn: '2024-01-10', closesOn: '2024-02-09', closesTime: '12:00' },
        {
          track: 'write_in',
          closesOn: '2024-07-03',
          closesTime: '12:00',
          withdrawalDeadline: '2024-07-15',
        },
      ],
      quote: `WEDNESDAY, JANUARY 10, 2024 … ${ALLEN_FIRST_DAY} … FRIDAY, FEBRUARY 9, 2024 … ${ALLEN_LAST_DAY} … ${WRITE_IN} … ${WITHDRAWALS}`,
    },
  ],
};
