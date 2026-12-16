// The court offices the courts family's fixtures run the rules on, with every OfficeRef key the part
// reads: appellate seats on their retention schedule, district judges on a county union or on one
// county, and associate district judges.
import type { RulesFixture } from '../../../types.ts';

export type FixtureOffice = RulesFixture['contests'][number]['office'];

function retentionSeat(templateKey: string): FixtureOffice {
  return {
    templateKey,
    officeTypeId: 'state-appellate-judge',
    jurisdictionKind: 'state',
    schedule: 'ok_court_retention',
    trackSet: 'ok_court_retention',
    termYears: 6,
    staggerGroup: null,
    countyGeoid: null,
    partisan: false,
    payAnnualCents: null,
    population: null,
  };
}

function trialJudge(templateKey: string, countyGeoid: string | null): FixtureOffice {
  return {
    templateKey,
    officeTypeId: 'trial-judge',
    jurisdictionKind: countyGeoid === null ? 'state' : 'county',
    schedule: 'ok_court_district',
    trackSet: 'ok_court_district',
    termYears: 4,
    staggerGroup: null,
    countyGeoid,
    partisan: false,
    payAnnualCents: null,
    population: null,
  };
}

/** Supreme Court seats up in 2022, 2024 and 2026 (2024 Terms of Office: 2028, 2024, 2026). */
export const SUPREME_COURT_2 = retentionSeat('supreme-court-justice-district-2');
export const SUPREME_COURT_3 = retentionSeat('supreme-court-justice-district-3');
export const SUPREME_COURT_1 = retentionSeat('supreme-court-justice-district-1');
/** Court of Criminal Appeals seats up in 2024 and 2026. */
export const CRIMINAL_APPEALS_4 = retentionSeat('court-of-criminal-appeals-judge-district-4');
export const CRIMINAL_APPEALS_2 = retentionSeat('court-of-criminal-appeals-judge-district-2');
/** Court of Civil Appeals seats up in 2022, 2024 and 2026. */
export const CIVIL_APPEALS_3_1 = retentionSeat('court-of-civil-appeals-judge-district-3-office-1');
export const CIVIL_APPEALS_5_1 = retentionSeat('court-of-civil-appeals-judge-district-5-office-1');
export const CIVIL_APPEALS_1_1 = retentionSeat('court-of-civil-appeals-judge-district-1-office-1');

/** District 7, Office 5: Oklahoma County (40109), nominated and elected at large in it. */
export const DISTRICT_7_OFFICE_5 = trialJudge('district-judge-district-7-office-5', '40109');
/** District 14, Office 1: the Pawnee and Tulsa county union, nominated from one county. */
export const DISTRICT_14_OFFICE_1 = trialJudge('district-judge-district-14-office-1', null);
/** District 21, Office 1: the Cleveland, Garvin and McClain county union, nominated at large. */
export const DISTRICT_21_OFFICE_1 = trialJudge('district-judge-district-21-office-1', null);
/** The associate district judge of Tulsa County (40143). */
export const TULSA_ASSOCIATE_JUDGE = trialJudge('associate-district-judge', '40143');

export const RETENTION_FIXTURE_OFFICES: readonly FixtureOffice[] = [
  SUPREME_COURT_1,
  SUPREME_COURT_2,
  SUPREME_COURT_3,
  CRIMINAL_APPEALS_2,
  CRIMINAL_APPEALS_4,
  CIVIL_APPEALS_1_1,
  CIVIL_APPEALS_3_1,
  CIVIL_APPEALS_5_1,
];

export const TRIAL_FIXTURE_OFFICES: readonly FixtureOffice[] = [
  DISTRICT_7_OFFICE_5,
  DISTRICT_14_OFFICE_1,
  DISTRICT_21_OFFICE_1,
  TULSA_ASSOCIATE_JUDGE,
];
