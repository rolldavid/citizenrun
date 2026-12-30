// South Carolina school board office-text mapping table for State Election Commission Candidate
// Tracking and Clarity statewide results.
//
// Maps every printed office text and associated county string onto its canonical school district
// and seat label, handling:
// - Two-digit district-plus-area codes in Dorchester (21–27 = District 2 Seats 1–7, 41–45 =
//   District 4 Seats 1–5), Richland (11–14 = District 1 Districts 1–4), Spartanburg (51–53 =
//   District 5 Areas 1–3, 71–75 = District 7 Areas 1–5), and Florence (55 = District 5 At Large).
// - Greenwood District 52 (Ninety Six) vs Greenwood District 50 (single-member Districts 1–8).
// - York County's four named districts (Clover, Fort Mill, Rock Hill, York).
// - Greenville County's numbered areas (17–28), Laurens Districts 55/56, Lexington 1–4 and
//   Lexington-Richland 5, Saluda 1, and Barnwell County School District (consolidated 5-member
//   board; pre-consolidation 2022 Districts 6–7 excluded).
// - Explicit exclusion of Charleston Constituent School Boards (abolished July 1, 2025),
//   appointed Dillon School Districts 3 and 4, and the Anderson County Board of Education
//   (no countywide school-board office on the Anderson County unit).
import { words } from './types.ts';

export type ScSchoolDistrictSpec = {
  readonly key: string;
  readonly name: string;
  readonly aliases: readonly string[];
  readonly county: string;
  readonly unitKind: 'school_district' | 'county';
  readonly boardSize: number | null;
  readonly partisan: boolean;
};

export type ParsedScSchoolOffice = {
  readonly districtKey: string;
  readonly districtName: string;
  readonly aliases: readonly string[];
  readonly unitKind: 'school_district' | 'county';
  readonly county: string;
  readonly officeTitle: string;
  readonly bodyName: string;
  readonly seat: string;
  readonly isAtLarge: boolean;
  readonly isMultiMember: boolean;
  readonly seatCapacity: number | null;
  readonly isUnexpired: boolean;
  readonly partisan: boolean;
  readonly boardSize: number | null;
};

export type ScLocalElection = {
  readonly id: string;
  readonly year: number;
  readonly date: string;
  readonly label: string;
  readonly scope: 'school' | 'water';
};

/**
 * Verified South Carolina off-cycle and local school/water election IDs in Candidate Tracking
 * (newest first within each board cycle). Covers Cherokee (Aug), Marion (Apr + Nov special),
 * Florence 2 (Mar), Florence 3 & 5 (Nov), Spartanburg 1–7 (odd-year Nov), Greenwood 52 / Ninety
 * Six (May), and Spartanburg Metro B Water District (May).
 */
export const SC_EC_LOCAL_WINNER_ELECTIONS: readonly ScLocalElection[] = [
  {
    id: '22769',
    year: 2026,
    date: '2026-11-03',
    label: '2026 Marion Board of Education Special Election',
    scope: 'school',
  },
  {
    id: '22648',
    year: 2026,
    date: '2026-11-03',
    label: '2026 Florence School District 3 General Election',
    scope: 'school',
  },
  {
    id: '22649',
    year: 2026,
    date: '2026-11-03',
    label: '2026 Florence School District 5 General Election',
    scope: 'school',
  },
  {
    id: '22658',
    year: 2026,
    date: '2026-08-11',
    label: '2026 Cherokee County School Board General Election',
    scope: 'school',
  },
  {
    id: '22670',
    year: 2026,
    date: '2026-05-12',
    label: '2026 Spartanburg Metro B Water District General Election',
    scope: 'water',
  },
  {
    id: '22645',
    year: 2026,
    date: '2026-04-14',
    label: '2026 Marion County Board of Education General Election',
    scope: 'school',
  },
  {
    id: '22715',
    year: 2026,
    date: '2026-03-19',
    label: '2026 Florence School District 2 General Election',
    scope: 'school',
  },
  {
    id: '22320',
    year: 2025,
    date: '2025-11-04',
    label: '2025 Spartanburg County School Board General Election',
    scope: 'school',
  },
  {
    id: '22539',
    year: 2025,
    date: '2025-11-04',
    label: '2025 Florence School District 5 General Election',
    scope: 'school',
  },
  {
    id: '22576',
    year: 2025,
    date: '2025-11-04',
    label: '2025 Florence School District 5 At-Large Election',
    scope: 'school',
  },
  {
    id: '22301',
    year: 2025,
    date: '2025-05-13',
    label: '2025 Ninety Six School Board General Election',
    scope: 'school',
  },
  {
    id: '22178',
    year: 2024,
    date: '2024-08-13',
    label: '2024 Cherokee County School Board General Election',
    scope: 'school',
  },
  {
    id: '22160',
    year: 2024,
    date: '2024-05-14',
    label: '2024 Spartanburg Metro B Water District General Election',
    scope: 'water',
  },
  {
    id: '22108',
    year: 2024,
    date: '2024-05-14',
    label: '2024 Ninety Six School Board General Election',
    scope: 'school',
  },
  {
    id: '22142',
    year: 2024,
    date: '2024-04-09',
    label: '2024 Marion County School Board General Election',
    scope: 'school',
  },
  {
    id: '22194',
    year: 2024,
    date: '2024-03-21',
    label: '2024 Florence School District 2 General Election',
    scope: 'school',
  },
  {
    id: '21867',
    year: 2023,
    date: '2023-11-07',
    label: '2023 Spartanburg County School Board General Election',
    scope: 'school',
  },
  {
    id: '21916',
    year: 2023,
    date: '2023-11-07',
    label: '2023 Florence School District 5 General Election',
    scope: 'school',
  },
];

/** Appointed South Carolina school districts that must never receive elected trustee rows. */
export const SC_APPOINTED_SCHOOL_DISTRICTS: ReadonlySet<string> = new Set([
  'dillon county school district 3',
  'dillon school district 3',
  'dillon 3',
  'dillon county school district 4',
  'dillon school district 4',
  'dillon 4',
]);

function countyDistrict(
  slug: string,
  countyBase: string,
  boardSize: number | null,
  options?: {
    readonly partisan?: boolean;
    readonly aliases?: readonly string[];
    readonly name?: string;
  },
): ScSchoolDistrictSpec {
  const name = options?.name ?? `${countyBase} County School District`;
  return {
    key: slug,
    name,
    aliases: options?.aliases ?? [`${countyBase} County School District`],
    county: `${countyBase} County`,
    unitKind: 'school_district',
    boardSize,
    partisan: options?.partisan === true,
  };
}

/**
 * Canonical catalog of South Carolina's 70 elected school boards, keyed to exact Census
 * jurisdiction names with alternate County/local spellings preserved in `aliases`.
 */
export const SC_SCHOOL_DISTRICTS: Readonly<Record<string, ScSchoolDistrictSpec>> = Object.freeze({
  abbeville: countyDistrict('abbeville', 'Abbeville', 9),
  aiken: countyDistrict('aiken', 'Aiken', 9, {
    aliases: ['Aiken County School District', 'Aiken County Public School District'],
  }),
  allendale: countyDistrict('allendale', 'Allendale', 5),
  'anderson-1': {
    key: 'anderson-1',
    name: 'Anderson School District 1',
    aliases: ['Anderson School District 1', 'Anderson County School District 1'],
    county: 'Anderson County',
    unitKind: 'school_district',
    boardSize: 7,
    partisan: false,
  },
  'anderson-2': {
    key: 'anderson-2',
    name: 'Anderson School District 2',
    aliases: ['Anderson School District 2', 'Anderson County School District 2'],
    county: 'Anderson County',
    unitKind: 'school_district',
    boardSize: 7,
    partisan: false,
  },
  'anderson-3': {
    key: 'anderson-3',
    name: 'Anderson School District 3',
    aliases: ['Anderson School District 3', 'Anderson County School District 3'],
    county: 'Anderson County',
    unitKind: 'school_district',
    boardSize: 5,
    partisan: false,
  },
  'anderson-4': {
    key: 'anderson-4',
    name: 'Anderson School District 4',
    aliases: ['Anderson School District 4', 'Anderson County School District 4'],
    county: 'Anderson County',
    unitKind: 'school_district',
    boardSize: 5,
    partisan: false,
  },
  'anderson-5': {
    key: 'anderson-5',
    name: 'Anderson School District 5',
    aliases: ['Anderson School District 5', 'Anderson County School District 5'],
    county: 'Anderson County',
    unitKind: 'school_district',
    boardSize: 9,
    partisan: false,
  },
  bamberg: countyDistrict('bamberg', 'Bamberg', 9),
  barnwell: countyDistrict('barnwell', 'Barnwell', 5),
  beaufort: countyDistrict('beaufort', 'Beaufort', 11),
  berkeley: countyDistrict('berkeley', 'Berkeley', 9),
  calhoun: countyDistrict('calhoun', 'Calhoun', 5, {
    aliases: ['Calhoun County School District', 'Calhoun County Public Schools'],
  }),
  charleston: countyDistrict('charleston', 'Charleston', 9),
  cherokee: countyDistrict('cherokee', 'Cherokee', 9),
  chester: countyDistrict('chester', 'Chester', 7),
  chesterfield: countyDistrict('chesterfield', 'Chesterfield', 9),
  clarendon: countyDistrict('clarendon', 'Clarendon', 9),
  colleton: countyDistrict('colleton', 'Colleton', 7),
  darlington: countyDistrict('darlington', 'Darlington', 8),
  'dorchester-2': {
    key: 'dorchester-2',
    name: 'Dorchester School District 2',
    aliases: ['Dorchester School District 2', 'Dorchester County School District 2'],
    county: 'Dorchester County',
    unitKind: 'school_district',
    boardSize: 7,
    partisan: false,
  },
  'dorchester-4': {
    key: 'dorchester-4',
    name: 'Dorchester School District 4',
    aliases: ['Dorchester School District 4', 'Dorchester County School District 4'],
    county: 'Dorchester County',
    unitKind: 'school_district',
    boardSize: 5,
    partisan: false,
  },
  edgefield: countyDistrict('edgefield', 'Edgefield', 7),
  fairfield: countyDistrict('fairfield', 'Fairfield', 7),
  'florence-1': {
    key: 'florence-1',
    name: 'Florence School District 1',
    aliases: [
      'Florence School District 1',
      'Florence County School District 1',
      'Florence 1 Schools',
    ],
    county: 'Florence County',
    unitKind: 'school_district',
    boardSize: 9,
    partisan: false,
  },
  'florence-2': {
    key: 'florence-2',
    name: 'Florence School District 2',
    aliases: ['Florence School District 2', 'Florence County School District 2'],
    county: 'Florence County',
    unitKind: 'school_district',
    boardSize: 5,
    partisan: false,
  },
  'florence-3': {
    key: 'florence-3',
    name: 'Florence School District 3',
    aliases: ['Florence School District 3', 'Florence County School District 3'],
    county: 'Florence County',
    unitKind: 'school_district',
    boardSize: 7,
    partisan: false,
  },
  'florence-5': {
    key: 'florence-5',
    name: 'Florence School District 5',
    aliases: ['Florence School District 5', 'Florence County School District 5'],
    county: 'Florence County',
    unitKind: 'school_district',
    boardSize: 7,
    partisan: false,
  },
  georgetown: countyDistrict('georgetown', 'Georgetown', 9),
  greenville: countyDistrict('greenville', 'Greenville', 12),
  'greenwood-50': {
    key: 'greenwood-50',
    name: 'Greenwood School District 50',
    aliases: ['Greenwood School District 50', 'Greenwood County School District 50'],
    county: 'Greenwood County',
    unitKind: 'school_district',
    boardSize: 9,
    partisan: false,
  },
  'greenwood-52': {
    key: 'greenwood-52',
    name: 'Greenwood School District 52',
    aliases: [
      'Greenwood School District 52',
      'Greenwood County School District 52',
      'Ninety Six School District',
    ],
    county: 'Greenwood County',
    unitKind: 'school_district',
    boardSize: 5,
    partisan: false,
  },
  'ware-shoals': {
    key: 'ware-shoals',
    name: 'Greenwood School District 51',
    aliases: [
      'Greenwood School District 51',
      'Greenwood County School District 51',
      'Ware Shoals School District',
      'Ware Shoals School District 51',
    ],
    county: 'Greenwood County',
    unitKind: 'school_district',
    boardSize: null,
    partisan: false,
  },
  hampton: countyDistrict('hampton', 'Hampton', 7),
  horry: countyDistrict('horry', 'Horry', 12, { partisan: true }),
  jasper: countyDistrict('jasper', 'Jasper', 9),
  kershaw: countyDistrict('kershaw', 'Kershaw', 9),
  lancaster: countyDistrict('lancaster', 'Lancaster', 7),
  'laurens-55': {
    key: 'laurens-55',
    name: 'Laurens School District 55',
    aliases: ['Laurens School District 55', 'Laurens County School District 55'],
    county: 'Laurens County',
    unitKind: 'school_district',
    boardSize: 7,
    partisan: false,
  },
  'laurens-56': {
    key: 'laurens-56',
    name: 'Laurens School District 56',
    aliases: ['Laurens School District 56', 'Laurens County School District 56'],
    county: 'Laurens County',
    unitKind: 'school_district',
    boardSize: 7,
    partisan: false,
  },
  lee: countyDistrict('lee', 'Lee', 7, { partisan: true }),
  'lexington-1': {
    key: 'lexington-1',
    name: 'Lexington School District 1',
    aliases: ['Lexington School District 1', 'Lexington County School District 1'],
    county: 'Lexington County',
    unitKind: 'school_district',
    boardSize: 7,
    partisan: false,
  },
  'lexington-2': {
    key: 'lexington-2',
    name: 'Lexington School District 2',
    aliases: ['Lexington School District 2', 'Lexington County School District 2'],
    county: 'Lexington County',
    unitKind: 'school_district',
    boardSize: 7,
    partisan: false,
  },
  'lexington-3': {
    key: 'lexington-3',
    name: 'Lexington School District 3',
    aliases: ['Lexington School District 3', 'Lexington County School District 3'],
    county: 'Lexington County',
    unitKind: 'school_district',
    boardSize: 7,
    partisan: false,
  },
  'lexington-4': {
    key: 'lexington-4',
    name: 'Lexington School District 4',
    aliases: ['Lexington School District 4', 'Lexington County School District 4'],
    county: 'Lexington County',
    unitKind: 'school_district',
    boardSize: 7,
    partisan: false,
  },
  'lexington-richland-5': {
    key: 'lexington-richland-5',
    name: 'Lexington School District 5',
    aliases: [
      'Lexington School District 5',
      'Lexington-Richland School District 5',
      'Lexington and Richland Counties School District 5',
      'Lexington County School District 5',
    ],
    county: 'Lexington County',
    unitKind: 'school_district',
    boardSize: 7,
    partisan: false,
  },
  marion: countyDistrict('marion', 'Marion', 7, {
    name: 'Marion School District 10',
    aliases: ['Marion School District 10', 'Marion County School District'],
  }),
  marlboro: countyDistrict('marlboro', 'Marlboro', 9),
  mccormick: countyDistrict('mccormick', 'McCormick', 7),
  newberry: countyDistrict('newberry', 'Newberry', 7),
  oconee: countyDistrict('oconee', 'Oconee', 5),
  orangeburg: countyDistrict('orangeburg', 'Orangeburg', 9),
  pickens: countyDistrict('pickens', 'Pickens', 6),
  'richland-1': {
    key: 'richland-1',
    name: 'Richland School District 1',
    aliases: ['Richland School District 1', 'Richland County School District 1'],
    county: 'Richland County',
    unitKind: 'school_district',
    boardSize: 7,
    partisan: false,
  },
  'richland-2': {
    key: 'richland-2',
    name: 'Richland School District 2',
    aliases: ['Richland School District 2', 'Richland County School District 2'],
    county: 'Richland County',
    unitKind: 'school_district',
    boardSize: 7,
    partisan: false,
  },
  saluda: countyDistrict('saluda', 'Saluda', 7, {
    aliases: ['Saluda County School District', 'Saluda County School District 1'],
  }),
  'spartanburg-1': {
    key: 'spartanburg-1',
    name: 'Spartanburg School District 1',
    aliases: ['Spartanburg School District 1', 'Spartanburg County School District 1'],
    county: 'Spartanburg County',
    unitKind: 'school_district',
    boardSize: 9,
    partisan: false,
  },
  'spartanburg-2': {
    key: 'spartanburg-2',
    name: 'Spartanburg School District 2',
    aliases: ['Spartanburg School District 2', 'Spartanburg County School District 2'],
    county: 'Spartanburg County',
    unitKind: 'school_district',
    boardSize: 9,
    partisan: false,
  },
  'spartanburg-3': {
    key: 'spartanburg-3',
    name: 'Spartanburg School District 3',
    aliases: ['Spartanburg School District 3', 'Spartanburg County School District 3'],
    county: 'Spartanburg County',
    unitKind: 'school_district',
    boardSize: 9,
    partisan: false,
  },
  'spartanburg-4': {
    key: 'spartanburg-4',
    name: 'Spartanburg School District 4',
    aliases: ['Spartanburg School District 4', 'Spartanburg County School District 4'],
    county: 'Spartanburg County',
    unitKind: 'school_district',
    boardSize: 9,
    partisan: false,
  },
  'spartanburg-5': {
    key: 'spartanburg-5',
    name: 'Spartanburg School District 5',
    aliases: ['Spartanburg School District 5', 'Spartanburg County School District 5'],
    county: 'Spartanburg County',
    unitKind: 'school_district',
    boardSize: 9,
    partisan: false,
  },
  'spartanburg-6': {
    key: 'spartanburg-6',
    name: 'Spartanburg School District 6',
    aliases: ['Spartanburg School District 6', 'Spartanburg County School District 6'],
    county: 'Spartanburg County',
    unitKind: 'school_district',
    boardSize: 9,
    partisan: false,
  },
  'spartanburg-7': {
    key: 'spartanburg-7',
    name: 'Spartanburg School District 7',
    aliases: ['Spartanburg School District 7', 'Spartanburg County School District 7'],
    county: 'Spartanburg County',
    unitKind: 'school_district',
    boardSize: 9,
    partisan: false,
  },
  sumter: countyDistrict('sumter', 'Sumter', 9, {
    name: 'Sumter County Consolidated School District',
    aliases: ['Sumter County Consolidated School District', 'Sumter County School District'],
  }),
  union: countyDistrict('union', 'Union', 9),
  williamsburg: countyDistrict('williamsburg', 'Williamsburg', 9),
  'york-1': {
    key: 'york-1',
    name: 'York School District 1',
    aliases: ['York School District 1', 'York County School District 1'],
    county: 'York County',
    unitKind: 'school_district',
    boardSize: 7,
    partisan: false,
  },
  'york-2': {
    key: 'york-2',
    name: 'York School District 2',
    aliases: [
      'York School District 2',
      'York County School District 2',
      'Clover School District',
      'Clover School District 2',
    ],
    county: 'York County',
    unitKind: 'school_district',
    boardSize: 7,
    partisan: false,
  },
  'york-3': {
    key: 'york-3',
    name: 'York School District 3',
    aliases: [
      'York School District 3',
      'York County School District 3',
      'Rock Hill School District',
      'Rock Hill School District 3',
    ],
    county: 'York County',
    unitKind: 'school_district',
    boardSize: 7,
    partisan: false,
  },
  'york-4': {
    key: 'york-4',
    name: 'York School District 4',
    aliases: [
      'York School District 4',
      'York County School District 4',
      'Fort Mill School District',
      'Fort Mill School District 4',
    ],
    county: 'York County',
    unitKind: 'school_district',
    boardSize: 7,
    partisan: false,
  },
});

const SINGLE_COUNTY_SCHOOL_KEYS: Readonly<Record<string, string>> = Object.freeze({
  abbeville: 'abbeville',
  aiken: 'aiken',
  allendale: 'allendale',
  bamberg: 'bamberg',
  barnwell: 'barnwell',
  beaufort: 'beaufort',
  berkeley: 'berkeley',
  calhoun: 'calhoun',
  charleston: 'charleston',
  cherokee: 'cherokee',
  chester: 'chester',
  chesterfield: 'chesterfield',
  clarendon: 'clarendon',
  colleton: 'colleton',
  darlington: 'darlington',
  edgefield: 'edgefield',
  fairfield: 'fairfield',
  georgetown: 'georgetown',
  hampton: 'hampton',
  horry: 'horry',
  jasper: 'jasper',
  kershaw: 'kershaw',
  lancaster: 'lancaster',
  lee: 'lee',
  marion: 'marion',
  marlboro: 'marlboro',
  mccormick: 'mccormick',
  newberry: 'newberry',
  oconee: 'oconee',
  orangeburg: 'orangeburg',
  pickens: 'pickens',
  sumter: 'sumter',
  union: 'union',
  williamsburg: 'williamsburg',
});

const ABOLISHED_CONSTITUENT_RE = /\bconstituent\s+school\s+board\b/iu;
const UNEXPIRED_RE = /\(\s*unexpired(?:\s+term)?\s*\)/iu;

/** True for Charleston Constituent School Boards (abolished July 1, 2025). */
export function isAbolishedScSchoolOffice(officeText: string): boolean {
  return ABOLISHED_CONSTITUENT_RE.test(officeText);
}

function parseCountyList(rawCounties: string): readonly string[] {
  return rawCounties
    .split(',')
    .map((part) =>
      words(part)
        .replace(/\s+county$/iu, '')
        .toLowerCase(),
    )
    .filter((part) => part !== '');
}

function buildResult(
  specKey: string,
  seat: string,
  isAtLarge: boolean,
  isUnexpired: boolean,
  multi?: { readonly isMultiMember: boolean; readonly seatCapacity: number | null },
): ParsedScSchoolOffice | null {
  const spec = SC_SCHOOL_DISTRICTS[specKey];
  if (spec === undefined) return null;
  const isCountyBoe = spec.unitKind === 'county';
  const isMultiMember = multi?.isMultiMember ?? isAtLarge;
  const seatCapacity = multi !== undefined ? multi.seatCapacity : isAtLarge ? spec.boardSize : 1;
  return {
    districtKey: spec.key,
    districtName: spec.name,
    aliases: spec.aliases,
    unitKind: spec.unitKind,
    county: spec.county,
    officeTitle: isCountyBoe ? 'County Board of Education' : 'School Board Trustee',
    bodyName: isCountyBoe ? 'County Board of Education' : 'School Board',
    seat,
    isAtLarge,
    isMultiMember,
    seatCapacity,
    isUnexpired,
    partisan: spec.partisan,
    boardSize: spec.boardSize,
  };
}

/**
 * Turns a South Carolina Candidate Tracking or Clarity results school office string and associated
 * county list into a canonical school district and seat label. Returns `null` for non-school
 * offices, appointed Dillon 3/4 boards, and abolished Charleston constituent boards.
 */
export function parseScSchoolOfficeLabel(
  rawOffice: string,
  associatedCounties: string,
): ParsedScSchoolOffice | null {
  const original = words(rawOffice);
  if (original === '' || isAbolishedScSchoolOffice(original)) return null;

  const isUnexpired = UNEXPIRED_RE.test(original);
  const cleaned = words(original.replace(UNEXPIRED_RE, ''));
  const lower = cleaned.toLowerCase();
  const counties = parseCountyList(associatedCounties);
  const primary = counties[0] ?? '';

  // Never map appointed Dillon 3 or Dillon 4 boards.
  if (counties.includes('dillon') || /\bdillon\b/iu.test(lower)) return null;

  // Greenwood County special case: `District 5 (Unexpired Term)` appears without the word "School".
  if (primary === 'greenwood') {
    const bareDist = /^district\s+0*(\d{1,2})$/iu.exec(cleaned);
    if (bareDist?.[1] !== undefined) {
      return buildResult(
        'greenwood-50',
        `District ${String(Number(bareDist[1]))}`,
        false,
        isUnexpired,
      );
    }
  }

  // Must mention a school/education/trustee office.
  if (!/\b(?:school|board of education|trustee)\b/iu.test(lower)) return null;

  // York County named districts (Clover, Fort Mill, Rock Hill, York).
  if (
    primary === 'york' ||
    /^(?:clover|fort mill|rock hill|york)\s+school\s+district\b/iu.test(lower)
  ) {
    const yorkNamed =
      /^(clover|fort mill|rock hill|york)\s+school\s+district\s+trustees?(?:\s+(?:(at[- ]large)|seat\s+0*(\d{1,2})))?$/iu.exec(
        cleaned,
      );
    if (yorkNamed?.[1] !== undefined) {
      const nameKeyMap: Record<string, string> = {
        york: 'york-1',
        clover: 'york-2',
        'rock hill': 'york-3',
        'fort mill': 'york-4',
      };
      const distKey = nameKeyMap[yorkNamed[1].toLowerCase()];
      if (distKey === undefined) return null;
      if (yorkNamed[3] !== undefined) {
        return buildResult(distKey, `Seat ${String(Number(yorkNamed[3]))}`, false, isUnexpired);
      }
      return buildResult(distKey, 'At Large', true, isUnexpired);
    }
  }

  // Greenville County numbered areas 17–28 (`School Board, 17 Greenville County`, `School Board District 18`).
  if (counties.includes('greenville')) {
    const gvArea =
      /^school\s+board,?\s+(?:(?:district|area)\s+)?0*(1[7-9]|2[0-8])(?:\s+greenville\s+county)?$/iu.exec(
        cleaned,
      );
    if (gvArea?.[1] !== undefined) {
      return buildResult('greenville', `Area ${String(Number(gvArea[1]))}`, false, isUnexpired);
    }
  }

  // Spartanburg County (including multi-county Spartanburg 1 in Greenville/Spartanburg and
  // Spartanburg 2 in Cherokee/Spartanburg).
  if (counties.includes('spartanburg')) {
    const spTwoDigit =
      /^(?:cherokee\s+county\s+)?school\s+(?:trustee|board)(?:\s+district)?,?\s+(?:district\s+)?0*(5[1-3]|7[1-5])$/iu.exec(
        cleaned,
      );
    if (spTwoDigit?.[1] !== undefined) {
      const code = Number(spTwoDigit[1]);
      const distNum = Math.floor(code / 10);
      const areaNum = code % 10;
      // Spartanburg 5 Area 3 (code 53, 7 seats) and Spartanburg 7 Area 5 (code 75, 5 seats)
      // elect multiple trustees across staggered odd-year cycles.
      const multi =
        code === 53
          ? { isMultiMember: true, seatCapacity: 7 }
          : code === 75
            ? { isMultiMember: true, seatCapacity: 5 }
            : undefined;
      return buildResult(
        `spartanburg-${String(distNum)}`,
        `Area ${String(areaNum)}`,
        false,
        isUnexpired,
        multi,
      );
    }
    const spAtLarge =
      /^(?:cherokee\s+county\s+)?school\s+(?:trustee|board)(?:\s+district)?,?\s+(?:district\s+)?0*([12346])$/iu.exec(
        cleaned,
      );
    if (spAtLarge?.[1] !== undefined) {
      return buildResult(
        `spartanburg-${String(Number(spAtLarge[1]))}`,
        'At Large',
        true,
        isUnexpired,
      );
    }
  }

  // Anderson County: School Districts 1–5 (and Pickens District 1 when shared with Pickens).
  // Anderson County Board of Education has no modeled office on the Anderson County unit.
  if (primary === 'anderson') {
    if (counties.includes('pickens')) {
      const pickensD1 = /^school\s+trustee,?\s+district\s+0*1$/iu.exec(cleaned);
      if (pickensD1 !== null) {
        return buildResult('pickens', 'District 1', false, isUnexpired);
      }
    }
    const andersonDistArea =
      /^school\s+trustee(?:\s+district)?,?\s+district\s+0*([1-5])\s+(?:area\s+0*(\d{1,2})|(at[- ]large))$/iu.exec(
        cleaned,
      );
    if (andersonDistArea?.[1] !== undefined) {
      const distKey = `anderson-${String(Number(andersonDistArea[1]))}`;
      if (andersonDistArea[2] !== undefined) {
        return buildResult(
          distKey,
          `Area ${String(Number(andersonDistArea[2]))}`,
          false,
          isUnexpired,
        );
      }
      return buildResult(distKey, 'At Large', true, isUnexpired);
    }
  }

  // Dorchester County: two-digit codes 21–27 -> District 2 Seats 1–7, 41–45 -> District 4 Seats 1–5.
  if (primary === 'dorchester') {
    const dorSeat = /^school\s+board,?\s+district\s+0*([24])\s+seat\s+0*(\d{1,2})$/iu.exec(cleaned);
    if (dorSeat?.[1] !== undefined && dorSeat[2] !== undefined) {
      return buildResult(
        `dorchester-${String(Number(dorSeat[1]))}`,
        `Seat ${String(Number(dorSeat[2]))}`,
        false,
        isUnexpired,
      );
    }
    const dorTwoDigit = /^school\s+board,?\s+district\s+0*(2[1-7]|4[1-5])$/iu.exec(cleaned);
    if (dorTwoDigit?.[1] !== undefined) {
      const code = Number(dorTwoDigit[1]);
      return buildResult(
        `dorchester-${String(Math.floor(code / 10))}`,
        `Seat ${String(code % 10)}`,
        false,
        isUnexpired,
      );
    }
    const dorAtLarge = /^school\s+board,?\s+district\s+0*2$/iu.exec(cleaned);
    if (dorAtLarge !== null) {
      return buildResult('dorchester-2', 'At Large', true, isUnexpired);
    }
  }

  // Florence County: Districts 1, 2, 3, 5 (and code 55 = District 5 At Large).
  if (primary === 'florence') {
    const fl55 =
      /^(?:school\s+board|school\s+district\s+at[- ]large),?\s+school\s+board\s+district\s+55$/iu.exec(
        cleaned,
      );
    if (fl55 !== null) {
      return buildResult('florence-5', 'At Large', true, isUnexpired);
    }
    const flSeat = /^school\s+board,?\s+district\s+0*([135])\s+seat\s+0*(\d{1,2})$/iu.exec(cleaned);
    if (flSeat?.[1] !== undefined && flSeat[2] !== undefined) {
      return buildResult(
        `florence-${String(Number(flSeat[1]))}`,
        `Seat ${String(Number(flSeat[2]))}`,
        false,
        isUnexpired,
      );
    }
    const fl2 = /^(?:school\s+board|school\s+district\s+at[- ]large),?\s+district\s+0*2$/iu.exec(
      cleaned,
    );
    if (fl2 !== null) {
      return buildResult('florence-2', 'At Large', true, isUnexpired);
    }
  }

  // Greenwood County: District 50 (Districts 1–8) vs District 52 (Ninety Six).
  if (primary === 'greenwood') {
    if (
      /^school\s+district\s+trustee$/iu.test(cleaned) ||
      /^school\s+(?:trustee|board),?\s+district\s+52$/iu.test(cleaned)
    ) {
      return buildResult('greenwood-52', 'At Large', true, isUnexpired);
    }
    const gw50 = /^school\s+(?:board|trustee),?\s+district\s+0*([1-9])$/iu.exec(cleaned);
    if (gw50?.[1] !== undefined) {
      return buildResult('greenwood-50', `District ${String(Number(gw50[1]))}`, false, isUnexpired);
    }
  }

  // Laurens County: Districts 55 and 56, Seats 1–7.
  if (primary === 'laurens') {
    const lrSeat =
      /^school\s+(?:board|trustee),?\s+district\s+(55|56),?\s+seat\s+0*(\d{1,2})$/iu.exec(cleaned);
    if (lrSeat?.[1] !== undefined && lrSeat[2] !== undefined) {
      return buildResult(
        `laurens-${lrSeat[1]}`,
        `Seat ${String(Number(lrSeat[2]))}`,
        false,
        isUnexpired,
      );
    }
  }

  // Lexington County (and Lexington-Richland District 5).
  if (primary === 'lexington') {
    const lex = /^school\s+(?:trustee|board),?\s+district\s+0*([1-5])$/iu.exec(cleaned);
    if (lex?.[1] !== undefined) {
      const n = Number(lex[1]);
      return buildResult(
        n === 5 ? 'lexington-richland-5' : `lexington-${String(n)}`,
        'At Large',
        true,
        isUnexpired,
      );
    }
  }

  // Richland County: two-digit 11–14 -> Richland 1 Districts 1–4; At Large District 1/2/5.
  if (primary === 'richland') {
    const richTwoDigit = /^school\s+board,?\s+district\s+(1[1-4])$/iu.exec(cleaned);
    if (richTwoDigit?.[1] !== undefined) {
      const seatNum = Number(richTwoDigit[1]) % 10;
      return buildResult('richland-1', `District ${String(seatNum)}`, false, isUnexpired);
    }
    const richAtLarge = /^school\s+district\s+at[- ]large,?\s+district\s+0*([125])$/iu.exec(
      cleaned,
    );
    if (richAtLarge?.[1] !== undefined) {
      const n = Number(richAtLarge[1]);
      return buildResult(
        n === 5 ? 'lexington-richland-5' : `richland-${String(n)}`,
        'At Large',
        true,
        isUnexpired,
      );
    }
  }

  // Saluda County: `School Board, 1 Seat 1`..`7`.
  if (primary === 'saluda') {
    const salSeat = /^school\s+board,?\s+(?:district\s+)?1\s+seat\s+0*(\d{1,2})$/iu.exec(cleaned);
    if (salSeat?.[1] !== undefined) {
      return buildResult('saluda', `Seat ${String(Number(salSeat[1]))}`, false, isUnexpired);
    }
  }

  // Single-district counties (Abbeville, Aiken, Allendale, Bamberg, Barnwell, Beaufort, Berkeley,
  // Calhoun, Charleston, Cherokee, Chester, Chesterfield, Clarendon, Colleton, Darlington,
  // Edgefield, Fairfield, Georgetown, Hampton, Horry, Jasper, Kershaw, Lancaster, Lee, Marion,
  // Marlboro, McCormick, Newberry, Oconee, Orangeburg, Pickens, Sumter, Union, Williamsburg).
  const singleKey = SINGLE_COUNTY_SCHOOL_KEYS[primary];
  if (singleKey === undefined) return null;

  // Chair seats (Horry, Marlboro).
  if (/^(?:board\s+of\s+education|school\s+board)\s+chair(?:man|person)?$/iu.test(cleaned)) {
    return buildResult(singleKey, 'Chair', false, isUnexpired);
  }

  // Numbered At-Large seats in Bamberg (District 8/9 At Large) and Orangeburg (At Large 8/9).
  const numberedAtLarge =
    /^school\s+board(?:\s+district\s+0*(\d{1,2})\s+at[- ]large|\s+at[- ]large(?:\s+district)?\s+0*(\d{1,2}))$/iu.exec(
      cleaned,
    );
  if (numberedAtLarge !== null) {
    const n = numberedAtLarge[1] ?? numberedAtLarge[2];
    if (n !== undefined) {
      return buildResult(singleKey, `At Large ${String(Number(n))}`, false, isUnexpired);
    }
  }

  // Plain At-Large seats (Berkeley, Chester, Georgetown, McCormick, Williamsburg).
  if (
    /^(?:school\s+board|board\s+of\s+education|school\s+trustee)\s+at[- ]large$/iu.test(cleaned)
  ) {
    return buildResult(singleKey, 'At Large', true, isUnexpired);
  }

  // Numbered single-member district seats across all phrasing variants:
  // - `School Board, District 1`
  // - `School Board District 2`
  // - `School Board District, 05`
  // - `School Board District, District 1`
  // - `School Board of Trustees District 1`
  // - `School Board, School Board Trustee District 1`
  // - `Board of Education, District 1`
  // - `Board of Education District, District 1`
  // - `School Trustee, District 4`
  // - `Chesterfield County School District 01`
  const singleDist =
    /^(?:(?:[a-z]+\s+county\s+school\s+district)|(?:school\s+board(?:\s+of\s+trustees)?|board\s+of\s+education|school\s+trustee)(?:\s+district)?,?(?:\s+school\s+board\s+trustee)?(?:\s+district)?)\s+0*(\d{1,2})$/iu.exec(
      cleaned,
    );
  if (singleDist?.[1] !== undefined) {
    const n = Number(singleDist[1]);
    // Barnwell County School District consolidated to 5 districts in 2024 (keep census:182724);
    // old 2022 Districts 6–7 no longer exist.
    if (singleKey === 'barnwell' && n > 5) return null;
    return buildResult(singleKey, `District ${String(n)}`, false, isUnexpired);
  }

  return null;
}
