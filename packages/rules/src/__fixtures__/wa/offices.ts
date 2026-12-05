// The fixture offices of Washington's fixtures: only the keys the module reads. The term is the
// office's own (RCW), which the module reads to give an office its schedule's years (D-923).
type Office = {
  readonly templateKey: string;
  readonly officeTypeId: string;
  readonly schedule: string;
  readonly trackSet: string;
  readonly termYears: number;
};

function office(
  templateKey: string,
  officeTypeId: string,
  schedule: string,
  termYears: number,
): Office {
  return { templateKey, officeTypeId, schedule, trackSet: 'wa_filing_week', termYears };
}

export const GOVERNOR = office('governor', 'governor', 'wa_state_general', 4);
export const US_HOUSE = office('us-house', 'us-house', 'wa_state_general', 2);
export const STATE_SENATE = office('state-senate', 'state-senate', 'wa_state_general', 4);
export const STATE_HOUSE = office('state-house', 'state-house', 'wa_state_general', 2);
export const SUPERIOR_COURT = office('superior-court-judge', 'trial-judge', 'wa_state_general', 4);
/** A superior court on the RCW 2.08.060 cycle, keyed by its judicial district as the template keys it. */
export const SUPERIOR_COURT_THURSTON = office(
  'superior-court-thurston',
  'trial-judge',
  'wa_superior_court',
  4,
);
/** A county's district court on the RCW 3.34.050 cycle. */
export const DISTRICT_COURT = office('district-court-judge', 'trial-judge', 'wa_district_court', 4);
export const COUNTY_COMMISSIONER = office(
  'county-commissioner',
  'county-commission',
  'wa_county_general',
  4,
);
export const SHERIFF = office('sheriff', 'sheriff', 'wa_county_general', 4);
export const PRECINCT_COMMITTEE_OFFICER = office(
  'precinct-committee-officer',
  'party-precinct-committee',
  'wa_state_primary',
  2,
);
export const CITY_COUNCIL = office('city-council', 'city-council', 'wa_local_odd_year', 4);
export const MAYOR = office('mayor', 'mayor', 'wa_local_odd_year', 4);
export const SCHOOL_DIRECTOR = office('school-director', 'school-board', 'wa_local_odd_year', 4);
export const FIRE_COMMISSIONER = office(
  'fire-commissioner',
  'fire-district-board',
  'wa_local_odd_year',
  6,
);
export const WATER_SEWER_COMMISSIONER = office(
  'water-sewer-commissioner',
  'water-district-board',
  'wa_local_odd_year',
  6,
);
export const HOSPITAL_COMMISSIONER = office(
  'hospital-commissioner',
  'hospital-district-board',
  'wa_local_odd_year',
  6,
);
