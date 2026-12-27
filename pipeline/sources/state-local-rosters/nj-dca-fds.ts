// New Jersey Local Finance Board Financial Disclosure Statement search reader
// and Ocean County ArcGIS elected-officials second-proof helper.
//
// Reads the public search grid of the New Jersey Department of Community Affairs
// Local Finance Board (`https://fds.dca.nj.gov/njdca_prod/fdssearch.aspx`), where
// local government officers file annual disclosure rosters under N.J.S.A. 40A:9-22.6.
//
// Streams every WebForms GET and paginated POST strictly in memory (`transientStream: true`).
// Never opens individual statement PDFs or links (which are CAPTCHA-gated and contain home
// contact details). Locates the GridView header row by CSS class (skipping top pager rows),
// joins separate Last Name and First Name columns, splits Entity from the trailing County
// behind the dash (never storing a town as a county and handling county-less rows cleanly),
// cleans doubled municipal words (such as `Harding Twp. Township` and `Glen Ridge Borough
// Township`), queries all 21 NJ counties via `%County of <X>` prefix searches (with optional
// or automatic A–Z fallback for county-less filings), accepts NJ elected titles/boards and
// numbered fire districts (skipping unnumbered entries such as Brick), excludes ward seats
// and committee-chosen mayors, enforces per-body seat caps, and guards April 2026 undated
// filings against November 3, 2026 turnover and certified election winners.
import { nameKey } from '@citizenrun/shared';
import { load } from 'cheerio';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  failureOf,
  hasUnsafeComma,
  holderName,
  readFailure,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource, DirectoryUnitKind } from './types.ts';

export const SOURCE_IDS = ['nj-dca-fds', 'nj-ocean-arcgis-officials'] as const;

export const NJ_DCA_FDS_URL = 'https://fds.dca.nj.gov/njdca_prod/fdssearch.aspx';

export const NJ_OCEAN_ARCGIS_LAYER_URL =
  'https://services1.arcgis.com/6wQDrmShAknsVQfn/arcgis/rest/services/ElectionGeography_public_f3257c21ec4440cbbc14b90aeb62375b/FeatureServer/2';

export const NJ_OCEAN_ARCGIS_METADATA_URL = `${NJ_OCEAN_ARCGIS_LAYER_URL}?f=json`;

export const NJ_OCEAN_ARCGIS_QUERY_URL = `${NJ_OCEAN_ARCGIS_LAYER_URL}/query?where=1%3D1&outFields=electedoffice,district,districtid,repname1,repname2,repname3&returnGeometry=false&f=json`;

/** Earliest Ocean County ArcGIS layer edit date allowed before post-reorganization activation. */
export const NJ_OCEAN_ARCGIS_MIN_EDIT_DATE = '2027-01-08';

export const NJ_DCA_FDS: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'NJ',
  name: 'New Jersey Local Finance Board Financial Disclosure Directory',
  publisher: 'New Jersey Department of Community Affairs',
  url: NJ_DCA_FDS_URL,
  hosts: ['fds.dca.nj.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.nj.gov/nj/legal.html',
    sentence:
      'Local Government Ethics Law disclosures are public records under N.J.S.A. 40A:9-22.6; reads only the public search index grid in memory and never opens CAPTCHA-protected disclosure statements.',
    readOn: '2026-12-24',
  },
  fields: ['officeTitle', 'bodyName', 'holder', 'selection', 'asOf'],
  notes:
    'Streams paginated ASP.NET WebForms search results from the NJ Local Finance Board FDS index strictly in memory using 21 %County of <X> prefix queries (with A–Z fallback for county-less rows), reading header columns by CSS class, splitting town entities from counties, cleaning doubled municipal words, excluding ward seats, committee-chosen mayors, appointed boards, authorities, legal counsel, and duplicate amended filings, and holding oversized boards.',
};

export const NJ_OCEAN_ARCGIS_OFFICIALS: DirectorySource = {
  key: SOURCE_IDS[1],
  state: 'NJ',
  name: 'Ocean County Election Geography Elected Officials Layer',
  publisher: 'Ocean County Department of Planning / GIS',
  url: NJ_OCEAN_ARCGIS_LAYER_URL,
  hosts: ['services1.arcgis.com'],
  form: 'json',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: null,
    sentence:
      'Public Ocean County ArcGIS FeatureServer layer checked by edit date; activates strictly as a second-proof roster once editingInfo.lastEditDate is 2027-01-08 or later.',
    readOn: '2026-12-27',
  },
  fields: ['officeTitle', 'bodyName', 'holder', 'selection', 'asOf'],
  notes:
    'Second-proof reader for Ocean County municipal council and township committee members that activates only once the FeatureServer layer edit date reaches 2027-01-08 or later.',
};

/** All 21 New Jersey counties, in canonical alphabetical order. */
export const NJ_COUNTIES = [
  'Atlantic',
  'Bergen',
  'Burlington',
  'Camden',
  'Cape May',
  'Cumberland',
  'Essex',
  'Gloucester',
  'Hudson',
  'Hunterdon',
  'Mercer',
  'Middlesex',
  'Monmouth',
  'Morris',
  'Ocean',
  'Passaic',
  'Salem',
  'Somerset',
  'Sussex',
  'Union',
  'Warren',
] as const;

export type NjCountyName = (typeof NJ_COUNTIES)[number];

const NJ_COUNTY_BY_KEY: ReadonlyMap<string, NjCountyName> = new Map(
  NJ_COUNTIES.map((county) => [county.toLowerCase(), county]),
);

/**
 * The 21 `%County of <X>` prefix queries required by the NJ FDS agency search box.
 * Because the search box matches the start of the agency string only, omitting `%`
 * returns empty results for `"<Municipality> - County of <X>"` rows.
 */
export const NJ_COUNTY_AGENCY_QUERIES: readonly string[] = NJ_COUNTIES.map(
  (county) => `%County of ${county}`,
);

/** Alphabet fallback queries (A–Z) covering filings that print no trailing county name. */
export const NJ_ALPHABET_AGENCY_QUERIES: readonly string[] = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('');

/** Builds agency search queries for the requested NJ FDS query mode. */
export function buildNjFdsAgencyQueries(
  mode: 'counties' | 'alphabet' | 'counties_and_alphabet' = 'counties',
): readonly string[] {
  if (mode === 'alphabet') return NJ_ALPHABET_AGENCY_QUERIES;
  if (mode === 'counties_and_alphabet') {
    return [...NJ_COUNTY_AGENCY_QUERIES, ...NJ_ALPHABET_AGENCY_QUERIES];
  }
  return NJ_COUNTY_AGENCY_QUERIES;
}

/** November 3, 2026 general election date for NJ turnover guards. */
export const NJ_NOV_2026_ELECTION_DATE = '2026-11-03';

/** Standard statutory turnover date (January 1, 2027 noon) for NJ municipal and county offices. */
export const NJ_MUNICIPAL_TURNOVER_DATE = '2027-01-01';

/** Statutory turnover date (January 15, 2027 noon, N.J.S.A. 40:45-17) for NJ nonpartisan November towns. */
export const NJ_NONPARTISAN_NOV_TURNOVER_DATE = '2027-01-15';

/** Statutory turnover date (first Tuesday in March 2027) for February-election NJ fire districts. */
export const NJ_FIRE_FEB_TURNOVER_DATE = '2027-03-02';

/**
 * Nonpartisan November-election NJ municipalities that voted on November 3, 2026 and whose
 * outgoing councils sit until noon on January 15, 2027 (N.J.S.A. 40:45-17).
 */
export const NJ_NONPARTISAN_NOV_2026_TOWNS: ReadonlySet<string> = new Set([
  'asbury park',
  'beach haven',
  'bridgeton',
  'byram',
  'cape may',
  'clifton',
  'garfield',
  'highlands',
  'hillside',
  'island heights',
  'jackson',
  'mahwah',
  'manchester',
  'mount holly',
  'newton',
  'pohatcong',
  'red bank',
  'ridgewood',
  'robbinsville',
  'sparta',
  'spotswood',
  'teaneck',
  'teterboro',
  'trenton',
  'verona',
  'west orange',
]);

/**
 * Non-township New Jersey municipalities where the council/commission selects the mayor
 * rather than direct popular election (plus held/no-mayor-contest places).
 * In addition, all NJ townships are excluded from FDS mayor seating because township
 * committees pick the mayor under N.J.S.A. 40A:63-3.
 */
export const NJ_COUNCIL_CHOSEN_MAYOR_MUNICIPALITIES: ReadonlySet<string> = new Set([
  // 22 boroughs where council/commission picks the mayor
  'allenhurst',
  'audubon',
  'avon-by-the-sea',
  'beach haven',
  'cape may point',
  'collingswood',
  'deal',
  'fair lawn',
  'haddonfield',
  'harvey cedars',
  'keansburg',
  'lodi',
  'longport',
  'medford lakes',
  'monmouth beach',
  'mount ephraim',
  'mountain lakes',
  'ringwood',
  'tavistock',
  'teterboro',
  'west cape may',
  'west wildwood',
  // 9 cities where council/commission picks the mayor
  'bordentown',
  'clifton',
  'garfield',
  'hackensack',
  'margate',
  'margate city',
  'millville',
  'union city',
  'ventnor',
  'ventnor city',
  'wildwood',
  // 1 town where council picks the mayor + 1 held town
  'newton',
  'west new york',
  // 2 villages without a directly elected mayor
  'loch arbour',
  'ridgewood',
]);

/** NJ cities whose proper name includes the word `City` (e.g. `Atlantic City city` in Census). */
const NJ_CITY_PROPER_NAMES: ReadonlySet<string> = new Set([
  'atlantic city',
  'corbin city',
  'egg harbor city',
  'gloucester city',
  'jersey city',
  'margate city',
  'ocean city',
  'sea isle city',
  'union city',
  'ventnor city',
]);

/** Statutory county commissioner board size caps where tighter than the 9-seat statewide max. */
const NJ_COUNTY_BOARD_CAPS: Readonly<Record<string, number>> = {
  salem: 5,
};

const MAX_BYTES = 4_000_000;
const PAGE_SIZE = 25;
const MAX_PAGES_PER_QUERY = 250;
const IsoDateSchema = z.iso.date();

const SHOWING_RE = /Showing\s+Records\s+([\d,]+)\s+to\s+([\d,]+)\s+of\s+([\d,]+)/iu;

const FILING_STATUS_PAREN_RE = /\s*\((?:Amended|Amendment|Original|Corrected|Initial)\)\s*/giu;

const BLOCKED_NAME_RE =
  /\b(?:vacant|vacancy|unknown|unfilled|interim|acting|pending|none|tbd|open|resigned|deceased|former)\b/iu;

const APPOINTED_OR_NON_ELECTED_RE =
  /\b(?:corporation\s+coun(?:cil|sel)|municipal\s+attorney|township\s+attorney|borough\s+attorney|city\s+attorney|county\s+counsel|solicitor|prosecutor|public\s+defender|planning\s+board|zoning\s+board|land\s+use\s+board|board\s+of\s+adjustment|housing\s+authority|parking\s+authority|utilities\s+authority|sewerage\s+authority|water\s+authority|redevelopment\s+authority|redevelopment\s+agency|improvement\s+authority|municipal\s+authority|joint\s+meeting|insurance\s+fund|\bjif\b|recreation\s+commission|environmental\s+commission|historic\s+preservation|shade\s+tree|rent\s+leveling|ethics\s+board|local\s+assistance|economic\s+development|open\s+space|green\s+team|youth\s+guidance|senior\s+citizens|cultural\s+(?:affairs|commission)|arts\s+commission|human\s+relations|traffic\s+commission|industrial\s+commission|tourism\s+commission|cable\s+commission|water\s+commission|sewer\s+commission|parking\s+commission|housing\s+commission|library\s+board|board\s+of\s+health|chief\s+of\s+police|fire\s+chief|business\s+administrator|administrator|municipal\s+clerk|township\s+clerk|borough\s+clerk|city\s+clerk|chief\s+financial\s+officer|\bcfo\b|tax\s+collector|tax\s+assessor|assessor|engineer|auditor|construction\s+official|judge|magistrate|manager|superintendent|director|secretary|treasurer|inspector|liaison|designee|alternate|ex[-\s]?officio|consultant|advisor|aide|coordinator)\b/iu;

const WARD_QUALIFIER_RE = /\b(?:ward|wd\.?)\b/iu;

const GOVERNING_BODY_BOARD_RE =
  /\b(?:governing\s+body|mayor\s*(?:&|and)\s*(?:council|borough\s+council|city\s+council|town\s+council|township\s+committee|board\s+of\s+commissioners|commission)|(?:city|town|borough|village|municipal|common|township)?\s*council|township\s+committee|board\s+of\s+(?:commissioners|trustees|alder(?:m[ae]n|wom[ae]n|persons?))|municipal\s+commission|city\s+commission|borough\s+commission|town\s+commission|village\s+commission)\b/iu;

const MUNICIPAL_ENTITY_BOARD_RE =
  /^(?:(?:borough|city|town|township|village|municipality)\s+of\s+.+|.+\s+(?:borough|city|town|township|village|municipality))$/iu;

const ROMAN_DISTRICT_NUMS: Readonly<Record<string, string>> = {
  i: '1',
  ii: '2',
  iii: '3',
  iv: '4',
  v: '5',
  vi: '6',
  vii: '7',
  viii: '8',
  ix: '9',
  x: '10',
  xi: '11',
  xii: '12',
};

export type NjFdsGridRecord = {
  readonly name: string;
  readonly agency: string;
  readonly board: string;
  readonly position: string;
  readonly year: number;
};

export type NjFdsPageParse = {
  readonly records: readonly NjFdsGridRecord[];
  readonly hiddenFields: Readonly<Record<string, string>>;
  readonly showing: { readonly start: number; readonly end: number; readonly total: number } | null;
  readonly maxPage: number;
};

export type ParsedNjEntity = {
  readonly entity: string;
  readonly name: string;
  readonly kind: DirectoryUnitKind;
  readonly county: NjCountyName | null;
};

type ClassifiedNjOffice = {
  readonly unitName: string;
  readonly unitKind: DirectoryUnitKind;
  readonly county: NjCountyName | null;
  readonly officeTitle: string;
  readonly bodyName: string | null;
  readonly bodyGroup: string;
  readonly maxSeats: number;
};

export type NjFdsTurnoverOptions = {
  /** Comparison date `YYYY-MM-DD` (defaults to `readOn`). */
  readonly today?: string;
  /**
   * Office keys (from `njFdsOfficeKey`) known to have seats up on November 3, 2026.
   * After turnover, any April 2026 FDS office up in Nov 2026 without loaded certified
   * winners is held rather than seated.
   */
  readonly nov2026UpOffices?: ReadonlySet<string>;
  /**
   * Certified November 3, 2026 winner names keyed by `njFdsOfficeKey`.
   * Certified winners always win over April 2026 FDS rows after turnover.
   */
  readonly certifiedNov2026Winners?: ReadonlyMap<string, readonly string[]>;
};

export type NjFdsTurnoverDecision =
  | { readonly action: 'keep' }
  | { readonly action: 'yield_to_certified_winner'; readonly reason: string }
  | { readonly action: 'hold_nov_2026_seat'; readonly reason: string };

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function stripFilingStatus(raw: string): string {
  return words(raw.replace(FILING_STATUS_PAREN_RE, ' '));
}

function normalizeCountyName(raw: string): NjCountyName | null {
  const cleaned = words(raw)
    .replace(/^county\s+of\s+/iu, '')
    .replace(/\s+county$/iu, '')
    .toLowerCase();
  return NJ_COUNTY_BY_KEY.get(cleaned) ?? null;
}

/** Extracts ASP.NET hidden form fields needed for WebForms postback pagination. */
export function extractWebFormsHiddenFields(html: string): Record<string, string> {
  const $ = load(html);
  const fields: Record<string, string> = {};
  for (const el of $('input[type="hidden"][name]').toArray()) {
    const name = $(el).attr('name');
    if (!name) continue;
    fields[name] = $(el).attr('value') ?? '';
  }
  return fields;
}

/** Joins separate First Name and Last Name cells from the NJ FDS table cleanly. */
export function joinNjFdsName(firstName: string, lastName: string): string {
  const first = stripFilingStatus(firstName);
  const last = stripFilingStatus(lastName);
  if (first === '') return normalizeFilerName(last);
  if (last === '') return normalizeFilerName(first);
  return words(`${first} ${last}`);
}

function normalizeFilerName(raw: string): string {
  const stripped = stripFilingStatus(raw);
  const comma = /^([^,]+),\s*([^,]+)$/u.exec(stripped);
  if (comma !== null && !/^(?:Jr\.?|Junior|Sr\.?|Senior|II|III|IV|V|VI)$/iu.test(comma[2] ?? '')) {
    return words(`${comma[2] ?? ''} ${comma[1] ?? ''}`);
  }
  return words(stripped);
}

/**
 * Cleans doubled and abbreviated New Jersey municipal qualifiers printed by the NJ DCA FDS
 * table (e.g. `Harding Twp. Township` -> `Harding Township`,
 * `Glen Ridge Borough Township` -> `Glen Ridge Borough`,
 * `South Orange Village Township` -> `South Orange Village`).
 */
export function cleanNjMunicipalName(raw: string): string {
  let cleaned = words(raw);
  if (cleaned === '') return '';

  // Remove redundant trailing municipal kind when an explicit leading `Kind of ...` already names it
  // (e.g. `Township of Harding Township` -> `Harding Township`,
  // `Borough of Glen Ridge Township` -> `Glen Ridge Borough`).
  const leadingKind = /^(Township|Borough|City|Town|Village)\s+of\s+(.+)$/iu.exec(cleaned);
  if (leadingKind !== null) {
    const kindWord =
      (leadingKind[1] ?? '').charAt(0).toUpperCase() +
      (leadingKind[1] ?? '').slice(1).toLowerCase();
    let rest = words(leadingKind[2] ?? '');
    rest = rest
      .replace(/\s+(?:twp\.?|township|boro\.?|borough|vlg\.?|vil\.?|village|town)$/iu, '')
      .trim();
    if (kindWord === 'City' && NJ_CITY_PROPER_NAMES.has(rest.toLowerCase())) {
      return rest;
    }
    if (kindWord === 'City') {
      rest = rest.replace(/\s+city$/iu, '').trim();
    }
    cleaned = `${rest} ${kindWord}`;
  }

  // Collapse doubled / conflicting trailing municipal words.
  cleaned = cleaned
    .replace(/\b(?:twp\.?|township)\s+township$/iu, 'Township')
    .replace(/\b(?:boro\.?|borough)\s+(?:borough|township)$/iu, 'Borough')
    .replace(/\b(?:vlg\.?|vil\.?|village)\s+(?:village|township)$/iu, 'Village')
    .replace(/\bcity\s+(?:city|township)$/iu, 'City')
    .replace(/\btown\s+(?:town|township)$/iu, 'Town')
    .replace(/\btwp\.?$/iu, 'Township')
    .replace(/\bboro\.?$/iu, 'Borough')
    .replace(/\bvlg\.?$/iu, 'Village')
    .replace(/\bvil\.?$/iu, 'Village');

  return words(cleaned);
}

/**
 * Parses an NJ FDS `Entity` cell into municipal/county unit name, kind, and county.
 * Splits trailing `- County of <X>` / `- <X> County` so a municipality is NEVER stored as a
 * county, cleans doubled municipal words, and handles county-less filings gracefully (`county: null`).
 */
export function parseNjFdsEntity(rawAgency: string): ParsedNjEntity {
  const cleaned = words(rawAgency);
  if (cleaned === '') {
    return { entity: '', name: '', kind: 'municipality', county: null };
  }

  // Split trailing `- County of <X>` or `- <X> County` behind a dash.
  let entityPart = cleaned;
  let county: NjCountyName | null = null;
  const dashCounty =
    /^(.*?)\s*[-–—]\s*(?:County\s+of\s+([A-Za-z][A-Za-z\s.'-]*?)|([A-Za-z][A-Za-z\s.'-]*?)\s+County)$/iu.exec(
      cleaned,
    );
  if (dashCounty !== null) {
    const matchedCounty = normalizeCountyName(dashCounty[2] ?? dashCounty[3] ?? '');
    if (matchedCounty !== null) {
      county = matchedCounty;
      entityPart = words(dashCounty[1] ?? '');
    }
  }

  // Pure county entity (e.g., `County of Ocean`, `Ocean County`, `County of Bergen - County of Bergen`).
  if (entityPart === '' && county !== null) {
    return { entity: `County of ${county}`, name: county, kind: 'county', county };
  }
  const directCounty =
    /^(?:County\s+of\s+([A-Za-z][A-Za-z\s.'-]*?)|([A-Za-z][A-Za-z\s.'-]*?)\s+County)$/iu.exec(
      entityPart,
    );
  if (directCounty !== null) {
    const matchedCounty = normalizeCountyName(directCounty[1] ?? directCounty[2] ?? '');
    if (matchedCounty !== null) {
      return {
        entity: `County of ${matchedCounty}`,
        name: matchedCounty,
        kind: 'county',
        county: matchedCounty,
      };
    }
  }

  // Municipal entity: clean doubled municipal words before extracting kind and bare name.
  const normalizedEntity = cleanNjMunicipalName(entityPart);

  if (/\bTownship$/iu.test(normalizedEntity)) {
    return {
      entity: normalizedEntity,
      name: words(normalizedEntity.replace(/\s+Township$/iu, '')),
      kind: 'township',
      county,
    };
  }
  if (/\bBorough$/iu.test(normalizedEntity)) {
    return {
      entity: normalizedEntity,
      name: words(normalizedEntity.replace(/\s+Borough$/iu, '')),
      kind: 'borough',
      county,
    };
  }
  if (/\bVillage$/iu.test(normalizedEntity)) {
    return {
      entity: normalizedEntity,
      name: words(normalizedEntity.replace(/\s+Village$/iu, '')),
      kind: 'village',
      county,
    };
  }
  if (/\bCity$/iu.test(normalizedEntity)) {
    const bare = NJ_CITY_PROPER_NAMES.has(normalizedEntity.toLowerCase())
      ? normalizedEntity
      : words(normalizedEntity.replace(/\s+City$/iu, ''));
    return {
      entity: normalizedEntity,
      name: bare,
      kind: 'city',
      county,
    };
  }
  if (/\bTown$/iu.test(normalizedEntity)) {
    return {
      entity: normalizedEntity,
      name: words(normalizedEntity.replace(/\s+Town$/iu, '')),
      kind: 'town',
      county,
    };
  }
  return {
    entity: normalizedEntity,
    name: normalizedEntity,
    kind: 'municipality',
    county,
  };
}

/**
 * True when the municipality chooses its mayor internally via its township committee or
 * council/commission rather than by direct voter election, so FDS must never seat a mayor there.
 */
export function isNjCommitteeChosenMayorMunicipality(
  unitName: string,
  unitKind: DirectoryUnitKind,
): boolean {
  if (unitKind === 'township') return true;
  const key = words(unitName).toLowerCase();
  return NJ_COUNCIL_CHOSEN_MAYOR_MUNICIPALITIES.has(key);
}

function extractFireDistrictNumber(agency: string, board: string, position: string): string | null {
  const combined = `${board} ${position} ${agency}`;
  const numMatch =
    /\b(?:Fire\s+)?(?:District|Dist\.?|FD)\s*(?:No\.?|Number|#)?\s*0*([1-9]\d?)\b/iu.exec(
      combined,
    ) ??
    /#\s*0*([1-9]\d?)\b/u.exec(combined) ??
    /\bFire\s+No\.?\s*0*([1-9]\d?)\b/iu.exec(combined);
  if (numMatch?.[1] !== undefined) {
    return String(Number(numMatch[1]));
  }
  const romanMatch =
    /\b(?:Fire\s+)?(?:District|Dist\.?|FD)\s*(?:No\.?|Number|#)?\s*(x(?:ii|i)?|ix|viii|vii|vi|iv|iii|ii|v|i)\b/iu.exec(
      combined,
    );
  if (romanMatch?.[1] !== undefined) {
    return ROMAN_DISTRICT_NUMS[romanMatch[1].toLowerCase()] ?? null;
  }
  return null;
}

function stripFireDistrictSuffix(townName: string): string {
  return words(
    townName
      .replace(
        /\s*(?:Fire\s+)?(?:District|Dist\.?|FD)\s*(?:No\.?|Number|#)?\s*(?:\d{1,2}|[ivx]{1,4})\b.*$/iu,
        '',
      )
      .replace(/\s+(?:Township|Borough|City|Town|Village|Twp\.?|Boro\.?)$/iu, ''),
  );
}

/**
 * Classifies a single NJ Local Finance Board FDS grid row into an elected office, or null to exclude.
 * Rejects appointed boards, authorities, legal counsel, ward-labeled seats, unnumbered fire
 * districts (such as Brick), and committee/council-chosen mayors.
 */
export function classifyNjFdsRecord(record: NjFdsGridRecord): ClassifiedNjOffice | null {
  const agency = words(record.agency);
  const board = words(record.board);
  const position = stripFilingStatus(record.position);
  if (agency === '' || position === '') return null;

  const combined = `${board} ${position}`;

  // Reject appointed authorities, planning/zoning boards, legal counsel, liaisons, and municipal staff.
  if (APPOINTED_OR_NON_ELECTED_RE.test(combined)) return null;
  if (/\bAuthority\b/iu.test(agency) || /\bAuthority\b/iu.test(board)) return null;
  if (/\bSchool\b/iu.test(board) || /\bBoard\s+of\s+Education\b/iu.test(board)) return null;
  if (/\b(?:Advisory|Subcommittee|Republican|Democratic)\b/iu.test(combined)) return null;

  // City/town ward seats stay empty because the FDS list is not a ward-verified source.
  if (WARD_QUALIFIER_RE.test(combined)) return null;

  const entity = parseNjFdsEntity(agency);
  if (entity.name === '') return null;

  // Fire districts (listed under their parent municipality or directly as a fire district entity).
  const isFireContext =
    /\bFire\b/iu.test(board) ||
    /\bFire\s+(?:District|Dist\.?|FD)\b/iu.test(agency) ||
    /\bFire\s+(?:District|Dist\.?|FD|Comm?is+ioner)\b/iu.test(position);
  if (isFireContext) {
    const isFireSeat =
      /\bComm?is+ioner\b/iu.test(position) ||
      (/\bFire\s+(?:District|Dist\.?|FD)\b/iu.test(board) &&
        /^(?:Board\s+)?Member$/iu.test(position));
    if (!isFireSeat) return null;
    // Skip fire districts that print no district number (such as Brick Township).
    const districtNum = extractFireDistrictNumber(entity.entity, board, position);
    if (districtNum === null) return null;
    const townBase = stripFireDistrictSuffix(entity.name);
    if (townBase === '') return null;
    return {
      unitName: `${townBase} Fire District No. ${districtNum}`,
      unitKind: 'special_district',
      county: entity.county,
      officeTitle: 'Fire Commissioner',
      bodyName: 'Board of Fire Commissioners',
      bodyGroup: 'fire-commission',
      maxSeats: 5,
    };
  }

  // County elected offices.
  if (entity.kind === 'county') {
    if (/\b(?:County\s+)?Executive\b/iu.test(position)) {
      return {
        unitName: entity.name,
        unitKind: 'county',
        county: entity.county,
        officeTitle: 'County Executive',
        bodyName: null,
        bodyGroup: 'county-executive',
        maxSeats: 1,
      };
    }
    if (/\bSheriff\b/iu.test(position) && !/\b(?:Under|Deputy|Assistant)\b/iu.test(position)) {
      return {
        unitName: entity.name,
        unitKind: 'county',
        county: entity.county,
        officeTitle: 'Sheriff',
        bodyName: null,
        bodyGroup: 'sheriff',
        maxSeats: 1,
      };
    }
    if (/\bSurrogate\b/iu.test(position) && !/\b(?:Deputy|Assistant)\b/iu.test(position)) {
      return {
        unitName: entity.name,
        unitKind: 'county',
        county: entity.county,
        officeTitle: 'Surrogate',
        bodyName: null,
        bodyGroup: 'surrogate',
        maxSeats: 1,
      };
    }
    if (/\bCounty\s+Clerk\b/iu.test(position) && !/\b(?:Deputy|Assistant)\b/iu.test(position)) {
      return {
        unitName: entity.name,
        unitKind: 'county',
        county: entity.county,
        officeTitle: 'County Clerk',
        bodyName: null,
        bodyGroup: 'county-clerk',
        maxSeats: 1,
      };
    }
    if (
      /\bRegister\s+of\s+Deeds\b/iu.test(position) &&
      !/\b(?:Deputy|Assistant)\b/iu.test(position)
    ) {
      return {
        unitName: entity.name,
        unitKind: 'county',
        county: entity.county,
        officeTitle: 'Register of Deeds and Mortgages',
        bodyName: null,
        bodyGroup: 'register-of-deeds',
        maxSeats: 1,
      };
    }
    const isCountyBoard =
      board === '' ||
      /\b(?:Commissioners?|Freeholders?|Governing\s+Body)\b/iu.test(board) ||
      /^County\s+of\s+/iu.test(board);
    const isCountyCommissionerPosition =
      /\b(?:County\s+Commissioners?|Freeholders?|Chosen\s+Freeholders?|Commissioner(?:\s+Director|\s+Deputy\s+Director)?)\b/iu.test(
        position,
      ) ||
      (/^(?:Board\s+|Governing\s+Body\s+)?Member$/iu.test(position) &&
        /\b(?:Commissioners?|Freeholders?|Governing\s+Body)\b/iu.test(board));
    if (isCountyCommissionerPosition && isCountyBoard) {
      const cap = NJ_COUNTY_BOARD_CAPS[entity.name.toLowerCase()] ?? 9;
      return {
        unitName: entity.name,
        unitKind: 'county',
        county: entity.county,
        officeTitle: 'County Commissioner',
        bodyName: 'Board of County Commissioners',
        bodyGroup: 'county-commission',
        maxSeats: cap,
      };
    }
    return null;
  }

  const isAcceptableMunicipalBoard =
    board === '' || GOVERNING_BODY_BOARD_RE.test(board) || MUNICIPAL_ENTITY_BOARD_RE.test(board);

  // Municipal Mayor (excluding Deputy/Vice/Pro Tem and committee/council-chosen mayors).
  if (
    /^Mayor$/iu.test(position) ||
    (/\bMayor\b/iu.test(position) &&
      !/\b(?:Deputy|Vice|Acting|Pro\s+Tem|Assistant)\b/iu.test(position) &&
      (isAcceptableMunicipalBoard || /\bMayor\b/iu.test(board)))
  ) {
    // Never seat a mayor from FDS in NJ township-committee or council-chosen-mayor municipalities.
    if (isNjCommitteeChosenMayorMunicipality(entity.name, entity.kind)) {
      return null;
    }
    return {
      unitName: entity.name,
      unitKind: entity.kind,
      county: entity.county,
      officeTitle: 'Mayor',
      bodyName: null,
      bodyGroup: 'mayor',
      maxSeats: 1,
    };
  }

  // Township Committee (`committeeman`, `committeewoman`, `committeeperson`, `committee person`,
  // `committee member`, or plain `Member` on `Township Committee` / township `Governing Body`).
  const isCommitteeTitle =
    /\b(?:Township\s+Committee|Committeeman|Committeewoman|Committeeperson|Committee\s+Member|Committee\s+Person)\b/iu.test(
      position,
    ) ||
    (/\bTownship\s+Committee\b/iu.test(board) &&
      /^(?:(?:Township\s+Committee|Governing\s+Body|Board)\s+)?(?:Member|Deputy\s+Mayor|Vice\s+Mayor)$/iu.test(
        position,
      )) ||
    (entity.kind === 'township' &&
      /\bGoverning\s+Body\b/iu.test(board) &&
      /^(?:(?:Governing\s+Body|Board)\s+)?Member$/iu.test(position));
  if (isCommitteeTitle && isAcceptableMunicipalBoard) {
    return {
      unitName: entity.name,
      unitKind: entity.kind === 'municipality' ? 'township' : entity.kind,
      county: entity.county,
      officeTitle: 'Township Committee Member',
      bodyName: 'Township Committee',
      bodyGroup: 'municipal-governing-body',
      maxSeats: 5,
    };
  }

  // Municipal Council / Board of Commissioners / Aldermen / Village Trustees.
  const isExplicitCouncilTitle =
    /\b(?:Council\s*Member|Councilman|Councilwoman|Council\s*Person|Council\s+President|Council\s+Vice\s+President|Deputy\s+Mayor|Vice\s+Mayor|Mayor\s+Pro\s+Tem|Alderman|Alderwoman|Alderperson|Board\s+of\s+Commissioners|Municipal\s+Commissioner|City\s+Commissioner|Borough\s+Commissioner|Town\s+Commissioner|Village\s+Trustee)\b/iu.test(
      position,
    );
  const isCommissionerOrTrusteeTitle =
    /^(?:Commissioner|Trustee)$/iu.test(position) &&
    (board === '' ||
      /\b(?:Governing\s+Body|Board\s+of\s+(?:Commissioners|Trustees)|(?:City|Town|Borough|Village|Municipal)\s+Commission)\b/iu.test(
        board,
      ) ||
      MUNICIPAL_ENTITY_BOARD_RE.test(board));
  const isPlainGoverningBodyMember =
    /^(?:(?:Governing\s+Body|Council|Board)\s+)?Member$/iu.test(position) &&
    GOVERNING_BODY_BOARD_RE.test(board);

  if (
    (isExplicitCouncilTitle && isAcceptableMunicipalBoard) ||
    isCommissionerOrTrusteeTitle ||
    isPlainGoverningBodyMember
  ) {
    return {
      unitName: entity.name,
      unitKind: entity.kind,
      county: entity.county,
      officeTitle: 'Council Member',
      bodyName: 'Municipal Council',
      bodyGroup: 'municipal-governing-body',
      maxSeats: 9,
    };
  }

  return null;
}

/**
 * Parses one HTML page returned by the NJ DCA FDS search grid.
 * Finds the GridView header row by CSS class (never assuming row 0, which holds the top pager
 * bar on the live ASP.NET page), joins separate Last Name and First Name columns, takes `Entity`
 * as the municipality/county field, and never reads or follows statement detail links.
 */
export function parseNjFdsSearchHtml(html: string, fallbackYear: number): NjFdsPageParse {
  const $ = load(html);
  const hiddenFields = extractWebFormsHiddenFields(html);

  const pageText = words($.text());
  const showMatch = SHOWING_RE.exec(pageText);
  const showing =
    showMatch !== null
      ? {
          start: Number((showMatch[1] ?? '0').replace(/,/gu, '')),
          end: Number((showMatch[2] ?? '0').replace(/,/gu, '')),
          total: Number((showMatch[3] ?? '0').replace(/,/gu, '')),
        }
      : null;

  const table = $(
    '#ContentPlaceHolder1_gvFDSSearch, table[id*="gvFDSSearch"], table.gridview',
  ).first();
  if (table.length === 0) {
    return { records: [], hiddenFields, showing, maxPage: 1 };
  }

  // Only inspect direct table rows so nested ASP.NET pager `<table><tr>` elements are skipped.
  const directRows = table
    .children('thead, tbody, tfoot')
    .children('tr')
    .toArray()
    .concat(table.children('tr').toArray());
  if (directRows.length < 2) {
    return { records: [], hiddenFields, showing, maxPage: 1 };
  }

  const isPagerRow = (tr: (typeof directRows)[number]): boolean => {
    const rowEl = $(tr);
    const cls = (rowEl.attr('class') ?? '').toLowerCase();
    return cls.includes('pager') || rowEl.find('a[href*="Page$"]').length > 0;
  };

  const isHeaderClassRow = (tr: (typeof directRows)[number]): boolean => {
    const cls = ($(tr).attr('class') ?? '').toLowerCase();
    return cls.includes('header') && !cls.includes('pager');
  };

  let maxPage = showing !== null ? Math.max(1, Math.ceil(showing.total / PAGE_SIZE)) : 1;
  for (const tr of directRows) {
    if (!isPagerRow(tr)) continue;
    for (const a of $(tr).find('a[href*="Page$"]').toArray()) {
      const href = $(a).attr('href') ?? '';
      const m = /Page\$(\d+)/u.exec(href);
      if (m !== null) maxPage = Math.max(maxPage, Number(m[1]));
    }
  }

  // Locate header row by CSS class first, then fall back to the first non-pager `<th>` row.
  let headerRowIndex = directRows.findIndex((tr) => !isPagerRow(tr) && isHeaderClassRow(tr));
  if (headerRowIndex === -1) {
    headerRowIndex = directRows.findIndex(
      (tr) => !isPagerRow(tr) && $(tr).children('th').length > 0,
    );
  }

  const headerCells =
    headerRowIndex >= 0
      ? $(directRows[headerRowIndex])
          .children('th, td')
          .toArray()
          .map((el) => words($(el).text()).toLowerCase())
      : [];

  const findCol = (patterns: readonly RegExp[]): number =>
    headerCells.findIndex((h) => patterns.some((re) => re.test(h)));

  const lastNameCol = findCol([/\blast\s*name\b/u, /\bsurname\b/u]);
  const firstNameCol = findCol([/\bfirst\s*name\b/u, /\bgiven\s*name\b/u]);
  const hasSplitName = firstNameCol >= 0 && lastNameCol >= 0;
  const nameCol = hasSplitName ? -1 : findCol([/\bname\b/u, /\bofficial\b/u, /\bfiler\b/u]);
  const entityCol = findCol([
    /\bentity\b/u,
    /\bagency\b/u,
    /\bmunicipality\b/u,
    /\blocal\s+gov/u,
    /\bcounty\b/u,
  ]);
  const boardCol = findCol([/\bboard\b/u, /\bbody\b/u, /\bdepartment\b/u, /\bcommission\b/u]);
  const positionCol = findCol([/\bposition\b/u, /\btitle\b/u, /\boffice\b/u]);
  const yearCol = findCol([/\byear\b/u, /\bfiling\s*year\b/u]);

  const classedDataRows = directRows.filter((tr, idx) => {
    if (idx === headerRowIndex || isPagerRow(tr)) return false;
    const cls = ($(tr).attr('class') ?? '').toLowerCase();
    return /\b(?:alt)?rowclass\b/u.test(cls);
  });

  const dataRows =
    classedDataRows.length > 0
      ? classedDataRows
      : directRows.filter(
          (tr, idx) => idx > headerRowIndex && !isPagerRow(tr) && !isHeaderClassRow(tr),
        );

  const records: NjFdsGridRecord[] = [];
  for (const tr of dataRows) {
    const cells = $(tr)
      .children('td')
      .toArray()
      .map((td) => words($(td).text()));
    if (cells.length < 3) continue;

    let fullName: string;
    let rawAgency: string;
    let rawBoard: string;
    let rawPosition: string;
    let rawYear: string;

    if (hasSplitName) {
      fullName = joinNjFdsName(cells[firstNameCol] ?? '', cells[lastNameCol] ?? '');
      rawAgency = cells[entityCol >= 0 ? entityCol : 3] ?? '';
      rawBoard = boardCol >= 0 ? (cells[boardCol] ?? '') : '';
      rawPosition = stripFilingStatus(
        cells[positionCol >= 0 ? positionCol : Math.min(5, cells.length - 1)] ?? '',
      );
      rawYear = yearCol >= 0 ? (cells[yearCol] ?? '') : '';
    } else if (headerRowIndex === -1 && classedDataRows.length > 0 && cells.length >= 7) {
      // Live NJ DCA GridView column order when rowclass/altrowclass rows appear without a header.
      fullName = joinNjFdsName(cells[2] ?? '', cells[1] ?? '');
      rawAgency = cells[3] ?? '';
      rawBoard = cells[4] ?? '';
      rawPosition = stripFilingStatus(cells[5] ?? '');
      rawYear = cells[6] ?? '';
    } else {
      fullName = normalizeFilerName(cells[nameCol >= 0 ? nameCol : 0] ?? '');
      rawAgency = cells[entityCol >= 0 ? entityCol : 1] ?? '';
      rawBoard = boardCol >= 0 ? (cells[boardCol] ?? '') : '';
      rawPosition = stripFilingStatus(
        cells[positionCol >= 0 ? positionCol : Math.min(3, cells.length - 1)] ?? '',
      );
      rawYear = yearCol >= 0 ? (cells[yearCol] ?? '') : '';
    }

    const parsedYear = /^\d{4}$/u.test(rawYear) ? Number(rawYear) : fallbackYear;
    if (fullName === '' || rawAgency === '') continue;

    records.push({
      name: fullName,
      agency: rawAgency,
      board: rawBoard,
      position: rawPosition,
      year: parsedYear,
    });
  }

  return { records, hiddenFields, showing, maxPage };
}

/** Canonical lookup key for turnover and seat-cap guards. */
export function njFdsOfficeKey(
  unitName: string,
  unitKind: DirectoryUnitKind,
  county: string | null,
  officeTitle: string,
): string {
  return [
    (county ?? '').trim().toLowerCase(),
    unitKind,
    words(unitName).toLowerCase(),
    words(officeTitle).toLowerCase(),
  ].join('|');
}

/** Statutory turnover date for a 2026-filed NJ office. */
export function njFdsTurnoverDate(unitName: string, unitKind: DirectoryUnitKind): string {
  if (unitKind === 'special_district') return NJ_FIRE_FEB_TURNOVER_DATE;
  if (NJ_NONPARTISAN_NOV_2026_TOWNS.has(words(unitName).toLowerCase())) {
    return NJ_NONPARTISAN_NOV_TURNOVER_DATE;
  }
  return NJ_MUNICIPAL_TURNOVER_DATE;
}

function personKeyOf(rawName: string): string | null {
  const parsed = holderName(rawName);
  if (parsed === null || parsed.first === null || parsed.last === null) return null;
  return nameKey(parsed.first, parsed.last) ?? parsed.full.toLowerCase();
}

/**
 * Evaluates the April 2026 undated / November 3, 2026 turnover guard for a single FDS row:
 * - Certified November 3, 2026 election winners ALWAYS take precedence over April 2026 FDS rows.
 * - Seats up on November 3, 2026 without loaded certified winners stay HELD after turnover.
 * - Filings from 2027+ or before the office's turnover date pass through normally.
 */
export function evaluateNjFdsTurnoverGuard(input: {
  readonly filingYear: number;
  readonly today: string;
  readonly unitName: string;
  readonly unitKind: DirectoryUnitKind;
  readonly county: string | null;
  readonly officeTitle: string;
  readonly holderFullName: string;
  readonly turnover?: NjFdsTurnoverOptions | undefined;
}): NjFdsTurnoverDecision {
  if (input.filingYear >= 2027) return { action: 'keep' };
  const turnover = input.turnover;
  if (turnover === undefined) return { action: 'keep' };

  const today = turnover.today ?? input.today;
  const turnoverDate = njFdsTurnoverDate(input.unitName, input.unitKind);
  if (today < turnoverDate) return { action: 'keep' };

  const keyWithCounty = njFdsOfficeKey(
    input.unitName,
    input.unitKind,
    input.county,
    input.officeTitle,
  );
  const keyWithoutCounty = njFdsOfficeKey(input.unitName, input.unitKind, null, input.officeTitle);

  const winners =
    turnover.certifiedNov2026Winners?.get(keyWithCounty) ??
    turnover.certifiedNov2026Winners?.get(keyWithoutCounty);
  if (winners !== undefined && winners.length > 0) {
    const fdsPerson = personKeyOf(input.holderFullName);
    const winnerKeys = new Set(
      winners.map((w) => personKeyOf(w)).filter((k): k is string => k !== null),
    );
    if (fdsPerson === null || !winnerKeys.has(fdsPerson)) {
      return {
        action: 'yield_to_certified_winner',
        reason: `certified Nov 3, 2026 winner supersedes April ${String(input.filingYear)} FDS row`,
      };
    }
    return { action: 'keep' };
  }

  const isUpInNov2026 =
    turnover.nov2026UpOffices?.has(keyWithCounty) === true ||
    turnover.nov2026UpOffices?.has(keyWithoutCounty) === true;
  if (isUpInNov2026) {
    return {
      action: 'hold_nov_2026_seat',
      reason: `seat was up on ${NJ_NOV_2026_ELECTION_DATE} and has no loaded certified winner yet`,
    };
  }

  return { action: 'keep' };
}

/**
 * Deduplicates and validates collected NJ FDS records into `DirectoryRow` entries.
 * Enforces per-office seat caps (holding any over-capacity body cleanly) and optional
 * April 2026 / November 3, 2026 turnover guards.
 */
export function buildNjFdsDirectoryRows(
  records: readonly NjFdsGridRecord[],
  opts: {
    readonly sourceUrl: string;
    readonly readOn: string;
    readonly filingYear: number;
    readonly seatCaps?: ReadonlyMap<string, number>;
    readonly turnover?: NjFdsTurnoverOptions;
  },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } {
  if (!IsoDateSchema.safeParse(opts.readOn).success) return { rows: [], unread: [] };

  const asOf = `${String(opts.filingYear)}-04-30`;
  const grouped = new Map<
    string,
    {
      readonly office: ClassifiedNjOffice;
      maxSeats: number;
      readonly members: Map<string, { readonly name: string; readonly row: DirectoryRow }>;
    }
  >();
  const unread: string[] = [];

  for (const record of records) {
    if (record.year !== opts.filingYear) continue;
    const classified = classifyNjFdsRecord(record);
    if (classified === null) continue;

    if (BLOCKED_NAME_RE.test(record.name)) {
      unread.push(`NJ FDS ${classified.unitName} ${classified.officeTitle}: skipped placeholder`);
      continue;
    }

    const holder = holderName(record.name);
    if (
      holder === null ||
      holder.first === null ||
      holder.last === null ||
      hasUnsafeComma(record.name, holder)
    ) {
      unread.push(`NJ FDS ${classified.unitName} ${classified.officeTitle}: unparsed name`);
      continue;
    }

    const turnoverDecision = evaluateNjFdsTurnoverGuard({
      filingYear: opts.filingYear,
      today: opts.readOn,
      unitName: classified.unitName,
      unitKind: classified.unitKind,
      county: classified.county,
      officeTitle: classified.officeTitle,
      holderFullName: holder.full,
      turnover: opts.turnover,
    });
    if (turnoverDecision.action !== 'keep') {
      unread.push(
        `NJ FDS ${classified.unitName} ${classified.officeTitle}: ${turnoverDecision.reason}`,
      );
      continue;
    }

    const groupKey = [
      (classified.county ?? '').toLowerCase(),
      classified.unitKind,
      classified.unitName.toLowerCase(),
      classified.bodyGroup,
    ].join('|');

    const officeKeyWithCounty = njFdsOfficeKey(
      classified.unitName,
      classified.unitKind,
      classified.county,
      classified.officeTitle,
    );
    const officeKeyNoCounty = njFdsOfficeKey(
      classified.unitName,
      classified.unitKind,
      null,
      classified.officeTitle,
    );
    const capOverride =
      opts.seatCaps?.get(officeKeyWithCounty) ?? opts.seatCaps?.get(officeKeyNoCounty);
    const recordCap = capOverride ?? classified.maxSeats;

    let group = grouped.get(groupKey);
    if (group === undefined) {
      group = { office: classified, maxSeats: recordCap, members: new Map() };
      grouped.set(groupKey, group);
    } else if (capOverride !== undefined) {
      group.maxSeats = Math.min(group.maxSeats, capOverride);
    } else {
      group.maxSeats = Math.max(group.maxSeats, recordCap);
    }

    const personId = nameKey(holder.first, holder.last) ?? holder.full.toLowerCase();
    if (group.members.has(personId)) continue;

    group.members.set(personId, {
      name: holder.full,
      row: directoryRow({
        directory: NJ_DCA_FDS.key,
        unit: {
          state: 'NJ',
          name: classified.unitName,
          kind: classified.unitKind,
          county: classified.county,
        },
        officeTitle: classified.officeTitle,
        bodyName: classified.bodyName,
        holder,
        selection: 'elected',
        sourceUrl: opts.sourceUrl,
        quote: words(
          `${classified.unitName}${classified.county ? ` (${classified.county} County)` : ''} | ${classified.officeTitle} | ${holder.full} | ${String(opts.filingYear)} FDS (undated)`,
        ),
        readOn: opts.readOn,
        asOf,
      }),
    });
  }

  const out: DirectoryRow[] = [];
  for (const group of grouped.values()) {
    if (group.members.size > group.maxSeats) {
      unread.push(
        `NJ FDS ${group.office.unitName} ${group.office.officeTitle}: held oversized group (${String(group.members.size)} > ${String(group.maxSeats)})`,
      );
      continue;
    }
    for (const entry of group.members.values()) {
      out.push(entry.row);
    }
  }

  out.sort((a, b) =>
    byteOrder(
      `${a.unit.name}|${a.unit.county ?? ''}|${a.officeTitle ?? ''}|${a.holder?.full ?? ''}`,
      `${b.unit.name}|${b.unit.county ?? ''}|${b.officeTitle ?? ''}|${b.holder?.full ?? ''}`,
    ),
  );

  return { rows: out, unread };
}

function buildPostForm(
  hiddenFields: Readonly<Record<string, string>>,
  extra: Readonly<Record<string, string>>,
): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(hiddenFields)) {
    params.set(key, value);
  }
  for (const [key, value] of Object.entries(extra)) {
    params.set(key, value);
  }
  return params.toString();
}

type StreamTextOutcome =
  | { readonly kind: 'ok'; readonly url: string; readonly text: string }
  | { readonly kind: 'refused'; readonly url: string; readonly status: number | null }
  | { readonly kind: 'deferred' }
  | { readonly kind: 'fetch_error'; readonly url: string };

async function streamText(
  ctx: RunContext,
  url: string,
  formBody?: string,
): Promise<StreamTextOutcome> {
  const chunks: Uint8Array[] = [];
  const res = await ctx.fetcher.stream(
    {
      url,
      class: 'adapter',
      state: 'NJ',
      maxBytes: MAX_BYTES,
      transientStream: true,
      ...(formBody !== undefined
        ? {
            method: 'POST' as const,
            headers: { 'content-type': 'application/x-www-form-urlencoded' },
            body: Buffer.from(formBody, 'utf8'),
          }
        : {}),
    },
    async (body) => {
      for await (const chunk of body) {
        if (!(chunk instanceof Uint8Array)) return 'abort';
        chunks.push(chunk);
      }
      return 'done';
    },
  );
  if (res.kind !== 'streamed') return failureOf(url, res);
  if (res.aborted || res.status !== 200) return { kind: 'fetch_error', url };
  return { kind: 'ok', url: res.finalUrl, text: Buffer.concat(chunks).toString('utf8') };
}

export const FILING_YEAR_ROLLOVER_MIN_SHARE = 0.8;

/** Returns true when the prior filing year should be retained because the new year has fewer than 80% as many filers. */
export function shouldKeepPriorFilingYear(currentCount: number, priorCount: number): boolean {
  return priorCount > 0 && currentCount < priorCount * FILING_YEAR_ROLLOVER_MIN_SHARE;
}

export type NjDcaFdsOptions = {
  /** Target disclosure filing year (defaults to `ctx.today` year, falling back to prior year until >=80% populated). */
  readonly filingYear?: number;
  /** Agency search prefix queries (defaults to the 21 `%County of <X>` queries). */
  readonly agencyQueries?: readonly string[];
  /** When true, appends A–Z fallback queries to also capture county-less filings (~3,200 of 40,261). */
  readonly includeAlphabetFallback?: boolean;
  /** Upper bound on pages read per agency query. */
  readonly maxPagesPerQuery?: number;
  /** Optional per-office seat cap overrides. */
  readonly seatCaps?: ReadonlyMap<string, number>;
  /** Optional April 2026 / November 3, 2026 turnover guard configuration. */
  readonly turnover?: NjFdsTurnoverOptions;
};

async function collectNjDcaFdsQueries(
  ctx: RunContext,
  initialHidden: Record<string, string>,
  filingYear: number,
  queries: readonly string[],
  maxPages: number,
): Promise<{
  readonly hidden: Record<string, string>;
  readonly records: NjFdsGridRecord[];
  readonly unreadLines: string[];
  readonly refused: string[];
  readonly failed: string[];
  readonly documents: number;
}> {
  let hidden = initialHidden;
  let documents = 0;
  const collected: NjFdsGridRecord[] = [];
  const refused: string[] = [];
  const failed: string[] = [];
  const unreadLines: string[] = [];

  for (const agencyQuery of queries) {
    const searchBody = buildPostForm(hidden, {
      ctl00$ContentPlaceHolder1$txtAgency: agencyQuery,
      ctl00$ContentPlaceHolder1$ddYear: String(filingYear),
      ctl00$ContentPlaceHolder1$btnSearch: 'Search',
    });
    const firstPage = await streamText(ctx, NJ_DCA_FDS_URL, searchBody);
    if (firstPage.kind === 'refused') {
      refused.push(NJ_DCA_FDS_URL);
      break;
    }
    if (firstPage.kind === 'deferred') break;
    if (firstPage.kind === 'fetch_error') {
      failed.push(`${NJ_DCA_FDS_URL}#agency=${encodeURIComponent(agencyQuery)}`);
      continue;
    }
    documents += 1;

    const parsedFirst = parseNjFdsSearchHtml(firstPage.text, filingYear);
    if (parsedFirst.hiddenFields['__VIEWSTATE']) {
      hidden = parsedFirst.hiddenFields;
    }
    collected.push(...parsedFirst.records);

    const expectedTotal = parsedFirst.showing?.total ?? parsedFirst.records.length;
    const totalPages = Math.min(parsedFirst.maxPage, maxPages);
    let queryCount = parsedFirst.records.length;
    let queryStopped = false;

    for (let page = 2; page <= totalPages; page += 1) {
      const pageBody = buildPostForm(hidden, {
        __EVENTTARGET: 'ctl00$ContentPlaceHolder1$gvFDSSearch',
        __EVENTARGUMENT: `Page$${String(page)}`,
        ctl00$ContentPlaceHolder1$txtAgency: agencyQuery,
        ctl00$ContentPlaceHolder1$ddYear: String(filingYear),
      });
      const nextRes = await streamText(ctx, NJ_DCA_FDS_URL, pageBody);
      if (nextRes.kind === 'refused') {
        refused.push(NJ_DCA_FDS_URL);
        queryStopped = true;
        break;
      }
      if (nextRes.kind === 'deferred') {
        queryStopped = true;
        break;
      }
      if (nextRes.kind === 'fetch_error') {
        failed.push(
          `${NJ_DCA_FDS_URL}#agency=${encodeURIComponent(agencyQuery)}&page=${String(page)}`,
        );
        break;
      }
      documents += 1;

      const parsedPage = parseNjFdsSearchHtml(nextRes.text, filingYear);
      if (parsedPage.hiddenFields['__VIEWSTATE']) {
        hidden = parsedPage.hiddenFields;
      }
      if (parsedPage.records.length === 0) break;
      collected.push(...parsedPage.records);
      queryCount += parsedPage.records.length;
    }

    if (expectedTotal > 0 && queryCount < expectedTotal && totalPages < parsedFirst.maxPage) {
      unreadLines.push(
        `NJ FDS query "${agencyQuery}": read ${String(queryCount)} of ${String(expectedTotal)} records`,
      );
    }
    if (queryStopped) break;
  }

  return { hidden, records: collected, unreadLines, refused, failed, documents };
}

async function readNjDcaFdsYear(
  ctx: RunContext,
  initialHidden: Record<string, string>,
  filingYear: number,
  queries: readonly string[],
  maxPages: number,
  options: {
    readonly allowAutoAlphabetFallback: boolean;
    readonly includeAlphabetFallback: boolean;
    readonly seatCaps?: ReadonlyMap<string, number>;
    readonly turnover?: NjFdsTurnoverOptions;
  },
): Promise<{
  readonly hidden: Record<string, string>;
  readonly rows: DirectoryRow[];
  readonly droppedContact: number;
  readonly unreadLines: string[];
  readonly refused: string[];
  readonly failed: string[];
  readonly documents: number;
}> {
  const firstPass = await collectNjDcaFdsQueries(ctx, initialHidden, filingYear, queries, maxPages);
  let hidden = firstPass.hidden;
  let documents = firstPass.documents;
  const collected = [...firstPass.records];
  const refused = [...firstPass.refused];
  const failed = [...firstPass.failed];
  const unreadLines = [...firstPass.unreadLines];

  const needsAutoFallback =
    options.allowAutoAlphabetFallback &&
    collected.length === 0 &&
    refused.length === 0 &&
    queries.every((q) => q.startsWith('%County of '));

  if ((options.includeAlphabetFallback || needsAutoFallback) && refused.length === 0) {
    const fallbackPass = await collectNjDcaFdsQueries(
      ctx,
      hidden,
      filingYear,
      NJ_ALPHABET_AGENCY_QUERIES,
      maxPages,
    );
    hidden = fallbackPass.hidden;
    documents += fallbackPass.documents;
    refused.push(...fallbackPass.refused);
    failed.push(...fallbackPass.failed);
    unreadLines.push(...fallbackPass.unreadLines);

    // When augmenting county queries, retain county-less rows (and any unseen rows) without duplicating.
    for (const rec of fallbackPass.records) {
      if (needsAutoFallback || parseNjFdsEntity(rec.agency).county === null) {
        collected.push(rec);
      }
    }
  }

  const built = buildNjFdsDirectoryRows(collected, {
    sourceUrl: NJ_DCA_FDS_URL,
    readOn: ctx.today,
    filingYear,
    ...(options.seatCaps !== undefined ? { seatCaps: options.seatCaps } : {}),
    ...(options.turnover !== undefined ? { turnover: options.turnover } : {}),
  });
  const cleaned = cleanRows(built.rows);
  return {
    hidden,
    rows: cleaned.rows,
    droppedContact: cleaned.droppedContact,
    unreadLines: [...unreadLines, ...built.unread],
    refused,
    failed,
    documents,
  };
}

/**
 * Streams paginated NJ Local Finance Board Financial Disclosure search results in memory.
 * Defaults to the 21 `%County of <X>` prefix queries (with optional or automatic A–Z fallback
 * for county-less rows), verifies pagination totals via the grid's "Showing Records" banner,
 * and never opens statement links.
 */
export async function readNjDcaFds(
  ctx: RunContext,
  options: NjDcaFdsOptions = {},
): Promise<DirectoryRead> {
  const directory = NJ_DCA_FDS.key;
  const currentYear = options.filingYear ?? Number(ctx.today.slice(0, 4));
  const queries = options.agencyQueries ?? NJ_COUNTY_AGENCY_QUERIES;
  const maxPages = options.maxPagesPerQuery ?? MAX_PAGES_PER_QUERY;
  const yearOpts = {
    allowAutoAlphabetFallback: options.agencyQueries === undefined,
    includeAlphabetFallback: options.includeAlphabetFallback === true,
    ...(options.seatCaps !== undefined ? { seatCaps: options.seatCaps } : {}),
    ...(options.turnover !== undefined ? { turnover: options.turnover } : {}),
  };

  const landing = await streamText(ctx, NJ_DCA_FDS_URL);
  if (landing.kind !== 'ok') return readFailure(directory, landing);

  const initialHidden = extractWebFormsHiddenFields(landing.text);
  if (!initialHidden['__VIEWSTATE']) {
    return { kind: 'format', directory, url: NJ_DCA_FDS_URL };
  }

  const primary = await readNjDcaFdsYear(
    ctx,
    initialHidden,
    currentYear,
    queries,
    maxPages,
    yearOpts,
  );
  let chosen = primary;
  let totalDocuments = 1 + primary.documents;
  let allRefused = primary.refused;
  let allFailed = primary.failed;

  // On calendar rollover, keep reading the prior filing year until the new year has at least 80% as many filers.
  if (options.filingYear === undefined && primary.refused.length === 0) {
    const prior = await readNjDcaFdsYear(
      ctx,
      primary.hidden,
      currentYear - 1,
      queries,
      maxPages,
      yearOpts,
    );
    totalDocuments += prior.documents;
    if (shouldKeepPriorFilingYear(primary.rows.length, prior.rows.length)) {
      chosen = prior;
      allRefused = prior.refused;
      allFailed = prior.failed;
    }
  }

  if (chosen.rows.length === 0) {
    return allRefused.length > 0
      ? { kind: 'refused', directory, url: NJ_DCA_FDS_URL, status: 403 }
      : { kind: 'format', directory, url: NJ_DCA_FDS_URL };
  }

  return {
    kind: 'ok',
    directory,
    rows: chosen.rows,
    counts: countsOf(chosen.rows, totalDocuments, chosen.droppedContact, chosen.unreadLines.length),
    refused: allRefused,
    failed: allFailed,
    unreadLines: chosen.unreadLines,
  };
}

// ---------------------------------------------------------------------------------------------
// Ocean County ArcGIS Election Geography Layer (second-proof helper, active once edit >= 2027-01-08)

const OceanArcgisMetadataSchema = z.object({
  editingInfo: z
    .object({
      lastEditDate: z.number().nullable().optional(),
      dataLastEditDate: z.number().nullable().optional(),
    })
    .optional(),
});

const OceanArcgisFeatureSchema = z.object({
  attributes: z.record(z.string(), z.unknown()).optional(),
});

const OceanArcgisQuerySchema = z.object({
  features: z.array(OceanArcgisFeatureSchema).optional(),
});

/** Extracts the UTC ISO edit date (`YYYY-MM-DD`) from Ocean County ArcGIS layer metadata. */
export function parseNjOceanArcgisEditDate(metadataJson: unknown): string | null {
  const parsed = OceanArcgisMetadataSchema.safeParse(metadataJson);
  if (!parsed.success) return null;
  const epochMs =
    parsed.data.editingInfo?.dataLastEditDate ?? parsed.data.editingInfo?.lastEditDate ?? null;
  if (epochMs === null || !Number.isFinite(epochMs) || epochMs <= 0) return null;
  const date = new Date(epochMs);
  if (!Number.isFinite(date.getTime())) return null;
  return date.toISOString().slice(0, 10);
}

/** Returns true ONLY once the Ocean County ArcGIS layer edit date is `>= 2027-01-08`. */
export function isNjOceanArcgisEditDateActive(editDate: string | null): boolean {
  return (
    editDate !== null &&
    IsoDateSchema.safeParse(editDate).success &&
    editDate >= NJ_OCEAN_ARCGIS_MIN_EDIT_DATE
  );
}

/**
 * Parses Ocean County ArcGIS elected-officials features into `DirectoryRow` entries for Ocean
 * County's 33 municipalities. Returns empty rows whenever `editDate < 2027-01-08`.
 * Excludes committee/council-chosen mayors and holds any oversized board.
 */
export function parseNjOceanArcgisFeatures(
  queryJson: unknown,
  opts: {
    readonly readOn: string;
    readonly editDate: string;
    readonly includeMayorsForConfirmation?: boolean;
  },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } {
  if (
    !IsoDateSchema.safeParse(opts.readOn).success ||
    !isNjOceanArcgisEditDateActive(opts.editDate)
  ) {
    return { rows: [], unread: [] };
  }

  const parsed = OceanArcgisQuerySchema.safeParse(queryJson);
  if (!parsed.success || parsed.data.features === undefined) {
    return { rows: [], unread: [] };
  }

  const grouped = new Map<
    string,
    {
      readonly unitName: string;
      readonly unitKind: DirectoryUnitKind;
      readonly officeTitle: string;
      readonly bodyName: string | null;
      readonly maxSeats: number;
      readonly members: Map<string, DirectoryRow>;
    }
  >();
  const unread: string[] = [];

  for (const feature of parsed.data.features) {
    const attrs = feature.attributes;
    if (attrs === undefined) continue;

    const rawOffice =
      typeof attrs['electedoffice'] === 'string' ? words(attrs['electedoffice']) : '';
    const rawDistrict = typeof attrs['district'] === 'string' ? words(attrs['district']) : '';
    if (rawOffice === '' || rawDistrict === '') continue;

    const entity = parseNjFdsEntity(`${rawDistrict} - County of Ocean`);
    if (entity.kind === 'county' || entity.name === '') continue;

    const isMayor =
      /\bMayor\b/iu.test(rawOffice) && !/\b(?:Deputy|Vice|Council|Committee)\b/iu.test(rawOffice);
    const isCommittee =
      /\b(?:Township\s+Committee|Committeeman|Committeewoman|Committeeperson|Committee)\b/iu.test(
        rawOffice,
      );
    const isCouncil =
      /\b(?:Council|Board\s+of\s+Commissioners|Commissioners?|Governing\s+Body)\b/iu.test(
        rawOffice,
      );

    if (isMayor && opts.includeMayorsForConfirmation !== true) continue;
    if (isMayor && isNjCommitteeChosenMayorMunicipality(entity.name, entity.kind)) continue;
    if (!isMayor && !isCommittee && !isCouncil) continue;

    const officeTitle = isMayor
      ? 'Mayor'
      : isCommittee || entity.kind === 'township'
        ? 'Township Committee Member'
        : 'Council Member';
    const bodyName = isMayor
      ? null
      : officeTitle === 'Township Committee Member'
        ? 'Township Committee'
        : 'Municipal Council';
    const maxSeats = isMayor ? 1 : officeTitle === 'Township Committee Member' ? 5 : 9;

    const repNames = [attrs['repname1'], attrs['repname2'], attrs['repname3']]
      .filter((v): v is string => typeof v === 'string')
      .map((v) => words(v))
      .filter((v) => v !== '' && !BLOCKED_NAME_RE.test(v));

    const groupKey = `${entity.kind}|${entity.name.toLowerCase()}|${isMayor ? 'mayor' : 'body'}`;
    let group = grouped.get(groupKey);
    if (group === undefined) {
      group = {
        unitName: entity.name,
        unitKind: entity.kind,
        officeTitle,
        bodyName,
        maxSeats,
        members: new Map(),
      };
      grouped.set(groupKey, group);
    }

    for (const rawName of repNames) {
      const normalized = normalizeFilerName(rawName);
      const holder = holderName(normalized);
      if (
        holder === null ||
        holder.first === null ||
        holder.last === null ||
        hasUnsafeComma(normalized, holder)
      ) {
        unread.push(`Ocean ArcGIS ${entity.name} ${officeTitle}: unparsed name`);
        continue;
      }
      const personId = nameKey(holder.first, holder.last) ?? holder.full.toLowerCase();
      if (group.members.has(personId)) continue;

      group.members.set(
        personId,
        directoryRow({
          directory: NJ_OCEAN_ARCGIS_OFFICIALS.key,
          unit: {
            state: 'NJ',
            name: entity.name,
            kind: entity.kind,
            county: 'Ocean',
          },
          officeTitle,
          bodyName,
          holder,
          selection: 'elected',
          sourceUrl: NJ_OCEAN_ARCGIS_LAYER_URL,
          quote: words(
            `${entity.name} (Ocean County) | ${rawOffice} | ${holder.full} | edit ${opts.editDate}`,
          ),
          readOn: opts.readOn,
          asOf: opts.editDate,
        }),
      );
    }
  }

  const out: DirectoryRow[] = [];
  for (const group of grouped.values()) {
    if (group.members.size > group.maxSeats) {
      unread.push(
        `Ocean ArcGIS ${group.unitName} ${group.officeTitle}: held oversized group (${String(group.members.size)} > ${String(group.maxSeats)})`,
      );
      continue;
    }
    for (const row of group.members.values()) {
      out.push(row);
    }
  }

  out.sort((a, b) =>
    byteOrder(
      `${a.unit.name}|${a.officeTitle ?? ''}|${a.holder?.full ?? ''}`,
      `${b.unit.name}|${b.officeTitle ?? ''}|${b.holder?.full ?? ''}`,
    ),
  );

  return { rows: cleanRows(out).rows, unread };
}

export type NjOceanArcgisReadResult =
  | {
      readonly kind: 'inactive';
      readonly editDate: string | null;
      readonly minEditDate: string;
      readonly rows: readonly [];
      readonly documents: number;
    }
  | {
      readonly kind: 'active';
      readonly editDate: string;
      readonly rows: readonly DirectoryRow[];
      readonly unreadLines: readonly string[];
      readonly documents: number;
    }
  | {
      readonly kind: 'error';
      readonly failure: 'refused' | 'deferred' | 'fetch_error' | 'format';
    };

/**
 * Second-proof reader for the Ocean County ArcGIS elected-officials map layer.
 * Checks `editingInfo.lastEditDate` first and activates ONLY when edit date is `>= 2027-01-08`.
 * Never queries or emits pre-2027-01-08 features.
 */
export async function readNjOceanArcgisLayer(
  ctx: RunContext,
  opts: { readonly includeMayorsForConfirmation?: boolean } = {},
): Promise<NjOceanArcgisReadResult> {
  const metaRes = await streamText(ctx, NJ_OCEAN_ARCGIS_METADATA_URL);
  if (metaRes.kind !== 'ok') {
    return { kind: 'error', failure: metaRes.kind };
  }

  let metaJson: unknown;
  try {
    metaJson = JSON.parse(metaRes.text);
  } catch {
    return { kind: 'error', failure: 'format' };
  }

  const editDate = parseNjOceanArcgisEditDate(metaJson);
  if (!isNjOceanArcgisEditDateActive(editDate) || editDate === null) {
    return {
      kind: 'inactive',
      editDate,
      minEditDate: NJ_OCEAN_ARCGIS_MIN_EDIT_DATE,
      rows: [],
      documents: 1,
    };
  }

  const queryRes = await streamText(ctx, NJ_OCEAN_ARCGIS_QUERY_URL);
  if (queryRes.kind !== 'ok') {
    return { kind: 'error', failure: queryRes.kind };
  }

  let queryJson: unknown;
  try {
    queryJson = JSON.parse(queryRes.text);
  } catch {
    return { kind: 'error', failure: 'format' };
  }

  const parsed = parseNjOceanArcgisFeatures(queryJson, {
    readOn: ctx.today,
    editDate,
    ...(opts.includeMayorsForConfirmation !== undefined
      ? { includeMayorsForConfirmation: opts.includeMayorsForConfirmation }
      : {}),
  });

  return {
    kind: 'active',
    editDate,
    rows: parsed.rows,
    unreadLines: parsed.unread,
    documents: 2,
  };
}

/**
 * Compares NJ FDS rows for Ocean County against post-2027-01-08 Ocean County ArcGIS rows as a
 * second proof without combining duplicate sources onto the same board.
 */
export function confirmNjFdsWithOceanArcgis(
  fdsRows: readonly DirectoryRow[],
  oceanRows: readonly DirectoryRow[],
): {
  readonly confirmed: readonly DirectoryRow[];
  readonly fdsOnly: readonly DirectoryRow[];
  readonly oceanOnly: readonly DirectoryRow[];
} {
  const rowKey = (row: DirectoryRow): string | null => {
    if (row.holder === null || row.holder.first === null || row.holder.last === null) return null;
    const person = nameKey(row.holder.first, row.holder.last) ?? row.holder.full.toLowerCase();
    const roleGroup = row.officeTitle === 'Mayor' ? 'mayor' : 'body';
    return `${row.unit.name.toLowerCase()}|${roleGroup}|${person}`;
  };

  const oceanByKey = new Map<string, DirectoryRow>();
  for (const row of oceanRows) {
    const key = rowKey(row);
    if (key !== null) oceanByKey.set(key, row);
  }

  const confirmed: DirectoryRow[] = [];
  const fdsOnly: DirectoryRow[] = [];
  const matchedOceanKeys = new Set<string>();

  for (const row of fdsRows) {
    if (row.unit.county !== 'Ocean') continue;
    const key = rowKey(row);
    if (key !== null && oceanByKey.has(key)) {
      confirmed.push(row);
      matchedOceanKeys.add(key);
    } else {
      fdsOnly.push(row);
    }
  }

  const oceanOnly: DirectoryRow[] = [];
  for (const [key, row] of oceanByKey.entries()) {
    if (!matchedOceanKeys.has(key)) oceanOnly.push(row);
  }

  return { confirmed, fdsOnly, oceanOnly };
}
