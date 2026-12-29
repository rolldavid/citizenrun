export const VT_JP_URL =
  'https://outside.vermont.gov/dept/sos/Elections_Division/election_info_resources/candidates/local_office_descriptions/vermont_justices_of_the_peace.pdf';
export const VT_JP_BASELINE_DATE = '2025-12-04';
export const VT_JP_BASELINE_START_YEAR = 2025;
/** End of the 2025-2026 biennial Justice of the Peace term (4 V.S.A. § 491; next term begins Feb 1, 2027). */
export const VT_JP_TERM_END = '2027-01-31';

/** Reading period stays open across biennial turnovers so new-term editions are fetched on Feb 1+. */
export const justicePeriod = (day: string) => day >= '2026-12-20';

/**
 * Parses a biennial Vermont Justice of the Peace heading (e.g. `2027 - 2028 VERMONT JUSTICES OF
 * THE PEACE`) and returns its start/end years and statutory term window (`YYYY-02-01` through
 * `(endYear + 1)-01-31`, 4 V.S.A. § 491).
 */
export function parseVtJusticeHeading(heading: string): {
  readonly startYear: number;
  readonly endYear: number;
  readonly termStart: string;
  readonly termEnd: string;
} | null {
  const match = /^(20\d{2})\s*[-–]\s*(20\d{2})\s+VERMONT JUSTICES OF THE PEACE$/u.exec(
    heading.trim(),
  );
  if (!match?.[1] || !match[2]) return null;
  const startYear = Number(match[1]);
  const endYear = Number(match[2]);
  if (
    !Number.isSafeInteger(startYear) ||
    startYear < VT_JP_BASELINE_START_YEAR ||
    startYear % 2 !== 1 ||
    endYear !== startYear + 1
  ) {
    return null;
  }
  return {
    startYear,
    endYear,
    termStart: `${String(startYear)}-02-01`,
    termEnd: `${String(endYear + 1)}-01-31`,
  };
}

/**
 * Returns the statutory term end (`YYYY-MM-DD`) established by a Vermont Justice of the Peace proof
 * quote, falling back to the 2025-2026 term end (`2027-01-31`) for legacy quotes without a heading.
 */
export function vtJusticeTermEndForQuote(quote: string | null | undefined): string {
  if (!quote) return VT_JP_TERM_END;
  const match = /\b(20\d{2})\s*[-–]\s*(20\d{2})\s+VERMONT JUSTICES OF THE PEACE\b/u.exec(quote);
  if (!match?.[1] || !match[2]) return VT_JP_TERM_END;
  const parsed = parseVtJusticeHeading(`${match[1]} - ${match[2]} VERMONT JUSTICES OF THE PEACE`);
  return parsed?.termEnd ?? VT_JP_TERM_END;
}

// Geographic cross-check for the December 4, 2025 release in vt-justices.ts.
// The 2020 Census (1 V.S.A. § 130) controls the class even when a later
// annual estimate differs. Use the VT PL 94-171 geographic header, 060/00,
// GEOID, NAMELSAD and POP100. Independent cities also match 160/00.
// https://www2.census.gov/programs-surveys/decennial/2020/data/01-Redistricting_File%2D%2DPL_94-171/Vermont/vt2020.pl.zip
// Reviewed non-orange groups only. Omit changes in territory (Essex),
// towns under 1,000, mismatched counties and groups above the legal cap.
// Last column counts printed name cells, including vacancies, never seats.
export const justiceScope: readonly (readonly [
  geoid: string,
  name: string,
  census: number,
  label: string,
  cells: number,
])[] = [
  ['5000108575', 'Bridport town', 1225, 'Bridport', 7],
  ['5000109025', 'Bristol town', 3782, 'Bristol', 12],
  ['5000126300', 'Ferrisburgh town', 2646, 'Ferrisburgh', 10],
  ['5000140075', 'Lincoln town', 1323, 'Lincoln', 7],
  ['5000144350', 'Middlebury town', 9152, 'Middlebury', 15],
  ['5000148700', 'New Haven town', 1683, 'New Haven', 7],
  ['5000153725', 'Orwell town', 1239, 'Orwell', 5],
  ['5000162575', 'Salisbury town', 1221, 'Salisbury', 7],
  ['5000165050', 'Shoreham town', 1260, 'Shoreham', 2],
  ['5000174650', 'Vergennes city', 2553, 'Vergennes', 10],
  ['5000301450', 'Arlington town', 2457, 'Arlington', 7],
  ['5000304825', 'Bennington town', 15333, 'Bennington', 15],
  ['5000317725', 'Dorset town', 2133, 'Dorset', 10],
  ['5000342850', 'Manchester town', 4484, 'Manchester', 12],
  ['5000357025', 'Pownal town', 3258, 'Pownal', 12],
  ['5000371425', 'Sunderland town', 1056, 'Sunderland', 5],
  ['5000385075', 'Winhall town', 1182, 'Winhall', 5],
  ['5000502875', 'Barnet town', 1663, 'Barnet', 7],
  ['5000510450', 'Burke town', 1651, 'Burke', 7],
  ['5000517125', 'Danville town', 2335, 'Danville', 10],
  ['5000531825', 'Hardwick town', 2920, 'Hardwick', 10],
  ['5000541725', 'Lyndon town', 5491, 'Lyndon', 15],
  ['5000561525', 'Ryegate town', 1165, 'Ryegate', 7],
  ['5000562200', 'St. Johnsbury town', 7364, 'Saint Johnsbury', 15],
  ['5000577125', 'Waterford town', 1268, 'Waterford', 7],
  ['5000710675', 'Burlington city', 44743, 'Burlington', 15],
  ['5000713300', 'Charlotte town', 3912, 'Charlotte', 12],
  ['5000714875', 'Colchester town', 17524, 'Colchester', 15],
  ['5000733475', 'Hinesburg town', 4698, 'Hinesburg', 12],
  ['5000734600', 'Huntington town', 1934, 'Huntington', 7],
  ['5000736700', 'Jericho town', 5104, 'Jericho', 12],
  ['5000745250', 'Milton town', 10723, 'Milton', 15],
  ['5000759275', 'Richmond town', 4167, 'Richmond', 12],
  ['5000766175', 'South Burlington city', 20292, 'South Burlington', 15],
  ['5000773975', 'Underhill town', 3129, 'Underhill', 9],
  ['5000784475', 'Williston town', 10103, 'Williston', 15],
  ['5000785150', 'Winooski city', 7997, 'Winooski', 15],
  ['5000941425', 'Lunenburg town', 1246, 'Lunenburg', 3],
  ['5001105425', 'Berkshire town', 1547, 'Berkshire', 6],
  ['5001124925', 'Fairfax town', 5014, 'Fairfax', 12],
  ['5001125225', 'Fairfield town', 2044, 'Fairfield', 7],
  ['5001126500', 'Fletcher town', 1346, 'Fletcher', 7],
  ['5001127100', 'Franklin town', 1363, 'Franklin', 5],
  ['5001127700', 'Georgia town', 4845, 'Georgia', 12],
  ['5001133025', 'Highgate town', 3472, 'Highgate', 6],
  ['5001145850', 'Montgomery town', 1184, 'Montgomery', 7],
  ['5001161675', 'St. Albans city', 6877, 'Saint Albans City', 15],
  ['5001161750', 'St. Albans town', 6988, 'Saint Albans Town', 15],
  ['5001164600', 'Sheldon town', 2136, 'Sheldon', 4],
  ['5001171725', 'Swanton town', 6701, 'Swanton', 15],
  ['5001300860', 'Alburgh town', 2106, 'Alburgh', 6],
  ['5001329275', 'Grand Isle town', 2086, 'Grand Isle', 7],
  ['5001367000', 'South Hero town', 1674, 'South Hero', 7],
  ['5001511500', 'Cambridge town', 3839, 'Cambridge', 9],
  ['5001523500', 'Eden town', 1338, 'Eden', 7],
  ['5001535050', 'Hyde Park town', 3020, 'Hyde Park', 10],
  ['5001546675', 'Morristown town', 5434, 'Morristown', 15],
  ['5001570525', 'Stowe town', 5223, 'Stowe', 12],
  ['5001585375', 'Wolcott town', 1670, 'Wolcott', 7],
  ['5001707375', 'Bradford town', 2790, 'Bradford', 10],
  ['5001713525', 'Chelsea town', 1233, 'Chelsea', 5],
  ['5001715700', 'Corinth town', 1455, 'Corinth', 7],
  ['5001748175', 'Newbury town', 2293, 'Newbury', 10],
  ['5001753425', 'Orange town', 1048, 'Orange', 5],
  ['5001758075', 'Randolph town', 4774, 'Randolph', 12],
  ['5001770675', 'Strafford town', 1094, 'Strafford', 7],
  ['5001772400', 'Thetford town', 2775, 'Thetford', 10],
  ['5001773075', 'Topsham town', 1199, 'Topsham', 5],
  ['5001776750', 'Washington town', 1032, 'Washington', 7],
  ['5001784175', 'Williamstown town', 3515, 'Williamstown', 10],
  ['5001909850', 'Brownington town', 1042, 'Brownington', 5],
  ['5001913150', 'Charleston town', 1021, 'Charleston', 5],
  ['5001916150', 'Coventry town', 1100, 'Coventry', 7],
  ['5001917350', 'Derby town', 4579, 'Derby', 12],
  ['5001935575', 'Irasburg town', 1233, 'Irasburg', 7],
  ['5001948850', 'Newport city', 4455, 'Newport City', 5],
  ['5001973525', 'Troy town', 1722, 'Troy', 7],
  ['5002107750', 'Brandon town', 4129, 'Brandon', 12],
  ['5002111950', 'Castleton town', 4458, 'Castleton', 12],
  ['5002114350', 'Chittenden town', 1237, 'Chittenden', 7],
  ['5002114500', 'Clarendon town', 2412, 'Clarendon', 8],
  ['5002116825', 'Danby town', 1284, 'Danby', 5],
  ['5002125375', 'Fair Haven town', 2736, 'Fair Haven', 10],
  ['5002137685', 'Killington town', 1407, 'Killington', 7],
  ['5002144125', 'Mendon town', 1149, 'Mendon', 7],
  ['5002147200', 'Mount Holly town', 1385, 'Mount Holly', 7],
  ['5002154250', 'Pawlet town', 1424, 'Pawlet', 7],
  ['5002156875', 'Poultney town', 3020, 'Poultney', 12],
  ['5002157250', 'Proctor town', 1763, 'Proctor', 5],
  ['5002161225', 'Rutland city', 15807, 'Rutland City', 15],
  ['5002165275', 'Shrewsbury town', 1096, 'Shrewsbury', 7],
  ['5002175925', 'Wallingford town', 2129, 'Wallingford', 10],
  ['5002182300', 'West Rutland town', 2214, 'West Rutland', 10],
  ['5002303175', 'Barre city', 8491, 'Barre City', 15],
  ['5002303250', 'Barre town', 7923, 'Barre Town', 15],
  ['5002305650', 'Berlin town', 2849, 'Berlin', 10],
  ['5002311350', 'Calais town', 1661, 'Calais', 7],
  ['5002318550', 'Duxbury town', 1413, 'Duxbury', 7],
  ['5002321925', 'East Montpelier town', 2598, 'East Montpelier', 10],
  ['5002325825', 'Fayston town', 1364, 'Fayston', 5],
  ['5002344500', 'Middlesex town', 1779, 'Middlesex', 6],
  ['5002346000', 'Montpelier city', 8074, 'Montpelier', 15],
  ['5002346225', 'Moretown town', 1753, 'Moretown', 7],
  ['5002350275', 'Northfield town', 5918, 'Northfield', 14],
  ['5002355825', 'Plainfield town', 1236, 'Plainfield', 7],
  ['5002375325', 'Waitsfield town', 1844, 'Waitsfield', 7],
  ['5002376525', 'Warren town', 1977, 'Warren', 5],
  ['5002376975', 'Waterbury town', 5331, 'Waterbury', 12],
  ['5002507900', 'Brattleboro town', 12184, 'Brattleboro', 15],
  ['5002517875', 'Dover town', 1798, 'Dover', 5],
  ['5002518325', 'Dummerston town', 1865, 'Dummerston', 7],
  ['5002530925', 'Guilford town', 2120, 'Guilford', 10],
  ['5002536175', 'Jamaica town', 1005, 'Jamaica', 5],
  ['5002540225', 'Londonderry town', 1919, 'Londonderry', 7],
  ['5002543375', 'Marlboro town', 1722, 'Marlboro', 5],
  ['5002548400', 'Newfane town', 1645, 'Newfane', 7],
  ['5002557700', 'Putney town', 2617, 'Putney', 10],
  ['5002573300', 'Townshend town', 1291, 'Townshend', 7],
  ['5002574800', 'Vernon town', 2192, 'Vernon', 10],
  ['5002581400', 'Westminster town', 3016, 'Westminster', 12],
  ['5002583950', 'Whitingham town', 1344, 'Whitingham', 7],
  ['5002584700', 'Wilmington town', 2255, 'Wilmington', 6],
  ['5002705800', 'Bethel town', 1942, 'Bethel', 7],
  ['5002713675', 'Chester town', 3005, 'Chester', 12],
  ['5002732275', 'Hartford town', 10686, 'Hartford', 15],
  ['5002732425', 'Hartland town', 3446, 'Hartland', 12],
  ['5002741275', 'Ludlow town', 2172, 'Ludlow', 10],
  ['5002752900', 'Norwich town', 3612, 'Norwich', 12],
  ['5002760100', 'Rochester town', 1099, 'Rochester', 5],
  ['5002760850', 'Royalton town', 2750, 'Royalton', 10],
  ['5002763775', 'Sharon town', 1560, 'Sharon', 5],
  ['5002769550', 'Springfield town', 9062, 'Springfield', 15],
  ['5002777500', 'Weathersfield town', 2842, 'Weathersfield', 10],
  ['5002783050', 'West Windsor town', 1344, 'West Windsor', 5],
  ['5002784925', 'Windsor town', 3559, 'Windsor', 12],
  ['5002785975', 'Woodstock town', 3005, 'Woodstock', 10],
];
