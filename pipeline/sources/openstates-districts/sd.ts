// South Dakota's Open States district labels to TIGER GEOIDs (D-313). Senate labels are the
// numbers 1 to 35. Each House district elects two members on one ballot, except districts 26 and
// 28, which are each split into two single-member districts lettered A and B; the table below
// gives each House label the SLDL GEOID whose TIGER code and name match it in stage 1's districts
// (`tiger:sldl:4626A`, "State House District 26A"). A bare 26 or 28 names no House district.

/** Senate label to SLDU GEOID, one row per TIGER SLDU district of the state (35). */
export const SD_SENATE_GEOIDS: Readonly<Record<string, string>> = Object.freeze({
  '1': '46001',
  '2': '46002',
  '3': '46003',
  '4': '46004',
  '5': '46005',
  '6': '46006',
  '7': '46007',
  '8': '46008',
  '9': '46009',
  '10': '46010',
  '11': '46011',
  '12': '46012',
  '13': '46013',
  '14': '46014',
  '15': '46015',
  '16': '46016',
  '17': '46017',
  '18': '46018',
  '19': '46019',
  '20': '46020',
  '21': '46021',
  '22': '46022',
  '23': '46023',
  '24': '46024',
  '25': '46025',
  '26': '46026',
  '27': '46027',
  '28': '46028',
  '29': '46029',
  '30': '46030',
  '31': '46031',
  '32': '46032',
  '33': '46033',
  '34': '46034',
  '35': '46035',
});

/** House label to SLDL GEOID, one row per TIGER SLDL district of the state (37). */
export const SD_HOUSE_GEOIDS: Readonly<Record<string, string>> = Object.freeze({
  '1': '46001',
  '2': '46002',
  '3': '46003',
  '4': '46004',
  '5': '46005',
  '6': '46006',
  '7': '46007',
  '8': '46008',
  '9': '46009',
  '10': '46010',
  '11': '46011',
  '12': '46012',
  '13': '46013',
  '14': '46014',
  '15': '46015',
  '16': '46016',
  '17': '46017',
  '18': '46018',
  '19': '46019',
  '20': '46020',
  '21': '46021',
  '22': '46022',
  '23': '46023',
  '24': '46024',
  '25': '46025',
  '26A': '4626A',
  '26B': '4626B',
  '27': '46027',
  '28A': '4628A',
  '28B': '4628B',
  '29': '46029',
  '30': '46030',
  '31': '46031',
  '32': '46032',
  '33': '46033',
  '34': '46034',
  '35': '46035',
});

/** The GEOID of a South Dakota legislative district label, or null for a label of neither chamber. */
export function toGeoid(chamber: 'upper' | 'lower', label: string): string | null {
  const code = label.trim().toUpperCase();
  const table = chamber === 'upper' ? SD_SENATE_GEOIDS : SD_HOUSE_GEOIDS;
  return Object.hasOwn(table, code) ? (table[code] ?? null) : null;
}
