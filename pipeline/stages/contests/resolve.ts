// One resolver for the contest inventory (PIPE-contest-inventory steps 2 to 4, D-942 O-B): a
// contest's office text, district and place to a rule, a unit and a seat label, and from there to
// the inventory key and the office slug. Used by the inventory stage and by the state results
// sources that have no filing contest map. Nothing here is decided by judgement: a contest the
// published rules do not place is returned with its reason.
import { kebab } from '@citizenrun/shared';
import type { BJurisdiction } from '@citizenrun/shared';
import { normalizeLaJusticeSeatLabel } from '../../lib/la-seat-label.ts';
import type { ParsedListingRow } from '../../sources/census-gus.ts';
import { CONSOLIDATED_STATE_ALIASES } from '../../lib/consolidated-aliases.ts';
import type { OfficeRefRow } from '../shared/office-ref.ts';
import type { ContestGroup, Unplaced } from './inventory.ts';
import { compileOfficePattern } from './rules.ts';
import type { InventoryUnitKind, LocalContestRule } from './rules.ts';

export type UnitIndexEntry = {
  readonly key: string; // census:<PID6>
  readonly kind: InventoryUnitKind;
  readonly name: string; // the unit's Census name, for the inventory row's title
  readonly folded: string; // foldUnitName(name, [])
  readonly countyGeoids: readonly string[]; // the listing's FIPS_STATE + FIPS_COUNTY; [] when not known
  readonly active: boolean;
};

/** The fields of a contest the resolver reads; every ContestGroup has them. */
export type PlaceableGroup = Pick<
  ContestGroup,
  'source' | 'officeText' | 'districtText' | 'jurisdictionText' | 'countyFips'
> &
  Partial<Pick<ContestGroup, 'electionDate' | 'kind' | 'special' | 'magnitude' | 'countyScoped'>>;

/**
 * What the slug lookup reads of an office: its stage output reference (office_refs), and the title,
 * placeholder status, seat-count knowledge, and selection method when the caller has them.
 */
export type InventoryOfficeRef = Pick<
  OfficeRefRow,
  'slug' | 'identity' | 'jurisdiction_key' | 'office_type_id' | 'district_key'
> & {
  readonly title?: string | null;
  readonly seats?: number;
  readonly placeholder?: boolean;
  readonly seat_count_known?: boolean;
  readonly chosen_by?: string | null;
};

export type PlacedContest = {
  readonly key: string;
  readonly rule: LocalContestRule;
  readonly unitKey: string;
  readonly label: string | null; // null: the whole unit (`all`)
};

/** The seat label forms a rule may read. */
const LABEL_NUMBER = /^\d{1,3}$/;
const LABEL_LETTER = /^[A-Z]$/;
const LABEL_WHOLE =
  /^(?:AT[- ]LARGE|CITY[- ]?WIDE|COUNTY[- ]?WIDE|TOWN[- ]?WIDE|BOROUGH[- ]?WIDE|VILLAGE[- ]?WIDE|DISTRICT[- ]?WIDE|PARISH[- ]?WIDE)$/;
const LABEL_ABBREV: Readonly<Record<string, string>> = {
  DIST: 'DISTRICT',
  POS: 'POSITION',
  PL: 'PLACE',
  DIV: 'DIVISION',
  PCT: 'PRECINCT',
  SUBDIST: 'SUBDISTRICT',
  SUBDIV: 'SUBDIVISION',
};
const LABEL_WORD =
  /^(WARD|DISTRICT|DIST\.?|POSITION|POS\.?|SEAT|ZONE|AREA|POST|PLACE|PL\.?|DIVISION|DIV\.?|REGION|SUBDISTRICT|SUBDIST\.?|SUBDIVISION|SUBDIV\.?|GROUP|PRECINCT|PCT\.?|TRUSTEE AREA)\s+(?:(?:NO\.?|#)\s*)?([0-9A-Z]{1,4})$/;
const LABEL_COMPOUND_POSITION =
  /^(WARD|DISTRICT|DIST\.?|SUBDISTRICT|SUBDIST\.?|SUBDIVISION|SUBDIV\.?|PRECINCT|PCT\.?)\s+(?:(?:NO\.?|#)\s*)?([0-9A-Z]{1,4})(?:,)?\s+(POSITION|POS\.?|SEAT|PLACE|PL\.?)\s+(?:(?:NO\.?|#)\s*)?([0-9A-Z]{1,4})$/;
const LABEL_ORDINAL_NUM =
  /^(\d{1,3})(?:ST|ND|RD|TH)\s+(WARD|DISTRICT|DIST\.?|POSITION|POS\.?|SEAT|ZONE|AREA|POST|PLACE|DIVISION|DIV\.?|REGION|SUBDISTRICT|SUBDIST\.?|SUBDIVISION|SUBDIV\.?|GROUP|PRECINCT|PCT\.?)$/;
const ORDINAL_WORDS: Readonly<Record<string, string>> = {
  FIRST: '1',
  SECOND: '2',
  THIRD: '3',
  FOURTH: '4',
  FIFTH: '5',
  SIXTH: '6',
  SEVENTH: '7',
  EIGHTH: '8',
  NINTH: '9',
  TENTH: '10',
  ELEVENTH: '11',
  TWELFTH: '12',
};
const LABEL_ORDINAL_WORD =
  /^(FIRST|SECOND|THIRD|FOURTH|FIFTH|SIXTH|SEVENTH|EIGHTH|NINTH|TENTH|ELEVENTH|TWELFTH)\s+(WARD|DISTRICT|DIST\.?|POSITION|POS\.?|SEAT|ZONE|AREA|POST|PLACE|DIVISION|DIV\.?|REGION|SUBDISTRICT|SUBDIST\.?|SUBDIVISION|SUBDIV\.?|GROUP|PRECINCT|PCT\.?)$/;
const CARDINAL_WORDS: Readonly<Record<string, string>> = {
  ONE: '1',
  TWO: '2',
  THREE: '3',
  FOUR: '4',
  FIVE: '5',
  SIX: '6',
  SEVEN: '7',
  EIGHT: '8',
  NINE: '9',
  TEN: '10',
  ELEVEN: '11',
  TWELVE: '12',
};
const LABEL_CARDINAL_WORD =
  /^(WARD|DISTRICT|DIST\.?|POSITION|POS\.?|SEAT|ZONE|AREA|POST|PLACE|DIVISION|DIV\.?|REGION|SUBDISTRICT|SUBDIST\.?|SUBDIVISION|SUBDIV\.?|GROUP|PRECINCT|PCT\.?|TRUSTEE AREA)\s+(ONE|TWO|THREE|FOUR|FIVE|SIX|SEVEN|EIGHT|NINE|TEN|ELEVEN|TWELVE)$/;
const COMPASS_DIRECTIONS: Readonly<Record<string, string>> = {
  NORTH: 'NORTH',
  SOUTH: 'SOUTH',
  EAST: 'EAST',
  WEST: 'WEST',
  NORTHEAST: 'NORTHEAST',
  'NORTH EAST': 'NORTHEAST',
  'NORTH-EAST': 'NORTHEAST',
  NORTHWEST: 'NORTHWEST',
  'NORTH WEST': 'NORTHWEST',
  'NORTH-WEST': 'NORTHWEST',
  SOUTHEAST: 'SOUTHEAST',
  'SOUTH EAST': 'SOUTHEAST',
  'SOUTH-EAST': 'SOUTHEAST',
  SOUTHWEST: 'SOUTHWEST',
  'SOUTH WEST': 'SOUTHWEST',
  'SOUTH-WEST': 'SOUTHWEST',
  CENTRAL: 'CENTRAL',
};
const LABEL_DIRECTIONAL =
  /^(NORTH[- ]?EAST|NORTH[- ]?WEST|SOUTH[- ]?EAST|SOUTH[- ]?WEST|NORTH|SOUTH|EAST|WEST|CENTRAL)\s+(WARD|DISTRICT|DIST\.?|PRECINCT|PCT\.?|ZONE|AREA|DIVISION|DIV\.?|REGION|SUBDISTRICT|SUBDIST\.?|SUBDIVISION|SUBDIV\.?|END)$/;
const LABEL_DIRECTIONAL_AFTER =
  /^(WARD|DISTRICT|DIST\.?|PRECINCT|PCT\.?|ZONE|AREA|DIVISION|DIV\.?|REGION|SUBDISTRICT|SUBDIST\.?|SUBDIVISION|SUBDIV\.?)\s+(NORTH[- ]?EAST|NORTH[- ]?WEST|SOUTH[- ]?EAST|SOUTH[- ]?WEST|NORTH|SOUTH|EAST|WEST|CENTRAL)$/;
const LABEL_AT_LARGE_PREFIX = /^AT[- ]LARGE\s+(.+)$/;
function expandLabelKind(raw: string): string {
  const clean = raw.replace(/\.$/u, '');
  return LABEL_ABBREV[clean] ?? clean;
}
function normalizeSeatNumber(raw: string): string {
  return /^0+\d+[A-Z]?$/.test(raw) ? raw.replace(/^0+(?=\d)/, '') : raw;
}

/**
 * Folds leading zeros in a seat label (`District 04` -> `DISTRICT 4`, `Ward 02` -> `WARD 2`,
 * `Seat 03` -> `SEAT 3`, `District 01A` -> `DISTRICT 1A`) while keeping `District 1` apart from
 * `District 10` and `Ward 4` apart from `District 4`.
 */
export function foldSeatLabel(raw: string): string {
  const collapsed = raw.trim().replace(/\s+/g, ' ').toUpperCase();
  if (collapsed === '') return '';
  if (LABEL_NUMBER.test(collapsed)) return normalizeSeatNumber(collapsed);
  const atLargePrefixed = LABEL_AT_LARGE_PREFIX.exec(collapsed);
  if (atLargePrefixed?.[1] !== undefined) {
    const inner = parseSeatLabel(atLargePrefixed[1]);
    if (inner !== null && /\b(?:WARD|DISTRICT)\b/.test(inner)) {
      return `AT-LARGE ${inner}`;
    }
  }
  return parseSeatLabel(collapsed) ?? collapsed;
}
function normalizeCompass(raw: string): string {
  return COMPASS_DIRECTIONS[raw] ?? raw;
}
/**
 * The kind words a seat label may start with; a template district label is compared without it.
 */
const SEAT_WORDS: ReadonlySet<string> = new Set([
  'ward',
  'district',
  'dist',
  'position',
  'pos',
  'seat',
  'zone',
  'area',
  'post',
  'place',
  'division',
  'div',
  'region',
  'subdistrict',
  'subdist',
  'subdivision',
  'subdiv',
  'group',
  'precinct',
  'pct',
]);
const INVENTORY_KINDS: ReadonlySet<string> = new Set([
  'county',
  'city',
  'township',
  'school_district',
  'special_district',
]);

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function foldTokens(name: string): readonly string[] {
  return kebab(name)
    .split('-')
    .filter((token) => token !== '');
}

function startsWithTokens(tokens: readonly string[], word: readonly string[]): boolean {
  return word.every((token, i) => tokens[i] === token);
}

function endsWithTokens(tokens: readonly string[], word: readonly string[]): boolean {
  const offset = tokens.length - word.length;
  return word.every((token, i) => tokens[offset + i] === token);
}

/** The tokens with one leading and one trailing strip word removed, the longest word first; never all of them. */
function stripTokens(
  tokens: readonly string[],
  stripWords: readonly (readonly string[])[],
): readonly string[] {
  let out = tokens;
  for (const word of stripWords) {
    if (word.length < out.length && startsWithTokens(out, word)) {
      out = out.slice(word.length);
      break;
    }
  }
  for (const word of stripWords) {
    if (word.length < out.length && endsWithTokens(out, word)) {
      out = out.slice(0, out.length - word.length);
      break;
    }
  }
  return out;
}

function foldedWords(stripWords: readonly string[]): readonly (readonly string[])[] {
  return stripWords
    .map((word) => foldTokens(word))
    .filter((word) => word.length > 0)
    .sort((a, b) => b.length - a.length);
}

/**
 * A unit name folded as PIPE-slugs folds names (`kebab`: accents and punctuation removed, lower
 * case), its words joined by single spaces, with a leading and a trailing kind word of
 * `stripWords` removed.
 */
export function foldUnitName(name: string, stripWords: readonly string[]): string {
  return stripTokens(foldTokens(name), foldedWords(stripWords)).join(' ');
}

const TIGER_COUSUB_COUNTY_RE = /^tiger:cousub:(\d{5})\d{5}$/u;

/**
 * The state's county, city, township, school and special district units, sorted by key. `listing`
 * (the parsed Census listing by PID6, as stage 4 reads it) gives each unit its primary county;
 * when a township/cousub unit is absent from the Census listing, its 5-digit county FIPS is
 * derived from its `tiger:cousub:<5-digit county><5-digit cousub>` key. Optional
 * `multiCountyByUnit` adds every county GEOID a cross-county unit spans.
 */
export function unitIndex(
  jurisdictions: readonly BJurisdiction[],
  listing: ReadonlyMap<string, Pick<ParsedListingRow, 'fips_state' | 'fips_county'>> = new Map(),
  multiCountyByUnit: ReadonlyMap<string, readonly string[]> = new Map(),
): readonly UnitIndexEntry[] {
  const units: UnitIndexEntry[] = [];
  for (const row of jurisdictions) {
    if (!INVENTORY_KINDS.has(row.kind)) continue;
    const listed =
      row.census_id !== null
        ? listing.get(row.census_id)
        : row.source_key.startsWith('census:')
          ? listing.get(row.source_key.slice('census:'.length))
          : undefined;
    const listedCounty =
      listed === undefined || listed.fips_county === null
        ? null
        : `${listed.fips_state}${listed.fips_county}`;
    const cousubCounty =
      listedCounty === null ? (TIGER_COUSUB_COUNTY_RE.exec(row.source_key)?.[1] ?? null) : null;
    const county = listedCounty ?? cousubCounty;
    const extras = multiCountyByUnit.get(row.source_key) ?? [];
    const geoids = new Set<string>();
    if (county !== null) geoids.add(county);
    for (const extra of extras) {
      if (extra !== '') geoids.add(extra);
    }
    units.push({
      key: row.source_key,
      kind: row.kind as InventoryUnitKind, // narrowed by INVENTORY_KINDS above
      name: row.name,
      folded: foldUnitName(row.name, []),
      countyGeoids: [...geoids].sort(byteOrder),
      active: row.census_active !== false,
    });
  }
  return units.sort((a, b) => byteOrder(a.key, b.key));
}

const patterns = new WeakMap<LocalContestRule, RegExp | null>();

function patternOf(rule: LocalContestRule): RegExp | null {
  let pattern = patterns.get(rule);
  if (pattern === undefined) {
    pattern = compileOfficePattern(rule.office_pattern);
    patterns.set(rule, pattern);
  }
  return pattern;
}

/** Per unit list and rule: the active units of the rule's kind by their stripped folded name. */
const byName = new WeakMap<
  readonly UnitIndexEntry[],
  WeakMap<LocalContestRule, ReadonlyMap<string, readonly UnitIndexEntry[]>>
>();

function unitsNamed(
  units: readonly UnitIndexEntry[],
  rule: LocalContestRule,
): ReadonlyMap<string, readonly UnitIndexEntry[]> {
  let perRule = byName.get(units);
  if (perRule === undefined) {
    perRule = new WeakMap();
    byName.set(units, perRule);
  }
  let index = perRule.get(rule);
  if (index === undefined) {
    const words = foldedWords(rule.strip_words);
    const built = new Map<string, UnitIndexEntry[]>();
    for (const unit of units) {
      if (!unit.active || unit.kind !== rule.unit_kind) continue;
      const folded = stripTokens(
        unit.folded.split(' ').filter((t) => t !== ''),
        words,
      ).join(' ');
      const list = built.get(folded) ?? [];
      list.push(unit);
      built.set(folded, list);
    }
    index = built;
    perRule.set(rule, index);
  }
  return index;
}

function collapse(value: string | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  const text = value.trim().replace(/\s+/g, ' ');
  return text === '' ? null : text;
}

/** Both the report county and full agency name are mandatory. Retain 'City' in a name
 * such as Nevada City and 'Union' in a district name. */
function californiaUnit(
  group: PlaceableGroup,
  units: readonly UnitIndexEntry[],
  kind: 'city' | 'school_district',
  county: string,
  names: readonly string[],
): UnitIndexEntry | 'unit_not_found' | 'unit_ambiguous' {
  const counties = units.filter(
    (u) => u.active && u.kind === 'county' && u.name.toLowerCase() === county + ' county',
  );
  const code = counties[0]?.countyGeoids.length === 1 ? counties[0].countyGeoids[0] : null;
  if (counties.length > 1) return 'unit_ambiguous';
  if (!code || !/^06[0-9]{3}$/.test(code)) return 'unit_not_found';
  if (group.countyFips !== null && group.countyFips !== code) return 'unit_not_found';
  const hits = units.filter(
    (u) =>
      u.active &&
      u.kind === kind &&
      u.countyGeoids.length === 1 &&
      u.countyGeoids[0] === code &&
      names.includes(u.name.toLowerCase()),
  );
  if (hits.length > 1) return 'unit_ambiguous';
  return hits[0] ?? 'unit_not_found';
}

/** The unit a placed rule names, or why there is none. */
function findUnit(
  group: PlaceableGroup,
  rule: LocalContestRule,
  match: RegExpExecArray,
  units: readonly UnitIndexEntry[],
): UnitIndexEntry | 'unit_not_found' | 'unit_ambiguous' {
  // In the 2022 Indiana file the reporting jurisdiction is a county. Even
  // a township whose name is unique statewide must be inside that county.
  if (rule.state === 'IN' && group.source === 'medsl' && rule.unit_kind === 'township') {
    const code = group.countyFips;
    const county = group.jurisdictionText;
    const printed = match.groups?.['county_name'];
    const township = match.groups?.['unit'];
    if (
      rule.office_type_id !== 'township-officer' ||
      rule.title !== 'Trustee' ||
      group.electionDate !== '2022-11-08' ||
      group.kind !== 'general' ||
      group.special !== false ||
      group.magnitude !== 1 ||
      group.districtText !== null ||
      !code ||
      !/^18[0-9]{3}$/.test(code) ||
      !county ||
      !township ||
      (printed !== undefined && printed !== county)
    )
      return 'unit_not_found';
    const local = units.filter(
      (u) => u.active && u.countyGeoids.length === 1 && u.countyGeoids[0] === code,
    );
    const counties = local.filter((u) => u.kind === 'county');
    const hits = local.filter(
      (u) => u.kind === 'township' && u.name.toUpperCase() === township + ' TOWNSHIP',
    );
    if (counties.length > 1 || hits.length > 1) return 'unit_ambiguous';
    if (counties[0]?.name.toUpperCase() !== county + ' COUNTY') return 'unit_not_found';
    return hits[0] ?? 'unit_not_found';
  }
  if (group.source === 'ca-ceda-city-results') {
    if (
      rule.unit_kind !== 'city' ||
      rule.unit_from !== 'jurisdiction_name' ||
      rule.unit_key !== undefined ||
      !(
        (group.officeText === 'CITY COUNCIL' &&
          rule.office_type_id === 'city-council' &&
          rule.district_from === 'district' &&
          /^[1-9][0-9]?$/.test(group.districtText ?? '')) ||
        (group.officeText === 'MAYOR' &&
          rule.office_type_id === 'mayor' &&
          rule.district_from === 'none' &&
          group.districtText === null) ||
        ((group.officeText === 'CITY CLERK' ||
          group.officeText === 'CITY TREASURER' ||
          group.officeText === 'CITY ATTORNEY' ||
          group.officeText === 'CITY AUDITOR' ||
          group.officeText === 'CITY CONTROLLER') &&
          rule.office_type_id === 'city-officer' &&
          rule.match_title === true &&
          rule.district_from === 'none' &&
          group.districtText === null)
      )
    )
      return 'unit_not_found';
    const parts = group.jurisdictionText?.toLowerCase().split(', ') ?? [];
    const [city, county] = parts;
    if (parts.length !== 2 || !city || !county) return 'unit_not_found';
    return californiaUnit(group, units, 'city', county, [city + ' city', city + ' town']);
  }
  if (group.source === 'ca-ceda-school-results') {
    const county = group.jurisdictionText?.toLowerCase();
    const agency = match.groups?.['agency'];
    const college = agency?.endsWith(' Community College');
    if (
      !county ||
      !agency ||
      agency !== group.officeText ||
      rule.unit_kind !== 'school_district' ||
      rule.unit_key !== undefined ||
      rule.unit_from !== 'agency' ||
      rule.district_from !== 'district' ||
      !/^[1-9][0-9]?$/.test(group.districtText ?? '') ||
      (college
        ? rule.office_type_id !== 'community-college-board'
        : rule.office_type_id !== 'school-board' || !/(?: Elementary| Union)$/u.test(agency))
    )
      return 'unit_not_found';
    return californiaUnit(group, units, 'school_district', county, [
      agency.toLowerCase() + (college ? ' district' : ' school district'),
    ]);
  }
  // Iowa townships frequently share identical names across 20-50 counties (Washington, Center,
  // Jackson, Union, etc.). Require the reporting county and match strictly within that county so
  // a missing township never cross-matches a namesake in another county.
  if (rule.state === 'IA' && rule.unit_kind === 'township') {
    const fips =
      group.countyFips ??
      (() => {
        const j = collapse(group.jurisdictionText);
        if (j === null) return null;
        const want = foldUnitName(j, ['county']);
        if (want === '') return null;
        const counties = units.filter(
          (u) =>
            u.active &&
            u.kind === 'county' &&
            u.countyGeoids.length === 1 &&
            foldUnitName(u.name, ['county']) === want,
        );
        return counties.length === 1 ? (counties[0]?.countyGeoids[0] ?? null) : null;
      })();
    if (fips === null || !/^19\d{3}$/u.test(fips)) return 'unit_not_found';
    const rawUnit =
      rule.unit_from === 'district'
        ? group.districtText
        : rule.unit_from === 'jurisdiction_name'
          ? group.jurisdictionText
          : match.groups?.[rule.unit_from];
    const name = collapse(rawUnit);
    if (name === null) return 'unit_not_found';
    const folded = foldUnitName(name, rule.strip_words);
    if (folded === '') return 'unit_not_found';
    const inCounty = (unitsNamed(units, rule).get(folded) ?? []).filter((u) =>
      u.countyGeoids.includes(fips),
    );
    const [only] = inCounty;
    if (only === undefined) return 'unit_not_found';
    return inCounty.length === 1 ? only : 'unit_ambiguous';
  }
  if (group.source === 'ks-local-results' && rule.state === 'KS') {
    if (rule.unit_kind === 'city') {
      const cityRaw = collapse(match.groups?.[rule.unit_from]);
      if (cityRaw === null) return 'unit_not_found';
      // Preserve literal "City" inside Kansas city names ("Park" != "Park City"): match against
      // the Census "<name> city" folded form directly without stripping "city".
      const expectedFolded = `${foldUnitName(cityRaw, [])} city`;
      const hits = units.filter(
        (u) => u.active && u.kind === 'city' && u.folded === expectedFolded,
      );
      const [first] = hits;
      if (first === undefined) return 'unit_not_found';
      if (hits.length === 1) return first;
      const fips = group.countyFips;
      const inCounty = fips === null ? [] : hits.filter((u) => u.countyGeoids.includes(fips));
      const [only] = inCounty;
      return only !== undefined && inCounty.length === 1 ? only : 'unit_ambiguous';
    }
    if (rule.unit_kind === 'school_district' && rule.office_type_id === 'school-board') {
      const usd = collapse(match.groups?.[rule.unit_from]);
      if (usd === null || !/^\d{3}$/u.test(usd)) return 'unit_not_found';
      const suffix = ` ${usd}`;
      const hits = units.filter((u) => {
        if (!u.active || u.kind !== 'school_district') return false;
        if (u.folded.endsWith(suffix)) return true;
        if (usd === '512' && u.folded.startsWith('shawnee mission')) return true;
        return false;
      });
      if (hits.length > 1) return 'unit_ambiguous';
      return hits[0] ?? 'unit_not_found';
    }
    if (rule.unit_kind === 'school_district' && rule.office_type_id === 'community-college-board') {
      const rawCollege = collapse(match.groups?.[rule.unit_from]);
      if (rawCollege === null) return 'unit_not_found';
      const normCollege = (text: string): string =>
        foldUnitName(text, ['district'])
          .replace(/\bcommunity junior college\b/gu, 'community college')
          .replace(/\band area vocational technical school\b/gu, '')
          .replace(/\bks community college\b/gu, 'community college')
          .replace(/\bkansas community college\b/gu, 'community college')
          .replace(/\bcounty community college\b/gu, 'community college')
          .replace(/\s+/gu, ' ')
          .trim();
      const target = normCollege(rawCollege);
      if (target === '') return 'unit_not_found';
      const hits = units.filter(
        (u) => u.active && u.kind === 'school_district' && normCollege(u.folded) === target,
      );
      if (hits.length > 1) return 'unit_ambiguous';
      return hits[0] ?? 'unit_not_found';
    }
    if (rule.unit_kind === 'special_district' && rule.office_type_id === 'water-district-board') {
      const rawDist = collapse(match.groups?.[rule.unit_from]);
      if (rawDist === null) return 'unit_not_found';
      const normWater = (text: string): string =>
        foldUnitName(text, [])
          .replace(/\bno\s+(?=\d)/gu, '')
          .replace(/\s+/gu, ' ')
          .trim();
      const target = normWater(rawDist);
      if (target === '') return 'unit_not_found';
      const hits = units.filter(
        (u) => u.active && u.kind === 'special_district' && normWater(u.folded) === target,
      );
      if (hits.length === 1 && hits[0] !== undefined) return hits[0];
      if (hits.length > 1) {
        const fips = group.countyFips;
        const inCounty = fips === null ? [] : hits.filter((u) => u.countyGeoids.includes(fips));
        return inCounty.length === 1 && inCounty[0] !== undefined ? inCounty[0] : 'unit_ambiguous';
      }
      return 'unit_not_found';
    }
  }
  // Iowa townships frequently share identical names across 20-50 counties (Washington, Center,
  // Jackson, Union, etc.). Require the reporting county and match strictly within that county so
  // a missing township never cross-matches a namesake in another county.
  if (rule.state === 'IA' && rule.unit_kind === 'township') {
    const fips =
      group.countyFips ??
      (() => {
        const j = collapse(group.jurisdictionText);
        if (j === null) return null;
        const want = foldUnitName(j, ['county']);
        if (want === '') return null;
        const counties = units.filter(
          (u) =>
            u.active &&
            u.kind === 'county' &&
            u.countyGeoids.length === 1 &&
            foldUnitName(u.name, ['county']) === want,
        );
        return counties.length === 1 ? (counties[0]?.countyGeoids[0] ?? null) : null;
      })();
    if (fips === null || !/^19\d{3}$/u.test(fips)) return 'unit_not_found';
    const rawUnit =
      rule.unit_from === 'district'
        ? group.districtText
        : rule.unit_from === 'jurisdiction_name'
          ? group.jurisdictionText
          : match.groups?.[rule.unit_from];
    const name = collapse(rawUnit);
    if (name === null) return 'unit_not_found';
    const folded = foldUnitName(name, rule.strip_words);
    if (folded === '') return 'unit_not_found';
    const inCounty = (unitsNamed(units, rule).get(folded) ?? []).filter((u) =>
      u.countyGeoids.includes(fips),
    );
    const [only] = inCounty;
    if (only === undefined) return 'unit_not_found';
    return inCounty.length === 1 ? only : 'unit_ambiguous';
  }
  if (rule.unit_key !== undefined) {
    const unit = units.find((u) => u.key === rule.unit_key);
    if (unit === undefined || !unit.active || unit.kind !== rule.unit_kind) {
      return 'unit_not_found';
    }
    if (
      isCountyScopedGroup(group) &&
      group.countyFips !== null &&
      !unitInOrCrossesCounty(unit, group.countyFips)
    ) {
      return 'unit_not_found';
    }
    return unit;
  }
  if (rule.unit_from === 'county') {
    // The county the row's county code names.
    const fips = group.countyFips;
    const found =
      fips === null
        ? []
        : units.filter((u) => u.active && u.kind === 'county' && u.countyGeoids.includes(fips));
    const [only] = found;
    if (only === undefined) return 'unit_not_found';
    return found.length === 1 ? only : 'unit_ambiguous';
  }
  const raw =
    rule.unit_from === 'district'
      ? group.districtText
      : rule.unit_from === 'jurisdiction_name'
        ? group.jurisdictionText
        : match.groups?.[rule.unit_from];
  const name = collapse(raw);
  if (name === null) return 'unit_not_found';
  // Utah guard (DN-60): Ogden Valley City is a newly incorporated Weber County municipality
  // distinct from Ogden City. Never allow an Ogden Valley contest to fall back onto Ogden City,
  // and never allow an Ogden City contest to match Ogden Valley City.
  if (rule.state === 'UT' && rule.unit_kind === 'city') {
    const contestIsOgdenValley =
      /\bogden\s+valley\b/iu.test(group.officeText) || /\bogden\s+valley\b/iu.test(name);
    if (contestIsOgdenValley) {
      const ovHits = units.filter(
        (u) => u.active && u.kind === 'city' && /\bogden\s+valley\b/iu.test(u.folded),
      );
      if (ovHits.length === 1 && ovHits[0] !== undefined) return ovHits[0];
      return ovHits.length > 1 ? 'unit_ambiguous' : 'unit_not_found';
    }
  }
  const index = unitsNamed(units, rule);
  const asWritten = index.get(foldUnitName(name, [])) ?? [];
  const folded = foldUnitName(name, rule.strip_words);
  let named = asWritten.length > 0 ? asWritten : folded === '' ? [] : (index.get(folded) ?? []);
  if (named.length === 0) {
    const sq = squeezeUnitName(folded);
    const sqRaw = squeezeUnitName(foldUnitName(name, []));
    if (sq !== '') {
      const near = units.filter((u) => {
        if (!u.active || u.kind !== rule.unit_kind) return false;
        if (
          group.countyFips !== null &&
          u.countyGeoids.length > 0 &&
          !u.countyGeoids.includes(group.countyFips)
        ) {
          return false;
        }
        const candidate = squeezeUnitName(foldUnitName(u.name, rule.strip_words));
        return candidate === sq || candidate === sqRaw;
      });
      if (near.length === 1) named = near;
    }
  }
  const [first] = named;
  if (first === undefined) {
    // Special districts on county ballots often omit the county prefix ("FIRE DISTRICT 3" for
    // "Skagit County Fire Protection District 3"); retry within the reporting county when known.
    if (rule.unit_kind === 'special_district' && group.countyFips !== null) {
      return findCountyPrefixedSpecialDistrict(name, group.countyFips, rule, units);
    }
    // New England towns are classified as `township` in Census while some rules target `city` (and vice versa).
    // Never cross-match when the extracted unit text explicitly names the opposite municipal class.
    if (
      NEW_ENGLAND_STATES.has(rule.state) &&
      (rule.unit_kind === 'city' || rule.unit_kind === 'township')
    ) {
      const altKind: InventoryUnitKind = rule.unit_kind === 'city' ? 'township' : 'city';
      // Slash-combined "City/Town" labels apply to both consolidated cities and towns.
      const rawText = `${group.officeText} ${name}`.replace(
        /\b(?:city\s*\/\s*town|town\s*\/\s*city)\b/giu,
        ' ',
      );
      const explicitConflict =
        (altKind === 'township' && /\bcity\b/iu.test(rawText)) ||
        (altKind === 'city' && /\btown(?:ship)?\b/iu.test(rawText));
      if (!explicitConflict) {
        const altStrip = [...new Set([...rule.strip_words, 'city', 'town', 'township'])];
        const altFolded = foldUnitName(name, altStrip);
        if (altFolded !== '') {
          return findUnitByKind(
            units,
            altKind,
            altStrip,
            altFolded,
            group.countyFips,
            isCountyScopedGroup(group),
          );
        }
      }
    }
    // Georgia consolidated city-counties (Richmond/Augusta, Muscogee/Columbus, Clarke/Athens,
    // Bibb/Macon, Chattahoochee/Cusseta, Quitman/Georgetown) appear as county names on state
    // results files while Census classifies the merged government as a `city` unit.
    if (rule.state === 'GA' && rule.unit_kind === 'city') {
      const compact = folded.replace(/\s+(?:county|city|town)$/u, '').replace(/[^a-z0-9]/gu, '');
      const targets = GA_CONSOLIDATED_CITY_KEYS[compact];
      if (targets !== undefined) {
        const targetSet = new Set(targets);
        const hits = units.filter(
          (u) => u.active && u.kind === 'city' && targetSet.has(compactGaUnitKey(u.folded)),
        );
        if (hits.length === 1 && hits[0] !== undefined) return hits[0];
      }
    }
    // Louisiana consolidated city-parishes (East Baton Rouge, Lafayette, Terrebonne, Orleans)
    // are Census `city` units; resolve parish-level contests onto their consolidated city unit.
    if (rule.state === 'LA' && rule.unit_kind === 'county') {
      const consolidatedCity = LA_CONSOLIDATED_PARISH_CITY[folded];
      if (consolidatedCity !== undefined) {
        const hit = units.find(
          (u) => u.active && u.kind === 'city' && u.folded === consolidatedCity,
        );
        if (hit !== undefined) return hit;
      }
    }
    return 'unit_not_found';
  }
  if (named.length === 1) {
    if (
      isCountyScopedGroup(group) &&
      group.countyFips !== null &&
      !unitInOrCrossesCounty(first, group.countyFips)
    ) {
      return 'unit_not_found';
    }
    return first;
  }
  // Several units share the name: the row's county (or a county captured in brackets by the rule)
  // tells them apart.
  let fips = group.countyFips;
  if (fips === null) {
    const rawBracketCounty = collapse(match.groups?.['county'] ?? match.groups?.['county_sq']);
    if (rawBracketCounty !== null) {
      const countyFolded = foldUnitName(rawBracketCounty, ['county']);
      if (countyFolded !== '') {
        const countyMatches = units.filter(
          (u) =>
            u.active &&
            u.kind === 'county' &&
            u.countyGeoids.length === 1 &&
            foldUnitName(u.name, ['county']) === countyFolded,
        );
        if (countyMatches.length === 1) {
          fips = countyMatches[0]?.countyGeoids[0] ?? null;
        }
      }
    }
  }
  const inCounty = fips === null ? [] : named.filter((u) => u.countyGeoids.includes(fips));
  const [only] = inCounty;
  return only !== undefined && inCounty.length === 1 ? only : 'unit_ambiguous';
}

const TITLE_TAIL =
  /[ ,;-]+\(?(?:(?:full|partial|unexpired|short|regular|new|\d|two|three|four|five|six|yr|year)?[- ]{0,3}(?:full[- ]|partial[- ]|unexpired[- ])?(?:(?:\d|two|three|four|five|six)[- ]{0,3})?(?:years?|yrs?)\.?(?:[- ](?:full |partial |unexpired )?terms?)?|(?:full|partial|short|regular|unexpired)[- ]terms?|(?:partial |full )?(?:unexpired )?term (?:ending|expiring|expires|ends)[ :]*[\d/]+|unexpired|unexp\.?|(?:to )?fill (?:an? |the )?vacancy|vacancy|(?:vote (?:for|on)|elect)(?: not more than| up to| any)? [\w]+|vote for [\w ]+(?:\([\w ]+\))?)\)?[-, ]*$/iu;

const TITLE_SHORT =
  /\b(?:unexp\w*|partial|short term|vacancy|to fill|special election)\b|\bUTE ?(?=\d)|\bterm (?:ending|expiring)|\(?\b(?:1|2|3|one|two|three)[- ]{0,3}(?:years?|yrs?)\b/iu;

const SPELLED_NUMBERS: Readonly<Record<string, number>> = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
  thirteen: 13,
  fourteen: 14,
  fifteen: 15,
  sixteen: 16,
  seventeen: 17,
  eighteen: 18,
  nineteen: 19,
  twenty: 20,
};

const SPELLED_SEAT_NUMBER =
  /\b(district|ward|position|place|seat|zone) (twenty[- ])?(one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty)\b/giu;

const EXCLUDES_SHORT_TERM_PATTERN = /\(\?!.*(?:vacancy|unexpired)/iu;

/**
 * Strips term-length phrases, party prefixes/suffixes, vote-for instructions, and spelled-out seat
 * numbers from a copy of a contest title before placing rules run. The original raw title is kept
 * untouched for provenance and marker checks; `short` records whether short-term/vacancy wording
 * was present.
 */
export function cleanTitle(raw: string): { readonly title: string; readonly short: boolean } {
  let t = raw.replace(/&amp;/gu, '&').replace(/\s+/gu, ' ').trim();
  const short = TITLE_SHORT.test(t);
  t = t
    .replace(/^(?:special election for |special (?!district\b))/iu, '')
    .replace(/^(?:dem|rep|democratic|republican)(?: - | )/iu, '')
    .replace(/[ -]+(?:dem|rep|democratic|republican)$/iu, '');
  t = t
    .replace(
      / ?\((?:unexpired|partial|full|\d[- ]{0,3}ye?a?r|one|two|three|four|five|six|to fill)[^)]*\)/giu,
      '',
    )
    .replace(/ (?:- )?(?:partial )?(?:unexpired )?term (?:ending|expiring) [\d/]+/iu, '')
    .replace(/,? \d[- ]year term\b/iu, '');
  for (let i = 0; i < 4; i += 1) {
    const next = t.replace(TITLE_TAIL, '').trim();
    if (next === t || next === '') break;
    t = next;
  }
  t = t.replace(
    SPELLED_SEAT_NUMBER,
    (whole: string, kind: string, twenty: string | undefined, num: string) => {
      const value = SPELLED_NUMBERS[num.toLowerCase()];
      if (value === undefined) return whole;
      if (twenty !== undefined && value >= 10) return whole;
      return `${kind} ${String((twenty !== undefined ? 20 : 0) + value)}`;
    },
  );
  t = t
    .replace(/ ?\b[2468][ -]?(?:yr|year)s?\b\.?(?: ?(?:full )?term)?/giu, '')
    .replace(/ ?\(\)/gu, '')
    .replace(/\s+/gu, ' ')
    .trim();
  const half = /^(.{6,}) \1$/iu.exec(t);
  if (half?.[1] !== undefined) t = half[1];
  return { title: t, short };
}

/** One spelling for `Saint`/`St`, `Mount`/`Mt`, `Fort`/`Ft`, `Heights`/`Hts`, and no spaces. */
function squeezeUnitName(folded: string): string {
  return folded
    .replace(/\bsaint\b/gu, 'st')
    .replace(/\bmount\b/gu, 'mt')
    .replace(/\bfort\b/gu, 'ft')
    .replace(/\bheights\b/gu, 'hts')
    .replace(/\bpoint\b/gu, 'pt')
    .replace(/\band\b/gu, '')
    .replace(/\bnorth\b/gu, 'n')
    .replace(/\bsouth\b/gu, 's')
    .replace(/\beast\b/gu, 'e')
    .replace(/\bwest\b/gu, 'w')
    .replace(/ /gu, '');
}

const NEW_ENGLAND_STATES: ReadonlySet<string> = new Set(['CT', 'MA', 'ME', 'NH', 'RI', 'VT']);

/**
 * True when the contest comes from a single-county result file whose district matches must stay
 * inside the reporting county (unless the district crosses the county line via `countyGeoids`).
 */
export function isCountyScopedGroup(
  group: Pick<PlaceableGroup, 'source' | 'countyScoped'>,
): boolean {
  return (
    group.countyScoped === true ||
    group.source === 'clarity-enr' ||
    group.source === 'enhanced-voting' ||
    group.source.endsWith('-county-results')
  );
}

/** True when `unit` belongs to or crosses into `countyFips` (or carries no county metadata). */
function unitInOrCrossesCounty(unit: UnitIndexEntry, countyFips: string): boolean {
  return unit.countyGeoids.length === 0 || unit.countyGeoids.includes(countyFips);
}

const GA_CONSOLIDATED_CITY_KEYS: Readonly<Record<string, readonly string[]>> = {
  ...(CONSOLIDATED_STATE_ALIASES['GA'] ?? {}),
  athens: ['athensclarke'],
  augusta: ['augustarichmond'],
  macon: ['maconbibb'],
  cusseta: ['cussetachattahoochee'],
  georgetown: ['georgetownquitman'],
};

function compactGaUnitKey(folded: string): string {
  return folded
    .replace(/\s+balance$/u, '')
    .replace(/\s+(?:unified|consolidated)\s+government$/u, '')
    .replace(/\s+(?:county|city|town)$/u, '')
    .replace(/[^a-z0-9]/gu, '');
}

const LA_CONSOLIDATED_PARISH_CITY: Readonly<Record<string, string>> = {
  'east baton rouge': 'baton rouge city',
  lafayette: 'lafayette city',
  terrebonne: 'houma city',
  orleans: 'new orleans city',
};

function normalizeSpecialDistrict(text: string): string {
  return text
    .replace(/\bdists?\b/gu, 'district')
    .replace(/\b0+(?=\d)/gu, '')
    .replace(/\bpublic hospital\b/gu, 'hospital')
    .replace(/\bparks? (?:and )?rec(?:reation)?\b/gu, 'park recreation')
    .replace(/\bnumber\b/gu, 'no')
    .replace(/\bfire protection districts?\b/gu, 'fire district')
    .replace(/\bfire dists?\b/gu, 'fire district')
    .replace(/\bwater and sewer districts?\b/gu, 'water sewer district')
    .replace(/\bno\s+(?=\d)/gu, '')
    .replace(/\s+/gu, ' ')
    .trim();
}

function findUnitByKind(
  units: readonly UnitIndexEntry[],
  kind: InventoryUnitKind,
  stripWords: readonly string[],
  foldedName: string,
  countyFips: string | null,
  countyScoped = false,
): UnitIndexEntry | 'unit_not_found' | 'unit_ambiguous' {
  const words = foldedWords(stripWords);
  const hits: UnitIndexEntry[] = [];
  for (const unit of units) {
    if (!unit.active || unit.kind !== kind) continue;
    const folded = stripTokens(
      unit.folded.split(' ').filter((t) => t !== ''),
      words,
    ).join(' ');
    if (folded === foldedName) hits.push(unit);
  }
  const [first] = hits;
  if (first === undefined) return 'unit_not_found';
  if (hits.length === 1) {
    if (countyScoped && countyFips !== null && !unitInOrCrossesCounty(first, countyFips)) {
      return 'unit_not_found';
    }
    return first;
  }
  const inCounty =
    countyFips === null ? [] : hits.filter((u) => u.countyGeoids.includes(countyFips));
  const [only] = inCounty;
  return only !== undefined && inCounty.length === 1 ? only : 'unit_ambiguous';
}

function findCountyPrefixedSpecialDistrict(
  name: string,
  countyFips: string,
  rule: LocalContestRule,
  units: readonly UnitIndexEntry[],
): UnitIndexEntry | 'unit_not_found' | 'unit_ambiguous' {
  const counties = units.filter(
    (u) => u.active && u.kind === 'county' && u.countyGeoids.includes(countyFips),
  );
  if (counties.length !== 1) return 'unit_not_found';
  const county = counties[0];
  if (county === undefined) return 'unit_not_found';
  const countyBase = foldUnitName(county.name, ['county']);
  const prefixedFolded = foldUnitName(`${county.name} ${name}`, rule.strip_words);
  const byExact = (unitsNamed(units, rule).get(prefixedFolded) ?? []).filter((u) =>
    u.countyGeoids.includes(countyFips),
  );
  if (byExact.length === 1 && byExact[0] !== undefined) return byExact[0];
  if (byExact.length > 1) return 'unit_ambiguous';

  // Match special districts in this county after stripping the county prefix and normalizing
  // common district wording (e.g., "FIRE DISTRICT 3" -> "Skagit County Fire Protection District 3").
  const words = foldedWords(rule.strip_words);
  const targetStripped = foldUnitName(name, rule.strip_words);
  const countyPrefixes = [`${countyBase} county `, `${countyBase} `];
  let wholeTarget = foldUnitName(name, []);
  for (const prefix of countyPrefixes) {
    if (wholeTarget.startsWith(prefix)) {
      wholeTarget = wholeTarget.slice(prefix.length);
      break;
    }
  }
  const targetNorm = normalizeSpecialDistrict(wholeTarget);
  const hits: UnitIndexEntry[] = [];
  for (const unit of units) {
    if (
      !unit.active ||
      unit.kind !== 'special_district' ||
      !unit.countyGeoids.includes(countyFips)
    ) {
      continue;
    }
    let withoutCounty = unit.folded;
    for (const prefix of countyPrefixes) {
      if (withoutCounty.startsWith(prefix)) {
        withoutCounty = withoutCounty.slice(prefix.length);
        break;
      }
    }
    const stripped = stripTokens(
      withoutCounty.split(' ').filter((t) => t !== ''),
      words,
    ).join(' ');
    if (
      (targetStripped !== '' && stripped === targetStripped) ||
      (targetNorm !== '' && normalizeSpecialDistrict(withoutCounty) === targetNorm)
    ) {
      hits.push(unit);
    }
  }
  if (hits.length === 1 && hits[0] !== undefined) return hits[0];
  return hits.length > 1 ? 'unit_ambiguous' : 'unit_not_found';
}

/** Parses one normalised non-empty uppercase seat label; null when unreadable. */
function parseSeatLabel(label: string): string | null {
  if (LABEL_NUMBER.test(label) || LABEL_LETTER.test(label)) {
    return label;
  }
  const cardinalWord = LABEL_CARDINAL_WORD.exec(label);
  if (cardinalWord?.[1] !== undefined && cardinalWord[2] !== undefined) {
    const num = CARDINAL_WORDS[cardinalWord[2]];
    if (num !== undefined) return `${expandLabelKind(cardinalWord[1])} ${num}`;
  }
  const directionalAfter = LABEL_DIRECTIONAL_AFTER.exec(label);
  if (directionalAfter?.[1] !== undefined && directionalAfter[2] !== undefined) {
    return `${normalizeCompass(directionalAfter[2])} ${expandLabelKind(directionalAfter[1])}`;
  }
  const directional = LABEL_DIRECTIONAL.exec(label);
  if (directional?.[1] !== undefined && directional[2] !== undefined) {
    return `${normalizeCompass(directional[1])} ${expandLabelKind(directional[2])}`;
  }
  const word = LABEL_WORD.exec(label);
  if (word?.[1] !== undefined && word[2] !== undefined) {
    return `${expandLabelKind(word[1])} ${normalizeSeatNumber(word[2])}`;
  }
  const compound = LABEL_COMPOUND_POSITION.exec(label);
  if (
    compound?.[1] !== undefined &&
    compound[2] !== undefined &&
    compound[3] !== undefined &&
    compound[4] !== undefined
  ) {
    return `${expandLabelKind(compound[1])} ${normalizeSeatNumber(compound[2])} ${expandLabelKind(compound[3])} ${normalizeSeatNumber(compound[4])}`;
  }
  const ordinalNum = LABEL_ORDINAL_NUM.exec(label);
  if (ordinalNum?.[1] !== undefined && ordinalNum[2] !== undefined) {
    return `${expandLabelKind(ordinalNum[2])} ${normalizeSeatNumber(ordinalNum[1])}`;
  }
  const ordinalWord = LABEL_ORDINAL_WORD.exec(label);
  if (ordinalWord?.[1] !== undefined && ordinalWord[2] !== undefined) {
    const num = ORDINAL_WORDS[ordinalWord[1]];
    if (num !== undefined) return `${expandLabelKind(ordinalWord[2])} ${num}`;
  }
  return null;
}

/** The seat label of a placed contest: null for the whole unit, or why it cannot be read. */
function readLabel(
  group: PlaceableGroup,
  rule: LocalContestRule,
  match: RegExpExecArray,
): { readonly label: string | null } | 'label_unreadable' {
  if (rule.district_from === 'none') return { label: null };
  const raw =
    rule.district_from === 'district' ? group.districtText : match.groups?.[rule.district_from];
  const collapsed = collapse(raw);
  if (
    rule.state === 'LA' &&
    rule.source === 'la-results' &&
    (rule.office_type_id === 'justice-of-the-peace' ||
      (rule.office_type_id === 'county-row-other' && /\bconstable\b/iu.test(rule.title)))
  ) {
    if (collapsed === null) return { label: null };
    if (
      /^(?:justice(?:\(s\)|s)?\s+of\s+the\s+peace\s+)?(?:parish[- ]?wide|at[- ]?large)$/iu.test(
        collapsed,
      )
    ) {
      return { label: null };
    }
    const cleaned = normalizeLaJusticeSeatLabel(collapsed);
    if (cleaned !== null) return { label: cleaned.toUpperCase() };
  }
  const label = collapsed === null ? null : collapsed.toUpperCase();
  if (label === null || LABEL_WHOLE.test(label)) return { label: null };
  const atLargePrefixed = LABEL_AT_LARGE_PREFIX.exec(label);
  if (atLargePrefixed?.[1] !== undefined) {
    const inner = parseSeatLabel(atLargePrefixed[1]);
    if (inner !== null && /\b(?:WARD|DISTRICT)\b/.test(inner)) {
      return { label: `AT-LARGE ${inner}` };
    }
    return 'label_unreadable';
  }
  const parsed = parseSeatLabel(label);
  return parsed === null ? 'label_unreadable' : { label: parsed };
}

/** The kebab form of a seat label, `all` for the whole unit. */
export function labelKey(label: string | null): string {
  return label === null ? 'all' : kebab(label);
}

/** `<ST>|<jurisdiction key>|<office_type_id>|<kebab(label) or all>[|<kebab(role)>]` */
export function inventoryKey(
  state: string,
  unitKey: string,
  officeTypeId: string,
  label: string | null,
  role?: string | null,
): string {
  const base = `${state}|${unitKey}|${officeTypeId}|${labelKey(label)}`;
  if (role === undefined || role === null) return base;
  const roleSlug = kebab(role);
  return roleSlug === '' ? base : `${base}|${roleSlug}`;
}

/** The parts of an inventory key; null when it is not one. */
export function parseInventoryKey(key: string): {
  state: string;
  unitKey: string;
  officeTypeId: string;
  label: string;
  role?: string;
} | null {
  const parts = key.split('|');
  const [state, unitKey, officeTypeId, label, role] = parts;
  if (
    (parts.length !== 4 && parts.length !== 5) ||
    state === undefined ||
    unitKey === undefined ||
    officeTypeId === undefined ||
    label === undefined ||
    (parts.length === 5 && (role === undefined || role === ''))
  ) {
    return null;
  }
  return role === undefined
    ? { state, unitKey, officeTypeId, label }
    : { state, unitKey, officeTypeId, label, role };
}

/**
 * Places one contest: tries rules of the state and source whose anchored pattern matches the raw
 * office text in file order. When no rule places the raw title (or a matched title only fails on
 * unit lookup), tries a cleaned copy (`cleanTitle`) in file order while keeping the raw title on
 * `group` for provenance and skipping rules that explicitly exclude vacancy/unexpired titles.
 */
export function placeGroup<G extends PlaceableGroup>(
  group: G,
  rules: readonly LocalContestRule[],
  units: readonly UnitIndexEntry[],
  state: string,
): PlacedContest | Unplaced<G> {
  const cleaned = cleanTitle(group.officeText);
  const hasCleanedVariant = cleaned.title !== '' && cleaned.title !== group.officeText;
  const passes: readonly { readonly text: string; readonly isCleaned: boolean }[] =
    hasCleanedVariant
      ? [
          { text: group.officeText, isCleaned: false },
          { text: cleaned.title, isCleaned: true },
        ]
      : [{ text: group.officeText, isCleaned: false }];
  let matchedAny = false;
  let lastLabelUnreadable = false;
  for (let p = 0; p < passes.length; p += 1) {
    const pass = passes[p];
    if (pass === undefined) continue;
    for (const candidate of rules) {
      if (candidate.state !== state || candidate.source !== group.source) continue;
      if (
        pass.isCleaned &&
        cleaned.short &&
        EXCLUDES_SHORT_TERM_PATTERN.test(candidate.office_pattern)
      ) {
        continue;
      }
      const match = patternOf(candidate)?.exec(pass.text) ?? null;
      if (match === null) continue;
      matchedAny = true;
      const unit = findUnit(group, candidate, match, units);
      if (unit === 'unit_not_found') continue;
      if (typeof unit === 'string') {
        return { group, reason: unit };
      }
      const read = readLabel(group, candidate, match);
      if (read === 'label_unreadable') {
        if (p + 1 < passes.length) {
          lastLabelUnreadable = true;
          break;
        }
        return { group, reason: read };
      }
      const role =
        candidate.office_type_id === 'city-officer' && candidate.match_title === true
          ? candidate.title
          : undefined;
      return {
        key: inventoryKey(state, unit.key, candidate.office_type_id, read.label, role),
        rule: candidate,
        unitKey: unit.key,
        label: read.label,
      };
    }
  }
  return {
    group,
    reason: lastLabelUnreadable ? 'label_unreadable' : matchedAny ? 'unit_not_found' : 'no_rule',
  };
}

/** A label compared without its kind word and leading zeros: `001`, `DISTRICT 1` and `district-1` are one seat. */
export function seatToken(key: string): string {
  const tokens = key.split('-').filter((token) => token !== '');
  const [first, second] = tokens;
  let rest = tokens;
  if (tokens.length > 2 && first === 'trustee' && second === 'area') {
    rest = tokens.slice(2);
  } else if (tokens.length > 1 && first !== undefined && SEAT_WORDS.has(first)) {
    rest = tokens.slice(1);
  }
  const joined = rest.join('-');
  return /^0+\d+[a-z]?$/.test(joined) ? joined.replace(/^0+(?=\d)/, '') : joined;
}

/** True when a kebab seat label is a bare number or single letter without a kind word (`003`, `3`, `a`). */
export function isBareSeatLabelKey(key: string): boolean {
  return /^\d{1,3}$/.test(key) || /^[a-z]$/.test(key);
}

/** The kind prefix of a kebab seat label (`district`, `ward`, `trustee-area`), or null when bare/other. */
export function seatKindPrefix(key: string): string | null {
  const tokens = key.split('-').filter((token) => token !== '');
  const [first, second] = tokens;
  if (tokens.length > 2 && first === 'trustee' && second === 'area') {
    return 'trustee-area';
  }
  if (tokens.length > 1 && first !== undefined && SEAT_WORDS.has(first)) {
    return first;
  }
  return null;
}

/** A title's label part: its text after the last comma, when that is a seat label. */
const TITLE_LABEL =
  /,\s*((?:at[- ]large\s+)?(?:ward|district|dist\.?|position|pos\.?|seat|zone|area|post|place|division|div\.?|region|subdistrict|subdivision|group|precinct|trustee area)\s+[0-9a-z]{1,4}|(?:at[- ]large\s+)?(?:north[- ]?east|north[- ]?west|south[- ]?east|south[- ]?west|north|south|east|west|central)\s+(?:ward|district|dist\.?|precinct|pct\.?|zone|area|division|div\.?|region|subdistrict|subdivision|end)|\d{1,3})$/iu;

/**
 * The seat label key of an office: the label of a by-district seat's district, else its title's
 * label part, else `all`.
 */
function officeLabel(office: InventoryOfficeRef): string {
  const fallback = `parent_fallback:${office.jurisdiction_key}:`;
  if (office.district_key.startsWith(fallback)) {
    return office.district_key.slice(fallback.length);
  }
  const ward = /^ward:\d+:(.+)$/.exec(office.district_key);
  if (ward?.[1] !== undefined) return ward[1];
  const titled =
    office.title === undefined || office.title === null ? null : TITLE_LABEL.exec(office.title);
  return titled?.[1] === undefined ? 'all' : kebab(titled[1]);
}

/** The placing rule's office title, and whether a template office must carry it (`match_title`). */
export type RuleTitle = { readonly text: string; readonly required: boolean };

/** Report emitted when a placed contest's office words name a different role than the matched office title. */
export type ContestTitleMismatch = {
  readonly contestRole: string;
  readonly officeRole: string;
  readonly contestText: string;
  readonly officeTitle: string;
  readonly officeSlug: string;
  readonly key: string;
};

const OFFICE_ROLE_PATTERNS: readonly (readonly [role: string, pattern: RegExp])[] = [
  [
    'council',
    /\b(?:council(?:\s*(?:member|person|man|woman|or))?s?|alder(?:man|men|woman|women|person|persons)|select(?:man|men|woman|women|person|persons|board))\b/iu,
  ],
  ['supervisor', /\bsupervisors?\b/iu],
  ['mayor', /\bmayors?\b/iu],
  ['clerk', /\bclerks?\b/iu],
  ['treasurer', /\btreasurers?\b/iu],
  ['sheriff', /\bsheriffs?\b/iu],
  ['assessor', /\bassessors?\b/iu],
  ['auditor', /\bauditors?\b/iu],
  ['coroner', /\bcoroners?\b/iu],
  ['recorder', /\brecorders?\b/iu],
  ['surveyor', /\bsurveyors?\b/iu],
  ['constable', /\bconstables?\b/iu],
  ['highway', /\b(?:(?:highway|road)\s+superintendents?|superintendents?\s+of\s+highways)\b/iu],
  ['judge', /\b(?:judges?|justices?|magistrates?)\b/iu],
  [
    'prosecutor',
    /\b(?:district|prosecuting|county|state(?:'s)?|commonwealth(?:'s)?)\s+attorneys?\b/iu,
  ],
  ['tax_collector', /\b(?:tax\s+collectors?|collectors?\s+of\s+taxes|receivers?\s+of\s+taxes)\b/iu],
];

/** Role pairs that frequently represent the same or combined office across state naming conventions. */
const COMPATIBLE_ROLE_PAIRS: ReadonlySet<string> = new Set([
  'assessor|tax_collector',
  'auditor|clerk',
  'auditor|recorder',
  'auditor|treasurer',
  'clerk|recorder',
  'tax_collector|treasurer',
]);

function rolePairKey(a: string, b: string): string {
  return a < b ? `${a}|${b}` : `${b}|${a}`;
}

function officeRolesOf(text: string): readonly string[] {
  const roles: string[] = [];
  for (const [role, pattern] of OFFICE_ROLE_PATTERNS) {
    if (pattern.test(text)) {
      roles.push(role);
    }
  }
  return roles;
}

/**
 * Checks whether a contest's office text names a different office role than the resolved office's
 * title. Returns null when either text names no recognized role, when they share a role, or when
 * the role pair is a known combined-office equivalence. Used in report mode so mismatches are
 * surfaced without refusing valid matches.
 */
export function contestTitleWordMismatch(
  contestText: string,
  officeTitle: string | null | undefined,
): { readonly contestRole: string; readonly officeRole: string } | null {
  if (officeTitle === null || officeTitle === undefined || officeTitle.trim() === '') {
    return null;
  }
  const contestRoles = officeRolesOf(contestText);
  const officeRoles = officeRolesOf(officeTitle);
  if (contestRoles.length === 0 || officeRoles.length === 0) {
    return null;
  }
  for (const cRole of contestRoles) {
    if (officeRoles.includes(cRole)) {
      return null;
    }
  }
  for (const cRole of contestRoles) {
    for (const oRole of officeRoles) {
      if (COMPATIBLE_ROLE_PAIRS.has(rolePairKey(cRole, oRole))) {
        return null;
      }
    }
  }
  const [contestRole] = contestRoles;
  const [officeRole] = officeRoles;
  if (contestRole === undefined || officeRole === undefined) {
    return null;
  }
  return { contestRole, officeRole };
}

/** True when an office's selection method indicates voters elect all or part of it. */
function isElectedOfficeSelection(chosenBy: string | null | undefined): boolean {
  if (chosenBy === null || chosenBy === undefined) return false;
  const normalized = chosenBy
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_');
  return normalized === 'elected' || normalized === 'elected_in_part';
}

/**
 * True when an office must be refused for contest/result placement:
 * - any office explicitly marked as non-elected (e.g. appointed, landowners, unknown);
 * - any office marked `placeholder: true`;
 * - any office whose identity carries the `|placeholder|` mark unless it has graduated to a known
 *   size (`placeholder: false` or `seat_count_known: true`, never `seat_count_known: false`) AND
 *   voters elect all or part of it (`chosen_by` is `elected` or `elected_in_part`).
 */
function isRefusedPlaceholderOrNonElected(office: InventoryOfficeRef): boolean {
  if (office.chosen_by !== undefined && !isElectedOfficeSelection(office.chosen_by)) {
    return true;
  }
  const hasPlaceholderIdentity = office.identity.split('|')[1] === 'placeholder';
  const isMarkedPlaceholder = office.placeholder === true;
  if (!hasPlaceholderIdentity && !isMarkedPlaceholder) {
    return false;
  }
  if (isMarkedPlaceholder || office.seat_count_known === false) {
    return true;
  }
  if (office.placeholder !== false && office.seat_count_known !== true) {
    return true;
  }
  return !isElectedOfficeSelection(office.chosen_by);
}

const WHOLE_DISTRICT_MARKERS =
  /^(?:AT[- ]LARGE|CITY[- ]?WIDE|COUNTY[- ]?WIDE|TOWN[- ]?WIDE|BOROUGH[- ]?WIDE|VILLAGE[- ]?WIDE|DISTRICT[- ]?WIDE|PARISH[- ]?WIDE|STATE[- ]?WIDE|ALL)$/iu;
const AT_LARGE_TEXT = /\bat[- ]large\b/iu;

function isWholeUnitBoard(office: InventoryOfficeRef): boolean {
  if (office.identity.split('|')[1] === 'placeholder') return false;
  if (officeLabel(office) !== 'all') return false;
  return (office.seats !== undefined && office.seats > 1) || office.seat_count_known === false;
}

function titleMatchesRule(office: InventoryOfficeRef, ruleTitle: RuleTitle): boolean {
  const wanted = foldTokens(ruleTitle.text);
  if (wanted.length === 0) return false;
  const title = office.title ?? '';
  const tokens = foldTokens(title);
  if (tokens.length >= wanted.length && endsWithTokens(tokens, wanted)) return true;
  const comma = title.indexOf(',');
  if (comma === -1) return false;
  const prefix = foldTokens(title.slice(0, comma));
  return prefix.length === wanted.length && startsWithTokens(prefix, wanted);
}

function inventoryOfficeMatch(
  key: string,
  offices: readonly InventoryOfficeRef[],
  ruleTitle: RuleTitle | null = null,
): { readonly office: InventoryOfficeRef; readonly boardFallback: boolean } | null {
  const own = offices.find((office) => office.identity === `contest:${key}`);
  if (own !== undefined) {
    return isRefusedPlaceholderOrNonElected(own) ? null : { office: own, boardFallback: false };
  }
  const parts = parseInventoryKey(key);
  if (parts === null) return null;
  const rawSeat = seatToken(parts.label);
  const seat = rawSeat === 'at-large' ? 'all' : rawSeat;
  if (parts.label !== 'all' && (/^\d+[a-z]?$/.test(seat) || /^[a-z]$/.test(seat))) {
    const queryBare = isBareSeatLabelKey(parts.label);
    const queryKind = seatKindPrefix(parts.label);
    const joinedContest = offices.filter((office) => {
      if (
        office.jurisdiction_key !== parts.unitKey ||
        office.office_type_id !== parts.officeTypeId ||
        !office.identity.startsWith('contest:') ||
        isRefusedPlaceholderOrNonElected(office)
      ) {
        return false;
      }
      const officeKey = parseInventoryKey(office.identity.slice('contest:'.length));
      if (officeKey === null || officeKey.label === 'all') return false;
      if (seatToken(officeKey.label) !== seat) return false;
      if (queryBare || isBareSeatLabelKey(officeKey.label)) return true;
      return queryKind !== null && queryKind === seatKindPrefix(officeKey.label);
    });
    const [onlyJoined] = joinedContest;
    if (onlyJoined !== undefined && joinedContest.length === 1) {
      return { office: onlyJoined, boardFallback: false };
    }
  }
  let matches = offices.filter(
    (office) =>
      office.jurisdiction_key === parts.unitKey &&
      office.office_type_id === parts.officeTypeId &&
      !office.identity.startsWith('contest:') &&
      !isRefusedPlaceholderOrNonElected(office) &&
      seatToken(officeLabel(office)) === seat,
  );
  if (matches.length === 0 && parts.label !== 'all') {
    const sameUnitType = offices.filter(
      (office) =>
        office.jurisdiction_key === parts.unitKey && office.office_type_id === parts.officeTypeId,
    );
    const sameUnitNonPlaceholder = sameUnitType.filter(
      (office) => office.identity.split('|')[1] !== 'placeholder',
    );
    const hasPerSeatOffices = sameUnitNonPlaceholder.some(
      (office) => officeLabel(office) !== 'all',
    );
    if (!hasPerSeatOffices) {
      const boards = sameUnitNonPlaceholder.filter(
        (office) => !isRefusedPlaceholderOrNonElected(office) && isWholeUnitBoard(office),
      );
      const [onlyBoard] = boards;
      if (
        onlyBoard !== undefined &&
        boards.length === 1 &&
        (ruleTitle?.required !== true || titleMatchesRule(onlyBoard, ruleTitle))
      ) {
        return { office: onlyBoard, boardFallback: true };
      }
    }
    // When a seat-labeled contest (e.g. Ward 1 or 001) targets a unit whose only office of that
    // type is a graduated placeholder-marked whole board, fall back to that whole board.
    if (seat !== 'all') {
      const hasSpecificSeatOffice = sameUnitType.some(
        (office) =>
          office.identity.startsWith('contest:') || seatToken(officeLabel(office)) !== 'all',
      );
      if (!hasSpecificSeatOffice) {
        matches = sameUnitType.filter(
          (office) =>
            office.identity.split('|')[1] === 'placeholder' &&
            !isRefusedPlaceholderOrNonElected(office) &&
            seatToken(officeLabel(office)) === 'all',
        );
      }
    }
    if (matches.length === 0) return null;
  }
  const [only] = matches;
  if (only !== undefined && matches.length === 1 && ruleTitle?.required !== true) {
    return { office: only, boardFallback: false };
  }
  if (ruleTitle === null || matches.length === 0) return null;
  const titled = matches.filter((office) => titleMatchesRule(office, ruleTitle));
  const [one] = titled;
  return one !== undefined && titled.length === 1 ? { office: one, boardFallback: false } : null;
}

/**
 * The office slug an inventory key resolves to in a state's offices: the stage 4 office made for
 * the key (identity contest:<key>), else the one template office of the same unit, type and seat
 * label (its district's label, or its title's label part), else when a labelled contest has no
 * matching seat office and the unit has a single whole-unit board of that office type, that board.
 * When several share them (a township's clerk and treasurer, both township officers), or when the
 * rule requires it, only an office whose title ends with the placing rule's `title` (`Clerk`)
 * counts; null when there is none or several.
 */
export function inventoryOfficeSlug(
  key: string,
  offices: readonly InventoryOfficeRef[],
  ruleTitle: RuleTitle | null = null,
): string | null {
  return inventoryOfficeMatch(key, offices, ruleTitle)?.office.slug ?? null;
}

/**
 * Seat discriminator for a contest resolved onto a whole-unit board: a named sub-district from
 * `districtText` when the rule ignored districts (`district_from: none`, e.g. Virginia magisterial
 * districts like Chancellor or Courtland), or `at-large` when an at-large contest lands on a
 * whole-unit board whose slug and title do not already name `at-large`.
 */
function boardSeatLabelOf(
  group: PlaceableGroup,
  placed: PlacedContest,
  matchedOffice: InventoryOfficeRef,
  units: readonly UnitIndexEntry[],
): string | null {
  if (!isWholeUnitBoard(matchedOffice)) return null;
  const rawDistrict = collapse(group.districtText);
  if (
    placed.rule.unit_from !== 'district' &&
    placed.rule.district_from === 'none' &&
    rawDistrict !== null &&
    /[a-z]/iu.test(rawDistrict) &&
    !WHOLE_DISTRICT_MARKERS.test(rawDistrict)
  ) {
    const unit = units.find((u) => u.key === placed.unitKey);
    const strip = placed.rule.strip_words;
    const foldedDistrict = foldUnitName(rawDistrict, strip);
    const foldedDistrictRaw = foldUnitName(rawDistrict, []);
    const foldedUnit = unit === undefined ? '' : foldUnitName(unit.name, strip);
    const foldedJurisdiction =
      group.jurisdictionText === null ? '' : foldUnitName(group.jurisdictionText, strip);
    if (
      foldedDistrict !== '' &&
      foldedDistrict !== foldedUnit &&
      foldedDistrictRaw !== (unit?.folded ?? '') &&
      foldedDistrict !== foldedJurisdiction
    ) {
      const slugged = kebab(rawDistrict);
      if (slugged !== '') return slugged;
    }
  }
  const officeNamesAtLarge =
    matchedOffice.slug.includes('at-large') ||
    (matchedOffice.title !== undefined &&
      matchedOffice.title !== null &&
      AT_LARGE_TEXT.test(matchedOffice.title));
  if (
    !officeNamesAtLarge &&
    ((rawDistrict !== null && /^at[- ]large$/iu.test(rawDistrict)) ||
      AT_LARGE_TEXT.test(group.officeText))
  ) {
    return 'at-large';
  }
  return null;
}

/** A contest of a results source to its inventory key and office slug, or why it has none. */
export function resolveInventoryContest<G extends PlaceableGroup>(
  group: G,
  ctx: {
    readonly rules: readonly LocalContestRule[];
    readonly units: readonly UnitIndexEntry[];
    readonly offices: readonly InventoryOfficeRef[];
    readonly state: string;
    readonly onTitleMismatch?: (mismatch: ContestTitleMismatch) => void;
  },
):
  | {
      readonly officeSlug: string;
      readonly key: string;
      readonly seatLabel?: string;
      readonly titleMismatch?: ContestTitleMismatch;
    }
  | Unplaced<G>
  | { readonly reason: 'no_office' } {
  const placed = placeGroup(group, ctx.rules, ctx.units, ctx.state);
  if ('reason' in placed) return placed;
  const match = inventoryOfficeMatch(placed.key, ctx.offices, {
    text: placed.rule.title,
    required: placed.rule.match_title === true,
  });
  if (match === null) return { reason: 'no_office' };
  const officeSlug = match.office.slug;
  if (
    placed.rule.state === 'IN' &&
    group.source === 'medsl' &&
    placed.rule.unit_kind === 'township'
  ) {
    const ref = match.office;
    const title = group.officeText.split(',')[0];
    if (
      ref.title?.toUpperCase() !== title ||
      ref.identity !== [placed.unitKey, 'township-trustee', ref.district_key].join('|') ||
      !ref.district_key.startsWith('tiger:cousub:' + (group.countyFips ?? '')) ||
      !/^tiger:cousub:18[0-9]{8}$/.test(ref.district_key)
    )
      return { reason: 'no_office' };
  }
  const seatLabel =
    match.boardFallback && placed.label !== null
      ? labelKey(placed.label)
      : placed.label === null
        ? boardSeatLabelOf(group, placed, match.office, ctx.units)
        : null;
  const matched = match.office;
  const mismatch = contestTitleWordMismatch(group.officeText, matched.title);
  let titleMismatch: ContestTitleMismatch | undefined;
  if (mismatch !== null && matched.title !== undefined && matched.title !== null) {
    titleMismatch = {
      contestRole: mismatch.contestRole,
      officeRole: mismatch.officeRole,
      contestText: group.officeText,
      officeTitle: matched.title,
      officeSlug,
      key: placed.key,
    };
    ctx.onTitleMismatch?.(titleMismatch);
  }
  return {
    officeSlug,
    key: placed.key,
    ...(seatLabel !== null ? { seatLabel } : {}),
    ...(titleMismatch !== undefined ? { titleMismatch } : {}),
  };
}
