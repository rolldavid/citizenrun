// Postal-address site identity confirmation for local government websites.
// Accepts a candidate site via three proofs (A: postal street/PO box + ZIP, B: core name + ZIP,
// C: engine name match + place + governance markers) while rejecting wrong government kinds,
// parent governments, wrong states/counties, departments, and town guides. Townships require A
// or B only. Postal addresses are matched strictly in memory and are never persisted or logged.
import { load } from 'cheerio';
import { isSuspiciousPage } from './domain-guard.ts';

export type SiteIdentityUnitKind =
  'county' | 'city' | 'township' | 'special_district' | 'school_district';

export type SiteIdentityUnit = {
  readonly id?: string;
  readonly name: string;
  readonly kind: SiteIdentityUnitKind;
  readonly state: string;
  readonly city?: string | null;
  readonly county?: string | null;
  readonly zip?: string | null;
  /** Used strictly in memory for address comparison; never returned, stored, or logged. */
  readonly address1?: string | null;
  /** Used strictly in memory for address comparison; never returned, stored, or logged. */
  readonly address2?: string | null;
};

export type SiteProofKind = 'address' | 'name and ZIP' | 'engine name and place';

export type SiteRefusalReason =
  | 'guide'
  | 'otherkind'
  | 'othercounty'
  | 'otherstate_title'
  | 'dept'
  | 'civ_in_special'
  | 'parked'
  | 'namesake_needs_county';

export type SiteIdentityVerdict = {
  readonly accept: boolean;
  readonly by: readonly SiteProofKind[];
  readonly refused: readonly SiteRefusalReason[];
  readonly evidence: {
    readonly street: boolean;
    readonly box: boolean;
    readonly zip: boolean;
    readonly city: boolean;
    readonly state: boolean;
  };
  readonly unitsAtSameAddress: number;
};

type AddressKey =
  | { readonly kind: 'st'; readonly num: string; readonly word: string }
  | { readonly kind: 'box'; readonly id: string };

const DIRECTIONALS: Readonly<Record<string, string>> = Object.freeze({
  north: 'n',
  south: 's',
  east: 'e',
  west: 'w',
  northeast: 'ne',
  northwest: 'nw',
  southeast: 'se',
  southwest: 'sw',
});

const ORDINALS: Readonly<Record<string, string>> = Object.freeze({
  first: '1st',
  second: '2nd',
  third: '3rd',
  fourth: '4th',
  fifth: '5th',
  sixth: '6th',
  seventh: '7th',
  eighth: '8th',
  ninth: '9th',
  tenth: '10th',
});

const STREET_SPELLING: Readonly<Record<string, string>> = Object.freeze({
  saint: 'st',
  mount: 'mt',
  fort: 'ft',
  route: 'rt',
  rte: 'rt',
  highway: 'hwy',
  road: 'rd',
  street: 'st',
  avenue: 'ave',
  av: 'ave',
  drive: 'dr',
  lane: 'ln',
  boulevard: 'blvd',
  county: 'co',
  state: 'state',
});

const DIRECTION_TOKENS: ReadonlySet<string> = new Set(['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw']);

const NUMBERED_ROAD_PREFIXES: ReadonlySet<string> = new Set([
  'hwy',
  'rt',
  'rd',
  'co',
  'state',
  'us',
  'fm',
  'cr',
  'sr',
  'st',
]);

const STATE_NAMES: Readonly<Record<string, string>> = Object.freeze({
  AL: 'Alabama',
  AK: 'Alaska',
  AZ: 'Arizona',
  AR: 'Arkansas',
  CA: 'California',
  CO: 'Colorado',
  CT: 'Connecticut',
  DE: 'Delaware',
  FL: 'Florida',
  GA: 'Georgia',
  HI: 'Hawaii',
  ID: 'Idaho',
  IL: 'Illinois',
  IN: 'Indiana',
  IA: 'Iowa',
  KS: 'Kansas',
  KY: 'Kentucky',
  LA: 'Louisiana',
  ME: 'Maine',
  MD: 'Maryland',
  MA: 'Massachusetts',
  MI: 'Michigan',
  MN: 'Minnesota',
  MS: 'Mississippi',
  MO: 'Missouri',
  MT: 'Montana',
  NE: 'Nebraska',
  NV: 'Nevada',
  NH: 'New Hampshire',
  NJ: 'New Jersey',
  NM: 'New Mexico',
  NY: 'New York',
  NC: 'North Carolina',
  ND: 'North Dakota',
  OH: 'Ohio',
  OK: 'Oklahoma',
  OR: 'Oregon',
  PA: 'Pennsylvania',
  RI: 'Rhode Island',
  SC: 'South Carolina',
  SD: 'South Dakota',
  TN: 'Tennessee',
  TX: 'Texas',
  UT: 'Utah',
  VT: 'Vermont',
  VA: 'Virginia',
  WA: 'Washington',
  WV: 'West Virginia',
  WI: 'Wisconsin',
  WY: 'Wyoming',
  DC: 'District of Columbia',
});

const STATE_CODES_LOWER = Object.keys(STATE_NAMES).map((code) => code.toLowerCase());
const STATE_ZIP_PATTERN = new RegExp(`\\b(${STATE_CODES_LOWER.join('|')}) (\\d{5})\\b`, 'g');

const KIND_WORDS_RE =
  '(?:charter township|city and county|consolidated government|unified government|metropolitan government|incorporated village|city|town|village|borough|township|county|parish|municipality|plantation)';

const GENERIC_UNIT_WORDS: ReadonlySet<string> = new Set(
  'district districts dist authority auth commission board department dept company corporation corp association service services serv system no number special the of and for in at public community cmty cmnty comm regional area joint inc agency improvement protection rural school sch schl schools unified unif independent ind consolidated union elementary elem high central ctl free municipal county co city town township village borough parish state metropolitan metro fire water sewer sanitary sanitation library hospital housing park parks recreation cemetery conservation soil utility utilities power electric health development redevelopment airport port drainage levee flood control irrigation road street lighting ambulance emergency mosquito vector weed college colleges junior jr provisional technical wide isd usd cusd ccsd chsd ufsd hsd esd csd sd'.split(
    ' ',
  ),
);

const SCHOOL_CODE_TOKEN =
  /^(?:\d+[a-z]{0,2}|r|c|re|(?:r|c|re|j|jt|k|u|s|d)\d+[a-z]?|i|ii|iii|iv|v|vi|vii|viii|ix|x|xi|xii)$/;

const SCHOOL_PAGE_WORDS =
  /\b(?:school|schools|sch|district|dist|isd|usd|cusd|ccsd|chsd|ufsd|hsd|esd|csd|sd|education|academy|unified|elementary|high school|k12|board of education|college|colleges)\b/;

const SPECIAL_DISTRICT_PAGE_WORDS =
  /\b(?:district|dist|authority|auth|fire|water|sewer|sanitary|sanitation|library|hospital|housing|park|parks|recreation|cemetery|conservation|soil|utility|utilities|power|electric|health|airport|port|drainage|levee|flood|irrigation|road|lighting|ambulance|emergency|mosquito|vector|transit|metropolitan|metro|cdd|fpd|swcd|rcd|mud|pud|wsd|wd)\b/;

const CIVIL_GOV_TITLE_PATTERN =
  /\b(?:city|town|village|borough|township|county|parish) of\b|\b(?:borough|township|county)\b|\b(?:city|town|village) (?:hall|council|government|clerk|commissioners?)\b/;

const GOVERNANCE_WORDS =
  /\b(?:agendas?|minutes|ordinances?|resolutions?|public notices?|board meetings?|meeting (?:schedule|dates|notices?)|board of (?:directors|commissioners|trustees|supervisors|education|selectmen)|board members?|city council|town board|village board|town council|township trustees|commissioners|clerk|superintendent|transparency|budgets?)\b/gi;

const DEPARTMENT_WORDS =
  /\b(?:utilit(?:y|ies)|water|sewer|sheriff\w*|ems|911|9 1 1|library|police|fire|electric|fiber\w*|hospital|schools?|chamber|tourism|parks|airport|housing|economic development|football|club|church|gas|cemetery|humane|museum|foundation|communications|telephone|internet|cable|broadband|telecom\w*)\b/g;

const GUIDE_PATTERN =
  /\b(?:guide to|local guide|chamber of commerce|visit|tourism|real estate|for sale|directory of|things to do|hotels|gateway to)\b/i;

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function normalizeHost(rawUrl: string): string {
  const cleaned =
    rawUrl
      .trim()
      .toLowerCase()
      .replace(/^\w+:\/\//, '')
      .split(/[/?#:\s]/)[0] ?? '';
  return cleaned.replace(/^www\d?\./, '');
}

function normalizeZip(raw: string | null | undefined): string {
  const digits = (raw ?? '').trim().replace(/\D/g, '');
  if (digits === '') return '';
  return digits.padStart(5, '0').slice(0, 5);
}

function stripNonAscii(text: string): string {
  let out = '';
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (code <= 0x7f) out += text[i] ?? '';
  }
  return out;
}

/** Normalizes text for in-memory postal address matching. */
export function normalizeAddressText(value: string | null | undefined): string {
  const ascii = stripNonAscii((value ?? '').normalize('NFKD').replace(/[\u0300-\u036f]/gu, ''))
    .toLowerCase()
    .replace(/['’]/g, '')
    .replace(/(?<=\b[a-z])\.(?=[a-z]\b)/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
  if (ascii === '') return '';
  return ascii
    .split(' ')
    .map((word) => {
      const ord = ORDINALS[word] ?? word;
      const dir = DIRECTIONALS[ord] ?? ord;
      return STREET_SPELLING[dir] ?? dir;
    })
    .join(' ');
}

function normalizeName(value: string): string {
  return stripNonAscii(value.normalize('NFKD').replace(/[\u0300-\u036f]/gu, ''))
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[.'’]/g, '')
    .replace(/\bsaint\b/g, 'st')
    .replace(/\bmount\b/g, 'mt')
    .replace(/\bfort\b/g, 'ft')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function extractAddressKeys(
  address1: string | null | undefined,
  address2: string | null | undefined = '',
): AddressKey[] {
  const keys: AddressKey[] = [];
  const combinedNorm = normalizeAddressText(`${address1 ?? ''} ${address2 ?? ''}`);
  const boxMatch = /\b(?:p ?o ?|post office )(?:box|drawer|bx)\s*(?:no )?(\w+)/.exec(combinedNorm);
  if (boxMatch?.[1] !== undefined && /\d/.test(boxMatch[1])) {
    keys.push({ kind: 'box', id: boxMatch[1] });
  }
  for (const addr of [address1, address2]) {
    if (!addr) continue;
    const cleaned = normalizeAddressText(addr)
      .replace(/\b(?:p ?o ?|post office )(?:box|drawer|bx)\s*(?:no )?\w+/g, '')
      .trim();
    const m = /^((?:[nsew]\d+ )?[nsewa]?\d+[a-z]?)\s+(?:(?:1 2|1 4|3 4)\s+)?(.+)$/.exec(cleaned);
    if (!m?.[1] || !m[2]) continue;
    const num = m[1];
    let ws = m[2].split(' ').filter(Boolean);
    while (ws.length > 1 && DIRECTION_TOKENS.has(ws[0] ?? '')) {
      ws = ws.slice(1);
    }
    if (ws.length === 0) continue;
    let word = ws[0] as string;
    const next = ws[1] ?? '';
    if (NUMBERED_ROAD_PREFIXES.has(word) && next !== '') {
      const third =
        (next === 'hwy' || next === 'rt' || next === 'rd' || next === 'rr') && ws[2]
          ? ` ${ws[2]}`
          : '';
      word = `${word} ${next}${third}`;
    }
    keys.push({ kind: 'st', num, word });
    break;
  }
  return keys;
}

function addressKeySignature(key: AddressKey, zip: string): string {
  return key.kind === 'box' ? `box|${key.id}|${zip}` : `st|${key.num}|${key.word}|${zip}`;
}

function matchesAddressKey(key: AddressKey, normalizedPageText: string): boolean {
  if (key.kind === 'box') {
    return new RegExp(`\\bbox\\s+(?:no )?${escapeRegExp(key.id)}\\b`).test(normalizedPageText);
  }
  return new RegExp(
    `\\b${escapeRegExp(key.num)}\\s+(?:(?:n|s|e|w|ne|nw|se|sw|1 2)\\s+)?${escapeRegExp(key.word)}\\b`,
  ).test(normalizedPageText);
}

function stripHtmlToPlainText(html: string): string {
  const withoutNoise = html
    .replace(/<(script|style|noscript)[^>]*>[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/</g, ' <');
  return load(`<div>${withoutNoise}</div>`)('div').text().replace(/\s+/g, ' ').trim();
}

function extractTitleAndH1(html: string): { readonly title: string; readonly h1: string } {
  const $ = load(html);
  const title = $('title').first().text().replace(/\s+/g, ' ').trim();
  const h1 = $('h1').first().text().replace(/\s+/g, ' ').trim().slice(0, 80);
  return { title, h1 };
}

function unitBaseKindAndName(unit: SiteIdentityUnit): {
  readonly kindWord: string;
  readonly baseName: string;
} {
  const cleaned = normalizeName(unit.name.replace(/\(.*?\)/g, ' ')).replace(/^the /, '');
  const front = new RegExp(`^(${KIND_WORDS_RE}) of (.+)$`).exec(cleaned);
  if (front?.[1] && front[2]) {
    return { kindWord: front[1], baseName: front[2] };
  }
  const back = new RegExp(`^(.+?) (${KIND_WORDS_RE})$`).exec(cleaned);
  if (
    back?.[1] &&
    back[2] &&
    (unit.kind === 'county' || unit.kind === 'city' || unit.kind === 'township')
  ) {
    return { kindWord: back[2], baseName: back[1] };
  }
  return { kindWord: '', baseName: cleaned };
}

/**
 * Indexes shared postal addresses across a set of units in memory so sites at shared addresses
 * (e.g., a county courthouse or town hall shared with a district) require core-name corroboration.
 */
export function buildSharedAddressIndex(
  units: readonly SiteIdentityUnit[],
): ReadonlyMap<string, ReadonlySet<string>> {
  const bySignature = new Map<string, Set<string>>();
  units.forEach((unit, idx) => {
    const unitId = unit.id ?? String(idx);
    const zip = normalizeZip(unit.zip);
    for (const key of extractAddressKeys(unit.address1, unit.address2)) {
      const sig = addressKeySignature(key, zip);
      const set = bySignature.get(sig) ?? new Set<string>();
      set.add(unitId);
      bySignature.set(sig, set);
    }
  });
  return bySignature;
}

export type ConfirmSiteIdentityInput = {
  readonly unit: SiteIdentityUnit;
  readonly finalUrl: string;
  readonly homeHtml: string;
  readonly contactHtml?: string;
  /** Result of the engine's existing `namesUnit(homeHtml, unit.name)` check. */
  readonly engineNameOk: boolean;
  /** Override parked-page detection; defaults to `isSuspiciousPage(homeHtml)`. */
  readonly parked?: boolean;
  /** Normalized county names in the unit's state, used for wrong-county rejection. */
  readonly stateCounties?: ReadonlySet<string>;
  /** Optional in-memory shared address index from `buildSharedAddressIndex`. */
  readonly sharedAddressIndex?: ReadonlyMap<string, ReadonlySet<string>>;
  /** Explicit count of other units sharing this unit's address (overrides index lookup). */
  readonly unitsAtSameAddress?: number;
  /** True when another unit in the same state shares the same name and county/ZIP proof is required. */
  readonly requireCountyDisambiguation?: boolean;
};

/**
 * Evaluates whether a candidate website belongs to `unit` using three proofs:
 * - A (`address`): postal street/PO box + ZIP on home or contact page
 * - B (`name and ZIP`): core unit name in title/h1/domain + ZIP on page
 * - C (`engine name and place`): engine name match + ZIP/state/city/county + governance markers
 *
 * Townships accept A or B only. Postal addresses stay strictly in memory and are never returned.
 */
export function confirmSiteIdentity(input: ConfirmSiteIdentityInput): SiteIdentityVerdict {
  const { unit, finalUrl, homeHtml, contactHtml = '', engineNameOk } = input;
  const parked = input.parked ?? isSuspiciousPage(homeHtml);
  const zip = normalizeZip(unit.zip);
  const stateUpper = unit.state.toUpperCase();
  const stateLower = stateUpper.toLowerCase();
  const stateFullLower = (STATE_NAMES[stateUpper] ?? stateUpper).toLowerCase();

  // Extract in-memory address evidence from home and optional contact page.
  const htmlList = contactHtml !== '' ? [homeHtml, contactHtml] : [homeHtml];
  const combinedRaw = htmlList.join(' ');
  const jsonLdAddrMatches: string[] = [];
  const jsonLdRe = /"(?:streetAddress|address|postalCode)"\s*:\s*"([^"]{3,120})"/g;
  let jm: RegExpExecArray | null;
  while ((jm = jsonLdRe.exec(combinedRaw)) !== null) {
    if (jm[1]) jsonLdAddrMatches.push(jm[1].replace(/<[^>]+>/g, ' '));
  }
  const normalizedAddrText = `${normalizeAddressText(
    htmlList.map(stripHtmlToPlainText).join(' '),
  )} ${normalizeAddressText(jsonLdAddrMatches.join(' '))}`;

  const keys = extractAddressKeys(unit.address1, unit.address2);
  const street = keys.some((k) => k.kind === 'st' && matchesAddressKey(k, normalizedAddrText));
  const box = keys.some((k) => k.kind === 'box' && matchesAddressKey(k, normalizedAddrText));
  const hasZip = zip !== '' && new RegExp(`\\b${zip}\\b`).test(normalizedAddrText);
  const normCity = normalizeAddressText(unit.city);
  const hasCity =
    normCity !== '' && new RegExp(`\\b${escapeRegExp(normCity)}\\b`).test(normalizedAddrText);
  const hasState =
    new RegExp(`\\b${escapeRegExp(stateFullLower)}\\b`).test(normalizedAddrText) ||
    new RegExp(`\\b${stateLower} \\d{5}\\b`).test(normalizedAddrText);

  const otherStateCounts = new Map<string, number>();
  STATE_ZIP_PATTERN.lastIndex = 0;
  let sm: RegExpExecArray | null;
  while ((sm = STATE_ZIP_PATTERN.exec(normalizedAddrText)) !== null) {
    const code = sm[1] ?? '';
    if (code !== stateLower) {
      otherStateCounts.set(code, (otherStateCounts.get(code) ?? 0) + 1);
    }
  }
  const hasOtherState = otherStateCounts.size > 0;
  const addrMatch = (street || box) && hasZip;

  // Shared-address count (strictly numeric, never exposing addresses).
  let shared = input.unitsAtSameAddress ?? 0;
  if (input.unitsAtSameAddress === undefined && input.sharedAddressIndex !== undefined) {
    const peers = new Set<string>();
    for (const k of keys) {
      const members = input.sharedAddressIndex.get(addressKeySignature(k, zip));
      if (members) {
        for (const id of members) peers.add(id);
      }
    }
    if (unit.id !== undefined) peers.delete(unit.id);
    shared = peers.size;
  }

  // Page-level features and refusal checks.
  const homePlain = stripHtmlToPlainText(homeHtml);
  const { title, h1 } = extractTitleAndH1(homeHtml);
  const titleAndH1Norm = normalizeName(`${title} ${h1}`);
  const hostNorm = normalizeHost(finalUrl);
  const hostCompact = hostNorm.replace(/\W/g, '');
  const unitNameNorm = normalizeName(unit.name);
  const unitTokens = normalizeName(unit.name.replace(/\(.*?\)/g, ' '))
    .split(' ')
    .filter(
      (w) =>
        w !== '' &&
        !GENERIC_UNIT_WORDS.has(w) &&
        !/^\d+$/.test(w) &&
        !(unit.kind === 'school_district' && SCHOOL_CODE_TOKEN.test(w)),
    );

  const core =
    unitTokens.length > 0 &&
    unitTokens.every(
      (w) => new RegExp(`\\b${escapeRegExp(w)}\\b`).test(titleAndH1Norm) || hostCompact.includes(w),
    );

  const govMatches = new Set((homePlain.match(GOVERNANCE_WORDS) ?? []).map((w) => w.toLowerCase()));
  const gov = govMatches.size >= 2;
  const guide = GUIDE_PATTERN.test(`${title} ${h1}`);

  const ownCountyNorm = normalizeName(unit.county ?? '');
  const normalizedCounties = input.stateCounties
    ? new Set([...input.stateCounties].map(normalizeName).filter(Boolean))
    : new Set<string>();
  const countyMentions = [...titleAndH1Norm.matchAll(/\b([a-z][a-z ]+?) (?:county|co)\b/g)].map(
    (m) => m[1] ?? '',
  );
  const homePlainNorm = normalizeName(homePlain);
  const bodyCountyMentions = [...homePlainNorm.matchAll(/\b([a-z][a-z ]+?) (?:county|co)\b/g)].map(
    (m) => m[1] ?? '',
  );
  const isOtherCountyMention = (mention: string): boolean =>
    [...normalizedCounties].some(
      (c) => c !== '' && c !== ownCountyNorm && !unitNameNorm.includes(c) && mention.endsWith(c),
    );
  const otherCountyInTitle = countyMentions.some(isOtherCountyMention);
  const ownCountyOnPage =
    ownCountyNorm !== '' && new RegExp(`\\b${escapeRegExp(ownCountyNorm)}\\b`).test(homePlainNorm);
  const otherCountyInBody =
    input.requireCountyDisambiguation === true &&
    !ownCountyOnPage &&
    bodyCountyMentions.some(isOtherCountyMention);
  const otherCounty = otherCountyInTitle || otherCountyInBody;

  const otherStateFull = Object.entries(STATE_NAMES).some(([code, full]) => {
    if (code === stateUpper) return false;
    const fullLower = full.toLowerCase();
    if (
      unitNameNorm.includes(fullLower) ||
      stateFullLower.includes(fullLower) ||
      fullLower.includes(stateFullLower)
    ) {
      return false;
    }
    return new RegExp(`\\b${escapeRegExp(fullLower)}\\b`).test(titleAndH1Norm);
  });
  const otherStateAbbrRe = new RegExp(
    `, (${Object.keys(STATE_NAMES)
      .filter((code) => code !== stateUpper)
      .join('|')})\\b`,
  );
  const otherStateTitle = otherStateFull || otherStateAbbrRe.test(title);

  const { kindWord: rawKindWord } = unitBaseKindAndName(unit);
  const kindWord =
    rawKindWord === 'charter township'
      ? 'township'
      : rawKindWord === 'incorporated village'
        ? 'village'
        : rawKindWord === 'parish'
          ? 'county'
          : rawKindWord === 'city and county'
            ? 'city'
            : rawKindWord;
  const kindMatches = [
    ...titleAndH1Norm.matchAll(
      /\b(city|town|village|borough|township|county) of\b|\b(village|borough|township|county)\b/g,
    ),
  ];
  const mentionedKinds = new Set<string>();
  for (const m of kindMatches) {
    if (m[1]) mentionedKinds.add(m[1]);
    if (m[2]) mentionedKinds.add(m[2]);
  }
  if (
    unit.kind === 'township' &&
    /\bcity\b/.test(titleAndH1Norm) &&
    !/\bcity\b/.test(unitNameNorm)
  ) {
    mentionedKinds.add('city');
  }
  const otherKind =
    mentionedKinds.size > 0 &&
    (unit.kind === 'city' || unit.kind === 'township' || unit.kind === 'county') &&
    !mentionedKinds.has(kindWord) &&
    !(
      (kindWord === 'town' || kindWord === 'city') &&
      (mentionedKinds.has('town') || mentionedKinds.has('city'))
    ) &&
    !(
      unit.kind === 'township' &&
      mentionedKinds.has('county') &&
      titleAndH1Norm.includes('township')
    );

  const civInSpecial =
    (unit.kind === 'special_district' &&
      CIVIL_GOV_TITLE_PATTERN.test(titleAndH1Norm) &&
      (!core || !SPECIAL_DISTRICT_PAGE_WORDS.test(titleAndH1Norm))) ||
    (unit.kind === 'school_district' &&
      CIVIL_GOV_TITLE_PATTERN.test(titleAndH1Norm) &&
      !SCHOOL_PAGE_WORDS.test(titleAndH1Norm));

  const deptWordsFound = new Set(titleAndH1Norm.match(DEPARTMENT_WORDS) ?? []);
  const dept =
    (unit.kind === 'city' || unit.kind === 'township' || unit.kind === 'county') &&
    [...deptWordsFound].some((w) => !unitNameNorm.includes(w));

  const hasCountyPlaceProof = hasZip || hasCity || ownCountyOnPage;
  const namesakeMissingCounty =
    input.requireCountyDisambiguation === true && !addrMatch && !hasCountyPlaceProof;
  const bad = parked || guide;
  const proofA =
    addrMatch &&
    !parked &&
    (shared === 0 || core) &&
    !(guide && !core) &&
    !(guide && !gov) &&
    !otherKind &&
    !otherCounty &&
    !civInSpecial &&
    !dept;
  const proofB =
    core &&
    hasZip &&
    !bad &&
    !otherKind &&
    !otherCounty &&
    !otherStateTitle &&
    !dept &&
    !civInSpecial;
  // Townships require A or B only because township names repeat across counties.
  const proofC =
    unit.kind !== 'township' &&
    engineNameOk &&
    !bad &&
    !dept &&
    !otherKind &&
    !otherCounty &&
    !otherStateTitle &&
    !civInSpecial &&
    !(hasOtherState && !hasState) &&
    !namesakeMissingCounty &&
    (input.requireCountyDisambiguation === true
      ? hasCountyPlaceProof
      : hasZip || hasState || hasCity || ownCountyOnPage) &&
    gov;

  const by: SiteProofKind[] = [];
  if (proofA) by.push('address');
  if (proofB) by.push('name and ZIP');
  if (proofC) by.push('engine name and place');

  const refused: SiteRefusalReason[] = [];
  if (guide) refused.push('guide');
  if (otherKind) refused.push('otherkind');
  if (otherCounty) refused.push('othercounty');
  if (otherStateTitle) refused.push('otherstate_title');
  if (dept) refused.push('dept');
  if (civInSpecial) refused.push('civ_in_special');
  if (parked) refused.push('parked');
  if (namesakeMissingCounty && !otherCounty) refused.push('namesake_needs_county');

  return {
    accept: by.length > 0,
    by,
    refused,
    evidence: {
      street,
      box,
      zip: hasZip,
      city: hasCity,
      state: hasState,
    },
    unitsAtSameAddress: shared,
  };
}
