// The fixture offices of Wyoming's special-district family, as the fragment's entries give them.
import type { OfficeRef } from '../../../types.ts';

export type FixtureOffice = Partial<OfficeRef> &
  Pick<OfficeRef, 'templateKey' | 'officeTypeId' | 'schedule' | 'trackSet'>;

function office(
  templateKey: string,
  officeTypeId: string,
  schedule: string,
  termYears: number | null,
): FixtureOffice {
  return {
    templateKey,
    officeTypeId,
    jurisdictionKind: 'special_district',
    countyGeoid: null,
    partisan: false,
    schedule,
    trackSet: schedule,
    staggerGroup: null,
    termYears,
    payAnnualCents: null,
    population: null,
  };
}

/** Senior citizen service district trustees: the general election (W.S. 18-15-105(b)). */
export const SENIOR_TRUSTEE = office(
  'senior-citizen-service-district-trustees',
  'special-district-other',
  'wy_district_senior',
  4,
);
/** Water and sewer district directors: the district's own day (W.S. 22-29-112(a)). */
export const WATER_SEWER_DIRECTOR = office(
  'water-sewer-district-directors',
  'water-district-board',
  'wy_district_director',
  4,
);
/** Hospital district trustees. */
export const HOSPITAL_TRUSTEE = office(
  'hospital-district-trustees',
  'hospital-district-board',
  'wy_district_director',
  4,
);
/** Conservation district supervisors. */
export const CONSERVATION_SUPERVISOR = office(
  'conservation-district-supervisors',
  'soil-water-conservation-board',
  'wy_district_director',
  4,
);
/** Cemetery district trustees: no stated term. */
export const CEMETERY_TRUSTEE = office(
  'cemetery-district-trustees',
  'special-district-other',
  'wy_district_director',
  null,
);
