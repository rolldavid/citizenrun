// The 2026 primary and general election of judicial offices, as the Indiana Election Division's
// 2026 Election Calendar (revised March 2026) publishes them on its own host (PIPE-rules-fixtures).
import type { RulesFixture } from '../../../types.ts';
import {
  ALLEN_SUPERIOR_JUDGE,
  APPEALS_FOURTH_DISTRICT_JUDGE,
  CIRCUIT_JUDGE,
  LAKE_SUPERIOR_JUDGE,
  SMALL_CLAIMS_JUDGE,
  SUPREME_COURT_JUSTICE,
  inYear,
} from './offices.ts';

const OFFICES =
  'Judges of Circuit and Superior court in several counties; Marion County township small claims court judges';
const RETENTION =
  'Voters will vote on the retention judges of the Indiana Court of Appeals, and local judges in several counties';
const LOCAL_RETENTION =
  "DEADLINE for an incumbent Lake County or St. Joseph County superior court judge whose term ends in 2026 to file a statement with the Indiana Secretary of State stating that the judge wishes to have the question of the judge's retention placed on the 2026 general election ballot.";
const PRIMARY = 'TUESDAY, MAY 5, 2026 PRIMARY ELECTION DAY';
const GENERAL = 'GENERAL ELECTION DAY TUESDAY, NOVEMBER 3, 2026 (IC 3-10-2-1)';
const FIRST_DAY =
  'WEDNESDAY, JANUARY 7, 2026 CAN First day an individual may file a declaration of candidacy with the secretary of state as a major party candidate for nomination to a federal office, a state office, a state legislative office, or a judicial office by a major political party at the 2026 primary election.';
const LAST_DAY =
  'FRIDAY, FEBRUARY 6, 2026 CAN DEADLINE, by noon, Indianapolis time, for a major party candidate for U.S. Representative, state legislative office, judicial office or prosecuting attorney to file a declaration of candidacy with the Indiana Election Division for the 2026 primary election.';
const WITHDRAWAL =
  'FRIDAY, FEBRUARY 13, 2026 CAN DEADLINE, by noon, for an individual to withdraw a declaration of candidacy for the primary. (IC 3-8-2-20)';
const ALLEN_FIRST_DAY =
  'CAN First day an individual may file a declaration of candidacy with the Indiana Election Division for election to the Allen County superior court or the Vanderburgh County superior court at the 2026 general election.';
const ALLEN_LAST_DAY =
  'CAN DEADLINE, by noon, Indianapolis time, for an individual to file a declaration of candidacy for election to the Allen County Superior Court or Vanderburgh County Superior Court at the 2026 general election.';
const PETITION =
  'TUESDAY, JUNE 30, 2026 … CAN DEADLINE, by noon, to file a petition of nomination to place an independent candidate or minor party candidate (other than a Libertarian Party candidate) on the 2026 ballot for election to federal,';
const WRITE_IN =
  'MONDAY, JULY 6, 2026 CAN DEADLINE, by noon, for a person to file a declaration of intent to be a write-in candidate for a federal office, state office, state legislative office, or a judicial office with the Indiana Election Division. The name of a write-in candidate may not be placed on the general election ballot. (IC 3-8-2-2.5; IC 3-8-2-4; IC 3-8-2-5) (Transferred from Friday, July 3, 2026, because of a state observed holiday.)';
const WITHDRAWALS =
  'WEDNESDAY, JULY 15, 2026 … CAN DEADLINE, by noon, for a candidate nominated at the primary election, a party convention, or by petition of nomination to withdraw from the general election ballot for any reason. … CAN DEADLINE, by noon, for a write-in candidate to file a notice of withdrawal in the same office where the declaration of intent to be a write-in candidate had previously been filed.';
const PETITION_FILED =
  'CAN DEADLINE, by noon, for an independent or minor party candidate (other than a Libertarian Party candidate) nominated by petition for a federal, statewide, state legislative, or judicial office to file the petition of nomination with the Indiana Election Division following verification of petition signatures.';

export const fixture: RulesFixture = {
  state: 'IN',
  source: {
    title:
      'Indiana Election Division, 2026 Indiana Election Calendar: Election Administrator’s Edition (revised March 2026)',
    url: 'https://www.in.gov/sos/elections/files/2026-Election-Calendar-Election-Administrators-Edition-Revised-March-2026.pdf',
    retrievedOn: '2026-12-07',
    sha256: 'a506611a7081586a836034f5578ed58cb0226a0a4c043390138cc16ab1ef882b',
  },
  contests: [
    {
      id: 'in-2026-circuit-contests',
      office: inYear(CIRCUIT_JUDGE, 2026),
      year: 2026,
      expect: [
        { date: '2026-05-05', kind: 'primary', party: 'democratic' },
        { date: '2026-05-05', kind: 'primary', party: 'republican' },
        { date: '2026-11-03', kind: 'general', party: null },
      ],
      quote: `${OFFICES} … ${PRIMARY} … ${GENERAL}`,
    },
    {
      id: 'in-2026-small-claims-contests',
      office: SMALL_CLAIMS_JUDGE,
      year: 2026,
      expect: [
        { date: '2026-05-05', kind: 'primary', party: 'democratic' },
        { date: '2026-05-05', kind: 'primary', party: 'republican' },
        { date: '2026-11-03', kind: 'general', party: null },
      ],
      quote: `${OFFICES} … ${PRIMARY} … ${GENERAL}`,
    },
    {
      id: 'in-2026-allen-contests',
      office: inYear(ALLEN_SUPERIOR_JUDGE, 2026),
      year: 2026,
      expect: [{ date: '2026-11-03', kind: 'general', party: null }],
      quote: `${ALLEN_LAST_DAY} … ${GENERAL}`,
    },
    {
      // The 2026 calendar's retention line names the Court of Appeals and local judges only.
      id: 'in-2026-supreme-retention',
      office: SUPREME_COURT_JUSTICE,
      year: 2026,
      expect: [],
      quote: RETENTION,
    },
    {
      id: 'in-2026-appeals-retention',
      office: APPEALS_FOURTH_DISTRICT_JUDGE,
      year: 2026,
      expect: [{ date: '2026-11-03', kind: 'retention', party: null }],
      quote: `${RETENTION} … ${GENERAL}`,
    },
    {
      id: 'in-2026-lake-retention',
      office: inYear(LAKE_SUPERIOR_JUDGE, 2026),
      year: 2026,
      expect: [{ date: '2026-11-03', kind: 'retention', party: null }],
      quote: `${LOCAL_RETENTION} … ${GENERAL}`,
    },
  ],
  cases: [
    {
      id: 'in-2026-primary-circuit',
      office: inYear(CIRCUIT_JUDGE, 2026),
      contest: { date: '2026-05-05', kind: 'primary', party: 'democratic' },
      expect: [
        {
          track: 'party_primary',
          opensOn: '2026-01-07',
          closesOn: '2026-02-06',
          closesTime: '12:00',
          withdrawalDeadline: '2026-02-13',
        },
      ],
      quote: `${FIRST_DAY} … ${LAST_DAY} … ${WITHDRAWAL}`,
    },
    {
      id: 'in-2026-general-circuit',
      office: inYear(CIRCUIT_JUDGE, 2026),
      contest: { date: '2026-11-03', kind: 'general', party: null },
      expect: [
        {
          track: 'independent',
          petitionDue: '2026-06-30',
          closesOn: '2026-07-15',
          closesTime: '12:00',
          withdrawalDeadline: '2026-07-15',
        },
        {
          track: 'write_in',
          closesOn: '2026-07-06',
          closesTime: '12:00',
          withdrawalDeadline: '2026-07-15',
        },
      ],
      quote: `${PETITION} … ${WRITE_IN} … ${WITHDRAWALS} … ${PETITION_FILED}`,
    },
    {
      id: 'in-2026-general-allen',
      office: inYear(ALLEN_SUPERIOR_JUDGE, 2026),
      contest: { date: '2026-11-03', kind: 'general', party: null },
      expect: [
        { track: 'nonpartisan', opensOn: '2026-01-07', closesOn: '2026-02-06', closesTime: '12:00' },
        {
          track: 'write_in',
          closesOn: '2026-07-06',
          closesTime: '12:00',
          withdrawalDeadline: '2026-07-15',
        },
      ],
      quote: `WEDNESDAY, JANUARY 7, 2026 … ${ALLEN_FIRST_DAY} … FRIDAY, FEBRUARY 6, 2026 … ${ALLEN_LAST_DAY} … ${WRITE_IN} … ${WITHDRAWALS}`,
    },
  ],
};
