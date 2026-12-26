// Florida Voter Focus county officeholders directory reader.
//
// Reads VR Systems Voter Focus county officeholder pages across Florida's 67 counties:
// `https://www.voterfocus.com/OfficeHolders/WHOfficesResult.php?County=<slug>`.
//
// Each result row (`<tr id="ResultRow_N">`) carries `OfficeName`, `OfficeHolder` (with separate
// `<span class="Value Holder">` and `<span class="Value Party">` spans), hidden `HolderStatus`,
// `ContactInformation`, `District`, and `Precinct` cells. Only term dates/years are extracted
// from `HolderStatus` and `ContactInformation`; all phone numbers, emails, and street addresses
// are discarded immediately on parse and never included in emitted rows or quotes.
//
// Known county-level staleness and gates:
// - Manatee County municipal/city rows are known stale and are skipped/flagged on parse while
//   retaining non-stale county, school, and district rows.
// - Leon and Pinellas county tables are flagged stale and held by default.
// - Holmes, Jackson, Liberty, and Washington counties are held pending host-level refusal review.
import { load } from 'cheerio';
import { looksPersonal } from '@citizenrun/shared';
import { z } from 'zod';
import { termFromText, writtenDate } from '../../crawlers/parsers/bodies/terms.ts';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  fetchBody,
  hasUnsafeComma,
  holderName,
  readFailure,
  words,
} from './types.ts';
import type {
  DirectoryRead,
  DirectoryRow,
  DirectoryUnit,
  DirectoryUnitKind,
  HolderName,
} from './types.ts';

export const SOURCE_IDS = ['fl-voter-focus'] as const;

export const FL_VOTER_FOCUS_KEY = 'fl-voter-focus';
export const FL_VOTER_FOCUS_BASE_URL =
  'https://www.voterfocus.com/OfficeHolders/WHOfficesResult.php';

const MAX_BYTES = 5_000_000;
const IsoDateSchema = z.iso.date();

export type FlVoterFocusGate =
  'pass' | 'overlay_first' | 'untested' | 'stale' | 'refused_county' | 'empty';

export type FlVoterFocusCounty = {
  readonly slug: string;
  readonly county: string;
  readonly url: string;
  readonly gate: FlVoterFocusGate;
  /** True when municipal/city rows in this county's Voter Focus table are known stale. */
  readonly staleCityRows: boolean;
};

function countyEntry(
  slug: string,
  county: string,
  gate: FlVoterFocusGate,
  staleCityRows = false,
): FlVoterFocusCounty {
  return {
    slug,
    county,
    url: `${FL_VOTER_FOCUS_BASE_URL}?County=${slug}`,
    gate,
    staleCityRows,
  };
}

/** Registry of all 67 Florida counties on Voter Focus OfficeHolders. */
export const FL_VOTER_FOCUS_COUNTIES: readonly FlVoterFocusCounty[] = Object.freeze([
  countyEntry('alachua', 'Alachua', 'untested'),
  countyEntry('baker', 'Baker', 'empty'),
  countyEntry('bay', 'Bay', 'pass'),
  countyEntry('bradford', 'Bradford', 'untested'),
  countyEntry('brevard', 'Brevard', 'pass'),
  countyEntry('broward', 'Broward', 'overlay_first'),
  countyEntry('calhoun', 'Calhoun', 'untested'),
  countyEntry('charlotte', 'Charlotte', 'pass'),
  countyEntry('citrus', 'Citrus', 'pass'),
  countyEntry('clay', 'Clay', 'overlay_first'),
  countyEntry('collier', 'Collier', 'pass'),
  countyEntry('columbia', 'Columbia', 'untested'),
  countyEntry('desoto', 'DeSoto', 'untested'),
  countyEntry('dixie', 'Dixie', 'untested'),
  countyEntry('duval', 'Duval', 'pass'),
  countyEntry('escambia', 'Escambia', 'pass'),
  countyEntry('flagler', 'Flagler', 'pass'),
  countyEntry('franklin', 'Franklin', 'untested'),
  countyEntry('gadsden', 'Gadsden', 'untested'),
  countyEntry('gilchrist', 'Gilchrist', 'empty'),
  countyEntry('glades', 'Glades', 'untested'),
  countyEntry('gulf', 'Gulf', 'untested'),
  countyEntry('hamilton', 'Hamilton', 'untested'),
  countyEntry('hardee', 'Hardee', 'untested'),
  countyEntry('hendry', 'Hendry', 'untested'),
  countyEntry('hernando', 'Hernando', 'overlay_first'),
  countyEntry('highlands', 'Highlands', 'empty'),
  countyEntry('hillsborough', 'Hillsborough', 'overlay_first'),
  countyEntry('holmes', 'Holmes', 'refused_county'),
  countyEntry('indianriver', 'Indian River', 'overlay_first'),
  countyEntry('jackson', 'Jackson', 'refused_county'),
  countyEntry('jefferson', 'Jefferson', 'empty'),
  countyEntry('lafayette', 'Lafayette', 'empty'),
  countyEntry('lake', 'Lake', 'pass'),
  countyEntry('lee', 'Lee', 'pass'),
  countyEntry('leon', 'Leon', 'stale'),
  countyEntry('levy', 'Levy', 'untested'),
  countyEntry('liberty', 'Liberty', 'refused_county'),
  countyEntry('madison', 'Madison', 'untested'),
  countyEntry('manatee', 'Manatee', 'pass', true),
  countyEntry('marion', 'Marion', 'untested'),
  countyEntry('martin', 'Martin', 'overlay_first'),
  countyEntry('miami-dade', 'Miami-Dade', 'empty'),
  countyEntry('monroe', 'Monroe', 'untested'),
  countyEntry('nassau', 'Nassau', 'untested'),
  countyEntry('okaloosa', 'Okaloosa', 'untested'),
  countyEntry('okeechobee', 'Okeechobee', 'untested'),
  countyEntry('orange', 'Orange', 'overlay_first'),
  countyEntry('osceola', 'Osceola', 'overlay_first'),
  countyEntry('palmbeach', 'Palm Beach', 'pass'),
  countyEntry('pasco', 'Pasco', 'pass'),
  countyEntry('pinellas', 'Pinellas', 'stale'),
  countyEntry('polk', 'Polk', 'pass'),
  countyEntry('putnam', 'Putnam', 'untested'),
  countyEntry('santarosa', 'Santa Rosa', 'overlay_first'),
  countyEntry('sarasota', 'Sarasota', 'overlay_first'),
  countyEntry('seminole', 'Seminole', 'pass'),
  countyEntry('stjohns', 'St. Johns', 'pass'),
  countyEntry('stlucie', 'St. Lucie', 'untested'),
  countyEntry('sumter', 'Sumter', 'untested'),
  countyEntry('suwannee', 'Suwannee', 'untested'),
  countyEntry('taylor', 'Taylor', 'untested'),
  countyEntry('union', 'Union', 'empty'),
  countyEntry('volusia', 'Volusia', 'overlay_first'),
  countyEntry('wakulla', 'Wakulla', 'untested'),
  countyEntry('walton', 'Walton', 'untested'),
  countyEntry('washington', 'Washington', 'refused_county'),
]);

const COUNTY_BY_SLUG: ReadonlyMap<string, FlVoterFocusCounty> = new Map(
  FL_VOTER_FOCUS_COUNTIES.map((entry) => [entry.slug, entry]),
);

/** Looks up a Florida Voter Focus county entry by slug (case-insensitive, spaces/periods ignored). */
export function findFlVoterFocusCounty(slugOrName: string): FlVoterFocusCounty | null {
  const normalized = slugOrName
    .trim()
    .toLowerCase()
    .replace(/\s+county$/u, '')
    .replace(/[\s.]+/gu, '');
  return (
    COUNTY_BY_SLUG.get(normalized) ?? COUNTY_BY_SLUG.get(slugOrName.trim().toLowerCase()) ?? null
  );
}

/** Builds the canonical Voter Focus OfficeHolders URL for a Florida county. */
export function flVoterFocusCountyUrl(slugOrName: string): string {
  const county = findFlVoterFocusCounty(slugOrName);
  if (county === null) {
    throw new Error(`Unknown Florida Voter Focus county: ${slugOrName}`);
  }
  return county.url;
}

export type FlVoterFocusParseOptions = {
  readonly county: string;
  readonly sourceUrl: string;
  readonly readOn: string;
  /** Override county-level stale-city filtering (defaults to true for Manatee County). */
  readonly skipStaleCityRows?: boolean;
};

export type FlVoterFocusParseResult = {
  readonly county: string;
  readonly rows: readonly DirectoryRow[];
  readonly droppedContact: number;
  readonly skippedStaleCity: number;
  readonly skippedVacant: number;
  readonly skippedStateOrFederal: number;
  readonly skippedStaffOrAppointed: number;
  readonly skippedExpired: number;
  readonly unread: readonly string[];
};

const STATE_OR_FEDERAL_OFFICE_RE =
  /^(?:president|congress)$|\b(?:united\s+states\s+(?:senat(?:or|e)|representative|president)|u\.?\s*s\.?\s+(?:senat(?:or|e)|representative|congress|house|supreme\s+court)|representative\s+in\s+congress|member\s+of\s+congress|president\s+of\s+the\s+united\s+states|governor|lieutenant\s+governor|attorney\s+general|chief\s+financial\s+officer|commissioner\s+of\s+agriculture|state\s+senat(?:or|e)|state\s+(?:representative|house)|florida\s+(?:senate|house|supreme\s+court)|(?:justice\s+of\s+the\s+|state\s+)?supreme\s+court|district\s+court\s+of\s+appeals?|circuit\s+court(?!.*clerk)|state\s+attorney|public\s+defender)\b/iu;

const VACANT_OR_PLACEHOLDER_RE =
  /^(?:vacant|vacancy|unfilled|open|open\s+seat|to\s+be\s+elected|to\s+be\s+announced|tba|tbd|none|n\/a|no\s+holder|five\s+member\s+board|seven\s+member\s+board|three\s+member\s+board|board\s+members?)$/iu;

const STAFF_OR_NON_ELECTED_RE =
  /\b(?:city\s+manager|town\s+manager|county\s+administrator|county\s+manager|city\s+attorney|town\s+attorney|county\s+attorney|assistant\s+to|staff\s+liaison|executive\s+director|recording\s+secretary|appointed\s+only|non[- ]?voting|ex[- ]?officio|student\s+representative)\b/iu;

const INACTIVE_STATUS_RE = /\b(?:vacant|resigned|expired|inactive|removed|deceased|former)\b/iu;

/** Fixes glued Voter Focus strings like `Town of CallahanCouncil Member`. */
const GLUED_OFFICE_WORD_RE =
  /([a-z])(Council(?:member|man|woman|person)?s?|Commission(?:ers?)?|Mayor|Vice\s+Mayor|Alder(?:man|woman|person)s?|Seat\b|District\b|Ward\b|Group\b)/gu;

const MUNICIPAL_PREFIX_RE =
  /^(City|Town|Village)\s+of\s+([A-Za-z][A-Za-z.' -]{1,50}?)(?:\s*[-–—,:]|\s+(?:Mayor|Council(?:member|man|woman|person)?s?|Commission(?:ers?)?|Vice|Alder|Seat|District|Ward|Group|At[- ]Large)|$)/iu;
const MUNICIPAL_NAMED_KIND_RE =
  /^([A-Za-z][A-Za-z.' -]{1,50}?)\s+(City|Town|Village)\s+(Council(?:member|man|woman|person)?s?|Commission(?:ers?)?|Mayor|Vice\s+Mayor|Alder(?:man|woman|person)s?)\b/iu;
const MUNICIPAL_NAMED_OFFICE_RE =
  /^([A-Za-z][A-Za-z.' -]{1,50}?)\s+(Council\s*members?|Council(?:man|woman|person)s?|Council|Mayor|Vice\s+Mayor|Alder(?:man|woman|person)s?)\b/iu;
const MUNICIPAL_NAMED_COMMISSIONER_RE = /^([A-Za-z][A-Za-z.' -]{1,50}?)\s+Commissioner\b/iu;
const MUNICIPAL_KEYWORD_RE =
  /\b(?:city\s+of\s+|town\s+of\s+|village\s+of\s+|city\s+council|city\s+commission(?:er)?|town\s+council|town\s+commission(?:er)?|village\s+council|village\s+commission(?:er)?|municipal|mayor|vice\s+mayor|council\s*member|alder(?:man|woman|person))\b/iu;
const MANATEE_MUNICIPALITIES_RE =
  /\b(?:bradenton|palmetto|holmes\s+beach|anna\s+maria|bradenton\s+beach|longboat\s+key)\b/iu;

/** Florida municipalities whose proper name includes `City` or `Village`. */
const FL_PROPER_CITY_SUFFIX_PREFIXES: ReadonlySet<string> = new Set([
  'crescent',
  'dade',
  'florida',
  'haines',
  'lake',
  'panama',
  'plant',
  'polk',
]);
const FL_PROPER_VILLAGE_SUFFIX_PREFIXES: ReadonlySet<string> = new Set([
  'bal harbour',
  'melbourne',
  'miami shores',
  'north bay',
]);

const SCHOOL_OFFICE_RE =
  /\b(?:school\s+board|board\s+of\s+education|superintendent\s+of\s+schools)\b/iu;
const SPECIAL_DISTRICT_RE =
  /\b(?:community\s+development\s+district|\bcdd\b|fire\s+(?:control|protection|rescue|district)|\bfcd\b|mosquito\s+control|\bmcd\b|soil\s*(?:&|and)\s*water|\bswcd\b|\bs\s*&\s*wcd\b|conservation\s+district|water\s+(?:control|management|district|(?:\s*(?:&|and)\s*)?sewer)|\bwcd\b|\bwmd\b|wastewater|sewer\s+(?:district|board|authority|commission)|drainage\s+district|\bdd\b|hospital\s+(?:board|district|authority)|port\s+authority|airport\s+authority|inlet\s+district|library\s+district|recreation\s+district|improvement\s+district|stewardship\s+district|navigation\s+district|sanitary\s+district|utility\s+(?:district|dependant\s+district|dependent\s+district|authority|board)|dependant\s+district|dependent\s+district|lighting\s+district|beach\s+(?:and|&)\s+park|park\s+district|taxing\s+district|transit\s+authority|housing\s+authority|development\s+district|special\s+district|bd\.|auth\.|dist\.(?!\s*\d))/iu;
const SPECIAL_DISTRICT_ROLE_RE =
  /^([A-Za-z][A-Za-z0-9.'& -]{1,60}?)\s+(Supervisor|Trustee|Director)\b/iu;
const EXPLICIT_COUNTY_COMMISSION_RE =
  /\b(?:board\s+of\s+county\s+commissioners?|county\s+commission(?:ers?)?)\b/iu;
const EXPLICIT_COUNTY_OFFICE_RE =
  /\b(?:county\s+(?:commission(?:ers?)?|judge|court(?:\s+judge)?|mayor|clerk|attorney|auditor|comptroller|treasurer|coroner|engineer|surveyor|charter)|board\s+of\s+county\s+commissioners?|sheriff|property\s+appraiser|tax\s+collector|supervisor\s+of\s+elections|clerk\s+of\s+(?:the\s+)?(?:circuit\s+)?court(?:\s+and\s+comptroller)?)\b/iu;
const GENERIC_DISTRICT_TEXT_RE =
  /^(?:countywide|citywide|townwide|villagewide|statewide|all|at[- ]large|(?:district|seat|group|ward|zone|division|area|place|post|subdistrict|precinct)\s*(?:no\.?\s*|#\s*)?(?:\d+[a-z]?|[a-z]))$/iu;

const SEAT_RE =
  /\b((?:District|Seat|Group|Ward|Zone|Division|Area|Place|Post|Subdistrict|Precinct)\s*(?:No\.?\s*|#\s*)?(?:\d{1,4}[A-Za-z]?|[A-Z](?![a-z]))|At[- ]Large)\b/iu;

const TRAILING_PARTY_RE =
  /\s*(?:\(?\b(?:NOP|NON|NPA|DEM|REP|IND|LPF|GRE|REF|ECO|CPF|PSL|Nonpartisan|No\s+Party\s+Affiliation)\b\)?)\s*$/u;

const HONORIFIC_RE = /^(?:Hon\.?|Honorable|Judge|Dr\.?|Rev\.?|Mayor|Commissioner|Sheriff)\s+/iu;
const CREDENTIAL_RE =
  /(?:,?\s+(?:Jr\.?|Sr\.?|II|III|IV|V))?\s*(?:,?\s+(?:Esq\.?|Ph\.?D\.?|M\.?D\.?|J\.?D\.?|CPA))$/iu;

const TERM_END_FALLBACK_RE =
  /\b(?:term\s*(?:ends?|expires?|exp\.?|ending)|next\s+election|up\s+for\s+election|re-?election)\s*[:-]?\s*(\d{1,2}\/\d{1,2}\/\d{2,4}|\d{4}-\d{2}-\d{2}|[A-Za-z]+\.?\s+\d{1,2},?\s+\d{4}|[A-Za-z]+\.?,?\s+\d{4}|(?:19|20)\d{2})\b/iu;
const YEAR_RANGE_RE = /\b((?:19|20)\d{2})\s*(?:-|–|—|to|through)\s*((?:19|20)\d{2})\b/iu;

function extractTermDates(
  statusText: string,
  contactText: string,
): {
  readonly termStart: string | null;
  readonly termEnd: string | null;
} {
  for (const source of [statusText, contactText]) {
    const cleaned = words(source);
    if (cleaned === '') continue;
    const standard = termFromText(cleaned);
    if (standard !== null) {
      return { termStart: standard.start, termEnd: standard.end };
    }
    const range = YEAR_RANGE_RE.exec(cleaned);
    if (range !== null) {
      const start = writtenDate(range[1] ?? '');
      const end = writtenDate(range[2] ?? '');
      if (start !== null && end !== null && start <= end) {
        return { termStart: start, termEnd: end };
      }
    }
    const endMatch = TERM_END_FALLBACK_RE.exec(cleaned);
    if (endMatch !== null) {
      const end = writtenDate(endMatch[1] ?? '');
      if (end !== null) return { termStart: null, termEnd: end };
    }
  }
  return { termStart: null, termEnd: null };
}

function isTermExpired(termEnd: string | null, readOn: string): boolean {
  if (termEnd === null) return false;
  if (/^\d{4}$/.test(termEnd)) {
    return Number(termEnd) < Number(readOn.slice(0, 4));
  }
  const len = Math.min(termEnd.length, readOn.length);
  return termEnd.slice(0, len) < readOn.slice(0, len);
}

function normalizeParty(raw: string): string | null {
  const cleaned = words(raw).replace(/^[()[\]\s-]+|[()[\]\s-]+$/gu, '');
  if (cleaned === '' || looksPersonal(cleaned)) return null;
  const upper = cleaned.toUpperCase();
  if (upper === 'NOP' || upper === 'NON' || upper === 'NONPARTISAN') return 'Nonpartisan';
  if (upper === 'NPA' || upper === 'NO PARTY AFFILIATION') return 'NPA';
  if (upper === 'DEM' || upper === 'DEMOCRAT' || upper === 'DEMOCRATIC') return 'DEM';
  if (upper === 'REP' || upper === 'REPUBLICAN') return 'REP';
  return cleaned;
}

function parseHolderFromCell(
  rawHolderText: string,
  rawPartyText: string,
): { readonly holder: HolderName | null; readonly party: string | null; readonly rawName: string } {
  let party = normalizeParty(rawPartyText);
  let nameCandidate = words(rawHolderText);

  if (party === null) {
    const trailing = TRAILING_PARTY_RE.exec(nameCandidate);
    if (trailing !== null) {
      party = normalizeParty(trailing[0]);
      nameCandidate = words(nameCandidate.slice(0, trailing.index));
    }
  }

  nameCandidate = words(
    nameCandidate.replace(HONORIFIC_RE, '').replace(CREDENTIAL_RE, (full) => {
      const suffixOnly = /^(?:,?\s+(?:Jr\.?|Sr\.?|II|III|IV|V))\b/iu.exec(full);
      return suffixOnly?.[0] ?? '';
    }),
  );

  if (nameCandidate === '' || VACANT_OR_PLACEHOLDER_RE.test(nameCandidate)) {
    return { holder: null, party, rawName: nameCandidate };
  }

  // Convert `Last, First` when a Voter Focus cell uses inverted order (not a generational suffix).
  const commaParts = nameCandidate.split(',').map(words);
  if (
    commaParts.length === 2 &&
    commaParts[0] !== undefined &&
    commaParts[1] !== undefined &&
    !/^(?:Jr\.?|Junior|Sr\.?|Senior|II|III|IV|V|VI)$/iu.test(commaParts[1])
  ) {
    nameCandidate = `${commaParts[1]} ${commaParts[0]}`;
  }

  const parsed = holderName(nameCandidate);
  if (
    parsed === null ||
    parsed.first === null ||
    parsed.last === null ||
    hasUnsafeComma(nameCandidate, parsed)
  ) {
    return { holder: null, party, rawName: nameCandidate };
  }
  return { holder: parsed, party, rawName: nameCandidate };
}

/** Expands Florida special-district short forms so district names match full official unit names + county. */
export function expandFlSpecialDistrictName(raw: string): string {
  return words(
    raw
      .replace(/\bS\s*&\s*WCD\b/giu, 'Soil and Water Conservation District')
      .replace(/\bSWCD\b/giu, 'Soil and Water Conservation District')
      .replace(/\bCDD\b/giu, 'Community Development District')
      .replace(/\bFCD\b/giu, 'Fire Control District')
      .replace(/\bMCD\b/giu, 'Mosquito Control District')
      .replace(/\bWCD\b/giu, 'Water Control District')
      .replace(/\bWMD\b/giu, 'Water Management District')
      .replace(/\bDD\b/giu, 'Drainage District')
      .replace(/\bDependant\b/giu, 'Dependent')
      .replace(/\bDist\.(?=\s|$)/giu, 'District')
      .replace(/\bBd\.(?=\s|$)/giu, 'Board')
      .replace(/\bAuth\.(?=\s|$)/giu, 'Authority')
      .replace(/\bComm\.(?=\s|$)/giu, 'Commission'),
  );
}

function municipalBodyName(
  cityName: string,
  kind: DirectoryUnitKind,
  title: string,
): string | null {
  if (
    !/\b(?:council(?:member|man|woman|person|lor|or)?s?|commission(?:ers?)?|alder(?:man|woman|person)s?)\b/iu.test(
      title,
    )
  ) {
    return null;
  }
  if (/\bmayor\b/iu.test(title) && !/\b(?:vice\s+mayor|mayor\s+pro)\b/iu.test(title)) return null;
  const kindLabel = kind === 'town' ? 'Town' : kind === 'village' ? 'Village' : 'City';
  const bodyKind = /\bcommission(?:ers?)?\b/iu.test(title) ? 'Commission' : 'Council';
  const alreadyHasKind = new RegExp(`\\b${kindLabel}$`, 'iu').test(cityName);
  return alreadyHasKind ? `${cityName} ${bodyKind}` : `${cityName} ${kindLabel} ${bodyKind}`;
}

function extractMunicipalityFromDistrict(districtText: string): {
  readonly name: string;
  readonly kind: DirectoryUnitKind | null;
} | null {
  const cleaned = words(districtText.replace(SEAT_RE, '').replace(/[,;\s-]+$/gu, ''));
  if (cleaned === '' || GENERIC_DISTRICT_TEXT_RE.test(cleaned)) return null;
  const prefix = /^(City|Town|Village)\s+of\s+([A-Za-z][A-Za-z.' -]{1,50})$/iu.exec(cleaned);
  if (prefix !== null) {
    const kindWord = (prefix[1] ?? 'city').toLowerCase();
    return {
      name: words(prefix[2] ?? ''),
      kind: kindWord === 'town' ? 'town' : kindWord === 'village' ? 'village' : 'city',
    };
  }
  if (/^[A-Za-z][A-Za-z.' -]{1,50}$/u.test(cleaned) && !/\bcounty\b/iu.test(cleaned)) {
    return { name: cleaned, kind: null };
  }
  return null;
}

function isCountyPrefix(name: string, countyName: string): boolean {
  const low = name.toLowerCase();
  const countyLow = countyName.toLowerCase();
  return (
    low === 'county' ||
    low === 'board of county' ||
    low === `${countyLow} county` ||
    low.endsWith(' county')
  );
}

function classifyUnitAndOffice(
  officeName: string,
  districtText: string,
  countyName: string,
): {
  readonly unit: DirectoryUnit | null;
  readonly officeTitle: string;
  readonly bodyName: string | null;
  readonly seat: string | null;
  readonly isMunicipal: boolean;
} {
  const cleanOffice = words(officeName.replace(GLUED_OFFICE_WORD_RE, '$1 $2'));
  const cleanDistrict = words(districtText);
  const seatFromDistrict = SEAT_RE.exec(cleanDistrict)?.[1] ?? null;
  const seatFromOffice = SEAT_RE.exec(cleanOffice)?.[1] ?? null;
  const seat =
    seatFromDistrict !== null
      ? words(seatFromDistrict)
      : seatFromOffice !== null
        ? words(seatFromOffice)
        : null;

  // 1. Explicit school district offices.
  if (SCHOOL_OFFICE_RE.test(cleanOffice)) {
    return {
      unit: {
        state: 'FL',
        name: `${countyName} County School District`,
        kind: 'school_district',
        county: countyName,
      },
      officeTitle: cleanOffice,
      bodyName: /\bsuperintendent\b/iu.test(cleanOffice)
        ? null
        : `${countyName} County School Board`,
      seat,
      isMunicipal: false,
    };
  }

  // 2. Explicit municipal prefix: `City/Town/Village of <Name> <Office>`.
  const muniPrefix = MUNICIPAL_PREFIX_RE.exec(cleanOffice);
  if (muniPrefix !== null) {
    const kindWord = (muniPrefix[1] ?? 'city').toLowerCase();
    const kind: DirectoryUnitKind =
      kindWord === 'town' ? 'town' : kindWord === 'village' ? 'village' : 'city';
    const cityName = words(muniPrefix[2] ?? '');
    const officeStart =
      muniPrefix[0].length -
      (/(?:Mayor|Council(?:member|man|woman|person)?s?|Commission(?:ers?)?|Vice|Alder|Seat|District|Ward|Group|At[- ]Large)$/iu.exec(
        muniPrefix[0],
      )?.[0].length ?? 0);
    const rest = words(cleanOffice.slice(officeStart));
    return {
      unit: { state: 'FL', name: cityName, kind, county: countyName },
      officeTitle: cleanOffice,
      bodyName: municipalBodyName(cityName, kind, rest || cleanOffice),
      seat,
      isMunicipal: true,
    };
  }

  // 3. Explicit county offices (must be checked before generic `<Place> Commissioner` or `<Place> Supervisor`).
  if (EXPLICIT_COUNTY_OFFICE_RE.test(cleanOffice)) {
    const isCountyCommission = EXPLICIT_COUNTY_COMMISSION_RE.test(cleanOffice);
    return {
      unit: {
        state: 'FL',
        name: `${countyName} County`,
        kind: 'county',
        county: countyName,
      },
      officeTitle: cleanOffice,
      bodyName: isCountyCommission ? 'Board of County Commissioners' : null,
      seat,
      isMunicipal: false,
    };
  }

  // 4. Special districts (including short forms like CDD, SWCD, FCD, WCD, WMD, DD, Bd., Dist.).
  if (SPECIAL_DISTRICT_RE.test(cleanOffice)) {
    const expanded = expandFlSpecialDistrictName(cleanOffice);
    const districtName = words(
      expanded
        .replace(SEAT_RE, '')
        .replace(/\b(?:supervisor|commissioner|board\s+member|director|trustee)\b/giu, '')
        .replace(/[,;\s-]+$/gu, ''),
    );
    return {
      unit: {
        state: 'FL',
        name: districtName || `${countyName} County Special District`,
        kind: 'special_district',
        county: countyName,
      },
      officeTitle: expanded,
      bodyName: districtName || null,
      seat,
      isMunicipal: false,
    };
  }

  // 5. Named municipal office with explicit kind word: `<Place> City/Town/Village Council/Commission/Commissioner/Mayor`.
  const namedMuniKind = MUNICIPAL_NAMED_KIND_RE.exec(cleanOffice);
  if (namedMuniKind !== null) {
    const rawPlace = words(namedMuniKind[1] ?? '');
    const kindWord = (namedMuniKind[2] ?? 'city').toLowerCase();
    const roleWord = words(namedMuniKind[3] ?? '');
    if (!isCountyPrefix(rawPlace, countyName)) {
      const keepCitySuffix =
        kindWord === 'city' && FL_PROPER_CITY_SUFFIX_PREFIXES.has(rawPlace.toLowerCase());
      const keepVillageSuffix =
        kindWord === 'village' && FL_PROPER_VILLAGE_SUFFIX_PREFIXES.has(rawPlace.toLowerCase());
      const cityName = keepCitySuffix
        ? `${rawPlace} City`
        : keepVillageSuffix
          ? `${rawPlace} Village`
          : rawPlace;
      const kind: DirectoryUnitKind =
        kindWord === 'town' ? 'town' : kindWord === 'village' ? 'village' : 'city';
      return {
        unit: { state: 'FL', name: cityName, kind, county: countyName },
        officeTitle: cleanOffice,
        bodyName: municipalBodyName(cityName, kind, roleWord),
        seat,
        isMunicipal: true,
      };
    }
  }

  // 6. Named municipal office without kind word: `<Place> Councilmember/Council/Mayor/Alderman`.
  const namedMuniOffice = MUNICIPAL_NAMED_OFFICE_RE.exec(cleanOffice);
  if (namedMuniOffice !== null) {
    const rawPlace = words(namedMuniOffice[1] ?? '');
    const roleWord = words(namedMuniOffice[2] ?? '');
    const isGenericPrefix = /^(?:city|town|village|municipal|vice|deputy|metro|county)$/iu.test(
      rawPlace,
    );
    if (!isGenericPrefix && !isCountyPrefix(rawPlace, countyName)) {
      const kind: DirectoryUnitKind = /\btown\b/iu.test(rawPlace)
        ? 'town'
        : /\bvillage\b/iu.test(rawPlace)
          ? 'village'
          : 'city';
      return {
        unit: { state: 'FL', name: rawPlace, kind, county: countyName },
        officeTitle: cleanOffice,
        bodyName: municipalBodyName(rawPlace, kind, roleWord),
        seat,
        isMunicipal: true,
      };
    }
  }

  // 7. Named special-district trustee/supervisor/director (e.g., `Barefoot Bay Trustee`, `Baytree Supervisor`).
  const specialRole = SPECIAL_DISTRICT_ROLE_RE.exec(cleanOffice);
  if (specialRole !== null) {
    const entityName = expandFlSpecialDistrictName(words(specialRole[1] ?? ''));
    if (
      entityName !== '' &&
      !isCountyPrefix(entityName, countyName) &&
      !/\b(?:school|election|elections)\b/iu.test(entityName)
    ) {
      return {
        unit: {
          state: 'FL',
          name: entityName,
          kind: 'special_district',
          county: countyName,
        },
        officeTitle: expandFlSpecialDistrictName(cleanOffice),
        bodyName: entityName,
        seat,
        isMunicipal: false,
      };
    }
  }

  // 8. Non-county `<Place> Commissioner` (e.g., `Melbourne Beach Commissioner`, `Fort White Commissioner`).
  const namedCommissioner = MUNICIPAL_NAMED_COMMISSIONER_RE.exec(cleanOffice);
  if (namedCommissioner !== null) {
    const rawPlace = words(namedCommissioner[1] ?? '');
    const isGenericPrefix = /^(?:city|town|village|municipal|county|board\s+of\s+county)$/iu.test(
      rawPlace,
    );
    if (!isGenericPrefix && !isCountyPrefix(rawPlace, countyName)) {
      const kind: DirectoryUnitKind = /\btown\b/iu.test(rawPlace)
        ? 'town'
        : /\bvillage\b/iu.test(rawPlace)
          ? 'village'
          : 'city';
      return {
        unit: { state: 'FL', name: rawPlace, kind, county: countyName },
        officeTitle: cleanOffice,
        bodyName: municipalBodyName(rawPlace, kind, 'Commission'),
        seat,
        isMunicipal: true,
      };
    }
  }

  // 9. Generic municipal title (`City Council`, `City Council Member`, `Town Council`, `Mayor`)
  //    using the District column to identify the municipality; never fall back to `countyName`.
  if (MUNICIPAL_KEYWORD_RE.test(cleanOffice) || MUNICIPAL_KEYWORD_RE.test(cleanDistrict)) {
    const inferredKind: DirectoryUnitKind = /\btown\b/iu.test(cleanOffice)
      ? 'town'
      : /\bvillage\b/iu.test(cleanOffice)
        ? 'village'
        : 'city';
    const fromDistrict = extractMunicipalityFromDistrict(cleanDistrict);
    if (fromDistrict === null) {
      return {
        unit: null,
        officeTitle: cleanOffice,
        bodyName: null,
        seat,
        isMunicipal: true,
      };
    }
    const kind = fromDistrict.kind ?? inferredKind;
    return {
      unit: { state: 'FL', name: fromDistrict.name, kind, county: countyName },
      officeTitle: cleanOffice,
      bodyName: municipalBodyName(fromDistrict.name, kind, cleanOffice),
      seat,
      isMunicipal: true,
    };
  }

  // 10. County-prefixed fallback (`<CountyName> County ...`); never route unnamed non-county
  //     titles onto the county commission.
  if (cleanOffice.toLowerCase().includes(countyName.toLowerCase())) {
    return {
      unit: {
        state: 'FL',
        name: `${countyName} County`,
        kind: 'county',
        county: countyName,
      },
      officeTitle: cleanOffice,
      bodyName: null,
      seat,
      isMunicipal: false,
    };
  }

  return {
    unit: null,
    officeTitle: cleanOffice,
    bodyName: null,
    seat,
    isMunicipal: false,
  };
}

/**
 * Parses a Florida Voter Focus `WHOfficesResult.php` HTML page into structured `DirectoryRow`
 * entries. Contact information (phones, emails, street addresses) is stripped immediately after
 * extracting any embedded term dates and never retained in emitted rows or quotes.
 */
export function parseFlVoterFocusHtml(
  html: string,
  opts: FlVoterFocusParseOptions,
): FlVoterFocusParseResult {
  if (!IsoDateSchema.safeParse(opts.readOn).success) {
    throw new Error(`Invalid readOn date: ${opts.readOn}`);
  }
  const countyInfo = findFlVoterFocusCounty(opts.county);
  const countyName = countyInfo?.county ?? words(opts.county).replace(/\s+county$/iu, '');
  const skipStaleCity = opts.skipStaleCityRows ?? countyInfo?.staleCityRows ?? false;

  const $ = load(html);
  $('script, style, noscript').remove();

  const candidateRows = $('tr[id^="ResultRow_"]').toArray();
  const tableRows =
    candidateRows.length > 0
      ? candidateRows
      : $('tr')
          .toArray()
          .filter(
            (tr) => $(tr).find('.OfficeName').length > 0 && $(tr).find('.OfficeHolder').length > 0,
          );

  const rawRows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();

  let skippedStaleCity = 0;
  let skippedVacant = 0;
  let skippedStateOrFederal = 0;
  let skippedStaffOrAppointed = 0;
  let skippedExpired = 0;
  let droppedContact = 0;

  for (const tr of tableRows) {
    const $row = $(tr);
    const officeCell = $row.find('.OfficeName').first();
    const holderCell = $row.find('.OfficeHolder').first();
    const statusCell = $row.find('.HolderStatus').first();
    const contactCell = $row.find('.ContactInformation').first();
    const districtCell = $row.find('.District').first();

    const officeName = words(officeCell.text());
    const districtText = words(districtCell.text());
    const statusText = words(statusCell.text());
    // Extract ONLY term dates from ContactInformation, then discard the raw contact text.
    const { termStart, termEnd } = extractTermDates(statusText, words(contactCell.text()));

    if (officeName === '') continue;

    if (STATE_OR_FEDERAL_OFFICE_RE.test(officeName)) {
      skippedStateOrFederal += 1;
      continue;
    }

    if (STAFF_OR_NON_ELECTED_RE.test(officeName) || STAFF_OR_NON_ELECTED_RE.test(statusText)) {
      skippedStaffOrAppointed += 1;
      continue;
    }

    if (INACTIVE_STATUS_RE.test(statusText)) {
      skippedVacant += 1;
      continue;
    }

    if (isTermExpired(termEnd, opts.readOn)) {
      skippedExpired += 1;
      continue;
    }

    const classified = classifyUnitAndOffice(officeName, districtText, countyName);
    const isManateeCityRow =
      classified.isMunicipal ||
      (countyInfo?.slug === 'manatee' &&
        (MANATEE_MUNICIPALITIES_RE.test(officeName) ||
          MANATEE_MUNICIPALITIES_RE.test(districtText)));

    if (skipStaleCity && isManateeCityRow) {
      skippedStaleCity += 1;
      continue;
    }

    if (classified.unit === null) {
      if (!looksPersonal(officeName)) {
        unread.push(officeName);
      }
      continue;
    }

    // Prefer dedicated `.Value.Holder` and `.Value.Party` spans to prevent party text sticking to names.
    const holderSpan = holderCell.find('span.Value.Holder, .Holder').first();
    const partySpan = holderCell.find('span.Value.Party, .Party').first();

    const rawHolderText =
      holderSpan.length > 0 ? words(holderSpan.text()) : words(holderCell.text());
    const rawPartyText = partySpan.length > 0 ? words(partySpan.text()) : '';

    if (rawHolderText === '' || VACANT_OR_PLACEHOLDER_RE.test(rawHolderText)) {
      skippedVacant += 1;
      continue;
    }

    if (looksPersonal(rawHolderText) || looksPersonal(officeName) || looksPersonal(districtText)) {
      droppedContact += 1;
      continue;
    }

    const { holder, party, rawName } = parseHolderFromCell(rawHolderText, rawPartyText);
    if (holder === null) {
      if (rawName !== '' && !looksPersonal(rawName)) {
        unread.push(`${officeName} | ${rawName}`);
      }
      continue;
    }

    const dedupKey = [
      classified.unit.name.toLowerCase(),
      classified.officeTitle.toLowerCase(),
      (classified.seat ?? '').toLowerCase(),
      holder.full.toLowerCase(),
    ].join('|');
    if (seen.has(dedupKey)) continue;
    seen.add(dedupKey);

    const quoteParts = [
      classified.officeTitle,
      classified.seat ??
        (districtText !== '' && !/^countywide$/iu.test(districtText) ? districtText : null),
      holder.full,
    ].filter((part): part is string => part !== null && part !== '');

    rawRows.push(
      directoryRow({
        directory: FL_VOTER_FOCUS_KEY,
        unit: classified.unit,
        officeTitle: classified.officeTitle,
        bodyName: classified.bodyName,
        seat: classified.seat,
        holder,
        party,
        termStart,
        termEnd,
        selection: 'elected',
        sourceUrl: opts.sourceUrl,
        quote: quoteParts.join(' | '),
        readOn: opts.readOn,
      }),
    );
  }

  const cleaned = cleanRows(rawRows);
  return {
    county: countyName,
    rows: cleaned.rows,
    droppedContact: droppedContact + cleaned.droppedContact,
    skippedStaleCity,
    skippedVacant,
    skippedStateOrFederal,
    skippedStaffOrAppointed,
    skippedExpired,
    unread,
  };
}

/**
 * Fetches and parses one Florida county's Voter Focus officeholder page.
 * Counties marked `refused_county`, `stale`, or `empty` are skipped without fetching unless
 * `allowHeldCounty` is explicitly set.
 */
export async function readFlVoterFocusCounty(
  ctx: RunContext,
  countySlugOrName: string,
  opts: { readonly allowHeldCounty?: boolean; readonly skipStaleCityRows?: boolean } = {},
): Promise<DirectoryRead> {
  const entry = findFlVoterFocusCounty(countySlugOrName);
  if (entry === null) {
    return { kind: 'not_found', directory: FL_VOTER_FOCUS_KEY, url: FL_VOTER_FOCUS_BASE_URL };
  }
  if (!opts.allowHeldCounty) {
    if (entry.gate === 'refused_county') {
      return { kind: 'refused', directory: FL_VOTER_FOCUS_KEY, url: entry.url, status: null };
    }
    if (entry.gate === 'stale' || entry.gate === 'empty') {
      return { kind: 'not_found', directory: FL_VOTER_FOCUS_KEY, url: entry.url };
    }
  }

  const page = await fetchBody(ctx, entry.url, {
    class: 'crawl',
    maxBytes: MAX_BYTES,
    state: 'FL',
  });
  if (page.kind !== 'ok') return readFailure(FL_VOTER_FOCUS_KEY, page);

  const html = Buffer.from(page.bytes).toString('utf8');
  const parsed = parseFlVoterFocusHtml(html, {
    county: entry.slug,
    sourceUrl: page.finalUrl,
    readOn: ctx.today,
    skipStaleCityRows: opts.skipStaleCityRows ?? entry.staleCityRows,
  });

  if (parsed.rows.length === 0) {
    return { kind: 'format', directory: FL_VOTER_FOCUS_KEY, url: page.finalUrl };
  }

  return {
    kind: 'ok',
    directory: FL_VOTER_FOCUS_KEY,
    rows: parsed.rows,
    counts: countsOf(parsed.rows, 1, parsed.droppedContact, parsed.unread.length),
    refused: [],
    failed: [],
    unreadLines: parsed.unread,
  };
}

/**
 * Reads all non-held Florida Voter Focus county pages (`pass`, `overlay_first`, `untested`)
 * and aggregates their normalized rows into a single `DirectoryRead`.
 */
export async function readFlVoterFocus(
  ctx: RunContext,
  opts: { readonly counties?: readonly FlVoterFocusCounty[] } = {},
): Promise<DirectoryRead> {
  const targets = (opts.counties ?? FL_VOTER_FOCUS_COUNTIES).filter(
    (entry) => entry.gate !== 'refused_county' && entry.gate !== 'stale' && entry.gate !== 'empty',
  );
  const allRows: DirectoryRow[] = [];
  const refused: string[] = [];
  const failed: string[] = [];
  const unreadLines: string[] = [];
  let documents = 0;
  let droppedContact = 0;

  for (const entry of targets) {
    const read = await readFlVoterFocusCounty(ctx, entry.slug);
    if (read.kind === 'ok') {
      allRows.push(...read.rows);
      documents += read.counts.documents;
      droppedContact += read.counts.droppedContact;
      unreadLines.push(...read.unreadLines);
    } else if (read.kind === 'refused') {
      refused.push(read.url);
    } else if (read.kind === 'deferred') {
      break;
    } else if (read.kind === 'fetch_error' || read.kind === 'format') {
      failed.push(read.url);
    }
  }

  if (allRows.length === 0) {
    if (refused.length > 0 && failed.length === 0) {
      return {
        kind: 'refused',
        directory: FL_VOTER_FOCUS_KEY,
        url: FL_VOTER_FOCUS_BASE_URL,
        status: null,
      };
    }
    return { kind: 'format', directory: FL_VOTER_FOCUS_KEY, url: FL_VOTER_FOCUS_BASE_URL };
  }

  const cleaned = cleanRows(allRows);
  return {
    kind: 'ok',
    directory: FL_VOTER_FOCUS_KEY,
    rows: cleaned.rows,
    counts: countsOf(
      cleaned.rows,
      documents,
      droppedContact + cleaned.droppedContact,
      unreadLines.length,
    ),
    refused,
    failed,
    unreadLines,
  };
}
