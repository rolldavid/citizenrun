// South Carolina Watershed Conservation District and Special Purpose District office parser for
// State Election Commission Candidate Tracking (`vrems.scvotes.sc.gov`) and statewide results.
//
// - Watershed Conservation Districts (S.C. Code §§ 48-11-100, 48-11-110): each district elects a
//   five-member nonpartisan board of directors (staggered 4-year terms: 3 + 2). Multi-county
//   watershed districts are normalized to one canonical unit name so they are counted once, while
//   distinct same-name watersheds in different counties (Beaverdam Creek in Edgefield vs Oconee)
//   stay separate.
// - Special Purpose Districts (S.C. Code § 6-11-70 and local enabling acts): matches voter-elected
//   fire, water, sewer, and public service district commissioner contests, excluding appointed
//   boards (such as Startex Area Fire and Metropolitan Sewer Subdistrict) and flagging unexpired
//   terms so stale 2024 unexpired winners are not carried past 2026 replacements.
import { words } from './types.ts';

export type ScWatershedSpec = {
  readonly key: string;
  readonly pid6: string;
  readonly name: string;
  readonly primaryCounty: string;
  readonly counties: readonly string[];
  readonly fipsCounty: string;
  readonly aliases: readonly string[];
};

export type ParsedScWatershedOffice = {
  readonly kind: 'watershed';
  readonly watershedKey: string;
  readonly unitName: string;
  readonly primaryCounty: string;
  readonly officeTitle: string;
  readonly bodyName: string;
  readonly seat: 'At Large';
  readonly boardSize: 5;
  readonly isUnexpired: boolean;
};

export type ParsedScSpdOffice = {
  readonly kind: 'spd';
  readonly spdKey: string;
  readonly unitName: string;
  readonly aliases: readonly string[];
  readonly primaryCounty: string;
  readonly officeTitle: string;
  readonly bodyName: string;
  readonly seat: string;
  readonly isAtLarge: boolean;
  readonly boardSize: number | null;
  readonly isUnexpired: boolean;
};

/**
 * Verified South Carolina Watershed Conservation Districts electing five directors under S.C. Code
 * § 48-11-100, with synthetic Census override PID6s (`994501`–`994526`, `994528`–`994529`).
 */
export const SC_WATERSHED_DISTRICTS: readonly ScWatershedSpec[] = [
  {
    key: 'big-creek',
    pid6: '994501',
    name: 'Big Creek Watershed Conservation District',
    primaryCounty: 'Anderson County',
    counties: ['anderson'],
    fipsCounty: '007',
    aliases: ['big creek'],
  },
  {
    key: 'broadmouth-creek',
    pid6: '994502',
    name: 'Broadmouth Creek Watershed Conservation District',
    primaryCounty: 'Anderson County',
    counties: ['anderson'],
    fipsCounty: '007',
    aliases: ['broadmouth creek'],
  },
  {
    key: 'brushy-creek',
    pid6: '994503',
    name: 'Brushy Creek Watershed Conservation District',
    primaryCounty: 'Anderson County',
    counties: ['anderson', 'pickens'],
    fipsCounty: '007',
    aliases: ['brushy creek'],
  },
  {
    key: 'three-and-twenty',
    pid6: '994504',
    name: 'Three and Twenty Watershed Conservation District',
    primaryCounty: 'Anderson County',
    counties: ['anderson', 'pickens'],
    fipsCounty: '007',
    aliases: ['three and twenty', 'three and twenty creek'],
  },
  {
    key: 'thicketty-creek',
    pid6: '994505',
    name: 'Thicketty Creek Watershed Conservation District',
    primaryCounty: 'Cherokee County',
    counties: ['cherokee', 'spartanburg'],
    fipsCounty: '021',
    aliases: ['thicketty creek'],
  },
  {
    key: 'rocky-creek',
    pid6: '994506',
    name: 'Rocky Creek Watershed Conservation District',
    primaryCounty: 'Chester County',
    counties: ['chester', 'fairfield'],
    fipsCounty: '023',
    aliases: ['rocky creek'],
  },
  {
    key: 'tinkers-creek',
    pid6: '994507',
    name: "Tinker's Creek Watershed Conservation District",
    primaryCounty: 'Chester County',
    counties: ['chester', 'york'],
    fipsCounty: '023',
    aliases: ["tinker's creek", 'tinkers creek'],
  },
  {
    key: 'willow-swamp',
    pid6: '994508',
    name: 'Willow Swamp Watershed Conservation District',
    primaryCounty: 'Colleton County',
    counties: ['colleton', 'bamberg'],
    fipsCounty: '029',
    aliases: ['willow swamp'],
  },
  {
    key: 'beaverdam-creek-edgefield',
    pid6: '994509',
    name: 'Beaverdam Creek Watershed Conservation District (Edgefield)',
    primaryCounty: 'Edgefield County',
    counties: ['edgefield'],
    fipsCounty: '037',
    aliases: ['beaverdam creek'],
  },
  {
    key: 'lynches-lake-camp-branch',
    pid6: '994510',
    name: 'Lynches Lake-Camp Branch Watershed Conservation District',
    primaryCounty: 'Florence County',
    counties: ['florence'],
    fipsCounty: '041',
    aliases: [
      'lynches lake - camp branch',
      'lynches lake-camp branch',
      'lynches lake- camp branch',
    ],
  },
  {
    key: 'salem-community',
    pid6: '994511',
    name: 'Salem Community Watershed Conservation District',
    primaryCounty: 'Florence County',
    counties: ['florence'],
    fipsCounty: '041',
    aliases: ['salem community'],
  },
  {
    key: 'south-tyger-river',
    pid6: '994512',
    name: 'South Tyger River Watershed Conservation District',
    primaryCounty: 'Greenville County',
    counties: ['greenville'],
    fipsCounty: '045',
    aliases: ['south tyger river', 'south tyger'],
  },
  {
    key: 'rabon-creek',
    pid6: '994513',
    name: 'Rabon Creek Watershed Conservation District',
    primaryCounty: 'Greenville County',
    counties: ['greenville', 'laurens'],
    fipsCounty: '045',
    aliases: ['rabon creek'],
  },
  {
    key: 'buck-creek',
    pid6: '994514',
    name: 'Buck Creek Watershed Conservation District',
    primaryCounty: 'Horry County',
    counties: ['horry'],
    fipsCounty: '051',
    aliases: ['buck creek'],
  },
  {
    key: 'crabtree-swamp',
    pid6: '994515',
    name: 'Crabtree Swamp Watershed Conservation District',
    primaryCounty: 'Horry County',
    counties: ['horry'],
    fipsCounty: '051',
    aliases: ['crabtree swamp'],
  },
  {
    key: 'gapway-swamp',
    pid6: '994516',
    name: 'Gapway Swamp Watershed Conservation District',
    primaryCounty: 'Horry County',
    counties: ['horry'],
    fipsCounty: '051',
    aliases: ['gapway swamp'],
  },
  {
    key: 'simpson-creek',
    pid6: '994517',
    name: 'Simpson Creek Watershed Conservation District',
    primaryCounty: 'Horry County',
    counties: ['horry'],
    fipsCounty: '051',
    aliases: ['simpson creek'],
  },
  {
    key: 'todd-swamp',
    pid6: '994518',
    name: 'Todd Swamp Watershed Conservation District',
    primaryCounty: 'Horry County',
    counties: ['horry'],
    fipsCounty: '051',
    aliases: ['todd swamp'],
  },
  {
    key: 'little-lynches-creek',
    pid6: '994519',
    name: 'Little Lynches Creek Watershed Conservation District',
    primaryCounty: 'Kershaw County',
    counties: ['kershaw', 'lancaster'],
    fipsCounty: '055',
    aliases: ['little lynches creek'],
  },
  {
    key: 'cane-creek',
    pid6: '994520',
    name: 'Cane Creek Watershed Conservation District',
    primaryCounty: 'Lancaster County',
    counties: ['lancaster'],
    fipsCounty: '057',
    aliases: ['cane creek'],
  },
  {
    key: 'beaverdam-warrior-creek',
    pid6: '994521',
    name: 'Beaverdam-Warrior Creek Watershed Conservation District',
    primaryCounty: 'Laurens County',
    counties: ['laurens'],
    fipsCounty: '059',
    aliases: ['beaverdam - warrior creek', 'beaverdam-warrior creek'],
  },
  {
    key: 'duncan-creek',
    pid6: '994522',
    name: 'Duncan Creek Watershed Conservation District',
    primaryCounty: 'Laurens County',
    counties: ['laurens'],
    fipsCounty: '059',
    aliases: ['duncan creek'],
  },
  {
    key: 'hollow-creek',
    pid6: '994523',
    name: 'Hollow Creek Watershed Conservation District',
    primaryCounty: 'Lexington County',
    counties: ['lexington'],
    fipsCounty: '063',
    aliases: ['hollow creek'],
  },
  {
    key: 'beaverdam-creek-oconee',
    pid6: '994524',
    name: 'Beaverdam Creek Watershed Conservation District (Oconee)',
    primaryCounty: 'Oconee County',
    counties: ['oconee'],
    fipsCounty: '073',
    aliases: ['beaverdam creek'],
  },
  {
    key: 'georges-creek',
    pid6: '994525',
    name: "George's Creek Watershed Conservation District",
    primaryCounty: 'Pickens County',
    counties: ['pickens'],
    fipsCounty: '077',
    aliases: ['georges creek', "george's creek"],
  },
  {
    key: 'oolenoy-river',
    pid6: '994526',
    name: 'Oolenoy River Watershed Conservation District',
    primaryCounty: 'Pickens County',
    counties: ['pickens'],
    fipsCounty: '077',
    aliases: ['oolenoy river'],
  },
  {
    key: 'browns-creek',
    pid6: '994528',
    name: "Brown's Creek Watershed Conservation District",
    primaryCounty: 'Union County',
    counties: ['union'],
    fipsCounty: '087',
    aliases: ['browns creek', "brown's creek"],
  },
  {
    key: 'fishing-creek',
    pid6: '994529',
    name: 'Fishing Creek Watershed Conservation District',
    primaryCounty: 'York County',
    counties: ['york'],
    fipsCounty: '091',
    aliases: ['fishing creek'],
  },
];

/** Appointed South Carolina SPDs excluded even if historical ballot entries exist. */
const APPOINTED_SC_SPDS: readonly RegExp[] = [
  /\bstartex\s+area\s+fire\b/iu,
  /\bmetropolitan\s+sewer\s+subdistrict\b/iu,
];

const UNEXPIRED_RE = /\(\s*unexpired(?:\s+term)?\s*\)/iu;

function normKey(text: string): string {
  return words(text)
    .toLowerCase()
    .replace(/['’]/gu, '')
    .replace(/\s*-\s*/gu, '-')
    .replace(/[^a-z0-9 -]+/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
}

function parseCounties(rawCounties: string): readonly string[] {
  return rawCounties
    .split(',')
    .map((part) =>
      words(part)
        .replace(/\s+county$/iu, '')
        .toLowerCase(),
    )
    .filter((part) => part !== '');
}

function extractWatershedName(cleaned: string): string | null {
  const patterns: readonly RegExp[] = [
    /^watershed\s+conservation\s+district(?:,?\s+(?:director|commissioner))?,?\s+(.+)$/iu,
    /^watershed\s+(?:director|commissioner),?\s+(.+)$/iu,
    /^(.+?)\s+watershed(?:\s+conservation)?\s+district(?:\s+(?:director|commissioner))?s?$/iu,
    /^(.+?)\s+watershed$/iu,
  ];
  for (const re of patterns) {
    const match = re.exec(cleaned);
    if (match?.[1] !== undefined) {
      const candidate = words(match[1]);
      if (candidate !== '') return candidate;
    }
  }
  return null;
}

/**
 * Matches a South Carolina Candidate Tracking or Clarity results watershed conservation district
 * office text onto one of the 28 canonical watershed conservation districts.
 */
export function parseScWatershedOffice(
  rawOffice: string,
  associatedCounties: string,
): ParsedScWatershedOffice | null {
  const original = words(rawOffice);
  if (original === '' || !/\bwatershed\b/iu.test(original)) return null;

  const isUnexpired = UNEXPIRED_RE.test(original);
  const cleaned = words(original.replace(UNEXPIRED_RE, ''));
  const extracted = extractWatershedName(cleaned);
  if (extracted === null) return null;

  const wanted = normKey(extracted);
  const counties = parseCounties(associatedCounties);

  const candidates = SC_WATERSHED_DISTRICTS.filter((spec) =>
    spec.aliases.some((alias) => normKey(alias) === wanted),
  );
  if (candidates.length === 0) return null;

  const matched =
    candidates.length === 1
      ? candidates[0]
      : candidates.find((spec) => counties.some((c) => spec.counties.includes(c)));
  if (matched === undefined) return null;

  return {
    kind: 'watershed',
    watershedKey: matched.key,
    unitName: matched.name,
    primaryCounty: matched.primaryCounty,
    officeTitle: 'Watershed Conservation District Director',
    bodyName: 'Board of Directors',
    seat: 'At Large',
    boardSize: 5,
    isUnexpired,
  };
}

type SpdRule = {
  readonly id: string;
  readonly unitName: string;
  readonly aliases?: readonly string[];
  readonly county: string;
  readonly officeTitle: string;
  readonly boardSize: number | null;
  readonly test: RegExp;
  readonly seat?: (m: RegExpExecArray) => { readonly seat: string; readonly isAtLarge: boolean };
};

// Langley Water and Sewer District (inactive in Census) and Keowee Fire Protection District
// (unlisted in Census) are intentionally omitted so no orphan rows are emitted.
const SC_SPD_RULES: readonly SpdRule[] = [
  {
    id: 'bath-water-sewer',
    unitName: 'Bath Water and Sewer District',
    county: 'Aiken County',
    officeTitle: 'Water and Sewer Commissioner',
    boardSize: 3,
    test: /^commissioner\s+of\s+public\s+works,?\s+bath\s+water\s*(?:&|and)\s*sewer$/iu,
  },
  {
    id: 'college-acres-water-sewer',
    unitName: 'College Acres Public Works District',
    county: 'Aiken County',
    officeTitle: 'Water and Sewer Commissioner',
    boardSize: 3,
    test: /^commissioner\s+of\s+public\s+works,?\s+college\s+acres\s+water\s*(?:&|and)\s*sewer$/iu,
  },
  {
    id: 'homeland-park-water-sewer',
    unitName: 'Homeland Park Water and Sewer District',
    county: 'Anderson County',
    officeTitle: 'Public Service District Commissioner',
    boardSize: 5,
    test: /^public\s+service\s+district,?\s+homeland\s+park\s+water\s+(?:and|&)\s+sewer$/iu,
  },
  {
    id: 'piedmont-public-service',
    unitName: 'Piedmont Public Service District of Anderson and Greenville Coun',
    aliases: ['Piedmont Public Service District'],
    county: 'Anderson County',
    officeTitle: 'Fire District Commissioner',
    boardSize: 5,
    test: /^fire\s+district\s+commissioner,?\s+piedmont\s+public\s+service\s+area$/iu,
  },
  {
    id: 'fripp-island-psd',
    unitName: 'Fripp Island Public Service District',
    county: 'Beaufort County',
    officeTitle: 'Public Service District Commissioner',
    // Keep verified cap at 7 (Act 1042 of 1962 / subsequent acts set 7 commissioners; 6 winners
    // across 2024 + 2026 fit within 7 without overfilling).
    boardSize: 7,
    test: /^public\s+service\s+district,?\s+fripp\s+island(?:\s+public\s+service\s+commission)?$/iu,
  },
  {
    id: 'hilton-head-psd-1',
    unitName: 'Hilton Head Public Service District 1',
    aliases: ['Hilton Head No. 1 Public Service District'],
    county: 'Beaufort County',
    officeTitle: 'Public Service District Commissioner',
    boardSize: 7,
    test: /^public\s+service\s+district,?\s+hilton\s+head\s+district\s+0*(\d{1,2})$/iu,
    seat: (m) => ({ seat: `District ${String(Number(m[1]))}`, isAtLarge: false }),
  },
  {
    id: 'james-island-psd',
    unitName: 'James Island Public Service District',
    county: 'Charleston County',
    officeTitle: 'Public Service District Commissioner',
    boardSize: 7,
    test: /^(?:public\s+service\s+district,?\s+james\s+island|james\s+island\s+public\s+service\s+district)$/iu,
  },
  {
    id: 'st-andrews-psd',
    unitName: 'St Andrews Public Service District',
    aliases: ['St. Andrews Public Service District'],
    county: 'Charleston County',
    officeTitle: 'Public Service District Commissioner',
    boardSize: 5,
    test: /^st\.?\s+andrews\s+public\s+service\s+district\s+(at[- ]large|section\s+0*(\d{1,2}))$/iu,
    seat: (m) =>
      m[2] !== undefined
        ? { seat: `Section ${String(Number(m[2]))}`, isAtLarge: false }
        : { seat: 'At Large', isAtLarge: true },
  },
  {
    id: 'south-lynches-fire',
    unitName: 'South Lynches Fire District',
    county: 'Florence County',
    officeTitle: 'Fire District Commissioner',
    boardSize: 5,
    test: /^fire\s+district\s+commissioner,?\s+south\s+lynches\s+fire\s+district$/iu,
  },
  {
    id: 'dunklin-fire',
    unitName: 'Dunklin Fire District Board of Fire Control',
    aliases: ['Dunklin Fire District'],
    county: 'Greenville County',
    officeTitle: 'Fire District Commissioner',
    boardSize: 5,
    test: /^fire\s+district\s+commissioner,?\s+dunklin\s+fire\s+district$/iu,
  },
  {
    id: 'lugoff-fire',
    unitName: 'Lugoff Fire District',
    county: 'Kershaw County',
    officeTitle: 'Fire District Commissioner',
    boardSize: 5,
    test: /^fire\s+district\s+commissioner,?\s+lugoff\s+fire\s+district(?:\s+commissioners)?$/iu,
  },
  {
    id: 'spartanburg-sanitary-sewer',
    unitName: 'Spartanburg Sanitary Sewer District',
    county: 'Spartanburg County',
    officeTitle: 'Water and Sewer Commissioner',
    boardSize: 5,
    test: /^commissioner\s+of\s+public\s+works,?\s+sanitary\s+sewer$/iu,
  },
  {
    id: 'woodruff-roebuck-water',
    unitName: 'Woodruff-Roebuck Water District',
    county: 'Spartanburg County',
    officeTitle: 'Water and Sewer Commissioner',
    boardSize: 5,
    test: /^commissioner\s+of\s+public\s+works,?\s+woodruff[- ]roebuck\s+water(?:\s+district)?\s+area\s+([a-e])$/iu,
    seat: (m) => ({ seat: `Area ${(m[1] ?? '').toUpperCase()}`, isAtLarge: false }),
  },
  {
    id: 'spartanburg-metro-b-water',
    unitName: 'Metropolitan Subdistrict B Water and Sewer',
    aliases: ['Metropolitan Subdistrict B Water and Sewer District'],
    county: 'Spartanburg County',
    officeTitle: 'Water and Sewer Commissioner',
    boardSize: 3,
    test: /^(?:spartanburg\s+metro\s+b\s+water\s+district\s+commissioner|commissioner\s+of\s+public\s+works,?\s+metro\s+water)$/iu,
  },
  {
    id: 'cherokee-springs-fire',
    unitName: 'Cherokee Springs Fire District Board of Fire Control',
    aliases: ['Cherokee Springs Fire District'],
    county: 'Spartanburg County',
    officeTitle: 'Fire District Commissioner',
    boardSize: 5,
    test: /^fire\s+district\s+commissioner,?\s+cherokee\s+springs$/iu,
  },
  {
    id: 'hilltop-fire',
    unitName: 'Hilltop Area Fire District',
    aliases: ['Hilltop Fire District'],
    county: 'Spartanburg County',
    officeTitle: 'Fire District Commissioner',
    boardSize: 5,
    test: /^fire\s+district\s+commissioner,?\s+hilltop\s+fire$/iu,
  },
  {
    id: 'holly-springs-fire',
    unitName: 'Holly Springs Fire and Rescue District',
    aliases: ['Holly Springs Fire District'],
    county: 'Spartanburg County',
    officeTitle: 'Fire District Commissioner',
    boardSize: 5,
    test: /^fire\s+district\s+commissioner,?\s+holly\s+springs\s+fire\s+district$/iu,
  },
  {
    id: 'mayo-fire',
    unitName: 'Mayo Area Fire District',
    aliases: ['Mayo Fire District'],
    county: 'Spartanburg County',
    officeTitle: 'Fire District Commissioner',
    boardSize: 5,
    test: /^fire\s+district\s+commissioner,?\s+mayo\s+fire\s+district$/iu,
  },
  {
    id: 'jonesville-fire',
    unitName: 'Jonesville Fire District',
    county: 'Union County',
    officeTitle: 'Fire District Commissioner',
    boardSize: 5,
    test: /^fire\s+district\s+commissioner,?\s+jonesville$/iu,
  },
  {
    id: 'monarch-fire',
    unitName: 'Monarch Fire District',
    county: 'Union County',
    officeTitle: 'Fire District Commissioner',
    boardSize: 5,
    test: /^fire\s+district\s+commissioner,?\s+monarch\s+fd$/iu,
  },
  {
    id: 'santuc-fire',
    unitName: 'Santuc Fire District',
    county: 'Union County',
    officeTitle: 'Fire District Commissioner',
    boardSize: 5,
    test: /^fire\s+district\s+commissioner,?\s+santuc\s+fd$/iu,
  },
];

/**
 * Matches a South Carolina Candidate Tracking elected special purpose district commissioner
 * office text onto its canonical district and seat. Excludes appointed districts (such as
 * Startex Area Fire and Metropolitan Sewer Subdistrict).
 */
export function parseScSpdOffice(
  rawOffice: string,
  associatedCounties: string,
): ParsedScSpdOffice | null {
  const original = words(rawOffice);
  if (original === '') return null;
  if (APPOINTED_SC_SPDS.some((re) => re.test(original))) return null;

  const isUnexpired = UNEXPIRED_RE.test(original);
  const cleaned = words(original.replace(UNEXPIRED_RE, ''));
  const counties = parseCounties(associatedCounties);

  for (const rule of SC_SPD_RULES) {
    const match = rule.test.exec(cleaned);
    if (match === null) continue;
    // Guard county agreement when counties are listed.
    const ruleCountyBase = rule.county.replace(/\s+county$/iu, '').toLowerCase();
    if (counties.length > 0 && !counties.includes(ruleCountyBase)) continue;
    const seatInfo = rule.seat ? rule.seat(match) : { seat: 'At Large', isAtLarge: true };
    return {
      kind: 'spd',
      spdKey: rule.id,
      unitName: rule.unitName,
      aliases: rule.aliases ?? [rule.unitName],
      primaryCounty: rule.county,
      officeTitle: rule.officeTitle,
      bodyName: 'Board of Commissioners',
      seat: seatInfo.seat,
      isAtLarge: seatInfo.isAtLarge,
      boardSize: rule.boardSize,
      isUnexpired,
    };
  }
  return null;
}
