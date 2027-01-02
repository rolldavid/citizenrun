// California county-site results (`ca-county-results`, CA `enhanced-voting`, and CA `civera-archives`):
// resolves whole-county (including multi-post combined county titles) and single-county municipal,
// school, community-college and special-district contests strictly within the reporting county so
// no cross-county district or statewide race can receive a partial result.
import { isSubUnitDistrictKey } from '../../lib/district-keys.ts';
import { normaliseOfficeText } from '../../filings/filing-key.ts';
import type { ContestOffice, ParseContext } from '../../filings/types.ts';
import { foldUnitName } from '../../stages/contests/resolve.ts';
import type { UnitIndexEntry } from '../../stages/contests/resolve.ts';
import { kindFromLabel, siteCountyFips } from './contest.ts';
import type {
  InventoryResolveContext,
  ResolvedResultContest,
  ResultContestSource,
} from './contest.ts';
import { isCanvassCertificateSentence } from './read.ts';
import type { ContestTally } from './types.ts';

const EXCLUDED_CONTEST_QUALIFIER = /\b(?:portion only|short term|unexpired|recall)\b/iu;

/** San Diego County FIPS code: Charter § 401.3 sends top two to November, so June elects no county officer. */
const SAN_DIEGO_COUNTY_FIPS = '06073';

/** Nonpartisan California county office types subject to Cal. Elec. Code § 8140 majority-in-primary rule. */
export const CA_NONPARTISAN_COUNTY_OFFICE_TYPES: ReadonlySet<string> = new Set([
  'county-commission',
  'county-executive',
  'sheriff',
  'district-attorney',
  'county-assessor',
  'county-clerk',
  'county-treasurer',
  'county-row-other',
  'school-superintendent',
  'trial-judge',
]);

/** County-site source IDs whose California contests are resolved by this module. */
export const CA_COUNTY_SOURCE_IDS: ReadonlySet<string> = new Set([
  'ca-county-results',
  'ca-county-files',
  'enhanced-voting',
  'civera-archives',
]);

// Rule 1: bare Controller, Treasurer, or Attorney General (with or without Nonpartisan Party) is the STATE office.
const CA_BARE_STATE_OFFICE_RE =
  /^(?:state\s+)?(?:controller|treasurer|attorney general)(?:(?:\s*[-–—,]\s*|\s+|\s*\()nonpartisan(?:\s+party)?\)?)?$/u;

// Rule 2: non-county offices (municipal, state executive/legislative, and special/school district boards).
const CA_NON_COUNTY_WORD_RE =
  /\b(?:city|town|assembly|senator|governor|secretary|insurance|equalization|public instruction|district boards?|school district|community college|water district|fire(?: protection)? district|sanitary district|irrigation district|hospital district|healthcare district|community services district|public utility district|municipal utility district|transit district|recreation and park|park and recreation|harbor district|airport district|memorial district|police protection district|soil(?: and water)? conservation|resource conservation|board of education|board of trustees|board of directors|governing board)\b/u;

// Rule 3: county superintendent of schools (without the word "state").
const CA_COUNTY_SUPERINTENDENT_RE = /\bsuperintendent of schools\b/u;

// Rule 4: county supervisor with a district number before or after (never Soil Conservation supervisor).
const CA_SUPERVISOR_AFTER_RE =
  /\b(?:board of supervisors|supervisors?|supervisorial)\b[^0-9]*?(?:(?:supervisorial\s+)?(?:district|dist\.?)\s*(?:no\.?\s*|#\s*)?(?<numA>\d{1,2})|(?<numB>\d{1,2})(?:st|nd|rd|th)?\s+(?:supervisorial\s+)?(?:district|dist\.?)|(?:^|[\s,-])(?<numC>\d{1,2})$)/u;
const CA_SUPERVISOR_BEFORE_RE =
  /(?:(?:district|dist\.?)\s*(?:no\.?\s*|#\s*)?(?<numA>\d{1,2})|(?<numB>\d{1,2})(?:st|nd|rd|th)\s+(?:supervisorial\s+)?(?:district|dist\.?)?)\s*(?:,|-|\s)\s*(?:county\s+)?(?:board of )?supervisors?\b/u;

// Rule 5: Superior Court judge (whole county; office number is NOT a district).
const CA_SUPERIOR_COURT_RE = /\bsuperior court\b/u;

export type CaCountyOfficePost =
  | { readonly kind: 'school-superintendent'; readonly officeTypeId: 'school-superintendent' }
  | {
      readonly kind: 'supervisor';
      readonly officeTypeId: 'county-commission';
      readonly district: number;
    }
  | { readonly kind: 'superior-court'; readonly officeTypeId: 'trial-judge' }
  | {
      readonly kind:
        | 'assessor'
        | 'recorder'
        | 'auditor'
        | 'tax-collector'
        | 'treasurer'
        | 'clerk'
        | 'sheriff'
        | 'coroner'
        | 'public-administrator'
        | 'district-attorney'
        | 'county-executive';
      readonly officeTypeId: string;
      readonly titleMatch?: RegExp;
    };

export type CaCountyTitleClassification = {
  readonly posts: readonly CaCountyOfficePost[];
  readonly rejected: 'state_office' | 'not_county' | 'san_diego_june' | null;
};

type RowPostKind = Exclude<
  CaCountyOfficePost['kind'],
  'school-superintendent' | 'supervisor' | 'superior-court' | 'county-executive'
>;

type RowPostSpec = {
  readonly kind: RowPostKind;
  readonly pattern: RegExp;
  readonly officeTypeId: string;
  readonly titleMatch?: RegExp;
};

// Rule 6: county row office words; every word standing in the title fills one county post.
// `Auditor-Controller` maps to `auditor` (`Controller` alone is not a county post).
const CA_COUNTY_ROW_POSTS: readonly RowPostSpec[] = [
  { kind: 'assessor', pattern: /\bassessor\b/u, officeTypeId: 'county-assessor' },
  {
    kind: 'recorder',
    pattern: /\brecorder\b/u,
    officeTypeId: 'county-row-other',
    titleMatch: /\brecorder\b/iu,
  },
  {
    kind: 'auditor',
    pattern: /\bauditor\b/u,
    officeTypeId: 'county-row-other',
    titleMatch: /\bauditor\b/iu,
  },
  {
    kind: 'tax-collector',
    pattern: /\btax collector\b/u,
    officeTypeId: 'county-row-other',
    titleMatch: /\btax collector\b/iu,
  },
  { kind: 'treasurer', pattern: /\btreasurer\b/u, officeTypeId: 'county-treasurer' },
  { kind: 'clerk', pattern: /\bclerk\b/u, officeTypeId: 'county-clerk' },
  { kind: 'sheriff', pattern: /\bsheriff\b/u, officeTypeId: 'sheriff' },
  {
    kind: 'coroner',
    pattern: /\bcoroner\b/u,
    officeTypeId: 'county-row-other',
    titleMatch: /\bcoroner\b/iu,
  },
  {
    kind: 'public-administrator',
    pattern: /\bpublic administrator\b/u,
    officeTypeId: 'county-row-other',
    titleMatch: /\bpublic administrator\b/iu,
  },
  {
    kind: 'district-attorney',
    pattern: /\bdistrict attorney\b/u,
    officeTypeId: 'district-attorney',
  },
];

function isSanDiegoJune(options?: {
  readonly countyFips?: string | null | undefined;
  readonly countyName?: string | null | undefined;
  readonly electionDate?: string | null | undefined;
}): boolean {
  if (options?.electionDate == null || options.electionDate.slice(5, 7) !== '06') return false;
  if (options.countyFips === SAN_DIEGO_COUNTY_FIPS) return true;
  return options.countyName != null && /\bsan diego\b/iu.test(options.countyName);
}

/**
 * Classifies a California county ballot title into zero, one, or up to three county office posts
 * following the seven ordered title rules:
 * 1. Bare Controller, Treasurer, or Attorney General (with or without Nonpartisan Party) -> none (state office).
 * 2. City, town, legislative, statewide executive, or district board titles -> none (not a county office).
 * 3. Superintendent of Schools (without "state") -> county superintendent of schools.
 * 4. Supervisor with a district number before or after (excluding Soil Conservation) -> board of supervisors district.
 * 5. Superior Court -> superior court judge (whole county; office number is not a district).
 * 6. Assessor / Recorder / Auditor / Tax Collector / Treasurer / Clerk / Sheriff / Coroner /
 *    Public Administrator / District Attorney -> one county post per word present (with bare Treasurer guarded).
 * 7. San Diego County June files -> none (County Charter § 401.3 sends top two to November).
 */
export function classifyCaCountyTitle(
  contestName: string,
  options?: {
    readonly countyFips?: string | null | undefined;
    readonly countyName?: string | null | undefined;
    readonly electionDate?: string | null | undefined;
  },
): CaCountyTitleClassification {
  if (EXCLUDED_CONTEST_QUALIFIER.test(contestName) || isCanvassCertificateSentence(contestName)) {
    return { posts: [], rejected: 'not_county' };
  }
  // Strip repeated PDF page headers (e.g. "STANISLAUS COUNTY, CALIFORNIA ... OFFICIAL RESULTS")
  // before inspecting the contest title so a county header cannot disguise a state office.
  const strippedHeader = contestName
    .replace(
      /^(?:[a-z][a-z\s.'-]{1,40}\bcounty,?\s+california\b[\s\S]{0,160}?(?:(?:official|final|certified|precinct)\s+(?:election\s+)?(?:results?|canvass|summary)|statement\s+of\s+votes?\s+cast|(?:general|primary)\s+election|page\s+\d+\s+of\s+\d+)\s*[-–—:|]*\s*)+/iu,
      '',
    )
    .replace(/^(?:county\s+of\s+[a-z\s.'-]{1,40},?\s+california\s*[-–—:|]*\s*)/iu, '')
    .trim();
  const text = normaliseCaCountyText(strippedHeader || contestName);
  if (text === '') return { posts: [], rejected: null };

  // Strip optional trailing "- Nonpartisan" / "(Nonpartisan Party)" for matching.
  const withoutParty = text
    .replace(/(?:\s*[-–—,]\s*|\s+|\s*\()nonpartisan(?:\s+party)?\)?$/u, '')
    .trim();

  // Order 1: bare Controller, Treasurer, or Attorney General -> state office, never county.
  if (
    CA_BARE_STATE_OFFICE_RE.test(text) ||
    CA_BARE_STATE_OFFICE_RE.test(withoutParty) ||
    /(?:^|[\n|:–—-]\s*)(?:state\s+)?(?:treasurer|controller|attorney\s+general)$/u.test(
      strippedHeader || contestName,
    )
  ) {
    return { posts: [], rejected: 'state_office' };
  }

  // Order 2: city, town, assembly, senator, governor, secretary, insurance, equalization,
  // public instruction, and district boards -> not a county office.
  if (CA_NON_COUNTY_WORD_RE.test(withoutParty)) {
    return { posts: [], rejected: 'not_county' };
  }

  let posts: CaCountyOfficePost[] = [];

  // Order 3: Superintendent of Schools without the word "state".
  if (CA_COUNTY_SUPERINTENDENT_RE.test(withoutParty)) {
    if (!/\bstate\b/u.test(withoutParty)) {
      posts = [{ kind: 'school-superintendent', officeTypeId: 'school-superintendent' }];
    }
  } else if (/\bsupervisor(?:s|ial)?\b/u.test(withoutParty)) {
    // Order 4: Supervisor with a district number before or after (never Soil Conservation).
    if (!/\b(?:soil|conservation|elections?)\b/u.test(withoutParty)) {
      const after = CA_SUPERVISOR_AFTER_RE.exec(withoutParty);
      const before = after === null ? CA_SUPERVISOR_BEFORE_RE.exec(withoutParty) : null;
      const rawNum =
        after?.groups?.['numA'] ??
        after?.groups?.['numB'] ??
        after?.groups?.['numC'] ??
        before?.groups?.['numA'] ??
        before?.groups?.['numB'];
      if (rawNum !== undefined) {
        const district = Number(rawNum);
        if (Number.isInteger(district) && district >= 1 && district <= 12) {
          posts = [{ kind: 'supervisor', officeTypeId: 'county-commission', district }];
        }
      }
    }
  } else if (CA_SUPERIOR_COURT_RE.test(withoutParty) && !/\bclerk\b/u.test(withoutParty)) {
    // Order 5: Superior Court -> county superior court judge (office number is not a district).
    posts = [{ kind: 'superior-court', officeTypeId: 'trial-judge' }];
  } else {
    // Order 6: every county row office word standing in the title fills one post.
    const tokenText = withoutParty
      .replace(/[-/&]+/gu, ' ')
      .replace(/\s+/gu, ' ')
      .trim();
    const matched: RowPostSpec[] = [];
    for (const spec of CA_COUNTY_ROW_POSTS) {
      if (spec.pattern.test(tokenText)) {
        matched.push(spec);
      }
    }
    // Defense-in-depth for bare Treasurer (Order 1): require "county", "tax collector",
    // or another combined county office word before matching county treasurer.
    const filtered = matched.filter((spec) => {
      if (spec.kind !== 'treasurer') return true;
      return (
        /\bcounty\b/u.test(tokenText) || /\btax collector\b/u.test(tokenText) || matched.length > 1
      );
    });
    if (filtered.length > 0) {
      posts = filtered.map((spec) => ({
        kind: spec.kind,
        officeTypeId: spec.officeTypeId,
        ...(spec.titleMatch === undefined ? {} : { titleMatch: spec.titleMatch }),
      }));
    } else if (/^(?:county )?executive$/u.test(tokenText)) {
      posts = [{ kind: 'county-executive', officeTypeId: 'county-executive' }];
    }
  }

  // Order 7: San Diego County Charter § 401.3 — top two go to November, so no June winner.
  if (posts.length > 0 && isSanDiegoJune(options)) {
    return { posts: [], rejected: 'san_diego_june' };
  }

  return { posts, rejected: null };
}

const CA_ABBREV: readonly (readonly [RegExp, string])[] = [
  [/\bsmud\b/giu, 'sacramento municipal utility district'],
  [/\bebmud\b/giu, 'east bay municipal utility district'],
  [/\bac\s+transit\b/giu, 'alameda-contra costa transit district'],
  [/\bjt\.?\s+unif\.?\s+sch\.?\s+dist\.?\b/giu, 'joint unified school district'],
  [/\bjt\.?\s+un\.?\s+high\s+sch\.?\s+dist\.?\b/giu, 'joint union high school district'],
  [/\bjt\.?\s+un\.?\s+elem\.?\s+sch\.?\s+dist\.?\b/giu, 'joint union elementary school district'],
  [/\bjt\.?\s+elem\.?\s+sch\.?\s+dist\.?\b/giu, 'joint elementary school district'],
  [/\bjt\.?\s+high\s+sch\.?\s+dist\.?\b/giu, 'joint high school district'],
  [/\bjt\.?\s+sch\.?\s+dist\.?\b/giu, 'joint school district'],
  [/\bjt\.?\s+comm\.?\s+coll\.?\s+dist\.?\b/giu, 'joint community college district'],
  [/\bjt\.?\b/giu, 'joint'],
  [/\bunif\.?\s+sch\.?\s+dist\.?\b/giu, 'unified school district'],
  [/\belem\.?\s+sch\.?\s+dist\.?\b/giu, 'elementary school district'],
  [/\bhigh\s+sch\.?\s+dist\.?\b/giu, 'high school district'],
  [/\bsch\.?\s+dist\.?\b/giu, 'school district'],
  [/\bcomm\.?\s+coll\.?\s+dist\.?\b/giu, 'community college district'],
  [/\bcomm\.?\s+college\b/giu, 'community college'],
  [/\bgov\.?\s+bd\.?\s+mbr\.?\b/giu, 'governing board member'],
  [/\bbd\.?\s+of\s+ed\.?\b/giu, 'board of education'],
  [/\bmuni\.?\s+wtr\.?\s+dist\.?\b/giu, 'municipal water district'],
  [/\bcnty\.?\s+wtr\.?\s+dist\.?\b/giu, 'county water district'],
  [/\bwtr\.?\s+dist\.?\b/giu, 'water district'],
  [/\birr\.?\s+dist\.?\b/giu, 'irrigation district'],
  [/\bsan\.?\s+dist\.?\b/giu, 'sanitary district'],
  [/\bcomm\.?\s+serv\.?\s+dist\.?\b/giu, 'community services district'],
  [/\bpub\.?\s+util\.?\s+dist\.?\b/giu, 'public utility district'],
  [/\bhosp\.?\s+dist\.?\b/giu, 'hospital district'],
  [/\brec\.?\s*(?:&|and)\s*p(?:ar)?k\.?\s+dist\.?\b/giu, 'recreation and park district'],
  [/\bfire\s+prot\.?\s+dist\.?\b/giu, 'fire protection district'],
];

/** Normalise CA county-site contest text: expand common ballot abbreviations and drop trailing seat counts / full-term qualifiers. */
function normaliseCaCountyText(raw: string): string {
  let text = normaliseOfficeText(raw)
    .replace(/\s*\(\d+\)$/u, '')
    .replace(/(?:\s*\((?:full|\d+[- ]year) term\)|\s+(?:full|\d+[- ]year) term)$/u, '')
    .replace(/\s*\/\s*/gu, '/')
    .replace(/\s+-\s+/gu, ' - ')
    .trim();
  for (const [pattern, replacement] of CA_ABBREV) {
    text = text.replace(pattern, replacement);
  }
  return text.replace(/\s+/gu, ' ').trim();
}

function pickOne(
  offices: readonly ContestOffice[],
  electionDate: string,
  parse: ParseContext,
): string | null {
  const live = offices.filter((o) => !o.placeholder);
  const [only] = live;
  if (live.length === 1 && only !== undefined) return only.slug;
  const dated = live.filter((o) =>
    parse.elections.some((e) => e.officeSlug === o.slug && e.date === electionDate),
  );
  const [first] = dated;
  return dated.length === 1 && first !== undefined ? first.slug : null;
}

/**
 * Finds a single active unit operating in `countyFips` whose stripped folded name matches `raw`.
 * Multi-county joint districts whose `countyGeoids` include `countyFips` are admitted so
 * downstream multi-county aggregation sums all participating counties before declaring winners.
 */
function unitInCounty(
  units: readonly UnitIndexEntry[],
  countyFips: string,
  kind: UnitIndexEntry['kind'],
  raw: string,
  stripWords: readonly string[],
): UnitIndexEntry | null {
  const wanted = foldUnitName(raw, stripWords);
  if (wanted === '') return null;
  const hits = units.filter(
    (u) =>
      u.active &&
      u.kind === kind &&
      u.countyGeoids.includes(countyFips) &&
      foldUnitName(u.name, stripWords) === wanted,
  );
  return hits.length === 1 ? (hits[0] ?? null) : null;
}

function countyUnit(units: readonly UnitIndexEntry[], countyFips: string): UnitIndexEntry | null {
  const hits = units.filter(
    (u) =>
      u.active &&
      u.kind === 'county' &&
      u.countyGeoids.length === 1 &&
      u.countyGeoids[0] === countyFips,
  );
  return hits.length === 1 ? (hits[0] ?? null) : null;
}

function matchOffice(
  parse: ParseContext,
  electionDate: string,
  unitKey: string,
  officeTypeId: string,
  seatSuffix: string | null,
  titleMatch?: RegExp,
): string | null {
  const candidates = parse.offices.filter(
    (o) =>
      !o.placeholder &&
      o.jurisdictionKey === unitKey &&
      o.officeTypeId === officeTypeId &&
      (titleMatch === undefined || titleMatch.test(o.title)) &&
      (seatSuffix === null
        ? !isSubUnitDistrictKey(o.districtKey)
        : o.districtKey.endsWith(seatSuffix)),
  );
  return pickOne(candidates, electionDate, parse);
}

const CITY_STRIP = ['city', 'town'] as const;
const SCHOOL_STRIP = [
  'joint unified school district',
  'joint union high school district',
  'joint union elementary school district',
  'joint elementary school district',
  'joint high school district',
  'joint school district',
  'unified school district',
  'union high school district',
  'union elementary school district',
  'elementary school district',
  'high school district',
  'school district',
] as const;
const COLLEGE_STRIP = [
  'joint community college district',
  'community college district',
  'community college',
] as const;
const WATER_STRIP = [
  'county water district',
  'municipal water district',
  'irrigation district',
  'sanitary district',
  'water district',
] as const;
const HEALTH_STRIP = ['healthcare district', 'hospital district'] as const;
const CSD_STRIP = ['community services district'] as const;
const PUD_STRIP = ['public utility district'] as const;
const OTHER_DISTRICT_STRIP = [
  'memorial district',
  'police protection district',
  'harbor district',
  'airport district',
] as const;
const FIRE_STRIP = ['fire protection district', 'fire district'] as const;
const PARK_STRIP = ['recreation and park district', 'park and recreation district'] as const;
const TRANSIT_STRIP = ['transit district'] as const;

function resolveCaLocalNonCountySlug(
  text: string,
  countyFips: string,
  electionDate: string,
  parse: ParseContext,
  inventory: InventoryResolveContext,
): string | null {
  // Municipal Mayor.
  const mayor =
    /^(?:mayor(?:,?| -) (?:city of )?(?<cityA>[a-z][a-z .'-]+?)|(?:city of )?(?<cityB>[a-z][a-z .'-]+?),? mayor)$/u.exec(
      text,
    );
  const mayorCity = mayor?.groups?.['cityA'] ?? mayor?.groups?.['cityB'];
  if (mayorCity !== undefined) {
    const unit = unitInCounty(inventory.units, countyFips, 'city', mayorCity, CITY_STRIP);
    return unit === null ? null : matchOffice(parse, electionDate, unit.key, 'mayor', null);
  }

  // Municipal officers (City Attorney, City Clerk, City Treasurer, City Controller, City Auditor, City Prosecutor).
  const officer =
    /^(?:(?:city of )?(?<cityA>[a-z][a-z .'-]+?),? (?<roleA>city attorney|city clerk|city treasurer|city controller|city auditor|city prosecutor)|(?<roleB>city attorney|city clerk|city treasurer|city controller|city auditor|city prosecutor)(?:,?| -) (?:city of )?(?<cityB>[a-z][a-z .'-]+?))$/u.exec(
      text,
    );
  const offCity = officer?.groups?.['cityA'] ?? officer?.groups?.['cityB'];
  const offRole = officer?.groups?.['roleA'] ?? officer?.groups?.['roleB'];
  if (offCity !== undefined && offRole !== undefined) {
    const unit = unitInCounty(inventory.units, countyFips, 'city', offCity, CITY_STRIP);
    if (unit === null) return null;
    const rolePattern = new RegExp(`\\b${offRole}\\b`, 'iu');
    return matchOffice(parse, electionDate, unit.key, 'city-officer', null, rolePattern);
  }

  // City Council by district, ward, seat, or area.
  const councilDist =
    /^(?:(?:members?,? )?(?:city council(?: ?member)?|council ?member),? (?<kindA>district|dist\.?|ward|seat|area) (?:no\.? )?(?<seatA>\d{1,2}) - (?:city of )?(?<cityA>[a-z][a-z .'-]+?)|(?:city of )?(?<cityB>[a-z][a-z .'-]+?),? (?:members?,? )?(?:council ?member|city council(?: ?member)?),? (?<kindB>district|dist\.?|ward|seat|area) (?:no\.? )?(?<seatB>\d{1,2})|(?:members?,? )?(?:council ?member|city council(?: ?member)?),? city of (?<cityC>[a-z][a-z .'-]+?),? (?<kindC>district|dist\.?|ward|seat|area) (?:no\.? )?(?<seatC>\d{1,2}))$/u.exec(
      text,
    );
  const cCity =
    councilDist?.groups?.['cityA'] ??
    councilDist?.groups?.['cityB'] ??
    councilDist?.groups?.['cityC'];
  const cSeat =
    councilDist?.groups?.['seatA'] ??
    councilDist?.groups?.['seatB'] ??
    councilDist?.groups?.['seatC'];
  const cKindRaw =
    councilDist?.groups?.['kindA'] ??
    councilDist?.groups?.['kindB'] ??
    councilDist?.groups?.['kindC'];
  if (cCity !== undefined && cSeat !== undefined && cKindRaw !== undefined) {
    if (electionDate < '2022-01-01') return null;
    const unit = unitInCounty(inventory.units, countyFips, 'city', cCity, CITY_STRIP);
    const cKind = cKindRaw.startsWith('dist') ? 'district' : cKindRaw;
    return unit === null
      ? null
      : matchOffice(
          parse,
          electionDate,
          unit.key,
          'city-council',
          `:${cKind}-${String(Number(cSeat))}`,
        );
  }

  // City Council at large.
  const councilAtLarge =
    /^(?:(?:members?,? )?city council(?: ?member)?(?:,? at[- ]large)? - (?:city of )?(?<cityA>[a-z][a-z .'-]+?)|(?:city of )?(?<cityB>[a-z][a-z .'-]+?),? (?:members?,? )?(?:council ?member|city council(?: ?member)?)(?:,? at[- ]large)?)$/u.exec(
      text,
    );
  const alCity = councilAtLarge?.groups?.['cityA'] ?? councilAtLarge?.groups?.['cityB'];
  if (alCity !== undefined) {
    const unit = unitInCounty(inventory.units, countyFips, 'city', alCity, CITY_STRIP);
    return unit === null ? null : matchOffice(parse, electionDate, unit.key, 'city-council', null);
  }

  // Municipal Utility District (e.g. SMUD) by ward.
  const mud =
    /^(?<name>.+? municipal utility district)(?:,? (?:member,? )?(?:board of directors|director))?,? ward (?:no\.? )?(?<ward>\d{1,2})$/u.exec(
      text,
    );
  if (mud?.groups?.['name'] !== undefined && mud.groups['ward'] !== undefined) {
    if (electionDate < '2022-01-01') return null;
    const unit = unitInCounty(
      inventory.units,
      countyFips,
      'special_district',
      mud.groups['name'],
      [],
    );
    if (unit === null) return null;
    const suffix = `:ward-${String(Number(mud.groups['ward']))}`;
    return (
      matchOffice(parse, electionDate, unit.key, 'public-power-board', suffix) ??
      matchOffice(parse, electionDate, unit.key, 'water-district-board', suffix)
    );
  }

  // K-12 School Districts (at-large, or by Trustee Area / District post-2021; supports joint districts).
  const school =
    /^(?:(?<nameA>.+?) (?:(?:joint )?(?:unified|union high|union elementary|elementary|high) |joint )?school district(?:,? (?:member,? )?(?:governing board|board of education|board of trustees|board|trustee)(?: member)?)?(?:,? (?:trustee area|area|district) (?:no\.? )?(?<areaA>\d{1,2}))?|(?:member,? )?(?:governing board|board of education|board of trustees)(?: member)?(?:,? (?:trustee area|area|district) (?:no\.? )?(?<areaB>\d{1,2}))? - (?<nameB>.+?) (?:(?:joint )?(?:unified|union high|union elementary|elementary|high) |joint )?school district)$/u.exec(
      text,
    );
  const schoolName = school?.groups?.['nameA'] ?? school?.groups?.['nameB'];
  if (schoolName !== undefined) {
    const unit = unitInCounty(
      inventory.units,
      countyFips,
      'school_district',
      schoolName,
      SCHOOL_STRIP,
    );
    if (unit === null) return null;
    const area = school?.groups?.['areaA'] ?? school?.groups?.['areaB'];
    if (area === undefined) {
      return matchOffice(parse, electionDate, unit.key, 'school-board', null);
    }
    if (electionDate < '2022-01-01') return null;
    const n = String(Number(area));
    return (
      matchOffice(parse, electionDate, unit.key, 'school-board', `:trustee-area-${n}`) ??
      matchOffice(parse, electionDate, unit.key, 'school-board', `:area-${n}`) ??
      matchOffice(parse, electionDate, unit.key, 'school-board', `:district-${n}`)
    );
  }

  // Community College Districts (at-large, or by Trustee Area / Area post-2021; supports joint districts).
  const college =
    /^(?:(?<nameA>.+?) (?:joint )?community college district(?:,? (?:member,? )?(?:governing board|board of trustees|board|trustee)(?: member)?)?(?:,? (?:trustee area|area|district) (?:no\.? )?(?<areaA>\d{1,2}))?|(?:member,? )?(?:governing board|board of trustees)(?: member)?(?:,? (?:trustee area|area|district) (?:no\.? )?(?<areaB>\d{1,2}))? - (?<nameB>.+?) (?:joint )?community college district)$/u.exec(
      text,
    );
  const collegeName = college?.groups?.['nameA'] ?? college?.groups?.['nameB'];
  if (collegeName !== undefined) {
    const unit = unitInCounty(
      inventory.units,
      countyFips,
      'school_district',
      collegeName,
      COLLEGE_STRIP,
    );
    if (unit === null) return null;
    const area = college?.groups?.['areaA'] ?? college?.groups?.['areaB'];
    if (area === undefined) {
      return matchOffice(parse, electionDate, unit.key, 'community-college-board', null);
    }
    if (electionDate < '2022-01-01') return null;
    const n = String(Number(area));
    return (
      matchOffice(parse, electionDate, unit.key, 'community-college-board', `:trustee-area-${n}`) ??
      matchOffice(parse, electionDate, unit.key, 'community-college-board', `:area-${n}`) ??
      matchOffice(parse, electionDate, unit.key, 'community-college-board', `:district-${n}`)
    );
  }

  // Water / Irrigation / Sanitary Districts (supports both Division N and Ward N, e.g. Union Sanitary Ward 3).
  const water =
    /^(?:(?<nameA>.+?) (?:county water|municipal water|irrigation|sanitary|water) district(?:,? (?:member,? )?(?:board of directors|director))?(?:,? (?<kindA>division|div\.?|ward) (?:no\.? )?(?<divA>\d{1,2}))?|(?:member,? )?(?:board of directors|director)(?:,? (?<kindB>division|div\.?|ward) (?:no\.? )?(?<divB>\d{1,2}))? - (?<nameB>.+?) (?:county water|municipal water|irrigation|sanitary|water) district)$/u.exec(
      text,
    );
  const waterName = water?.groups?.['nameA'] ?? water?.groups?.['nameB'];
  if (waterName !== undefined) {
    const unit = unitInCounty(
      inventory.units,
      countyFips,
      'special_district',
      waterName,
      WATER_STRIP,
    );
    if (unit === null) return null;
    const div = water?.groups?.['divA'] ?? water?.groups?.['divB'];
    const rawKind = (water?.groups?.['kindA'] ?? water?.groups?.['kindB'] ?? '').toLowerCase();
    const prefix = rawKind === 'ward' ? 'ward' : 'division';
    if (div !== undefined && electionDate < '2022-01-01') return null;
    return matchOffice(
      parse,
      electionDate,
      unit.key,
      'water-district-board',
      div === undefined ? null : `:${prefix}-${String(Number(div))}`,
    );
  }

  // Public Utility Districts (at-large).
  const pud =
    /^(?<name>.+?) public utility district(?:,? (?:member,? )?(?:board of directors|director))?$/u.exec(
      text,
    );
  if (pud?.groups?.['name'] !== undefined) {
    const unit = unitInCounty(
      inventory.units,
      countyFips,
      'special_district',
      pud.groups['name'],
      PUD_STRIP,
    );
    return unit === null
      ? null
      : matchOffice(parse, electionDate, unit.key, 'public-power-board', null);
  }

  // Healthcare / Hospital Districts.
  const health =
    /^(?<name>.+?) (?:healthcare|hospital) district(?:,? (?:member,? )?(?:board of directors|director))?$/u.exec(
      text,
    );
  if (health?.groups?.['name'] !== undefined) {
    const unit = unitInCounty(
      inventory.units,
      countyFips,
      'special_district',
      health.groups['name'],
      HEALTH_STRIP,
    );
    return unit === null
      ? null
      : matchOffice(parse, electionDate, unit.key, 'hospital-district-board', null);
  }

  // Community Services Districts.
  const csd =
    /^(?<name>.+?) community services district(?:,? (?:member,? )?(?:board of directors|director))?$/u.exec(
      text,
    );
  if (csd?.groups?.['name'] !== undefined) {
    const unit = unitInCounty(
      inventory.units,
      countyFips,
      'special_district',
      csd.groups['name'],
      CSD_STRIP,
    );
    return unit === null
      ? null
      : matchOffice(parse, electionDate, unit.key, 'special-district-other', null);
  }

  // Memorial / Police Protection / Harbor / Airport Districts.
  const otherDist =
    /^(?<name>.+?) (?:memorial|police protection|harbor|airport) district(?:,? (?:member,? )?(?:board of (?:directors|commissioners)|director|commissioner))?$/u.exec(
      text,
    );
  if (otherDist?.groups?.['name'] !== undefined) {
    const unit = unitInCounty(
      inventory.units,
      countyFips,
      'special_district',
      otherDist.groups['name'],
      OTHER_DISTRICT_STRIP,
    );
    return unit === null
      ? null
      : matchOffice(parse, electionDate, unit.key, 'special-district-other', null);
  }

  // Fire Protection and Park/Recreation Districts (at-large or by Division / District post-2021).
  const fire =
    /^(?<name>.+?) fire(?: protection)? district(?:,? (?:member,? )?(?:board of (?:directors|commissioners)|director|commissioner))?(?:,? (?<kind>division|div\.?|district|ward) (?:no\.? )?(?<num>\d{1,2}))?$/u.exec(
      text,
    );
  if (fire?.groups?.['name'] !== undefined) {
    const unit = unitInCounty(
      inventory.units,
      countyFips,
      'special_district',
      fire.groups['name'],
      FIRE_STRIP,
    );
    if (unit === null) return null;
    const num = fire.groups['num'];
    const rawKind = (fire.groups['kind'] ?? '').toLowerCase();
    if (num !== undefined && electionDate < '2022-01-01') return null;
    const prefix = rawKind.startsWith('div') ? 'division' : rawKind;
    const suffix = num === undefined ? null : `:${prefix}-${String(Number(num))}`;
    return (
      matchOffice(parse, electionDate, unit.key, 'fire-district-board', suffix) ??
      matchOffice(parse, electionDate, unit.key, 'special-district-other', suffix)
    );
  }

  const park =
    /^(?<name>.+?) (?:recreation and park|park and recreation) district(?:,? (?:member,? )?(?:board of directors|director))?(?:,? (?<kind>division|div\.?|district|ward) (?:no\.? )?(?<num>\d{1,2}))?$/u.exec(
      text,
    );
  if (park?.groups?.['name'] !== undefined) {
    const unit = unitInCounty(
      inventory.units,
      countyFips,
      'special_district',
      park.groups['name'],
      PARK_STRIP,
    );
    if (unit === null) return null;
    const num = park.groups['num'];
    const rawKind = (park.groups['kind'] ?? '').toLowerCase();
    if (num !== undefined && electionDate < '2022-01-01') return null;
    const prefix = rawKind.startsWith('div') ? 'division' : rawKind;
    const suffix = num === undefined ? null : `:${prefix}-${String(Number(num))}`;
    return matchOffice(parse, electionDate, unit.key, 'special-district-other', suffix);
  }

  // Transit Districts (at-large, or by District/Ward post-2021).
  const transit =
    /^(?<name>.+?) transit district(?:,? director)?(?:,? (?<kind>district|ward) (?<num>\d{1,2}))?$/u.exec(
      text,
    );
  if (transit?.groups?.['name'] !== undefined) {
    const unit = unitInCounty(
      inventory.units,
      countyFips,
      'special_district',
      transit.groups['name'],
      TRANSIT_STRIP,
    );
    if (unit === null) return null;
    const num = transit.groups['num'];
    const kind = transit.groups['kind'];
    if (num !== undefined && electionDate < '2022-01-01') return null;
    return matchOffice(
      parse,
      electionDate,
      unit.key,
      'transit-board',
      num === undefined || kind === undefined ? null : `:${kind}-${String(Number(num))}`,
    );
  }
  return null;
}

function isNonpartisanPartyText(partyText: string | null): boolean {
  return partyText === null || /^nonpartisan(?:\s+party)?$/iu.test(partyText.trim());
}

function toResolvedContest(
  officeSlug: string,
  tally: ContestTally,
  electionDate: string,
  parse: ParseContext,
): ResolvedResultContest | null {
  const elections = parse.elections.filter(
    (e) => e.officeSlug === officeSlug && e.date === electionDate && e.party === null,
  );
  if (elections.length === 1 && elections[0] !== undefined) {
    return { officeSlug, kind: elections[0].kind, party: null, electionKey: elections[0].key };
  }
  const kind = kindFromLabel(tally.electionLabel);
  if (kind === null) return null;
  return { officeSlug, kind, party: null, electionKey: null };
}

/**
 * True when a California county-site tally must be refused outright (bare state office like
 * `TREASURER`, or a San Diego County county office in a June election under Charter § 401.3).
 */
export function isCaCountyRejected(
  tally: ContestTally,
  electionDate: string,
  inventory: InventoryResolveContext,
): boolean {
  const countyFips = siteCountyFips(tally.jurisdictionText, inventory.units);
  const county =
    countyFips !== null && /^06\d{3}$/u.test(countyFips)
      ? countyUnit(inventory.units, countyFips)
      : null;
  const classified = classifyCaCountyTitle(tally.contestName, {
    countyFips,
    countyName: county?.name ?? tally.jurisdictionText,
    electionDate,
  });
  return classified.rejected === 'state_office' || classified.rejected === 'san_diego_june';
}

/**
 * Resolves a California county-site local contest into zero, one, or multiple county posts (when a
 * joined county office title fills up to three posts in the county office model).
 */
export function resolveCaCountyContests(
  tally: ContestTally,
  electionDate: string,
  parse: ParseContext,
  source: ResultContestSource,
  inventory: InventoryResolveContext,
): readonly ResolvedResultContest[] {
  if (
    parse.state !== 'CA' ||
    source.severalPerDate !== true ||
    !CA_COUNTY_SOURCE_IDS.has(source.id) ||
    !isNonpartisanPartyText(tally.partyText) ||
    tally.districtText !== null ||
    EXCLUDED_CONTEST_QUALIFIER.test(tally.contestName) ||
    isCanvassCertificateSentence(tally.contestName) ||
    (tally.candidates.length > 0 && tally.candidates.some((cand) => !/\p{L}/u.test(cand.name)))
  ) {
    return [];
  }
  const countyFips = siteCountyFips(tally.jurisdictionText, inventory.units);
  if (countyFips === null || !/^06\d{3}$/u.test(countyFips)) return [];
  const county = countyUnit(inventory.units, countyFips);
  if (county === null) return [];

  const classified = classifyCaCountyTitle(tally.contestName, {
    countyFips,
    countyName: county.name,
    electionDate,
  });
  if (classified.rejected === 'state_office' || classified.rejected === 'san_diego_june') {
    return [];
  }

  if (classified.posts.length > 0) {
    const slugs = new Set<string>();
    for (const post of classified.posts) {
      let slug: string | null = null;
      if (post.kind === 'supervisor') {
        if (electionDate >= '2022-01-01') {
          slug = matchOffice(
            parse,
            electionDate,
            county.key,
            'county-commission',
            `:district-${String(post.district)}`,
          );
        }
      } else {
        slug = matchOffice(
          parse,
          electionDate,
          county.key,
          post.officeTypeId,
          null,
          'titleMatch' in post ? post.titleMatch : undefined,
        );
      }
      if (slug !== null) slugs.add(slug);
    }
    const out: ResolvedResultContest[] = [];
    for (const slug of slugs) {
      const resolved = toResolvedContest(slug, tally, electionDate, parse);
      if (resolved !== null) out.push(resolved);
    }
    return out;
  }

  const text = normaliseCaCountyText(tally.contestName);
  const localSlug = resolveCaLocalNonCountySlug(text, countyFips, electionDate, parse, inventory);
  if (localSlug === null) return [];
  const resolved = toResolvedContest(localSlug, tally, electionDate, parse);
  return resolved === null ? [] : [resolved];
}

/** Resolves a California county-site local contest; returns null when none fits safely. */
export function resolveCaCounty(
  tally: ContestTally,
  electionDate: string,
  parse: ParseContext,
  source: ResultContestSource,
  inventory: InventoryResolveContext,
): ResolvedResultContest | null {
  return resolveCaCountyContests(tally, electionDate, parse, source, inventory)[0] ?? null;
}
