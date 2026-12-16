// Alaska's Open States district labels to TIGER GEOIDs (D-313). The Senate's twenty districts are
// lettered A to T, and the House's forty are numbered 1 to 40; each Senate district is two House
// districts. Every label of both chambers is in the tables below, the numbered ones included, each
// with the GEOID of the stage 1 district of the same name (`tiger:sldu:0200A`, "State Senate
// District A"; `tiger:sldl:02001`, "State House District 1").

/** Senate label to SLDU GEOID, one row per TIGER SLDU district of the state (20). */
export const AK_SENATE_GEOIDS: Readonly<Record<string, string>> = Object.freeze({
  A: '0200A',
  B: '0200B',
  C: '0200C',
  D: '0200D',
  E: '0200E',
  F: '0200F',
  G: '0200G',
  H: '0200H',
  I: '0200I',
  J: '0200J',
  K: '0200K',
  L: '0200L',
  M: '0200M',
  N: '0200N',
  O: '0200O',
  P: '0200P',
  Q: '0200Q',
  R: '0200R',
  S: '0200S',
  T: '0200T',
});

/** House label to SLDL GEOID, one row per TIGER SLDL district of the state (40). */
export const AK_HOUSE_GEOIDS: Readonly<Record<string, string>> = Object.freeze({
  '1': '02001',
  '2': '02002',
  '3': '02003',
  '4': '02004',
  '5': '02005',
  '6': '02006',
  '7': '02007',
  '8': '02008',
  '9': '02009',
  '10': '02010',
  '11': '02011',
  '12': '02012',
  '13': '02013',
  '14': '02014',
  '15': '02015',
  '16': '02016',
  '17': '02017',
  '18': '02018',
  '19': '02019',
  '20': '02020',
  '21': '02021',
  '22': '02022',
  '23': '02023',
  '24': '02024',
  '25': '02025',
  '26': '02026',
  '27': '02027',
  '28': '02028',
  '29': '02029',
  '30': '02030',
  '31': '02031',
  '32': '02032',
  '33': '02033',
  '34': '02034',
  '35': '02035',
  '36': '02036',
  '37': '02037',
  '38': '02038',
  '39': '02039',
  '40': '02040',
});

/** The GEOID of an Alaska legislative district label, or null for a label of neither chamber. */
export function toGeoid(chamber: 'upper' | 'lower', label: string): string | null {
  const code = label.trim().toUpperCase();
  const table = chamber === 'upper' ? AK_SENATE_GEOIDS : AK_HOUSE_GEOIDS;
  return Object.hasOwn(table, code) ? (table[code] ?? null) : null;
}
