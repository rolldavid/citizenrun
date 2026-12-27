// Pennsylvania certified elected Constables from the Pennsylvania Commission on Crime and
// Delinquency (PCCD) public Constable Finder (`www.pccdcis.pa.gov/Public/ConstableFinder.aspx`).
//
// Under 44 Pa.C.S. §§ 7111–7114 and § 7142, Pennsylvania boroughs, townships, and city wards
// elect constables to six-year terms, and active constables who perform judicial duties maintain
// state certification through PCCD.
//
// Scope & safety guards:
// - Streams both the initial WebForms GET and the blank-filter search POST strictly in memory
//   (`transientStream: true`) so raw HTML and any contact fields never touch cache or disk.
// - Strictly filters OUT all deputy constables, appointed deputies, and inactive/revoked records,
//   keeping ONLY active elected certified Constables.
// - Excludes Philadelphia County (no elected constables under 44 Pa.C.S. § 7111).
// - Strips all private contact details (addresses, phones, emails, ZIPs, badge numbers) on parse,
//   retaining only name, county, optional municipality/ward, and certificate expiration date, and
//   verifies every emitted row through `cleanRows`.
// - Strips leading and trailing party prefixes (`DEM`, `REP`, `DAR`, `D/R`, etc.) from county
//   election candidate names before joining PCCD records by county and name.
// - Never promotes a PCCD record without a county election result (or explicit municipality) to a
//   holder, and never promotes an unconfirmed 2021 ballot winner without PCCD/county confirmation.
// - Requires explicit legal type words (City/Borough/Township) for collision-prone municipalities
//   (Bethlehem, Darlington, Rochester, Jefferson, and county-specific pairs) to avoid collisions.
import { load } from 'cheerio';
import { looksPersonal, nameKey } from '@citizenrun/shared';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import { byteOrder, flipLastFirst, normalizeCasing } from './judicial-helpers-batch2.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  failureOf,
  hasUnsafeComma,
  holderName,
  readFailure,
  withoutContact,
  words,
} from './types.ts';
import type {
  DirectoryRead,
  DirectoryRow,
  DirectorySource,
  DirectoryUnitKind,
  FetchFailure,
  HolderName,
} from './types.ts';

export const SOURCE_IDS = ['pa-pccd-constables'] as const;

export const PA_PCCD_CONSTABLES_URL = 'https://www.pccdcis.pa.gov/Public/ConstableFinder.aspx';

export const PA_PCCD_CONSTABLES: DirectorySource = {
  key: 'pa-pccd-constables',
  state: 'PA',
  name: 'Pennsylvania Commission on Crime and Delinquency Certified Constables Finder',
  publisher: 'Pennsylvania Commission on Crime and Delinquency',
  url: PA_PCCD_CONSTABLES_URL,
  hosts: ['www.pccdcis.pa.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-24',
  },
  fields: ['officeTitle', 'seat', 'holder', 'termEnd', 'selection'],
  notes:
    'Streams the PCCD public Constable Finder statewide listing in memory (transientStream), strictly dropping deputy constables, inactive records, and all private contact details while retaining only name, county, optional municipality/ward, and certificate expiration date; joins county-only PCCD records with 2021/2023 county election winners after stripping leading party prefixes.',
};

const MAX_HTML_BYTES = 10_000_000;
const MAX_CONSTABLES_PER_COUNTY = 120;
const IsoDateSchema = z.iso.date();

/** Pennsylvania's 66 non-Philadelphia counties eligible for elected constables. */
export const PA_ELIGIBLE_CONSTABLE_COUNTIES: ReadonlySet<string> = new Set([
  'adams',
  'allegheny',
  'armstrong',
  'beaver',
  'bedford',
  'berks',
  'blair',
  'bradford',
  'bucks',
  'butler',
  'cambria',
  'cameron',
  'carbon',
  'centre',
  'chester',
  'clarion',
  'clearfield',
  'clinton',
  'columbia',
  'crawford',
  'cumberland',
  'dauphin',
  'delaware',
  'elk',
  'erie',
  'fayette',
  'forest',
  'franklin',
  'fulton',
  'greene',
  'huntingdon',
  'indiana',
  'jefferson',
  'juniata',
  'lackawanna',
  'lancaster',
  'lawrence',
  'lebanon',
  'lehigh',
  'luzerne',
  'lycoming',
  'mckean',
  'mercer',
  'mifflin',
  'monroe',
  'montgomery',
  'montour',
  'northampton',
  'northumberland',
  'perry',
  'pike',
  'potter',
  'schuylkill',
  'snyder',
  'somerset',
  'sullivan',
  'susquehanna',
  'tioga',
  'union',
  'venango',
  'warren',
  'washington',
  'wayne',
  'westmoreland',
  'wyoming',
  'york',
]);

/**
 * Pennsylvania municipality names that collide across legal classes (City, Borough, Township)
 * within the same county and MUST carry an explicit legal type word before placement.
 */
export const PA_TYPE_WORD_REQUIRED_PLACES: ReadonlySet<string> = new Set([
  'bethlehem',
  'darlington',
  'rochester',
  'jefferson',
]);

/** County-scoped PA municipality pairs that share a base name across Borough and Township. */
const PA_COUNTY_TYPE_WORD_REQUIRED: Readonly<Record<string, ReadonlySet<string>>> = Object.freeze({
  erie: new Set(['girard', 'mckean', 'north east', 'waterford', 'union']),
  beaver: new Set(['darlington', 'rochester', 'franklin', 'greene', 'hanover']),
  northampton: new Set(['bethlehem', 'hanover', 'lehigh', 'moore', 'palmer']),
  greene: new Set(['jefferson', 'wayne']),
});

const DEPUTY_OR_EXCLUDED_ROLE_RE =
  /\b(?:deputy|dep\.?|appointed|assistant|asst\.?|interim|acting|special|reserve|auxiliary|trainee|inactive|revoked|suspended|expired|deceased|resigned|retired|pending|terminated|decertified)\b/iu;

const BLOCKED_NAME_RE =
  /\b(?:vacant|vacancy|unknown|unfilled|none|tbd|open|constable|deputy|county|borough|township|municipality|office|department|pccd|pennsylvania|write[\s-]*in|no\s+valid\s+petition|no\s+candidate|scattered|undervotes?|overvotes?|total\s+votes?)\b/iu;

const LEADING_CONSTABLE_TITLE_RE = /^(?:(?:chief|elected)\s+)?constable\s+/iu;

/**
 * Leading party codes/names printed ahead of candidate names in PA county election reports
 * (notably `DEM`, `REP`, and cross-filed `DAR` / `D/R` in Lehigh and similar LiveVoterTurnout
 * or ES&S exports). Requires whitespace or a punctuation delimiter so real first names (`Darrell`,
 * `Demetrius`) and single-letter first initials (`D. Smith`, `R. Jones`) are never stripped.
 */
const LEADING_PARTY_PREFIX_RE =
  /^(?:\(\s*(DEM\/REP|REP\/DEM|D\/R|R\/D|DAR|DEM|REP|LIB|LBR|GRN|CST|IND|FWD|KEY|ASP|NON|NP|D|R|DEMOCRATIC|REPUBLICAN|LIBERTARIAN|GREEN|INDEPENDENT|NONPARTISAN)\s*\)\s*(?:[-–—:]\s*)?|(DEM\/REP|REP\/DEM|D\/R|R\/D|DAR|DEM|REP|LIB|LBR|GRN|CST|IND|FWD|KEY|ASP|NON|NP|DEMOCRATIC|REPUBLICAN|LIBERTARIAN|GREEN|INDEPENDENT|NONPARTISAN)(?:\s*[-–—:]\s*|\s+)|(D|R)\s*[-–—:]\s+)/iu;

const TRAILING_PARTY_SUFFIX_RE =
  /(?:\s*\(\s*(DEM\/REP|REP\/DEM|D\/R|R\/D|DAR|DEM|REP|LIB|LBR|GRN|CST|IND|FWD|KEY|ASP|NON|NP|D|R|DEMOCRATIC|REPUBLICAN|LIBERTARIAN|GREEN|INDEPENDENT|NONPARTISAN)\s*\)|\s+[-–—]\s*(DEM\/REP|REP\/DEM|D\/R|R\/D|DAR|DEM|REP|LIB|LBR|GRN|CST|IND|FWD|KEY|ASP|NON|NP|D|R|DEMOCRATIC|REPUBLICAN|LIBERTARIAN|GREEN|INDEPENDENT|NONPARTISAN))$/iu;

const COUNTY_DISPLAY_SPECIAL: Readonly<Record<string, string>> = Object.freeze({
  mckean: 'McKean',
});

const MONTH_MAP: Readonly<Record<string, string>> = Object.freeze({
  jan: '01',
  january: '01',
  feb: '02',
  february: '02',
  mar: '03',
  march: '03',
  apr: '04',
  april: '04',
  may: '05',
  jun: '06',
  june: '06',
  jul: '07',
  july: '07',
  aug: '08',
  august: '08',
  sep: '09',
  sept: '09',
  september: '09',
  oct: '10',
  october: '10',
  nov: '11',
  november: '11',
  dec: '12',
  december: '12',
});

/** Normalizes a Pennsylvania county name (excluding Philadelphia). */
export function normalizePaConstableCounty(raw: string): string | null {
  const cleaned = words(raw)
    .replace(/\s+county$/iu, '')
    .trim();
  const lower = cleaned.toLowerCase();
  if (!PA_ELIGIBLE_CONSTABLE_COUNTIES.has(lower)) return null;
  const special = COUNTY_DISPLAY_SPECIAL[lower];
  if (special !== undefined) return special;
  return lower
    .split(' ')
    .filter(Boolean)
    .map((part) => (part[0] ?? '').toUpperCase() + part.slice(1))
    .join(' ');
}

function normalizePaPartyCode(raw: string): string {
  const upper = words(raw).toUpperCase();
  if (
    upper === 'DAR' ||
    upper === 'D/R' ||
    upper === 'R/D' ||
    upper === 'DEM/REP' ||
    upper === 'REP/DEM'
  ) {
    return 'DEM/REP';
  }
  if (upper === 'D' || upper === 'DEM' || upper === 'DEMOCRATIC') return 'DEM';
  if (upper === 'R' || upper === 'REP' || upper === 'REPUBLICAN') return 'REP';
  if (upper === 'LIB' || upper === 'LBR' || upper === 'LIBERTARIAN') return 'LIB';
  if (upper === 'GRN' || upper === 'GREEN') return 'GRN';
  if (upper === 'IND' || upper === 'INDEPENDENT') return 'IND';
  if (upper === 'NON' || upper === 'NP' || upper === 'NONPARTISAN') return 'NON';
  return upper;
}

/**
 * Strips leading or trailing Pennsylvania party prefixes (`DEM`, `REP`, `DAR`, `D/R`, etc.)
 * from a candidate name before name normalization and cross-source joining.
 */
export function stripPaPartyPrefix(raw: string): {
  readonly name: string;
  readonly party: string | null;
} {
  let text = words(raw);
  let party: string | null = null;

  for (let i = 0; i < 2; i += 1) {
    const lead = LEADING_PARTY_PREFIX_RE.exec(text);
    if (lead !== null) {
      const code = lead[1] ?? lead[2] ?? lead[3] ?? '';
      if (party === null && code !== '') party = normalizePaPartyCode(code);
      text = words(text.slice(lead[0].length));
      continue;
    }
    const trail = TRAILING_PARTY_SUFFIX_RE.exec(text);
    if (trail !== null) {
      const code = trail[1] ?? trail[2] ?? '';
      if (party === null && code !== '') party = normalizePaPartyCode(code);
      text = words(text.slice(0, trail.index));
      continue;
    }
    break;
  }

  return { name: text, party };
}

/** Parses a PCCD certification end/expiration date into `YYYY-MM-DD`, or null when absent/invalid. */
export function parsePaCertEndDate(raw: string): string | null {
  const cleaned = words(raw);
  if (cleaned === '' || /^(?:n\/a|none|-|--)$/iu.test(cleaned)) return null;

  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})\b/u.exec(cleaned);
  if (iso !== null) {
    const [, y = '', m = '', d = ''] = iso;
    const candidate = `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`;
    if (IsoDateSchema.safeParse(candidate).success) return candidate;
    return null;
  }

  const mdy = /^(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})\b/u.exec(cleaned);
  if (mdy !== null) {
    const month = (mdy[1] ?? '').padStart(2, '0');
    const day = (mdy[2] ?? '').padStart(2, '0');
    const rawYear = mdy[3] ?? '';
    const year = rawYear.length === 2 ? `20${rawYear}` : rawYear;
    const candidate = `${year}-${month}-${day}`;
    if (IsoDateSchema.safeParse(candidate).success) return candidate;
    return null;
  }

  const named = /^([A-Za-z]+)\.?\s+(\d{1,2}),?\s+(\d{4})\b/u.exec(cleaned);
  if (named !== null) {
    const [, monRaw = '', dayRaw = '', yr = ''] = named;
    const month = MONTH_MAP[monRaw.toLowerCase()];
    if (month !== undefined) {
      const day = dayRaw.padStart(2, '0');
      const candidate = `${yr}-${month}-${day}`;
      if (IsoDateSchema.safeParse(candidate).success) return candidate;
    }
  }

  return null;
}

/** Parses a Pennsylvania constable/candidate name after stripping any party prefix or title. */
export function parsePaConstableName(raw: string): {
  readonly holder: HolderName | null;
  readonly party: string | null;
} {
  const { name: withoutParty, party } = stripPaPartyPrefix(raw);
  const cleaned = words(withoutParty).replace(LEADING_CONSTABLE_TITLE_RE, '').trim();
  if (cleaned === '' || BLOCKED_NAME_RE.test(cleaned)) return { holder: null, party };
  const normalized = cleaned.includes(',') ? flipLastFirst(cleaned) : normalizeCasing(cleaned);
  const holder = holderName(normalized);
  if (
    holder === null ||
    holder.first === null ||
    holder.last === null ||
    hasUnsafeComma(normalized, holder) ||
    !nameKey(holder.first, holder.last)
  ) {
    return { holder: null, party };
  }
  return { holder, party };
}

export type ParsedPaMunicipalityUnit = {
  readonly name: string;
  readonly kind: DirectoryUnitKind;
  readonly explicitTypeWord: boolean;
  readonly seat: string | null;
};

export type PaMunicipalityParseOutcome =
  | { readonly kind: 'ok'; readonly unit: ParsedPaMunicipalityUnit }
  | { readonly kind: 'ambiguous_missing_type_word'; readonly place: string }
  | { readonly kind: 'empty' };

/** True when a bare place name requires an explicit legal type word (City/Borough/Township). */
export function requiresPaMunicipalityTypeWord(placeName: string, countyDisplay?: string): boolean {
  const key = words(placeName).toLowerCase();
  if (PA_TYPE_WORD_REQUIRED_PLACES.has(key)) return true;
  if (countyDisplay !== undefined) {
    const countySet = PA_COUNTY_TYPE_WORD_REQUIRED[countyDisplay.toLowerCase()];
    if (countySet !== undefined && countySet.has(key)) return true;
  }
  return false;
}

function normalizeWardLabel(raw: string): string | null {
  const cleaned = words(raw);
  if (cleaned === '' || /^(?:n\/a|none|-)$/iu.test(cleaned)) return null;
  if (/^high\s+constable$/iu.test(cleaned)) return 'High Constable';
  const wardDist =
    /^(?:ward\s*#?\s*)?(\d+[A-Za-z]?)(?:st|nd|rd|th)?\s*(?:ward)?(?:\s*[-,]?\s*(?:dist(?:rict)?\.?|precinct|pct\.?)\s*#?\s*([0-9A-Za-z-]+))?$/iu.exec(
      cleaned,
    );
  if (wardDist?.[1] !== undefined) {
    const wardNum = wardDist[1].toUpperCase();
    const dist = wardDist[2];
    return dist !== undefined ? `Ward ${wardNum} District ${dist}` : `Ward ${wardNum}`;
  }
  const trailingWard = /^(?:(\d+[A-Za-z]?)(?:st|nd|rd|th)?\s+ward)$/iu.exec(cleaned);
  if (trailingWard?.[1] !== undefined) return `Ward ${trailingWard[1].toUpperCase()}`;
  if (/^ward\s+[0-9A-Za-z-]+(?:\s+district\s+[0-9A-Za-z-]+)?$/iu.test(cleaned)) {
    return normalizeCasing(cleaned);
  }
  return /^ward\b/iu.test(cleaned) ? normalizeCasing(cleaned) : `Ward ${cleaned}`;
}

/**
 * Parses a Pennsylvania municipality and optional ward into a typed unit, requiring an explicit
 * legal type word (`City`, `Borough`/`Boro`, `Township`/`Twp`, `Town`) for collision-prone places
 * such as Bethlehem, Darlington, Rochester, and Jefferson.
 */
export function parsePaMunicipalityUnit(
  rawPlace: string,
  rawWard: string,
  countyDisplay: string,
): PaMunicipalityParseOutcome {
  const cleaned = words(rawPlace);
  if (cleaned === '' || /^(?:n\/a|none|all|countywide|-)$/iu.test(cleaned)) {
    return { kind: 'empty' };
  }

  let placeText = cleaned;
  let seat: string | null = null;

  const highConstableRe = /\bhigh\s+constable\b/iu;
  if (highConstableRe.test(placeText)) {
    seat = 'High Constable';
    placeText = words(placeText.replace(highConstableRe, '').replace(/[,\-–\s]+$/u, ''));
  }

  const inlineWard =
    /\b(Ward\s*#?\s*[0-9A-Za-z-]+(?:\s*(?:District|Dist\.?)\s*#?\s*[0-9A-Za-z-]+)?|\d+(?:st|nd|rd|th)\s+Ward(?:\s*(?:District|Dist\.?)\s*#?\s*[0-9A-Za-z-]+)?)\b/iu.exec(
      placeText,
    );
  if (seat === null && inlineWard?.[1] !== undefined) {
    seat = normalizeWardLabel(inlineWard[1]);
    placeText = words(
      placeText
        .replace(inlineWard[0], '')
        .replace(/[,;\-–—\s]+$/u, '')
        .replace(/^[,;\-–—\s]+/u, ''),
    );
  }

  const extraWard = words(rawWard);
  if (seat === null && extraWard !== '' && !/^(?:n\/a|none|-)$/iu.test(extraWard)) {
    seat = normalizeWardLabel(extraWard);
  }

  let kind: DirectoryUnitKind = 'municipality';
  let explicitTypeWord = false;

  if (/\b(?:borough|boro\.?)$/iu.test(placeText) || /^borough\s+of\s+/iu.test(placeText)) {
    kind = 'borough';
    explicitTypeWord = true;
    placeText = words(
      placeText.replace(/^borough\s+of\s+/iu, '').replace(/\s+(?:borough|boro\.?)$/iu, ''),
    );
  } else if (
    /\b(?:township|twp\.?)$/iu.test(placeText) ||
    /^(?:township|twp\.?)\s+of\s+/iu.test(placeText)
  ) {
    kind = 'township';
    explicitTypeWord = true;
    placeText = words(
      placeText
        .replace(/^(?:township|twp\.?)\s+of\s+/iu, '')
        .replace(/\s+(?:township|twp\.?)$/iu, ''),
    );
  } else if (/\bcity$/iu.test(placeText) || /^city\s+of\s+/iu.test(placeText)) {
    kind = 'city';
    explicitTypeWord = true;
    placeText = words(placeText.replace(/^city\s+of\s+/iu, '').replace(/\s+city$/iu, ''));
  } else if (/\btown$/iu.test(placeText) || /^town\s+of\s+/iu.test(placeText)) {
    kind = 'town';
    explicitTypeWord = true;
    placeText = words(placeText.replace(/^town\s+of\s+/iu, '').replace(/\s+town$/iu, ''));
  }

  placeText = placeText.replace(/[,;\-–—\s]+$/u, '').trim();
  if (
    placeText === '' ||
    (!explicitTypeWord && seat === null && placeText.toLowerCase() === countyDisplay.toLowerCase())
  ) {
    return { kind: 'empty' };
  }

  const normalizedName = normalizeCasing(placeText);
  if (!explicitTypeWord && requiresPaMunicipalityTypeWord(normalizedName, countyDisplay)) {
    return { kind: 'ambiguous_missing_type_word', place: normalizedName };
  }

  return {
    kind: 'ok',
    unit: { name: normalizedName, kind, explicitTypeWord, seat },
  };
}

/**
 * Extracts ASP.NET WebForms hidden inputs and the search button parameter from the PCCD
 * Constable Finder page so the reader can replay a blank-filter statewide search POST.
 */
export function buildPccdSearchPostBody(html: string): string | null {
  const $ = load(html);
  const form = $('form').first();
  if (form.length === 0) return null;

  const params = new URLSearchParams();

  form.find('input[type="hidden"][name]').each((_, el) => {
    const name = $(el).attr('name');
    if (!name) return;
    const value = $(el).attr('value') ?? '';
    params.set(name, value);
  });

  if (!params.has('__VIEWSTATE')) return null;

  const submitBtn = form
    .find('input[type="submit"][name], button[type="submit"][name]')
    .filter((_, el) => {
      const label = `${$(el).attr('value') ?? ''} ${$(el).text()} ${$(el).attr('name') ?? ''}`;
      return /\b(?:search|find|submit|go|lookup)\b/iu.test(label);
    })
    .first();

  if (submitBtn.length > 0) {
    const btnName = submitBtn.attr('name');
    if (btnName) {
      params.set(btnName, submitBtn.attr('value') ?? 'Search');
    }
  }

  return params.toString();
}

type ColumnMap = {
  readonly county: number;
  readonly fullName: number;
  readonly firstName: number;
  readonly middleName: number;
  readonly lastName: number;
  readonly role: number;
  readonly status: number;
  readonly municipality: number;
  readonly ward: number;
  readonly certEnd: number;
};

function detectColumns(headers: readonly string[]): ColumnMap | null {
  const normalized = headers.map((h) => words(h).toLowerCase());
  const find = (re: RegExp): number => normalized.findIndex((h) => re.test(h));

  const county = find(/\bcounty\b/u);
  const lastName = find(/\blast\s*name\b|\bsurname\b/u);
  const firstName = find(/\bfirst\s*name\b|\bgiven\s*name\b/u);
  const middleName = find(/\bmiddle\b/u);
  const fullName =
    lastName >= 0 && firstName >= 0 ? -1 : find(/\b(?:constable\s*name|full\s*name|name)\b/u);

  if (county < 0 || (fullName < 0 && (firstName < 0 || lastName < 0))) return null;

  return {
    county,
    fullName,
    firstName,
    middleName,
    lastName,
    role: find(/\b(?:type|title|position|role|class|classification|office|elected|deputy)\b/u),
    status: find(/\b(?:status|cert(?:ification)?\s*status|active)\b/u),
    municipality: find(/\b(?:municipality|muni|borough|township|city|jurisdiction|district)\b/u),
    ward: find(/\b(?:ward|precinct)\b/u),
    certEnd: find(
      /\b(?:cert(?:ification)?\s*(?:exp(?:iration)?|end)|exp(?:iration)?\s*date|expires|end\s*date|valid\s*(?:through|thru|until))\b/u,
    ),
  };
}

/**
 * Contact-free PCCD certified constable record keeping ONLY name, county, optional
 * municipality/ward (if printed), and certificate end date.
 */
export type PccdCertifiedRecord = {
  readonly county: string;
  readonly holder: HolderName;
  readonly personKey: string;
  readonly municipality: ParsedPaMunicipalityUnit | null;
  /** Certificate expiration date (`YYYY-MM-DD`) when printed; distinct from the 6-year office term. */
  readonly certEnd: string | null;
  readonly sourceUrl: string;
  readonly readOn: string;
};

/**
 * A county election constable winner (2021 or 2023) to join against PCCD certified records.
 */
export type PaCountyConstableWinner = {
  readonly county: string;
  readonly municipality: string;
  readonly unitKind: DirectoryUnitKind;
  readonly ward: string | null;
  readonly rawCandidateName: string;
  readonly electionYear: number;
  readonly voteFor?: number | undefined;
  readonly officialStatus?: 'official' | 'unofficial' | undefined;
  readonly sourceUrl: string;
};

/** A 2021/2023 county constable winner without PCCD or county-list confirmation. */
export type PaLastElectedConstable = {
  readonly status: 'last_elected_unconfirmed';
  readonly county: string;
  readonly municipality: string;
  readonly unitKind: DirectoryUnitKind;
  readonly ward: string | null;
  readonly holder: HolderName;
  readonly personKey: string;
  readonly party: string | null;
  readonly lastElectedYear: number;
  readonly officialStatus: 'official' | 'unofficial';
  readonly sourceUrl: string;
};

/** A PCCD certified constable confirmed against a county election result in the same county. */
export type PaConfirmedPccdConstable = {
  readonly row: DirectoryRow;
  readonly certEnd: string | null;
  readonly electionYear: number;
  readonly electionSourceUrl: string;
};

export type PaPccdJoinResult = {
  readonly rows: readonly DirectoryRow[];
  readonly confirmed: readonly PaConfirmedPccdConstable[];
  /** PCCD records with no matching county election winner; NEVER promoted to holders. */
  readonly unmatchedCertified: readonly PccdCertifiedRecord[];
  /** County election winners without PCCD confirmation; shown only as last elected, not sitting. */
  readonly lastElectedOnly: readonly PaLastElectedConstable[];
  readonly unread: readonly string[];
};

/**
 * Extracts contact-free, non-deputy active certified constables from the PCCD Constable Finder
 * HTML table. Retains ONLY name, county, optional municipality/ward, and certificate expiration
 * date; strictly drops all deputies, inactive/revoked records, Philadelphia, and private contact
 * details.
 */
export function extractPaPccdCertifiedRecords(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
): {
  readonly records: readonly PccdCertifiedRecord[];
  readonly unread: readonly string[];
  readonly skippedDeputies: number;
} | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);

  let matchedTable: ReturnType<typeof $> | null = null;
  let cols: ColumnMap | null = null;

  for (const table of $('table').toArray()) {
    const $table = $(table);
    const headerRow = $table.find('tr').first();
    const headerCells = headerRow
      .find('th, td')
      .toArray()
      .map((cell) => words($(cell).text()));
    const detected = detectColumns(headerCells);
    if (detected !== null) {
      matchedTable = $table;
      cols = detected;
      break;
    }
  }

  if (matchedTable === null || cols === null) return null;

  const dataRows = matchedTable.find('tr').slice(1).toArray();
  const records: PccdCertifiedRecord[] = [];
  const unread: string[] = [];
  const seenKeys = new Set<string>();
  let skippedDeputies = 0;

  for (const tr of dataRows) {
    const cells = $(tr)
      .children('td')
      .toArray()
      .map((td) => words($(td).text()));
    if (cells.length <= cols.county) continue;

    const rawCounty = cells[cols.county] ?? '';
    if (rawCounty === '' || /^county$/iu.test(rawCounty)) continue;

    // Exclude Philadelphia and non-Pennsylvania / malformed county labels.
    if (/^philadelphia(?:\s+county)?$/iu.test(rawCounty)) continue;
    const countyDisplay = normalizePaConstableCounty(rawCounty);
    if (countyDisplay === null) {
      unread.push(`unknown_county:${rawCounty}`);
      continue;
    }

    const roleText = cols.role >= 0 ? (cells[cols.role] ?? '') : '';
    const statusText = cols.status >= 0 ? (cells[cols.status] ?? '') : '';
    const combinedRoleStatus = `${roleText} ${statusText}`;

    // Strictly exclude deputy constables and non-active / revoked / suspended entries.
    if (DEPUTY_OR_EXCLUDED_ROLE_RE.test(combinedRoleStatus)) {
      if (/\b(?:deputy|dep\.?)\b/iu.test(combinedRoleStatus)) {
        skippedDeputies += 1;
      }
      continue;
    }

    const rawName =
      cols.fullName >= 0
        ? (cells[cols.fullName] ?? '')
        : words(
            [
              cells[cols.firstName] ?? '',
              cols.middleName >= 0 ? (cells[cols.middleName] ?? '') : '',
              cells[cols.lastName] ?? '',
            ].join(' '),
          );

    if (/\b(?:deputy|dep\.?)\b/iu.test(rawName)) {
      skippedDeputies += 1;
      continue;
    }

    // Never allow a row with a deputy marker in any non-contact text cell to sneak through.
    const rawPlace = cols.municipality >= 0 ? (cells[cols.municipality] ?? '') : '';
    const rawWard = cols.ward >= 0 ? (cells[cols.ward] ?? '') : '';
    if (/\b(?:deputy|dep\.?)\b/iu.test(`${rawPlace} ${rawWard}`)) {
      skippedDeputies += 1;
      continue;
    }

    const { holder } = parsePaConstableName(rawName);
    if (holder === null) {
      if (rawName !== '' && !looksPersonal(rawName)) {
        unread.push(`${countyDisplay} County | ${rawName}`);
      }
      continue;
    }

    const personKey = nameKey(holder.first, holder.last);
    if (!personKey) continue;

    let municipality: ParsedPaMunicipalityUnit | null = null;
    if (rawPlace !== '') {
      const placeOutcome = parsePaMunicipalityUnit(rawPlace, rawWard, countyDisplay);
      if (placeOutcome.kind === 'ambiguous_missing_type_word') {
        unread.push(
          `ambiguous_municipality_missing_type_word:${countyDisplay.toLowerCase()}|${placeOutcome.place.toLowerCase()}`,
        );
        continue;
      }
      if (placeOutcome.kind === 'ok') {
        municipality = placeOutcome.unit;
      }
    }

    const certEnd = cols.certEnd >= 0 ? parsePaCertEndDate(cells[cols.certEnd] ?? '') : null;

    const dedupeKey = municipality
      ? `${countyDisplay.toLowerCase()}|${municipality.kind}|${municipality.name.toLowerCase()}|${(municipality.seat ?? '').toLowerCase()}|${personKey}`
      : `${countyDisplay.toLowerCase()}|county|${personKey}`;
    if (seenKeys.has(dedupeKey)) continue;
    seenKeys.add(dedupeKey);

    records.push({
      county: countyDisplay,
      holder,
      personKey,
      municipality,
      certEnd,
      sourceUrl: source.sourceUrl,
      readOn: source.readOn,
    });
  }

  return { records, unread, skippedDeputies };
}

function unitKindLabel(kind: DirectoryUnitKind): string {
  switch (kind) {
    case 'city':
      return 'City';
    case 'borough':
      return 'Borough';
    case 'township':
      return 'Township';
    case 'town':
      return 'Town';
    case 'county':
    case 'village':
    case 'municipality':
    case 'school_district':
    case 'special_district':
      return '';
  }
}

/**
 * Joins PCCD certified constable records to 2021/2023 county election winners by county and
 * normalized name (after stripping leading party words like `DEM`, `REP`, `DAR`).
 *
 * Safety invariants:
 * - A PCCD record without a matching county election winner NEVER becomes a holder.
 * - A county election winner without PCCD confirmation NEVER becomes a sitting holder; it is
 *   returned only in `lastElectedOnly` (`status: 'last_elected_unconfirmed'`).
 * - Ambiguous matches (one certified constable matching two different municipalities in the same
 *   county) and over-subscribed municipality/ward seats are dropped cleanly into `unread`.
 */
export function joinPccdWithCountyWinners(
  pccdRecords: readonly PccdCertifiedRecord[],
  countyWinners: readonly PaCountyConstableWinner[],
): PaPccdJoinResult {
  const unread: string[] = [];

  type NormalizedWinner = {
    readonly county: string;
    readonly municipality: string;
    readonly unitKind: DirectoryUnitKind;
    readonly ward: string | null;
    readonly holder: HolderName;
    readonly personKey: string;
    readonly party: string | null;
    readonly electionYear: number;
    readonly seatCap: number;
    readonly officialStatus: 'official' | 'unofficial';
    readonly sourceUrl: string;
  };

  const winnersByCountyPerson = new Map<string, NormalizedWinner[]>();
  const allNormalizedWinners: NormalizedWinner[] = [];

  for (const raw of countyWinners) {
    const county = normalizePaConstableCounty(raw.county);
    if (county === null) {
      unread.push(`unknown_county:${raw.county}`);
      continue;
    }

    const explicitTypeWord =
      raw.unitKind === 'city' ||
      raw.unitKind === 'borough' ||
      raw.unitKind === 'township' ||
      raw.unitKind === 'town';
    const muniClean = normalizeCasing(words(raw.municipality));
    if (muniClean === '') continue;
    if (!explicitTypeWord && requiresPaMunicipalityTypeWord(muniClean, county)) {
      unread.push(
        `ambiguous_municipality_missing_type_word:${county.toLowerCase()}|${muniClean.toLowerCase()}`,
      );
      continue;
    }

    const { holder, party } = parsePaConstableName(raw.rawCandidateName);
    if (holder === null) continue;
    const personKey = nameKey(holder.first, holder.last);
    if (!personKey) continue;

    const seatCap = raw.unitKind === 'township' && raw.ward === null && raw.voteFor === 2 ? 2 : 1;

    const normalized: NormalizedWinner = {
      county,
      municipality: muniClean,
      unitKind: raw.unitKind,
      ward: raw.ward ? normalizeWardLabel(raw.ward) : null,
      holder,
      personKey,
      party,
      electionYear: raw.electionYear,
      seatCap,
      officialStatus: raw.officialStatus ?? 'official',
      sourceUrl: raw.sourceUrl,
    };

    allNormalizedWinners.push(normalized);
    const joinKey = `${county.toLowerCase()}|${personKey}`;
    const bucket = winnersByCountyPerson.get(joinKey);
    if (bucket === undefined) winnersByCountyPerson.set(joinKey, [normalized]);
    else bucket.push(normalized);
  }

  type ConfirmedCandidate = {
    readonly county: string;
    readonly placeSeatKey: string;
    readonly seatCap: number;
    readonly confirmed: PaConfirmedPccdConstable;
  };

  const candidates: ConfirmedCandidate[] = [];
  const unmatchedCertified: PccdCertifiedRecord[] = [];
  const matchedCountyPersonKeys = new Set<string>();
  const seenConfirmed = new Set<string>();

  for (const pccd of pccdRecords) {
    const joinKey = `${pccd.county.toLowerCase()}|${pccd.personKey}`;
    const matches = winnersByCountyPerson.get(joinKey);
    if (matches === undefined || matches.length === 0) {
      unmatchedCertified.push(pccd);
      continue;
    }

    // Deduplicate identical municipality/ward across 2021 & 2023 by preferring the newest cycle.
    const byPlace = new Map<string, NormalizedWinner>();
    for (const m of matches) {
      const pKey = `${m.unitKind}|${m.municipality.toLowerCase()}|${(m.ward ?? '').toLowerCase()}`;
      const existing = byPlace.get(pKey);
      if (existing === undefined || m.electionYear > existing.electionYear) {
        byPlace.set(pKey, m);
      }
    }

    if (byPlace.size > 1) {
      unread.push(`ambiguous_pccd_county_join:${joinKey}:${String(byPlace.size)}`);
      continue;
    }

    const winner = [...byPlace.values()][0];
    if (winner === undefined) continue;

    matchedCountyPersonKeys.add(joinKey);
    const placeSeatKey = `${winner.county.toLowerCase()}|${winner.unitKind}|${winner.municipality.toLowerCase()}|${(winner.ward ?? '').toLowerCase()}`;
    const dedupeKey = `${placeSeatKey}|${pccd.personKey}`;
    if (seenConfirmed.has(dedupeKey)) continue;
    seenConfirmed.add(dedupeKey);

    const kindWord = unitKindLabel(winner.unitKind);
    const muniLabel = kindWord !== '' ? `${winner.municipality} ${kindWord}` : winner.municipality;
    const termEnd = String(winner.electionYear + 7);
    const quoteParts = [
      `${winner.county} County`,
      muniLabel,
      ...(winner.ward ? [winner.ward] : []),
      'Constable',
      pccd.holder.full,
      `elected=${String(winner.electionYear)}`,
      ...(pccd.certEnd ? [`cert_end=${pccd.certEnd}`] : []),
    ];

    const row = directoryRow({
      directory: PA_PCCD_CONSTABLES.key,
      unit: {
        state: 'PA',
        name: winner.municipality,
        kind: winner.unitKind,
        county: winner.county,
      },
      officeTitle: 'Constable',
      seat: winner.ward,
      holder: pccd.holder,
      party: winner.party,
      termEnd,
      selection: 'elected',
      sourceUrl: pccd.sourceUrl,
      quote: words(quoteParts.join(' | ')),
      readOn: pccd.readOn,
    });

    candidates.push({
      county: winner.county,
      placeSeatKey,
      seatCap: winner.seatCap,
      confirmed: {
        row,
        certEnd: pccd.certEnd,
        electionYear: winner.electionYear,
        electionSourceUrl: winner.sourceUrl,
      },
    });
  }

  // Enforce municipality/ward seat caps (1 by default; 2 only when first-class township proves 2).
  const byPlaceSeat = new Map<string, ConfirmedCandidate[]>();
  for (const entry of candidates) {
    const bucket = byPlaceSeat.get(entry.placeSeatKey);
    if (bucket === undefined) byPlaceSeat.set(entry.placeSeatKey, [entry]);
    else bucket.push(entry);
  }

  const kept: ConfirmedCandidate[] = [];
  for (const [seatKey, group] of byPlaceSeat.entries()) {
    const cap = group.reduce((acc, g) => Math.max(acc, g.seatCap), 1);
    if (group.length > cap) {
      unread.push(`oversubscribed_constable_seat:${seatKey}:${String(group.length)}`);
      continue;
    }
    kept.push(...group);
  }

  // Enforce per-county sanity ceiling without dropping other counties.
  const byCounty = new Map<string, ConfirmedCandidate[]>();
  for (const entry of kept) {
    const key = entry.county.toLowerCase();
    const bucket = byCounty.get(key);
    if (bucket === undefined) byCounty.set(key, [entry]);
    else bucket.push(entry);
  }

  const confirmed: PaConfirmedPccdConstable[] = [];
  for (const [countyKey, group] of byCounty.entries()) {
    if (group.length > MAX_CONSTABLES_PER_COUNTY) {
      unread.push(`county_cap_exceeded:${countyKey}:${String(group.length)}`);
      continue;
    }
    for (const entry of group) {
      confirmed.push(entry.confirmed);
    }
  }

  const clean = cleanRows(confirmed.map((c) => c.row));
  const cleanRowSet = new Set(clean.rows);
  const cleanConfirmed = confirmed
    .filter((c) => cleanRowSet.has(c.row))
    .sort((a, b) =>
      byteOrder(
        `${(a.row.unit.county ?? a.row.unit.name).toLowerCase()}|${a.row.unit.name.toLowerCase()}|${(a.row.seat ?? '').toLowerCase()}|${(a.row.holder?.full ?? '').toLowerCase()}`,
        `${(b.row.unit.county ?? b.row.unit.name).toLowerCase()}|${b.row.unit.name.toLowerCase()}|${(b.row.seat ?? '').toLowerCase()}|${(b.row.holder?.full ?? '').toLowerCase()}`,
      ),
    );

  // County election winners without PCCD confirmation stay explicitly "last elected", never sitting.
  const lastElectedOnly: PaLastElectedConstable[] = [];
  const seenLastElected = new Set<string>();
  for (const winner of allNormalizedWinners) {
    const joinKey = `${winner.county.toLowerCase()}|${winner.personKey}`;
    if (matchedCountyPersonKeys.has(joinKey)) continue;
    const dedupeKey = `${winner.county.toLowerCase()}|${winner.unitKind}|${winner.municipality.toLowerCase()}|${(winner.ward ?? '').toLowerCase()}|${winner.personKey}`;
    if (seenLastElected.has(dedupeKey)) continue;
    seenLastElected.add(dedupeKey);
    lastElectedOnly.push({
      status: 'last_elected_unconfirmed',
      county: winner.county,
      municipality: winner.municipality,
      unitKind: winner.unitKind,
      ward: winner.ward,
      holder: winner.holder,
      personKey: winner.personKey,
      party: winner.party,
      lastElectedYear: winner.electionYear,
      officialStatus: winner.officialStatus,
      sourceUrl: winner.sourceUrl,
    });
  }

  return {
    rows: cleanConfirmed.map((c) => c.row),
    confirmed: cleanConfirmed,
    unmatchedCertified,
    lastElectedOnly,
    unread: withoutContact(unread),
  };
}

/**
 * Parses the PCCD Constable Finder results HTML into elected certified Constable `DirectoryRow`
 * entries.
 *
 * - Strictly drops deputy constables, inactive/revoked entries, Philadelphia, and all contact PII.
 * - When `countyWinners` are provided, joins PCCD certified records against county election winners
 *   by county and stripped normalized name (`DEM`/`REP`/`DAR` removed).
 * - Never promotes a PCCD record without a municipality or county election match to a holder.
 * - Enforces municipality/ward 1-seat caps and county sanity ceilings.
 */
export function parsePaPccdConstablesHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
  countyWinners?: readonly PaCountyConstableWinner[],
): {
  readonly rows: readonly DirectoryRow[];
  readonly unread: readonly string[];
  readonly skippedDeputies: number;
  readonly unmatchedCertified: readonly PccdCertifiedRecord[];
  readonly lastElectedOnly: readonly PaLastElectedConstable[];
} | null {
  const extracted = extractPaPccdCertifiedRecords(html, source);
  if (extracted === null) return null;

  if (countyWinners !== undefined) {
    const joined = joinPccdWithCountyWinners(extracted.records, countyWinners);
    return {
      rows: joined.rows,
      unread: withoutContact([...extracted.unread, ...joined.unread]),
      skippedDeputies: extracted.skippedDeputies,
      unmatchedCertified: joined.unmatchedCertified,
      lastElectedOnly: joined.lastElectedOnly,
    };
  }

  // Without county election winners, keep ONLY rows that already print an explicit municipality
  // on the PCCD table. County-only PCCD records without a county election result NEVER become
  // holders; they stay in `unmatchedCertified`.
  const unread = [...extracted.unread];
  const unmatchedCertified: PccdCertifiedRecord[] = [];

  type DirectEntry = {
    readonly county: string;
    readonly placeKey: string;
    readonly row: DirectoryRow;
  };

  const candidates: DirectEntry[] = [];
  for (const record of extracted.records) {
    if (record.municipality === null) {
      unmatchedCertified.push(record);
      continue;
    }

    const kindWord = unitKindLabel(record.municipality.kind);
    const muniLabel =
      kindWord !== '' ? `${record.municipality.name} ${kindWord}` : record.municipality.name;
    const quoteParts = [
      `${record.county} County`,
      muniLabel,
      ...(record.municipality.seat ? [record.municipality.seat] : []),
      'Constable',
      record.holder.full,
      ...(record.certEnd ? [`cert_end=${record.certEnd}`] : []),
    ];

    candidates.push({
      county: record.county,
      placeKey: `${record.county.toLowerCase()}|${record.municipality.kind}|${record.municipality.name.toLowerCase()}|${(record.municipality.seat ?? '').toLowerCase()}`,
      row: directoryRow({
        directory: PA_PCCD_CONSTABLES.key,
        unit: {
          state: 'PA',
          name: record.municipality.name,
          kind: record.municipality.kind,
          county: record.county,
        },
        officeTitle: 'Constable',
        seat: record.municipality.seat,
        holder: record.holder,
        selection: 'elected',
        sourceUrl: record.sourceUrl,
        quote: words(quoteParts.join(' | ')),
        readOn: record.readOn,
      }),
    });
  }

  // Enforce municipality/ward 1-seat cap (44 Pa.C.S. §§ 7111-7114).
  const byPlaceSeat = new Map<string, DirectEntry[]>();
  for (const entry of candidates) {
    const bucket = byPlaceSeat.get(entry.placeKey);
    if (bucket === undefined) byPlaceSeat.set(entry.placeKey, [entry]);
    else bucket.push(entry);
  }

  const kept: DirectEntry[] = [];
  for (const [seatKey, group] of byPlaceSeat.entries()) {
    if (group.length > 1) {
      unread.push(`oversubscribed_constable_seat:${seatKey}:${String(group.length)}`);
      continue;
    }
    const only = group[0];
    if (only !== undefined) kept.push(only);
  }

  // Enforce per-county sanity ceiling without dropping other counties.
  const byCounty = new Map<string, DirectEntry[]>();
  for (const entry of kept) {
    const key = entry.county.toLowerCase();
    const bucket = byCounty.get(key);
    if (bucket === undefined) byCounty.set(key, [entry]);
    else bucket.push(entry);
  }

  const rows: DirectoryRow[] = [];
  for (const [countyKey, group] of byCounty.entries()) {
    if (group.length > MAX_CONSTABLES_PER_COUNTY) {
      unread.push(`county_cap_exceeded:${countyKey}:${String(group.length)}`);
      continue;
    }
    for (const entry of group) {
      rows.push(entry.row);
    }
  }

  const clean = cleanRows(rows);
  clean.rows.sort((a, b) =>
    byteOrder(
      `${(a.unit.county ?? a.unit.name).toLowerCase()}|${a.unit.name.toLowerCase()}|${(a.seat ?? '').toLowerCase()}|${(a.holder?.full ?? '').toLowerCase()}`,
      `${(b.unit.county ?? b.unit.name).toLowerCase()}|${b.unit.name.toLowerCase()}|${(b.seat ?? '').toLowerCase()}|${(b.holder?.full ?? '').toLowerCase()}`,
    ),
  );

  return {
    rows: clean.rows,
    unread: withoutContact(unread),
    skippedDeputies: extracted.skippedDeputies,
    unmatchedCertified,
    lastElectedOnly: [],
  };
}

async function streamHtml(
  ctx: RunContext,
  req: {
    readonly url: string;
    readonly method?: 'GET' | 'POST';
    readonly body?: Uint8Array;
    readonly headers?: Readonly<Record<string, string>>;
  },
): Promise<{ readonly html: string; readonly finalUrl: string } | FetchFailure> {
  const chunks: Uint8Array[] = [];
  let total = 0;
  const result = await ctx.fetcher.stream(
    {
      url: req.url,
      class: 'adapter',
      state: 'PA',
      transientStream: true,
      maxBytes: MAX_HTML_BYTES,
      ...(req.method ? { method: req.method } : {}),
      ...(req.body ? { body: req.body } : {}),
      ...(req.headers ? { headers: req.headers } : {}),
    },
    async (body) => {
      for await (const chunk of body) {
        if (!(chunk instanceof Uint8Array) || total + chunk.length > MAX_HTML_BYTES) return 'abort';
        chunks.push(chunk);
        total += chunk.length;
      }
      return 'done';
    },
  );
  if (result.kind !== 'streamed') return failureOf(req.url, result);
  if (result.aborted || result.status !== 200) return { kind: 'fetch_error', url: req.url };
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.length;
  }
  return { html: new TextDecoder('utf-8').decode(merged), finalUrl: result.finalUrl };
}

export type ReadPaPccdOptions = {
  /** Optional 2021/2023 county election winners to join against county-only PCCD records. */
  readonly countyWinners?: readonly PaCountyConstableWinner[];
};

/**
 * Streams the PCCD Constable Finder search form and statewide results table in memory
 * (`transientStream: true`) and returns elected certified constables with zero contact PII.
 * When `options.countyWinners` is supplied, county-only PCCD records are joined to matching
 * county winners after stripping leading party prefixes (`DEM`/`REP`/`DAR`).
 */
export async function readPaPccdConstables(
  ctx: RunContext,
  options?: ReadPaPccdOptions,
): Promise<DirectoryRead> {
  const directory = PA_PCCD_CONSTABLES.key;
  const initial = await streamHtml(ctx, { url: PA_PCCD_CONSTABLES_URL, method: 'GET' });
  if (!('html' in initial)) return readFailure(directory, initial);

  let resultsHtml = initial.html;
  let finalUrl = initial.finalUrl;
  let documents = 1;

  // If the initial GET renders the WebForms search page rather than the results table, replay a
  // blank-filter POST to retrieve the full statewide certified constable listing.
  const directParsed = parsePaPccdConstablesHtml(
    initial.html,
    { sourceUrl: initial.finalUrl, readOn: ctx.today },
    options?.countyWinners,
  );

  if (directParsed === null) {
    const postBody = buildPccdSearchPostBody(initial.html);
    if (postBody === null) return { kind: 'format', directory, url: initial.finalUrl };
    const posted = await streamHtml(ctx, {
      url: initial.finalUrl,
      method: 'POST',
      body: new TextEncoder().encode(postBody),
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
    });
    if (!('html' in posted)) return readFailure(directory, posted);
    resultsHtml = posted.html;
    finalUrl = posted.finalUrl;
    documents = 2;
  }

  const parsed =
    directParsed ??
    parsePaPccdConstablesHtml(
      resultsHtml,
      { sourceUrl: finalUrl, readOn: ctx.today },
      options?.countyWinners,
    );

  if (parsed === null || (parsed.rows.length === 0 && parsed.unmatchedCertified.length === 0)) {
    return { kind: 'format', directory, url: finalUrl };
  }

  const clean = cleanRows(parsed.rows);
  const unreadLines = withoutContact(parsed.unread);
  return {
    kind: 'ok',
    directory,
    rows: clean.rows,
    counts: countsOf(clean.rows, documents, clean.droppedContact, unreadLines.length),
    refused: [],
    failed: [],
    unreadLines,
  };
}
