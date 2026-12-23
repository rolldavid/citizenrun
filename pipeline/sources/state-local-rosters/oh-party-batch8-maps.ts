// Reviewed one-to-one board-label to 2020 voting-district crosswalks for
// Highland and Muskingum County Boards of Elections on lookup.boe.ohio.gov.
// Multi-precinct wards and townships are withheld.
export type OhioBatch8Precinct = { readonly seat: string; readonly district: string };

function build(
  entries: readonly (readonly [string, string, string])[],
): ReadonlyMap<string, OhioBatch8Precinct> {
  return new Map<string, OhioBatch8Precinct>(
    entries.map(([key, seat, geoid]) => [key, { seat, district: 'tiger:vtd:' + geoid }]),
  );
}

// 39071 Highland County (all 31 actual 2020 voting districts, 1-to-1)
export const HIGHLAND_PRECINCTS = build([
  ['BRUSHCREEK', 'BRUSHCREEK', '39071036AAQ'],
  ['CLAY', 'CLAY', '39071036AAS'],
  ['CONCORD', 'CONCORD', '39071036AAT'],
  ['DODSON', 'DODSON', '39071036AAU'],
  ['FAIRFIELD EAST', 'FAIRFIELD E', '39071036AAX'],
  ['FAIRFIELD WEST', 'FAIRFIELD W', '39071036AAY'],
  ['GREENFIELD NORTH', 'GREENFIELD N', '39071036AAB'],
  ['GREENFIELD SOUTH', 'GREENFIELD S', '39071036AAF'],
  ['HAMER', 'HAMER', '39071036ABB'],
  ['HILLSBORO NORTHEAST', 'HILLSBORO NE', '39071036AAI'],
  ['HILLSBORO NORTHWEST', 'HILLSBORO NW', '39071036AAJ'],
  ['HILLSBORO SOUTHEAST', 'HILLSBORO SE', '39071036AAL'],
  ['HILLSBORO SOUTHWEST A', 'HILLSBORO SW-A', '39071036AAN'],
  ['HILLSBORO SOUTHWEST B', 'HILLSBORO SW-B', '39071036AAO'],
  ['JACKSON', 'JACKSON', '39071036ABC'],
  ['LEESBURG', 'LEESBURG', '39071036AAZ'],
  ['LIBERTY NORTHEAST', 'LIBERTY NE', '39071036ABD'],
  ['LIBERTY NORTHWEST', 'LIBERTY NW', '39071036ABE'],
  ['LIBERTY SOUTH', 'LIBERTY S', '39071036ABF'],
  ['LYNCHBURG', 'LYNCHBURG', '39071036AAV'],
  ['MADISON', 'MADISON', '39071036ABG'],
  ['MARSHALL', 'MARSHALL', '39071036ABI'],
  ['NEW MARKET', 'NEW MARKET', '39071036ABJ'],
  ['PAINT NORTH', 'PAINT N', '39071036ABL'],
  ['PAINT SOUTHEAST', 'PAINT SE', '39071036ABM'],
  ['PAINT SOUTHWEST', 'PAINT SW', '39071036ABN'],
  ['PENN', 'PENN', '39071036ABO'],
  ['SALEM', 'SALEM', '39071036ABP'],
  ['UNION', 'UNION', '39071036ABQ'],
  ['WASHINGTON', 'WASHINGTON', '39071036ABR'],
  ['WHITEOAK', 'WHITEOAK', '39071036ABT'],
]);

// 39119 Muskingum County (14 single-precinct 1-to-1 townships; multi-precinct
// wards and split townships are withheld)
export const MUSKINGUM_PRECINCTS = build([
  ['ADAMS', 'ADAMS', '39119060AAX'],
  ['BLUE ROCK', 'BLUE ROCK', '39119060AAY'],
  ['BRUSH CREEK', 'BRUSH CREEK', '39119060AAZ'],
  ['CASS', 'CASS', '39119060ABB'],
  ['CLAY', 'CLAY', '39119060ABC'],
  ['HARRISON', 'HARRISON', '39119060ABN'],
  ['HIGHLAND', 'HIGHLAND', '39119060ABP'],
  ['JACKSON', 'JACKSON', '39119060ABU'],
  ['MADISON', 'MADISON', '39119060ABZ'],
  ['MEIGS', 'MEIGS', '39119060ACA'],
  ['MONROE', 'MONROE', '39119060ACB'],
  ['RICH HILL', 'RICH HILL', '39119060ACM'],
  ['SALEM', 'SALEM', '39119060ACN'],
  ['SALT CREEK', 'SALT CREEK', '39119060ACO'],
]);
