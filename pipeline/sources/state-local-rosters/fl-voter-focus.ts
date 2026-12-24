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
  /\b(?:united\s+states\s+(?:senator|representative|president)|u\.?\s*s\.?\s+(?:senator|representative|congress|house)|representative\s+in\s+congress|member\s+of\s+congress|governor|lieutenant\s+governor|attorney\s+general|chief\s+financial\s+officer|commissioner\s+of\s+agriculture|state\s+senator|state\s+representative|florida\s+(?:senate|house)|justice\s+of\s+the\s+supreme\s+court|district\s+court\s+of\s+appeal|state\s+attorney|public\s+defender)\b/iu;

const VACANT_OR_PLACEHOLDER_RE =
  /^(?:vacant|vacancy|unfilled|open|open\s+seat|to\s+be\s+elected|to\s+be\s+announced|tba|tbd|none|n\/a|no\s+holder|five\s+member\s+board|seven\s+member\s+board|three\s+member\s+board|board\s+members?)$/iu;

const STAFF_OR_NON_ELECTED_RE =
  /\b(?:city\s+manager|town\s+manager|county\s+administrator|county\s+manager|city\s+attorney|town\s+attorney|county\s+attorney|assistant\s+to|staff\s+liaison|executive\s+director|recording\s+secretary|appointed\s+only|non[- ]?voting|ex[- ]?officio|student\s+representative)\b/iu;

const INACTIVE_STATUS_RE = /\b(?:vacant|resigned|expired|inactive|removed|deceased|former)\b/iu;

const MUNICIPAL_PREFIX_RE =
  /^(City|Town|Village)\s+of\s+([A-Za-z][A-Za-z.' -]{1,50}?)(?:\s*[-–—,:]|\s+(?:Mayor|Council|Commission|Vice|Alder|Seat|District|Ward|Group|At[- ]Large))/iu;
const MUNICIPAL_KEYWORD_RE =
  /\b(?:city\s+of\s+|town\s+of\s+|village\s+of\s+|city\s+council|city\s+commission|town\s+council|town\s+commission|village\s+council|village\s+commission|municipal|mayor|vice\s+mayor|council\s*member|alder(?:man|woman|person))\b/iu;
const MANATEE_MUNICIPALITIES_RE =
  /\b(?:bradenton|palmetto|holmes\s+beach|anna\s+maria|bradenton\s+beach|longboat\s+key)\b/iu;

const SCHOOL_OFFICE_RE =
  /\b(?:school\s+board|board\s+of\s+education|superintendent\s+of\s+schools)\b/iu;
const SPECIAL_DISTRICT_RE =
  /\b(?:community\s+development\s+district|\bcdd\b|fire\s+(?:control|protection|rescue|district)|mosquito\s+control|soil\s*(?:&|and)\s*water|conservation\s+district|water\s+(?:control|management|district)|hospital\s+(?:board|district|authority)|port\s+authority|airport\s+authority|inlet\s+district|library\s+district|recreation\s+district|improvement\s+district|stewardship\s+district|navigation\s+district|sanitary\s+district|utility\s+district|lighting\s+district|beach\s+(?:and|&)\s+park|special\s+district)\b/iu;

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

function classifyUnitAndOffice(
  officeName: string,
  districtText: string,
  countyName: string,
): {
  readonly unit: DirectoryUnit;
  readonly officeTitle: string;
  readonly bodyName: string | null;
  readonly seat: string | null;
  readonly isMunicipal: boolean;
} {
  const cleanOffice = words(officeName);
  const cleanDistrict = words(districtText);
  const seatFromDistrict = SEAT_RE.exec(cleanDistrict)?.[1] ?? null;
  const seatFromOffice = SEAT_RE.exec(cleanOffice)?.[1] ?? null;
  const seat =
    seatFromDistrict !== null
      ? words(seatFromDistrict)
      : seatFromOffice !== null
        ? words(seatFromOffice)
        : null;

  const muniPrefix = MUNICIPAL_PREFIX_RE.exec(cleanOffice);
  if (muniPrefix !== null) {
    const kindWord = (muniPrefix[1] ?? 'city').toLowerCase();
    const kind: DirectoryUnitKind =
      kindWord === 'town' ? 'town' : kindWord === 'village' ? 'village' : 'city';
    const cityName = words(muniPrefix[2] ?? '');
    const rest = words(
      cleanOffice.slice(
        muniPrefix[0].length -
          (muniPrefix[0].match(
            /(?:Mayor|Council|Commission|Vice|Alder|Seat|District|Ward|Group|At[- ]Large)$/i,
          )?.[0].length ?? 0),
      ),
    );
    const isCouncil =
      /\b(?:council|commission|alder)\b/iu.test(cleanOffice) && !/\bmayor\b/iu.test(rest);
    return {
      unit: { state: 'FL', name: cityName, kind, county: countyName },
      officeTitle: cleanOffice,
      bodyName: isCouncil
        ? `${cityName} ${/\bcommission\b/iu.test(cleanOffice) ? 'City Commission' : 'City Council'}`
        : null,
      seat,
      isMunicipal: true,
    };
  }

  if (MUNICIPAL_KEYWORD_RE.test(cleanOffice) || MUNICIPAL_KEYWORD_RE.test(cleanDistrict)) {
    const inferredKind: DirectoryUnitKind = /\btown\b/iu.test(cleanOffice)
      ? 'town'
      : /\bvillage\b/iu.test(cleanOffice)
        ? 'village'
        : 'city';
    return {
      unit: { state: 'FL', name: countyName, kind: inferredKind, county: countyName },
      officeTitle: cleanOffice,
      bodyName: /\b(?:council|commission)\b/iu.test(cleanOffice) ? cleanOffice : null,
      seat,
      isMunicipal: true,
    };
  }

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

  if (SPECIAL_DISTRICT_RE.test(cleanOffice)) {
    const districtName = words(
      cleanOffice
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
      officeTitle: cleanOffice,
      bodyName: districtName || null,
      seat,
      isMunicipal: false,
    };
  }

  const isCountyCommission =
    /\b(?:county\s+commission|board\s+of\s+county\s+commissioners)\b/iu.test(cleanOffice);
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
