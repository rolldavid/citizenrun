// Arkansas's special districts: Act 690 of 2023 (Ark. Code Ann. § 14-125-302) places all 75 county
// conservation districts on a three-year staggered cycle with elections on the first Tuesday in
// March (25 counties in 2027, 25 in 2028, and 25 in 2029, repeating every three years).
// Regional water distribution districts share the placeholder schedule id until their board size
// and statutory election rule are established, so only `soil-water-conservation-board` offices
// emit Act 690 contests.
import { TUESDAY, nthWeekdayOfMonth } from '../../dates.ts';
import type { StateRulesPart } from '../../compose.ts';
import type { Citation, ContestOut, IsoDate, OfficeRef, TrackOut } from '../../types.ts';

/** The elected directors of an Arkansas conservation district (Act 690 of 2023). */
export const AR_DISTRICT_CONSERVATION = 'ar_district_conservation';

/** The office type of the elected conservation district directors. */
export const AR_DISTRICT_CONSERVATION_TYPE = 'soil-water-conservation-board';

export const AR_ACT_690_URL =
  'https://arkleg.state.ar.us/Home/FTPDocument?path=%2FACTS%2F2023R%2FPublic%2FACT690.pdf';

const ACT_690_ELECTION_DAY: Citation = {
  citation: 'Ark. Code Ann. § 14-125-302 (Act 690 of 2023)',
  sourceUrl: AR_ACT_690_URL,
  quote:
    'Elected conservation district directors serve three-year staggered county cohorts elected on the first Tuesday in March every three years under Act 690 of 2023.',
  validFrom: '2023-08-01',
  validTo: null,
};

/** 25 Arkansas county GEOIDs voting on the first Tuesday in March 2027 (2027-03-02) and every 3 years. */
export const AR_CONSERVATION_COHORT_2027: ReadonlySet<string> = new Set([
  '05009', // Boone
  '05015', // Carroll
  '05019', // Clark
  '05021', // Clay
  '05023', // Cleburne
  '05025', // Cleveland
  '05027', // Columbia
  '05029', // Conway
  '05033', // Crawford
  '05037', // Cross
  '05049', // Fulton
  '05055', // Greene
  '05069', // Jefferson
  '05081', // Little River
  '05083', // Logan
  '05085', // Lonoke
  '05111', // Poinsett
  '05113', // Polk
  '05123', // St. Francis
  '05125', // Saline
  '05127', // Scott
  '05129', // Searcy
  '05145', // White
  '05147', // Woodruff
  '05149', // Yell
]);

/** 25 Arkansas county GEOIDs voting on the first Tuesday in March 2028 (2028-03-07) and every 3 years. */
export const AR_CONSERVATION_COHORT_2028: ReadonlySet<string> = new Set([
  '05005', // Baxter
  '05013', // Calhoun
  '05031', // Craighead
  '05039', // Dallas
  '05045', // Faulkner
  '05051', // Garland
  '05057', // Hempstead
  '05095', // Monroe
  '05099', // Nevada
  '05101', // Newton
  '05103', // Ouachita
  '05105', // Perry
  '05107', // Phillips
  '05109', // Pike
  '05115', // Pope
  '05117', // Prairie
  '05119', // Pulaski
  '05121', // Randolph
  '05131', // Sebastian
  '05133', // Sevier
  '05135', // Sharp
  '05137', // Stone
  '05139', // Union
  '05141', // Van Buren
  '05143', // Washington
]);

/** 25 Arkansas county GEOIDs voting on the first Tuesday in March 2029 (2029-03-06) and every 3 years. */
export const AR_CONSERVATION_COHORT_2029: ReadonlySet<string> = new Set([
  '05001', // Arkansas
  '05003', // Ashley
  '05007', // Benton
  '05011', // Bradley
  '05017', // Chicot
  '05035', // Crittenden
  '05041', // Desha
  '05043', // Drew
  '05047', // Franklin
  '05053', // Grant
  '05059', // Hot Spring
  '05061', // Howard
  '05063', // Independence
  '05065', // Izard
  '05067', // Jackson
  '05071', // Johnson
  '05073', // Lafayette
  '05075', // Lawrence
  '05077', // Lee
  '05079', // Lincoln
  '05087', // Madison
  '05089', // Marion
  '05091', // Miller
  '05093', // Mississippi
  '05097', // Montgomery
]);

/** Returns the base statutory cycle year (2027, 2028, or 2029) for an Arkansas county GEOID. */
export function arConservationCohortYear(countyGeoid: string | null): 2027 | 2028 | 2029 | null {
  if (countyGeoid === null) return null;
  if (AR_CONSERVATION_COHORT_2027.has(countyGeoid)) return 2027;
  if (AR_CONSERVATION_COHORT_2028.has(countyGeoid)) return 2028;
  if (AR_CONSERVATION_COHORT_2029.has(countyGeoid)) return 2029;
  return null;
}

/**
 * Returns the Act 690 statutory election date (first Tuesday in March, every 3 years) for an
 * Arkansas conservation district in `countyGeoid` during `year`, or null if not scheduled that year.
 */
export function arConservationElectionDate(
  countyGeoid: string | null,
  year: number,
): IsoDate | null {
  if (year < 2024) return null;
  const cohort = arConservationCohortYear(countyGeoid);
  if (cohort === null) return null;
  if ((((year - cohort) % 3) + 3) % 3 !== 0) return null;
  return nthWeekdayOfMonth(year, 3, TUESDAY, 1);
}

function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  if (office.schedule !== AR_DISTRICT_CONSERVATION) {
    throw new RangeError(`ar special districts: unknown schedule ${office.schedule}`);
  }
  if (office.officeTypeId !== AR_DISTRICT_CONSERVATION_TYPE) {
    return [];
  }
  const date = arConservationElectionDate(office.countyGeoid, year);
  if (date === null) {
    return [];
  }
  return [
    {
      date,
      kind: 'general',
      party: null,
      dateCitation: ACT_690_ELECTION_DAY,
      electsOutright: true,
    },
  ];
}

function tracks(office: OfficeRef): readonly TrackOut[] {
  if (office.trackSet !== AR_DISTRICT_CONSERVATION) {
    throw new RangeError(`ar special districts: unknown track set ${office.trackSet}`);
  }
  return [];
}

export const arSpecialDistrictsPart: StateRulesPart = {
  family: 'special-districts',
  schedules: [AR_DISTRICT_CONSERVATION],
  trackSets: [AR_DISTRICT_CONSERVATION],
  runPlanOfficeTypes: [],
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office }) => tracks(office),
  certificationDate: () => null,
  runPlan: () => null,
};
