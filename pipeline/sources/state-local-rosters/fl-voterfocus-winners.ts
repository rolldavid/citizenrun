// Florida Voter Focus county candidate-groups winners reader (`fl-voterfocus-winners`):
// reads the 219 public county candidate-group HTML pages across 63 of 67 Florida counties
// (`https://www.voterfocus.com/CampaignFinance/candidate_pr.php?c=<county>&el=<group>`),
// extracting special-district and municipal winners marked strictly `Elected` or `Unopposed`.
//
// Invariants enforced:
// - Never requests the 4 refusing counties (Holmes, Jackson, Liberty, Washington).
// - Never requests export/CSV download endpoints (which contain home addresses).
// - Strips all personal contact data (addresses, phones, emails) immediately in memory.
// - Keeps strictly `Elected` and `Unopposed` statuses (never `Qualified`, `Active`, `Withdrawn`,
//   or `Defeated`, protecting against counties such as Polk leaving uncertified rows at Qualified).
// - Excludes synthetic/test rows such as Hendry `"Test Office"`.
// - Scopes every board strictly by county so same-named districts (such as Mirada CDD in Lee vs
//   Pasco) never collide.
// - Resolves multi-cycle seats by newest vote date.
// - Respects statutory term start dates (2026 Soil & Water Conservation and Mosquito Control
//   winners take office 2027-01-05): emits all verified winners with vote date, and emits sitting
//   holder DirectoryRows once the term has started (yielded to any newer board own-page in s09).
import { load } from 'cheerio';
import { looksPersonal, nameKey } from '@citizenrun/shared';
import type { RunContext } from '../../lib/runner.ts';
import { findFlVoterFocusCounty } from './fl-voter-focus.ts';
import { FL_VOTERFOCUS_GROUPS, type FlVoterFocusGroupSpec } from './fl-voterfocus-groups-data.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  fetchBody,
  holderName,
  readFailure,
  rowCarriesContact,
  withoutContact,
  words,
  type DirectoryRead,
  type DirectoryRow,
  type DirectorySource,
  type DirectoryUnitKind,
  type HolderName,
} from './types.ts';
import type { UnopposedWinnerRecord } from './unopposed-winners.ts';

export { FL_VOTERFOCUS_GROUPS, type FlVoterFocusGroupSpec };

export const SOURCE_IDS = ['fl-voterfocus-winners'] as const;
export const FL_VOTERFOCUS_WINNERS_KEY = SOURCE_IDS[0];
export const FL_VOTERFOCUS_CANDIDATE_BASE_URL =
  'https://www.voterfocus.com/CampaignFinance/candidate_pr.php';

/** Florida counties whose Voter Focus endpoints refuse automated requests; never requested. */
export const FL_VOTERFOCUS_REFUSED_COUNTIES: ReadonlySet<string> = new Set([
  'holmes',
  'jackson',
  'liberty',
  'washington',
]);

export const FL_VOTERFOCUS_WINNERS: DirectorySource = {
  key: FL_VOTERFOCUS_WINNERS_KEY,
  state: 'FL',
  name: 'Florida Voter Focus County Candidate Group Winners',
  publisher: 'VR Systems, for Florida county supervisors of elections',
  url: FL_VOTERFOCUS_CANDIDATE_BASE_URL,
  hosts: ['www.voterfocus.com'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: 'https://www.voterfocus.com/',
    sentence: null,
    readOn: '2026-12-29',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'party', 'termStart', 'selection', 'asOf'],
  notes:
    'Reads the 219 public Voter Focus candidate-group HTML pages across 63 Florida counties (excluding Holmes, Jackson, Liberty, and Washington). Extracts only Elected and Unopposed special-district and municipal rows with vote dates, strips all personal contact fields in memory, never uses export files, scopes boards by county, and yields to newer board own-pages.',
};

const MAX_HTML_BYTES = 5_000_000;

export type FlVoterFocusWinnerStatus = 'Elected' | 'Unopposed';

export type FlVoterFocusWinner = {
  readonly countySlug: string;
  readonly county: string;
  readonly groupNumber: number;
  readonly voteDate: string;
  readonly termStart: string | null;
  readonly unitName: string;
  readonly unitKind: DirectoryUnitKind;
  readonly officeTitle: string;
  readonly bodyName: string | null;
  readonly seat: string | null;
  readonly holder: HolderName;
  readonly party: string | null;
  readonly status: FlVoterFocusWinnerStatus;
  readonly sourceUrl: string;
  readonly quote: string;
};

export type FlVoterFocusGroupParseResult = {
  readonly countySlug: string;
  readonly county: string;
  readonly groupNumber: number;
  readonly voteDate: string;
  readonly winners: readonly FlVoterFocusWinner[];
  readonly skippedNonWinnerStatus: number;
  readonly skippedTestOffice: number;
  readonly skippedNonLocal: number;
  readonly droppedContact: number;
};

/** Validates that a Voter Focus URL points strictly to the HTML print page and never an export file. */
export function assertSafeVoterFocusCandidateUrl(url: string): void {
  const parsed = new URL(url);
  if (parsed.hostname.toLowerCase() !== 'www.voterfocus.com') {
    throw new Error(`Unexpected Voter Focus host: ${parsed.hostname}`);
  }
  if (/(?:export|download|csv|xls|xlsx)/iu.test(parsed.pathname + parsed.search)) {
    throw new Error(`Refusing Voter Focus export URL that may expose home addresses: ${url}`);
  }
  const county = (parsed.searchParams.get('c') ?? '').trim().toLowerCase();
  if (FL_VOTERFOCUS_REFUSED_COUNTIES.has(county)) {
    throw new Error(`Refusing Voter Focus request for excluded county: ${county}`);
  }
}

/** Builds the canonical Voter Focus HTML candidate-group URL for a county and group number. */
export function flVoterFocusGroupUrl(countySlug: string, groupNumber: number): string {
  const slug = countySlug.trim().toLowerCase();
  if (FL_VOTERFOCUS_REFUSED_COUNTIES.has(slug)) {
    throw new Error(`County ${slug} refuses automated requests and must not be requested`);
  }
  const url = `${FL_VOTERFOCUS_CANDIDATE_BASE_URL}?c=${encodeURIComponent(slug)}&el=${String(groupNumber)}`;
  assertSafeVoterFocusCandidateUrl(url);
  return url;
}

const TEST_OFFICE_RE =
  /(?:^|\b)(?:test\s+(?:office|race|contest|district|seat|board|council|mayor)|sample\s+(?:office|race)|dummy\s+office)(?:\b|$)|^test$/iu;

const STATE_FEDERAL_OR_PARTY_RE =
  /\b(?:president|vice\s+president|united\s+states\s+(?:senat(?:or|e)|representative)|u\.?\s*s\.?\s+(?:senat(?:or|e)|representative|congress)|representative\s+in\s+congress|governor|lieutenant\s+governor|attorney\s+general|chief\s+financial\s+officer|commissioner\s+of\s+agriculture|state\s+senat(?:or|e)|state\s+(?:representative|house)|circuit\s+judge|county\s+court\s+judge|county\s+judge|district\s+court\s+of\s+appeal|supreme\s+court|state\s+attorney|public\s+defender|committeem(?:an|en|ember)|committeewoman|executive\s+committee|precinct\s+committee|party\s+committee|constitutional\s+amendment|referendum|charter\s+amendment|ballot\s+question|school\s+board|superintendent\s+of\s+schools|board\s+of\s+county\s+commissioners?|county\s+commission(?:er)?|sheriff|property\s+appraiser|tax\s+collector|supervisor\s+of\s+elections|clerk\s+of\s+(?:the\s+)?(?:circuit\s+)?court)\b/iu;

const SOIL_OR_MOSQUITO_RE =
  /\b(?:soil\s*(?:&|and)\s*water|\bswcd\b|\bs\s*&\s*wcd\b|conservation\s+district|mosquito\s+control|\bmcd\b)\b/iu;

const SPECIAL_DISTRICT_RE =
  /\b(?:community\s+development\s+district|\bcdd\b|soil\s*(?:&|and)\s*water|\bswcd\b|\bs\s*&\s*wcd\b|conservation\s+district|mosquito\s+control|\bmcd\b|fire\s+(?:control|protection|rescue|district)|\bfcd\b|water\s+(?:control|management|district|(?:\s*(?:&|and)\s*)?sewer)|\bwcd\b|\bwmd\b|drainage\s+district|improvement\s+district|stewardship\s+district|recreation\s+district|park\s+(?:and|&)\s+rec(?:reation)?\s+dist(?:rict)?|hospital\s+(?:district|board|authority)|port\s+(?:district|authority)|inlet\s+district|airport\s+authority|navigation\s+district|sanitary\s+district|utility\s+(?:district|authority)|lighting\s+district|taxing\s+district|development\s+district|special\s+district|trailer\s+estates|bayshore\s+gardens|holiday\s+park|tri[- ]par\s+estates)\b/iu;

const MUNICIPAL_PREFIX_RE =
  /^(City|Town|Village)\s+of\s+([A-Za-z][A-Za-z.' -]{1,50}?)(?:\s*[-–—,:]|\s+(?:Mayor|Council(?:member|man|woman|person)?s?|Commission(?:ers?)?|Vice|Alder|Seat|District|Ward|Group|At[- ]Large|Clerk|Marshal|Treasurer|Tax)|$)/iu;

const MUNICIPAL_NAMED_RE =
  /^([A-Za-z][A-Za-z.' -]{1,50}?)\s+(?:(City|Town|Village)\s+)?(Mayor(?:\s*\/\s*Council\s*Member)?|Vice\s+Mayor|Council(?:member|man|woman|person)?s?|Commission(?:ers?)?|City\s+Marshal|City\s+Clerk)\b/iu;

const SEAT_RE =
  /\b((?:Seat|Group|Zone|District|Ward|Division|Area|Place|Post|Subdistrict)\s*(?:No\.?\s*|#\s*)?(?:\d{1,3}[A-Za-z]?|[A-Z](?![a-z]))|At[- ]Large(?:\s+[A-Z0-9])?)\b/iu;

const COMPACT_DASH_SEAT_RE =
  /(?:\b(?:COUNCIL|SEAT|GROUP|WARD|ZONE|DIST(?:RICT)?))\s*-\s*(\d{1,2}[A-Za-z]?)\b/iu;

const INLINE_PII_RE =
  /(?:[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}|(?:\+?1[\s.-]?)?\(?\d{3}\)?[\s.-]\d{3}[\s.-]\d{4}|\bP\.?\s*O\.?\s*Box\s+\d+|\b\d{1,6}\s+[A-Za-z0-9.'-]+(?:\s+[A-Za-z0-9.'-]+){0,4}\s+(?:St(?:reet)?|Ave(?:nue)?|Rd|Road|Blvd|Boulevard|Dr(?:ive)?|Ln|Lane|Ct|Court|Pl(?:ace)?|Way|Cir(?:cle)?|Pkwy|Parkway|Hwy|Highway|Trl|Trail)\b|\bFL\s+\d{5}(?:-\d{4})?\b)/giu;

const STATUS_ELECTED_RE = /^elected(?:\s+(?:unopposed|without\s+opposition))?$/iu;
const STATUS_UNOPPOSED_RE = /^(?:unopposed|elected\s+unopposed|no\s+opposition|uncontested)$/iu;

const VACANT_OR_NON_PERSON_RE =
  /^(?:vacant|vacancy|none|no\s+candidate|no\s+candidates?|tbd|tba|write[- ]?in|pending)$/iu;

function normalizeFlUnitName(raw: string): string {
  const cleaned = words(raw)
    .replace(/\s*[-–—,]\s*General\s+Election\s+Only$/iu, '')
    .replace(/\bCDD\b/gu, 'Community Development District')
    .replace(/\bSWCD\b/gu, 'Soil and Water Conservation District')
    .replace(/\bS\s*&\s*WCD\b/gu, 'Soil and Water Conservation District')
    .replace(/\bMCD\b/gu, 'Mosquito Control District')
    .replace(/\bFCD\b/gu, 'Fire Control District')
    .replace(/\bWCD\b/gu, 'Water Control District')
    .replace(/\bRec\s+Dist\.?\b/giu, 'Recreation District')
    .replace(/\bDist\.?$/iu, 'District')
    .replace(/[,;–—-]+$/u, '')
    .trim();
  if (cleaned === cleaned.toUpperCase() && /[A-Z]{3}/u.test(cleaned)) {
    const lowerWords = new Set(['of', 'and', 'the', 'at', 'in']);
    return cleaned
      .split(' ')
      .map((tok, i) => {
        const low = tok.toLowerCase();
        if (i > 0 && lowerWords.has(low)) return low;
        return low.charAt(0).toUpperCase() + low.slice(1);
      })
      .join(' ');
  }
  return cleaned;
}

/**
 * Computes the statutory term commencement date for a Florida Voter Focus special-district winner.
 * Soil & Water Conservation District and Mosquito Control District winners elected on 2026-11-03
 * take office on 2027-01-05 (first Tuesday after first Monday in January); CDD and other
 * November 2026 special-district winners take office on 2026-11-17 (two weeks after election).
 * Municipal winners return null because city charters vary widely and Voter Focus prints no
 * municipal term start date.
 */
export function flVoterFocusTermStart(
  voteDate: string,
  unitKind: DirectoryUnitKind,
  unitOrOfficeName: string,
): string | null {
  if (unitKind !== 'special_district') return null;
  const isSoilOrMosquito = SOIL_OR_MOSQUITO_RE.test(unitOrOfficeName);
  if (voteDate === '2026-11-03') {
    return isSoilOrMosquito ? '2027-01-05' : '2026-11-17';
  }
  if (voteDate === '2024-11-05') {
    return isSoilOrMosquito ? '2025-01-07' : '2024-11-19';
  }
  return voteDate;
}

/** Classifies a Voter Focus office heading into special-district or municipal unit + office + seat. */
export function classifyFlVoterFocusOffice(
  rawOffice: string,
  countyDisplayName: string,
): {
  readonly unitName: string;
  readonly unitKind: DirectoryUnitKind;
  readonly officeTitle: string;
  readonly bodyName: string | null;
  readonly seat: string | null;
} | null {
  const cleaned = words(rawOffice.replace(INLINE_PII_RE, ' '));
  if (cleaned === '' || TEST_OFFICE_RE.test(cleaned) || STATE_FEDERAL_OR_PARTY_RE.test(cleaned)) {
    return null;
  }

  let seat: string | null = null;
  const seatMatch = SEAT_RE.exec(cleaned);
  if (seatMatch?.[1] !== undefined) {
    seat = words(seatMatch[1])
      .replace(/^seat\s*#?\s*/iu, 'Seat ')
      .replace(/^group\s*#?\s*/iu, 'Group ')
      .replace(/^zone\s*#?\s*/iu, 'Zone ')
      .replace(/^district\s*#?\s*/iu, 'District ')
      .replace(/^ward\s*#?\s*/iu, 'Ward ');
  } else {
    const compact = COMPACT_DASH_SEAT_RE.exec(cleaned);
    if (compact?.[1] !== undefined) {
      seat = `Seat ${compact[1].toUpperCase()}`;
    }
  }

  // 1. Special districts (CDD, Soil & Water, Mosquito, Fire, Water Control, Drainage, Recreation, etc.)
  if (SPECIAL_DISTRICT_RE.test(cleaned)) {
    let baseUnit = cleaned
      .replace(/\s*[-–—,]\s*General\s+Election\s+Only$/iu, '')
      .replace(SEAT_RE, '')
      .replace(COMPACT_DASH_SEAT_RE, '')
      .replace(
        /\b(?:Board\s+of\s+)?(?:Supervisors?|Commissioners?|Trustees?|Directors?|Members?)\b.*$/iu,
        '',
      )
      .replace(/[,;–—-]+$/u, '')
      .trim();
    baseUnit = normalizeFlUnitName(baseUnit);
    // Prefix bare county soil/mosquito titles (`Soil and Water Conservation District`) with county name.
    if (
      /^(?:Soil\s+and\s+Water\s+Conservation\s+District|Mosquito\s+Control\s+District)$/iu.test(
        baseUnit,
      )
    ) {
      baseUnit = `${countyDisplayName} ${baseUnit}`;
    }
    if (baseUnit === '' || looksPersonal(baseUnit)) return null;
    return {
      unitName: baseUnit,
      unitKind: 'special_district',
      officeTitle: 'Board of Supervisors',
      bodyName: 'Board of Supervisors',
      seat,
    };
  }

  // 2. Municipalities (`City of ...`, `Town of ...`, `Village of ...`, `CAPE CORAL COUNCIL-2`, etc.)
  const prefixMuni = MUNICIPAL_PREFIX_RE.exec(cleaned);
  if (prefixMuni?.[1] !== undefined && prefixMuni[2] !== undefined) {
    const kindWord = prefixMuni[1].toLowerCase();
    const unitKind: DirectoryUnitKind =
      kindWord === 'town' ? 'town' : kindWord === 'village' ? 'village' : 'city';
    const unitName = normalizeFlUnitName(prefixMuni[2]);
    if (unitName === '' || looksPersonal(unitName)) return null;
    const isMayor =
      /\bmayor\b/iu.test(cleaned) &&
      !/\bvice\s+mayor\b/iu.test(cleaned) &&
      !/\bcouncil\b/iu.test(cleaned);
    const officeTitle = isMayor
      ? 'Mayor'
      : /\bcommission/iu.test(cleaned)
        ? `${prefixMuni[1]} Commission`
        : `${prefixMuni[1]} Council`;
    return {
      unitName,
      unitKind,
      officeTitle,
      bodyName: isMayor ? null : officeTitle,
      seat,
    };
  }

  // Trailing `Mayor, Town of Century` form
  const trailingMuni =
    /^(Mayor|Council(?:member)?|Commissioner)\s*,\s*(City|Town|Village)\s+of\s+([A-Za-z][A-Za-z.' -]{1,50})$/iu.exec(
      cleaned,
    );
  if (trailingMuni?.[1] && trailingMuni[2] && trailingMuni[3]) {
    const kindWord = trailingMuni[2].toLowerCase();
    const unitKind: DirectoryUnitKind =
      kindWord === 'town' ? 'town' : kindWord === 'village' ? 'village' : 'city';
    const unitName = normalizeFlUnitName(trailingMuni[3]);
    const isMayor = /^mayor$/iu.test(trailingMuni[1]);
    const officeTitle = isMayor ? 'Mayor' : `${trailingMuni[2]} Council`;
    return {
      unitName,
      unitKind,
      officeTitle,
      bodyName: isMayor ? null : officeTitle,
      seat,
    };
  }

  const namedMuni = MUNICIPAL_NAMED_RE.exec(cleaned);
  if (namedMuni?.[1] !== undefined && namedMuni[3] !== undefined) {
    const rawPlace = namedMuni[1].trim();
    const explicitKind = namedMuni[2]?.toLowerCase() ?? null;
    const roleText = namedMuni[3].trim();
    // Preserve proper names like `Panama City` and `Panama City Beach` cleanly.
    const unitName = normalizeFlUnitName(
      explicitKind === 'city' &&
        /^(?:panama|plant|lake|dade|crescent|florida|haines|polk)$/iu.test(rawPlace)
        ? `${rawPlace} City`
        : rawPlace,
    );
    if (
      unitName === '' ||
      /^(?:city|town|village|county|district|state|municipal)$/iu.test(unitName) ||
      looksPersonal(unitName)
    ) {
      return null;
    }
    const unitKind: DirectoryUnitKind =
      explicitKind === 'town' ? 'town' : explicitKind === 'village' ? 'village' : 'city';
    const isMayor = /^mayor$/iu.test(roleText);
    const officeTitle = isMayor
      ? 'Mayor'
      : /\bcommission/iu.test(roleText)
        ? 'City Commission'
        : /\bmarshal\b/iu.test(roleText)
          ? 'City Marshal'
          : /\bclerk\b/iu.test(roleText)
            ? 'City Clerk'
            : 'City Council';
    return {
      unitName,
      unitKind,
      officeTitle,
      bodyName: isMayor || /\b(?:marshal|clerk)\b/iu.test(roleText) ? null : officeTitle,
      seat,
    };
  }

  return null;
}

function parseCandidateStatus(raw: string): FlVoterFocusWinnerStatus | null {
  const cleaned = words(raw);
  if (STATUS_UNOPPOSED_RE.test(cleaned)) return 'Unopposed';
  if (STATUS_ELECTED_RE.test(cleaned)) return 'Elected';
  return null;
}

function parseCandidateName(raw: string): HolderName | null {
  let cleaned = words(raw.replace(INLINE_PII_RE, ' '))
    .replace(/\([^)]*\)/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
  if (cleaned === '' || VACANT_OR_NON_PERSON_RE.test(cleaned) || looksPersonal(cleaned)) {
    return null;
  }
  const commaParts = cleaned.split(',').map(words);
  if (
    commaParts.length === 2 &&
    commaParts[0] &&
    commaParts[1] &&
    !/^(?:Jr\.?|Sr\.?|II|III|IV|V)$/iu.test(commaParts[1])
  ) {
    cleaned = `${commaParts[1]} ${commaParts[0]}`;
  }
  if (cleaned === cleaned.toUpperCase() && /[A-Z]{2}/u.test(cleaned)) {
    cleaned = cleaned
      .split(' ')
      .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
      .join(' ');
  }
  const parsed = holderName(cleaned);
  if (parsed === null || parsed.first === null || parsed.last === null) return null;
  return parsed;
}

function normalizePartyCode(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const cleaned = words(raw).toUpperCase();
  if (cleaned === '' || looksPersonal(cleaned)) return null;
  if (cleaned === 'DEM' || cleaned === 'DEMOCRATIC' || cleaned === 'D') return 'DEM';
  if (cleaned === 'REP' || cleaned === 'REPUBLICAN' || cleaned === 'R') return 'REP';
  if (cleaned === 'NOP' || cleaned === 'NON' || cleaned === 'NP' || cleaned === 'NONPARTISAN') {
    return 'Nonpartisan';
  }
  if (cleaned === 'NPA') return 'NPA';
  return null;
}

/**
 * Parses a Florida Voter Focus `candidate_pr.php` HTML page for one county election group.
 * Keeps strictly `Elected` and `Unopposed` winners, strips all personal contact fields, drops
 * synthetic `"Test Office"` rows, and scopes every board by county.
 */
export function parseFlVoterFocusCandidatePage(
  html: string,
  spec: Pick<FlVoterFocusGroupSpec, 'county' | 'groupNumber' | 'voteDate'> & {
    readonly sourceUrl?: string;
  },
): FlVoterFocusGroupParseResult {
  const countySlug = spec.county.trim().toLowerCase();
  const countyDisplay = findFlVoterFocusCounty(countySlug)?.county ?? words(spec.county);
  const sourceUrl = spec.sourceUrl ?? flVoterFocusGroupUrl(countySlug, spec.groupNumber);

  const $ = load(html);
  const winners: FlVoterFocusWinner[] = [];
  const seen = new Set<string>();
  let skippedNonWinnerStatus = 0;
  let skippedTestOffice = 0;
  let skippedNonLocal = 0;
  let droppedContact = 0;

  const tryEmit = (
    officeRaw: string,
    nameRaw: string,
    statusRaw: string,
    partyRaw: string | null,
  ): void => {
    const cleanOfficeRaw = words(officeRaw);
    if (cleanOfficeRaw === '') return;
    if (TEST_OFFICE_RE.test(cleanOfficeRaw)) {
      skippedTestOffice += 1;
      return;
    }
    const status = parseCandidateStatus(statusRaw);
    if (status === null) {
      if (words(statusRaw) !== '') skippedNonWinnerStatus += 1;
      return;
    }
    const classified = classifyFlVoterFocusOffice(cleanOfficeRaw, countyDisplay);
    if (classified === null) {
      skippedNonLocal += 1;
      return;
    }
    const holder = parseCandidateName(nameRaw);
    if (holder === null) {
      if (looksPersonal(nameRaw)) droppedContact += 1;
      return;
    }
    const party = normalizePartyCode(partyRaw);
    const termStart = flVoterFocusTermStart(
      spec.voteDate,
      classified.unitKind,
      `${classified.unitName} ${classified.officeTitle}`,
    );
    const isPlaceholderDate = /-(?:12-31|01-01)$/u.test(spec.voteDate);
    const quoteParts = [
      `${countyDisplay} County`,
      classified.unitName,
      classified.seat ? `${classified.officeTitle} (${classified.seat})` : classified.officeTitle,
      holder.full,
      status,
      ...(isPlaceholderDate ? [] : [spec.voteDate]),
    ];
    const quote = quoteParts.join(' | ');
    if (looksPersonal(quote)) {
      droppedContact += 1;
      return;
    }
    const dedupKey = [
      countySlug,
      classified.unitName.toLowerCase(),
      classified.officeTitle.toLowerCase(),
      (classified.seat ?? '').toLowerCase(),
      nameKey(holder.first, holder.last),
    ].join('|');
    if (seen.has(dedupKey)) return;
    seen.add(dedupKey);

    winners.push({
      countySlug,
      county: countyDisplay,
      groupNumber: spec.groupNumber,
      voteDate: spec.voteDate,
      termStart,
      unitName: classified.unitName,
      unitKind: classified.unitKind,
      officeTitle: classified.officeTitle,
      bodyName: classified.bodyName,
      seat: classified.seat,
      holder,
      party,
      status,
      sourceUrl,
      quote,
    });
  };

  // Layout A: Voter Focus HTML table layout (`<tr class="office">` / colspan heading + candidate rows)
  let currentOffice = '';
  let officeCol = -1;
  let nameCol = -1;
  let partyCol = -1;
  let statusCol = -1;

  $('table tr').each((_idx, tr) => {
    const ths = $(tr)
      .find('th')
      .toArray()
      .map((th) => words($(th).text()).toLowerCase());
    if (ths.length >= 2) {
      officeCol = ths.findIndex((h) => /\boffice|contest|race\b/u.test(h));
      nameCol = ths.findIndex((h) => /\bcandidate|name\b/u.test(h));
      partyCol = ths.findIndex((h) => /\bparty\b/u.test(h));
      statusCol = ths.findIndex((h) => /\bstatus|result\b/u.test(h));
      return;
    }

    const tds = $(tr).find('td').toArray();
    if (tds.length === 0) return;

    // Single-cell or colspan office heading row
    const firstTd = tds[0];
    const colspan = Number(firstTd ? ($(firstTd).attr('colspan') ?? '1') : '1');
    if (tds.length === 1 || colspan >= 3) {
      const headingText = words($(tr).text());
      if (headingText !== '' && !/^(?:candidate|office|status|party|address)/iu.test(headingText)) {
        currentOffice = headingText;
      }
      return;
    }

    const cellTexts = tds.map((td) => words($(td).text()));
    if (nameCol >= 0 && statusCol >= 0) {
      const officeVal = officeCol >= 0 ? (cellTexts[officeCol] ?? currentOffice) : currentOffice;
      const nameVal = cellTexts[nameCol] ?? '';
      const statusVal = cellTexts[statusCol] ?? '';
      const partyVal = partyCol >= 0 ? (cellTexts[partyCol] ?? null) : null;
      tryEmit(officeVal, nameVal, statusVal, partyVal);
      return;
    }

    // Fallback positional table without explicit <th>: find status cell (`Elected` / `Unopposed` / `Qualified` / etc.)
    const statusIdx = cellTexts.findIndex((c) =>
      /^(?:elected(?:\s+unopposed)?|unopposed|qualified|active|withdrawn|defeated|disqualified|inactive|pending|write[- ]?in)$/iu.test(
        c,
      ),
    );
    if (statusIdx >= 1) {
      const statusVal = cellTexts[statusIdx] ?? '';
      const partyVal =
        cellTexts.find((c, i) => i !== statusIdx && /^(?:DEM|REP|NOP|NON|NPA|NP|D|R)$/iu.test(c)) ??
        null;
      const officeVal = currentOffice !== '' ? currentOffice : (cellTexts[0] ?? '');
      const nameVal =
        currentOffice !== ''
          ? (cellTexts[0] ?? '')
          : statusIdx >= 2
            ? (cellTexts[1] ?? '')
            : (cellTexts[0] ?? '');
      tryEmit(officeVal, nameVal, statusVal, partyVal);
    }
  });

  // Layout B: Voter Focus `candidate_pr.php` div/block layout (`.office` / `h3` headings + `.candidate` blocks)
  if (winners.length === 0 && skippedNonWinnerStatus === 0 && skippedTestOffice === 0) {
    let blockOffice = '';
    $('h2, h3, h4, .office, .office-title, .candidate, .candidate-row, li, p').each((_i, el) => {
      const $el = $(el);
      const cls = ($el.attr('class') ?? '').toLowerCase();
      const tag = el.tagName.toLowerCase();
      if (tag === 'h2' || tag === 'h3' || tag === 'h4' || cls.includes('office')) {
        const text = words($el.text());
        if (text !== '') blockOffice = text;
        return;
      }
      if (blockOffice === '') return;
      const nameSpan = words($el.find('.name, .candidate-name').first().text());
      const statusSpan = words($el.find('.status, .candidate-status').first().text());
      const partySpan = words($el.find('.party').first().text());
      if (nameSpan !== '' && statusSpan !== '') {
        tryEmit(blockOffice, nameSpan, statusSpan, partySpan || null);
        return;
      }
      const line = words($el.text());
      const pipeParts = line.split(/\s*[|–—]\s*/u);
      if (pipeParts.length >= 2) {
        const maybeStatus = pipeParts.find((p) =>
          /^(?:elected(?:\s+unopposed)?|unopposed|qualified|active|withdrawn|defeated|disqualified)$/iu.test(
            p,
          ),
        );
        if (maybeStatus !== undefined) {
          const maybeParty =
            pipeParts.find((p) => /^(?:DEM|REP|NOP|NON|NPA|NP|D|R)$/iu.test(p)) ?? null;
          tryEmit(blockOffice, pipeParts[0] ?? '', maybeStatus, maybeParty);
        }
      }
    });
  }

  return {
    countySlug,
    county: countyDisplay,
    groupNumber: spec.groupNumber,
    voteDate: spec.voteDate,
    winners,
    skippedNonWinnerStatus,
    skippedTestOffice,
    skippedNonLocal,
    droppedContact,
  };
}

/**
 * Deduplicates Voter Focus winners across multiple election groups so that the **newest vote date
 * wins** for each county-scoped seat (`countySlug | unitName | officeTitle | seat`).
 * Same-named districts in different counties (such as Mirada CDD in Lee vs Pasco) carry distinct
 * county keys and never overwrite each other.
 */
export function mergeFlVoterFocusWinners(
  winners: readonly FlVoterFocusWinner[],
): readonly FlVoterFocusWinner[] {
  // Find the newest vote date per county-scoped seat key.
  const newestDateBySeat = new Map<string, string>();
  const seatKeyOf = (w: FlVoterFocusWinner): string =>
    [
      w.countySlug,
      w.unitName.toLowerCase(),
      w.officeTitle.toLowerCase(),
      (w.seat ?? '').toLowerCase(),
    ].join('|');

  for (const w of winners) {
    const key = seatKeyOf(w);
    const prev = newestDateBySeat.get(key);
    if (prev === undefined || w.voteDate > prev) {
      newestDateBySeat.set(key, w.voteDate);
    }
  }

  const out: FlVoterFocusWinner[] = [];
  const seen = new Set<string>();
  for (const w of winners) {
    const key = seatKeyOf(w);
    if (newestDateBySeat.get(key) !== w.voteDate) continue;
    const personKey = `${key}|${nameKey(w.holder.first, w.holder.last) ?? w.holder.full}`;
    if (seen.has(personKey)) continue;
    seen.add(personKey);
    out.push(w);
  }

  return out.sort(
    (a, b) =>
      a.countySlug.localeCompare(b.countySlug) ||
      a.unitName.localeCompare(b.unitName) ||
      (a.seat ?? '').localeCompare(b.seat ?? '') ||
      b.voteDate.localeCompare(a.voteDate),
  );
}

/**
 * Converts Voter Focus winners into `UnopposedWinnerRecord[]` carrying `county` scoping and
 * `electionDate` (vote date), releasing holds on 2026 district and municipal seats.
 */
export function flVoterFocusWinnersToUnopposedRecords(
  winners: readonly FlVoterFocusWinner[],
): readonly UnopposedWinnerRecord[] {
  return winners.map((w) => ({
    path: 'explicit_status_flag',
    state: 'FL',
    county: w.county,
    jurisdiction: w.unitName,
    officeTitle: w.officeTitle,
    seat: w.seat,
    electionDate: w.voteDate,
    candidateName: w.holder.full,
    holder: w.holder,
    party: w.party,
    magnitude: 1,
    statusFlag: w.status,
    sourceFormat: 'fl-unopposed',
    statutoryBasis: 'FL Stat. 101.151(7) / 101.252 / 190.006 (Voter Focus Elected/Unopposed)',
    sourceUrl: w.sourceUrl,
    quote: w.quote,
  }));
}

/**
 * Converts merged Voter Focus winners into `DirectoryRow[]` for Stage 9b holder placement on
 * blank boards. Only winners whose statutory term has started (`termStart <= readOn`) are emitted
 * as sitting holders (for example, 2026 Soil & Water and Mosquito Control winners wait until
 * `2027-01-05`). Stage 9b treats `fl-voterfocus-winners` as fallback-only so any newer board
 * own-page always takes precedence.
 */
export function flVoterFocusWinnersToDirectoryRows(
  winners: readonly FlVoterFocusWinner[],
  readOn: string,
): {
  readonly rows: readonly DirectoryRow[];
  readonly pendingTermStartCount: number;
  readonly droppedContact: number;
} {
  const candidates: DirectoryRow[] = [];
  let pendingTermStartCount = 0;

  for (const w of winners) {
    const isSyntheticPlaceholderDate = /-(?:12-31|01-01)$/u.test(w.voteDate);
    if (!isSyntheticPlaceholderDate && w.termStart !== null && w.termStart > readOn) {
      pendingTermStartCount += 1;
      continue;
    }
    const row = directoryRow({
      directory: FL_VOTERFOCUS_WINNERS_KEY,
      unit: {
        state: 'FL',
        name: w.unitName,
        kind: w.unitKind,
        county: w.county,
      },
      officeTitle: w.officeTitle,
      bodyName: w.bodyName,
      seat: w.seat,
      holder: w.holder,
      party: w.party,
      termStart: isSyntheticPlaceholderDate ? null : w.termStart,
      selection: 'elected',
      sourceUrl: w.sourceUrl,
      quote: w.quote,
      readOn,
      asOf: isSyntheticPlaceholderDate ? null : w.voteDate,
    });
    if (!rowCarriesContact(row)) {
      candidates.push(row);
    }
  }

  const cleaned = cleanRows(candidates);
  return {
    rows: cleaned.rows,
    pendingTermStartCount,
    droppedContact: cleaned.droppedContact,
  };
}

export type ReadFlVoterFocusWinnersOptions = {
  /** Optional subset of groups to fetch (for weekly changed-group polling). */
  readonly groups?: readonly FlVoterFocusGroupSpec[];
};

/**
 * Fetches configured Florida Voter Focus candidate-group pages (excluding the 4 refusing counties),
 * parses Elected and Unopposed winners, resolves newest vote date per county-scoped seat, and
 * returns sitting `DirectoryRow` records for terms that have commenced.
 */
export async function readFlVoterFocusWinners(
  ctx: RunContext,
  options: ReadFlVoterFocusWinnersOptions = {},
): Promise<DirectoryRead> {
  const readOn = ctx.now.toISOString().slice(0, 10);
  const targetGroups = (options.groups ?? FL_VOTERFOCUS_GROUPS).filter(
    (g) => !FL_VOTERFOCUS_REFUSED_COUNTIES.has(g.county.toLowerCase()),
  );

  const allWinners: FlVoterFocusWinner[] = [];
  let documents = 0;
  let lastFailure: DirectoryRead | null = null;
  const unread: string[] = [];

  for (const spec of targetGroups) {
    const url = flVoterFocusGroupUrl(spec.county, spec.groupNumber);
    const fetched = await fetchBody(ctx, url, {
      class: 'adapter',
      state: 'FL',
      maxBytes: MAX_HTML_BYTES,
    });
    if (fetched.kind !== 'ok') {
      lastFailure = readFailure(FL_VOTERFOCUS_WINNERS_KEY, fetched);
      continue;
    }
    documents += 1;
    const html = new TextDecoder('utf-8').decode(fetched.bytes);
    const parsed = parseFlVoterFocusCandidatePage(html, {
      ...spec,
      sourceUrl: fetched.finalUrl,
    });
    allWinners.push(...parsed.winners);
  }

  if (documents === 0 && lastFailure !== null) {
    return lastFailure;
  }

  const merged = mergeFlVoterFocusWinners(allWinners);
  const { rows, droppedContact } = flVoterFocusWinnersToDirectoryRows(merged, readOn);
  const safeUnread = withoutContact(unread);

  return {
    kind: 'ok',
    directory: FL_VOTERFOCUS_WINNERS_KEY,
    rows,
    counts: countsOf(rows, documents, droppedContact, safeUnread.length),
    refused: [],
    failed: [],
    unreadLines: safeUnread,
  };
}
