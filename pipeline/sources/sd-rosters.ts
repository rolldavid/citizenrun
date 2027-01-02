// Special-district board rosters of Texas and Colorado (PIPE-known-bodies step 3).
// Texas: the Comptroller's Special Purpose District Public Information Database, whose open-data
// files give each district's yearly report (name, counties, website) and the board members the
// report names. Colorado: the Department of Local Affairs' list of local governments (name, kind,
// counties, website) and its active local officials, which sit behind an interactive-use page and
// are read only from an owner save (OI-local-fetches). Only names, titles, seats, term dates and
// the district's website are read: phone, email and address columns are never indexed (D-084).
// A director is linked only to the one expanded special-district office it can stand on; every
// other case is counted and listed, never placed by guess.
import type { Readable } from 'node:stream';
import {
  IsoDateSchema,
  NAME_PREFIXES,
  SOURCE_URL_MAX,
  SafeUrlSchema,
  kebab,
  looksPersonal,
  nameKey,
  parseName,
  parseSafeUrl,
  text,
} from '@citizenrun/shared';
import type { FieldMetaRow } from '@citizenrun/shared';
import { z } from 'zod';
import { websiteRequestUrl } from '../crawlers/website-validate.ts';
import { readDelimited } from '../lib/csv.ts';
import type { RunContext } from '../lib/runner.ts';
import { DatasetUnavailableError, openDatasetFile } from './dataset.ts';
import { ensureNewestEdition } from './voteview-edition.ts';

export const SOURCE_IDS = [
  'tx-spdpid',
  'co-dola-local-governments',
  'co-dola-colorado-gov',
] as const;

/** The Comptroller's open-data folder and the three files read. */
export const SPDPID_BASE_URL = 'https://assets.comptroller.texas.gov/open-data-files/';
export const SPDPID_DATASET = 'tx-spdpid';
export const SPDPID_FILES = {
  entity: 'spdpid-entity.csv',
  county: 'spdpid-county.csv',
  relatedParty: 'spdpid-related-party.csv',
} as const;

/** The Department of Local Affairs' public data folder and the two files read. */
export const DOLA_BASE_URL = 'https://storage.googleapis.com/co-publicdata/';
export const DOLA_DATASET = 'co-dola-local-governments';
export const DOLA_FILES = { info: 'lginfo.csv', counties: 'lg2cnty.csv' } as const;
/** The page the Colorado officials are saved from by hand (owner item co-dola-lgis). */
export const DOLA_OFFICIALS_URL = 'https://dola.colorado.gov/dlg_lgis_ui_pu/';

const DATASET_MAX_BYTES = 200_000_000;

export type SdSource = 'tx-spdpid' | 'co-dola' | 'tx-district-directory' | 'tx-district-site';
export type SdState = 'TX' | 'CO';

const SD_SOURCE_ENUM = z.enum([
  'tx-spdpid',
  'co-dola',
  'tx-district-directory',
  'tx-district-site',
]);

/** A term date as the source writes it: a day, or a month when only the month is given. */
export const SdTermDateSchema = z
  .string()
  .regex(/^\d{4}-(0[1-9]|1[0-2])(-(0[1-9]|[12]\d|3[01]))?$/);

const notPersonal = (s: string): boolean => !looksPersonal(s);

/** One special district as a roster names it. */
export const SdDistrictSchema = z.strictObject({
  source: SD_SOURCE_ENUM,
  state: z.enum(['TX', 'CO']),
  /** The Comptroller's public id, or the Department's five-digit LG ID. */
  district_id: z.string().regex(/^[0-9]{1,12}$/),
  name: text(300),
  /** The district kind as the source writes it. */
  kind: text(200).nullable(),
  /**
   * The counties the district lies in; null when it lies in every county of its state (a
   * statewide district), whose placement no county narrows.
   */
  county_geoids: z
    .array(z.string().regex(/^\d{5}$/))
    .max(60)
    .nullable(),
  /** The district's own site, https; null when none is listed or it is not a usable address. */
  website: SafeUrlSchema.nullable(),
  /** The source row the website came from. */
  website_quote: text(1000).nullable(),
  /** The report year the row is from (Texas); null for Colorado. */
  report_year: z.int().min(1990).max(2200).nullable(),
  source_url: SafeUrlSchema,
});
export type SdDistrict = z.infer<typeof SdDistrictSchema>;

/** One board member of a district. No contact field exists in the type. */
export const SdHolderRowSchema = z.strictObject({
  source: SD_SOURCE_ENUM,
  state: z.enum(['TX', 'CO']),
  district_id: z.string().regex(/^[0-9]{1,12}$/),
  district_name: text(300),
  full_name: text(300).refine(notPersonal, 'personal data in a name'),
  first_name: text(100).nullable(),
  middle_name: text(100).nullable(),
  last_name: text(150).nullable(),
  suffix: z.enum(['jr', 'sr', 'ii', 'iii', 'iv', 'v', 'vi']).nullable(),
  /** The officer title as written (President, Director); null when none or only an honorific. */
  title: text(100).refine(notPersonal, 'personal data in a title').nullable(),
  /** The seat, district or position label the source gives; null when it gives none. */
  seat: text(60).nullable(),
  term_start: SdTermDateSchema.nullable(),
  term_end: SdTermDateSchema.nullable(),
  selection: z.enum(['elected', 'appointed']).nullable(),
  report_year: z.int().min(1990).max(2200).nullable(),
  /** Filing or entry date (`YYYY-MM-DD`) when the register records one (e.g. Comptroller `etry_ts`). */
  as_of: IsoDateSchema.optional(),
  source_url: SafeUrlSchema,
  quote: text(1000).refine(notPersonal, 'personal data in a quote'),
  read_on: IsoDateSchema,
});
export type SdHolderRow = z.infer<typeof SdHolderRowSchema>;

/** A file whose header lacks a column the reader needs. The message names the file only. */
export class SdHeaderError extends Error {
  override readonly name = 'SdHeaderError';

  constructor(file: string) {
    super(`${file}: the header lacks a column the reader needs`);
  }
}

type Counts = Record<string, number>;

function bump(counts: Counts, name: string, by = 1): void {
  counts[name] = (counts[name] ?? 0) + by;
}

function collapse(s: string): string {
  return s.replace(/\s+/g, ' ').trim();
}

/** A cell with the source's "no value" spellings read as empty. */
function cell(raw: string | undefined): string {
  const value = collapse(raw ?? '');
  return value === 'NA' || value === 'N/A' || value === 'NULL' ? '' : value;
}

/** Streams a CSV with a header, yielding each record as the named columns only. */
async function* readColumns<K extends string>(
  body: Readable,
  file: string,
  columns: readonly K[],
): AsyncIterable<Record<K, string>> {
  let at: readonly number[] | null = null;
  for await (const { record } of readDelimited(body, {
    delimiter: ',',
    header: true,
    encoding: 'utf8',
  })) {
    if (at === null) {
      const header = record.map((name) => name.trim());
      at = columns.map((column) => header.indexOf(column));
      if (at.some((index) => index === -1)) {
        throw new SdHeaderError(file);
      }
      continue;
    }
    const indexes = at;
    yield Object.fromEntries(
      columns.map((column, i) => [column, cell(record[indexes[i] ?? -1])]),
    ) as Record<K, string>; // built from `columns`, so every key of K is present
  }
}

// ---------------------------------------------------------------------------------------------
// District names, sites and people's names

const NAME_TOKENS: Readonly<Record<string, string>> = {
  mud: 'municipal utility district',
  wcid: 'water control and improvement district',
  fwsd: 'fresh water supply district',
  esd: 'emergency services district',
  mmd: 'municipal management district',
  swcd: 'soil and water conservation district',
  pud: 'public utility district',
  gcd: 'groundwater conservation district',
  gwcd: 'groundwater conservation district',
  uwcd: 'underground water conservation district',
  sud: 'special utility district',
  ud: 'utility district',
  dd: 'drainage district',
  nd: 'navigation district',
  crd: 'conservation and reclamation district',
  mwd: 'municipal water district',
  mid: 'municipal improvement district',
  fd: 'fire district',
  wd: 'water district',
  swd: 'water and sewer district',
  hd: 'hospital district',
  phd: 'public hospital district',
  rfa: 'regional fire authority',
  mpd: 'metropolitan park district',
  prd: 'park and recreation district',
  fpd: 'fire protection district',
  lid: 'levee improvement district',
  wid: 'water improvement district',
  wsd: 'water and sanitation district',
  psd: 'public service district',
  md: 'metropolitan district',
  bid: 'business improvement district',
  gid: 'general improvement district',
  pid: 'public improvement district',
  dda: 'downtown development authority',
  ura: 'urban renewal authority',
  rta: 'regional transportation authority',
  metro: 'metropolitan',
  metrop: 'metropolitan',
  muni: 'municipal',
  mun: 'municipal',
  munic: 'municipal',
  util: 'utility',
  utl: 'utility',
  utils: 'utilities',
  wtr: 'water',
  wat: 'water',
  san: 'sanitation',
  sanit: 'sanitation',
  sew: 'sewer',
  swr: 'sewer',
  rec: 'recreation',
  recr: 'recreation',
  recrn: 'recreation',
  recreat: 'recreation',
  prk: 'park',
  prks: 'parks',
  pk: 'park',
  pks: 'parks',
  mgmt: 'management',
  mgt: 'management',
  hosp: 'hospital',
  hsptl: 'hospital',
  hosptl: 'hospital',
  hsp: 'hospital',
  hlth: 'health',
  med: 'medical',
  svcs: 'services',
  svc: 'service',
  serv: 'service',
  servs: 'services',
  srvc: 'service',
  srvcs: 'services',
  auth: 'authority',
  emerg: 'emergency',
  emer: 'emergency',
  prot: 'protection',
  resc: 'rescue',
  amb: 'ambulance',
  dist: 'district',
  distr: 'district',
  dists: 'districts',
  dst: 'district',
  impr: 'improvement',
  imp: 'improvement',
  improv: 'improvement',
  imprv: 'improvement',
  conserv: 'conservation',
  cons: 'conservation',
  consv: 'conservation',
  conservcy: 'conservancy',
  recl: 'reclamation',
  reclam: 'reclamation',
  cem: 'cemetery',
  cmtry: 'cemetery',
  cemtry: 'cemetery',
  lib: 'library',
  libr: 'library',
  sewr: 'sewer',
  hbr: 'harbor',
  isl: 'island',
  pen: 'peninsula',
  lk: 'lake',
  rvr: 'river',
  cr: 'creek',
  pub: 'public',
  publ: 'public',
  comm: 'commission',
  comn: 'commission',
  dev: 'development',
  devel: 'development',
  hsg: 'housing',
  hous: 'housing',
  trans: 'transportation',
  transp: 'transportation',
  gen: 'general',
  bus: 'business',
  irrig: 'irrigation',
  drain: 'drainage',
  drn: 'drainage',
  drng: 'drainage',
  lev: 'levee',
  nav: 'navigation',
  navig: 'navigation',
  sup: 'supply',
  supp: 'supply',
  sply: 'supply',
  frsh: 'fresh',
  grndwtr: 'groundwater',
  undrgrnd: 'underground',
  fld: 'flood',
  ctrl: 'control',
  cntrl: 'control',
  env: 'environmental',
  spec: 'special',
  ind: 'industrial',
  reg: 'regional',
  assn: 'association',
  assoc: 'association',
  dept: 'department',
  bd: 'board',
  co: 'county',
  cnty: 'county',
  twp: 'township',
  vlg: 'village',
  vil: 'village',
  boro: 'borough',
  ft: 'fort',
  mt: 'mount',
  st: 'saint',
  ste: 'sainte',
  nw: 'northwest',
  ne: 'northeast',
  sw: 'southwest',
  se: 'southeast',
  jct: 'junction',
  hts: 'heights',
  hgts: 'heights',
  spgs: 'springs',
  sprgs: 'springs',
  vly: 'valley',
  crk: 'creek',
  mtn: 'mountain',
  mtns: 'mountains',
  pkwy: 'parkway',
  pkway: 'parkway',
  hwy: 'highway',
  rd: 'road',
  blvd: 'boulevard',
  est: 'estates',
  ctr: 'center',
  cntr: 'center',
  pt: 'point',
};
const DROPPED_NAME_TOKENS: ReadonlySet<string> = new Set(['the', 'no', 'number', 'num', 'of']);
const MULTI_ROMAN: Readonly<Record<string, string>> = {
  ii: '2',
  iii: '3',
  iv: '4',
  vi: '6',
  vii: '7',
  viii: '8',
  ix: '9',
  xi: '11',
  xii: '12',
  xiii: '13',
  xiv: '14',
  xv: '15',
  xvi: '16',
  xvii: '17',
  xviii: '18',
  xix: '19',
  xx: '20',
};
const SINGLE_ROMAN: Readonly<Record<string, string>> = { i: '1', v: '5', x: '10' };
const ROMAN_PRECEDERS: ReadonlySet<string> = new Set([
  'no',
  'number',
  'num',
  'district',
  'dist',
  'distr',
  'metropolitan',
  'metro',
  'area',
  'filing',
  'phase',
  'division',
  'zone',
  'section',
  'unit',
  'subdistrict',
]);

/**
 * A district name in the form the rosters and the Census of Governments listing are compared in:
 * lower-case, apostrophes folded, `&` and word-internal `/` → `and`, `#` and `No.` dropped,
 * common abbreviations (`MUD`, `WCID`, `FWSD`, `ESD`, `PSD`, `MD`, `Dist`, `Co`, `Metro`, `LID`,
 * `Ft`, `Spgs`, `Crk`, `Mtn`) spelt out, leading zeros and Roman numerals normalised, and `the`,
 * `no`, `number` and `of` removed.
 */
export function districtNameKey(name: string): string {
  const prepared = name
    .replace(/['’]/g, '')
    .replace(/(?<=[a-z]{2})\/(?=[a-z]{2})/gi, ' and ')
    .replace(/#/g, ' ')
    .replace(/&/g, ' and ');
  const rawTokens = kebab(prepared).split('-');
  const expanded: string[] = [];
  for (let i = 0; i < rawTokens.length; i += 1) {
    const token = rawTokens[i] ?? '';
    if (token === '') continue;
    if (/^\d+$/.test(token)) {
      expanded.push(String(Number(token)));
      continue;
    }
    const multi = MULTI_ROMAN[token];
    if (multi !== undefined) {
      expanded.push(multi);
      continue;
    }
    const single = SINGLE_ROMAN[token];
    const prev = rawTokens[i - 1] ?? '';
    const next = rawTokens[i + 1] ?? '';
    if (
      single !== undefined &&
      !/^\d+$/.test(next) &&
      (i === rawTokens.length - 1 || ROMAN_PRECEDERS.has(prev))
    ) {
      expanded.push(single);
      continue;
    }
    const mapped = NAME_TOKENS[token];
    if (mapped !== undefined) {
      expanded.push(...mapped.split(' '));
    } else {
      expanded.push(token);
    }
  }
  return expanded.filter((token) => token !== '' && !DROPPED_NAME_TOKENS.has(token)).join(' ');
}

const FALLBACK_SINGULAR: Readonly<Record<string, string>> = {
  counties: 'county',
  parks: 'park',
  services: 'service',
  districts: 'district',
  authorities: 'authority',
  waters: 'water',
  utilities: 'utility',
  supplies: 'supply',
  improvements: 'improvement',
  commissions: 'commission',
  boards: 'board',
};
const FALLBACK_TRAILING_KIND: ReadonlySet<string> = new Set([
  'district',
  'authority',
  'commission',
  'board',
]);
const DOTTED_ACRONYM =
  /\b(?:m\.u\.d|w\.c\.i\.d|f\.w\.s\.d|e\.s\.d|l\.i\.d|u\.d|p\.u\.d|s\.u\.d|m\.m\.d|g\.c\.d|g\.w\.c\.d|u\.w\.c\.d|d\.d|f\.p\.d|s\.w\.c\.d|w\.i\.d|m\.w\.d|c\.r\.d|p\.h\.d|h\.d|f\.d|w\.d|w\.s\.d|r\.f\.a|m\.p\.d|p\.r\.d)\.?/giu;
const GLUED_ACRONYM_NUM =
  /\b(mud|wcid|fwsd|esd|lid|ud|pud|sud|mmd|gcd|gwcd|uwcd|dd|fpd|swcd|wid|mwd|crd|phd|hd|fd|wd|wsd|rfa|mpd|prd)(\d+[a-z]?)\b/giu;

/**
 * Secondary special-district name key used only when exact `districtNameKey` finds zero matches.
 * Collapses dotted acronyms (`M.U.D.` → `MUD`) and glued acronym-numbers (`MUD15` → `MUD 15`),
 * strips parenthetical qualifiers, normalises singular/plural boilerplate and common equivalent
 * service-district wording, joins spaced alphanumeric suffixes (`1 a` → `1a`), and drops a
 * trailing generic organisational noun when at least two identifying tokens remain.
 */
export function districtFallbackKey(name: string): string {
  const withoutParens = name
    .replace(/\s*\([^)]*\)\s*/g, ' ')
    .replace(DOTTED_ACRONYM, (m) => m.replace(/\./g, ''))
    .replace(GLUED_ACRONYM_NUM, '$1 $2')
    .trim();
  const base = districtNameKey(withoutParens !== '' ? withoutParens : name);
  if (base === '') return '';
  let normalized = base
    .split(' ')
    .map((token) => FALLBACK_SINGULAR[token] ?? token)
    .join(' ')
    .replace(/\bfire protection(?:\s+district)?\b/g, 'fire district')
    .replace(/\bfire and rescue(?:\s+(?:district|authority))?\b/g, 'fire district')
    .replace(/\bfire rescue(?:\s+(?:district|authority))?\b/g, 'fire district')
    .replace(/\bsoil(?:\s+and)?\s+water\s+conservation(?:\s+district)?\b/g, 'conservation district')
    .replace(/\bsoil\s+conservation(?:\s+district)?\b/g, 'conservation district')
    .replace(/\bwater and sanitation\b/g, 'water sanitation')
    .replace(/\bwater and sewer\b/g, 'water sewer')
    .replace(/\bpark and recreation\b/g, 'park recreation')
    .replace(/\bfire and rescue\b/g, 'fire rescue')
    .replace(/\b(\d+) ([a-z])(?=$| (?:district|authority|commission|board)\b)/g, '$1$2');
  const tokens = normalized.split(' ').filter((token) => token !== '');
  if (tokens.length >= 3 && FALLBACK_TRAILING_KIND.has(tokens[tokens.length - 1] ?? '')) {
    tokens.pop();
  }
  normalized = tokens.join(' ');
  return normalized;
}

/** Order-independent fallback token bag for pass-3 matching within verified counties. */
function districtTokenBag(name: string): string {
  const tokens = districtFallbackKey(name)
    .split(' ')
    .filter((token) => token !== '' && token !== 'and');
  return tokens.length >= 2 ? [...tokens].sort().join(' ') : '';
}

/** A listed web address as an https site URL; null when it is not a usable address. */
export function siteUrl(raw: string): string | null {
  const value = cell(raw);
  if (value === '' || /@/.test(value) || looksPersonal(value)) {
    return null;
  }
  const request = websiteRequestUrl(value);
  if (request === null) {
    return null;
  }
  const https = request.replace(/^http:/i, 'https:');
  return parseSafeUrl(https, SOURCE_URL_MAX)?.url ?? null;
}

/**
 * Repairs known broken Colorado special-district URL patterns in DOLA `lginfo.csv`:
 * - `www.<sub...>.specialdistrict.org` fails TLS certificate verification; drop `www.`.
 * - Retired management portal host `ccgcolorado.com` dropped its district pages; return null.
 */
export function repairCoDistrictSiteUrl(raw: string): string | null {
  const url = siteUrl(raw);
  if (url === null) return null;
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.toLowerCase();
    if (host === 'ccgcolorado.com' || host.endsWith('.ccgcolorado.com')) {
      return null;
    }
    if (/^www\.[^.]+\.specialdistrict\.org$/iu.test(host)) {
      parsed.hostname = host.slice(4);
      return parseSafeUrl(parsed.toString(), SOURCE_URL_MAX)?.url ?? null;
    }
  } catch {
    return null;
  }
  return url;
}

const SUFFIX_TAIL = /,?\s+(jr|sr|ii|iii|iv|v|vi)\.?$/i;
const NOT_A_NAME = /[0-9@]/;
const VACANT = /^(vacant|vacancy)\b/i;

function isHonorific(s: string): boolean {
  return NAME_PREFIXES.has(s.toLowerCase().replace(/\./g, '').trim());
}

/** Leading honorifics removed from a first name. */
function withoutPrefix(s: string): string {
  const tokens = s.split(' ');
  while (tokens.length > 1 && isHonorific(tokens[0] ?? '')) {
    tokens.shift();
  }
  return tokens.length === 1 && isHonorific(tokens[0] ?? '') ? '' : tokens.join(' ');
}

type NameFields = Pick<
  SdHolderRow,
  'full_name' | 'first_name' | 'middle_name' | 'last_name' | 'suffix'
>;

/**
 * A person's name from the parts a source gives. With a first and a last name the parts are kept
 * as written (an honorific dropped, a suffix moved off the last name); with only a full name, or
 * only one part, the shared name parser splits it. Null when it is no name: empty, vacant, or
 * holding a digit or an `@`.
 */
export function holderName(parts: {
  readonly first: string;
  readonly middle: string;
  readonly last: string;
  readonly full: string;
}): NameFields | null {
  const first = withoutPrefix(collapse(parts.first));
  const middle = collapse(parts.middle);
  const last = collapse(parts.last);
  const given = collapse([first, middle, last].join(' '));
  const full = given === '' ? withoutPrefix(collapse(parts.full)) : given;
  if (full === '' || NOT_A_NAME.test(full) || VACANT.test(full) || looksPersonal(full)) {
    return null;
  }
  const parsed = parseName(full, 'first_last');
  if (first !== '' && last !== '') {
    const bare = last.replace(SUFFIX_TAIL, '');
    return {
      full_name: full,
      first_name: first,
      middle_name: middle === '' ? null : middle,
      last_name: bare === '' ? last : bare,
      suffix: bare === last ? null : parsed.suffix,
    };
  }
  return {
    full_name: full,
    first_name: parsed.first,
    middle_name: parsed.middle,
    last_name: parsed.last,
    suffix: parsed.suffix,
  };
}

/** An officer title as written; null when empty, only an honorific, or holding contact data. */
function officerTitle(raw: string, counts: Counts): string | null {
  const title = collapse(raw);
  if (title === '') {
    return null;
  }
  if (isHonorific(title)) {
    bump(counts, 'honorific_title');
    return null;
  }
  if (looksPersonal(title) || title.length > 100) {
    bump(counts, 'title_dropped');
    return null;
  }
  return title;
}

// ---------------------------------------------------------------------------------------------
// Texas: the Comptroller's files

const ENTITY_COLUMNS = [
  'spd_publ_id',
  'spd_ent_rpt_id',
  'ent_dis_nm',
  'rpt_yr',
  'cnty_cd',
  'wbst_url_tx',
  'ent_ty_tx',
  'etry_ts',
  'ent_sta_cd',
] as const;
const COUNTY_COLUMNS = ['spd_ent_rpt_id', 'cnty_cd'] as const;
/** The related-party columns read: no email, phone, website or address column is among them. */
export const SPDPID_PARTY_COLUMNS = [
  'spd_publ_id',
  'spd_ent_rpt_id',
  'ent_dis_nm',
  'rpt_yr',
  'rp_ty_cd',
  'rp_frst_nm',
  'rp_mid_nm',
  'rp_lst_nm',
  'rp_titl_tx',
] as const;

/** The related-party type of a board member. */
const BOARD_MEMBER = 'BrdMem';

/** One district report of the entity file. */
export type SpdpidReport = {
  readonly publicId: string;
  readonly reportId: string;
  readonly name: string;
  readonly year: number | null;
  readonly countyCode: number | null;
  readonly website: string;
  readonly kind: string;
  readonly enteredAt: string;
  readonly status: string;
};

/** One board member line of the related-party file, with the columns read only. */
export type SpdpidBoardLine = {
  readonly publicId: string;
  readonly reportId: string;
  readonly districtName: string;
  readonly year: number | null;
  readonly first: string;
  readonly middle: string;
  readonly last: string;
  readonly title: string;
};

const PUBLIC_ID = /^[0-9]{1,12}$/;

function yearOf(raw: string): number | null {
  return /^\d{4}$/.test(raw) ? Number(raw) : null;
}

function codeOf(raw: string): number | null {
  return /^\d{1,3}$/.test(raw) ? Number(raw) : null;
}

/** Parses the leading `YYYY-MM-DD` calendar date from a Comptroller `etry_ts` timestamp. */
export function parseSpdpidEntryDate(raw: string): string | null {
  const match = /^(\d{4}-\d{2}-\d{2})(?:$|[T\s])/u.exec(raw.trim());
  const date = match?.[1];
  if (date === undefined) return null;
  const parsed = new Date(`${date}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date
    ? date
    : null;
}

/**
 * Texas Comptroller county codes 154..162 where the Comptroller's alphabetical sort places
 * Madison..Maverick ahead of McCulloch..McMullen, whereas Census county FIPS codes place the
 * three `Mc` counties first (48307, 48309, 48311) ahead of Madison..Maverick (48313..48323).
 */
const TEXAS_COMPTROLLER_MC_GEOIDS: Readonly<Record<number, string>> = Object.freeze({
  154: '48313', // Madison
  155: '48315', // Marion
  156: '48317', // Martin
  157: '48319', // Mason
  158: '48321', // Matagorda
  159: '48323', // Maverick
  160: '48307', // McCulloch
  161: '48309', // McLennan
  162: '48311', // McMullen
});

/**
 * The five-digit county GEOID of a Comptroller county code. Outside codes 154..162 (where the
 * Comptroller lists Madison..Maverick before McCulloch..McMullen), the code is the county's place
 * in the alphabetical list of Texas's 254 counties and Texas county FIPS codes are the odd numbers
 * given in that order, so code n is FIPS 2n − 1. Null for 0 or a code out of range.
 */
export function texasCountyGeoid(code: number | null): string | null {
  if (code === null || !Number.isInteger(code) || code < 1 || code > 254) {
    return null;
  }
  const override = TEXAS_COMPTROLLER_MC_GEOIDS[code];
  if (override !== undefined) {
    return override;
  }
  return `48${String(code * 2 - 1).padStart(3, '0')}`;
}

/** The district reports of the entity file. */
export async function readSpdpidReports(body: Readable): Promise<readonly SpdpidReport[]> {
  const reports: SpdpidReport[] = [];
  for await (const row of readColumns(body, SPDPID_FILES.entity, ENTITY_COLUMNS)) {
    if (!PUBLIC_ID.test(row.spd_publ_id) || row.spd_ent_rpt_id === '' || row.ent_dis_nm === '') {
      continue;
    }
    reports.push({
      publicId: row.spd_publ_id,
      reportId: row.spd_ent_rpt_id,
      name: row.ent_dis_nm,
      year: yearOf(row.rpt_yr),
      countyCode: codeOf(row.cnty_cd),
      website: row.wbst_url_tx,
      kind: row.ent_ty_tx,
      enteredAt: row.etry_ts,
      status: row.ent_sta_cd,
    });
  }
  return reports;
}

/** The county codes of each report, from the county file. */
export async function readSpdpidCounties(
  body: Readable,
): Promise<ReadonlyMap<string, readonly number[]>> {
  const byReport = new Map<string, number[]>();
  for await (const row of readColumns(body, SPDPID_FILES.county, COUNTY_COLUMNS)) {
    const code = codeOf(row.cnty_cd);
    if (row.spd_ent_rpt_id === '' || code === null) {
      continue;
    }
    const list = byReport.get(row.spd_ent_rpt_id) ?? [];
    if (!list.includes(code)) {
      list.push(code);
    }
    byReport.set(row.spd_ent_rpt_id, list);
  }
  return byReport;
}

/** The board member lines of the related-party file; every other party type is skipped. */
export async function readSpdpidBoard(body: Readable): Promise<readonly SpdpidBoardLine[]> {
  const lines: SpdpidBoardLine[] = [];
  for await (const row of readColumns(body, SPDPID_FILES.relatedParty, SPDPID_PARTY_COLUMNS)) {
    if (row.rp_ty_cd !== BOARD_MEMBER || !PUBLIC_ID.test(row.spd_publ_id)) {
      continue;
    }
    lines.push({
      publicId: row.spd_publ_id,
      reportId: row.spd_ent_rpt_id,
      districtName: row.ent_dis_nm,
      year: yearOf(row.rpt_yr),
      first: row.rp_frst_nm,
      middle: row.rp_mid_nm,
      last: row.rp_lst_nm,
      title: row.rp_titl_tx,
    });
  }
  return lines;
}

/** Newer first: the later report year, then the later entry time, then the larger report id. */
function newerReport(a: SpdpidReport, b: SpdpidReport): number {
  return (
    (b.year ?? 0) - (a.year ?? 0) ||
    (a.enteredAt < b.enteredAt ? 1 : a.enteredAt > b.enteredAt ? -1 : 0) ||
    (a.reportId < b.reportId ? 1 : a.reportId > b.reportId ? -1 : 0)
  );
}

export type SdRoster = {
  readonly districts: readonly SdDistrict[];
  readonly holders: readonly SdHolderRow[];
  readonly counts: Readonly<Counts>;
};

/** The board line as the file writes it: district, year, type, name and the title kept. */
function boardQuote(line: SpdpidBoardLine, title: string | null): string {
  const name = collapse([line.first, line.middle, line.last].join(' '));
  return `${line.districtName}, ${line.year === null ? '' : String(line.year)}, ${BOARD_MEMBER}, ${name}, ${title ?? ''}`;
}

/** Newer first among board reports: the later year, then the larger report id. */
function newerBoard(a: SpdpidBoardLine, b: SpdpidBoardLine): number {
  return (
    (b.year ?? 0) - (a.year ?? 0) ||
    (a.reportId < b.reportId ? 1 : a.reportId > b.reportId ? -1 : 0)
  );
}

/**
 * The districts and board members of the Comptroller's files. Each district is read from its
 * latest report (report year, then entry time); its board from the board lines of that report, or
 * when that report names none, of the latest report whose board lines there are. A district whose
 * status is stated and is not ACTIVE is skipped. One person is listed once per district; a title
 * holding contact data is dropped from the row and its quote. A district or board row the schema
 * refuses is counted (`districts_invalid`, `holders_invalid`) and left out; the other rows stand.
 */
export function spdpidRoster(input: {
  readonly reports: readonly SpdpidReport[];
  readonly counties: ReadonlyMap<string, readonly number[]>;
  readonly board: readonly SpdpidBoardLine[];
  readonly readOn: string;
}): SdRoster {
  const counts: Counts = {};
  const latest = new Map<string, SpdpidReport>();
  const reportById = new Map<string, SpdpidReport>();
  for (const report of input.reports) {
    reportById.set(report.reportId, report);
    const seen = latest.get(report.publicId);
    if (seen === undefined || newerReport(report, seen) < 0) {
      latest.set(report.publicId, report);
    }
  }
  const boardByReport = new Map<string, SpdpidBoardLine[]>();
  for (const line of input.board) {
    const list = boardByReport.get(line.reportId) ?? [];
    list.push(line);
    boardByReport.set(line.reportId, list);
  }
  const boardOf = new Map<string, SpdpidBoardLine[]>();
  for (const line of input.board) {
    const list = boardOf.get(line.publicId) ?? [];
    list.push(line);
    boardOf.set(line.publicId, list);
  }

  const relatedUrl = `${SPDPID_BASE_URL}${SPDPID_FILES.relatedParty}`;
  const entityUrl = `${SPDPID_BASE_URL}${SPDPID_FILES.entity}`;
  const districts: SdDistrict[] = [];
  const holders: SdHolderRow[] = [];
  const ids = [...latest.keys()].sort((a, b) => Number(a) - Number(b));
  for (const id of ids) {
    const report = latest.get(id);
    if (report === undefined) continue;
    if (report.status !== '' && report.status.toUpperCase() !== 'ACTIVE') {
      bump(counts, 'districts_inactive');
      continue;
    }
    bump(counts, 'districts');
    const codes = [...(input.counties.get(report.reportId) ?? [])];
    if (report.countyCode !== null && !codes.includes(report.countyCode)) {
      codes.unshift(report.countyCode);
    }
    const geoids = [...new Set(codes.map(texasCountyGeoid).filter((g): g is string => g !== null))];
    const website = siteUrl(report.website);
    const year = report.year === null ? '' : String(report.year);
    const district = SdDistrictSchema.safeParse({
      source: 'tx-spdpid',
      state: 'TX',
      district_id: id,
      name: report.name,
      kind: report.kind === '' ? null : report.kind,
      county_geoids: geoids,
      website,
      website_quote:
        website === null ? null : `${report.name}, ${year}: wbst_url_tx ${report.website}`,
      report_year: report.year,
      source_url: entityUrl,
    });
    if (!district.success) {
      bump(counts, 'districts_invalid');
      continue;
    }
    if (website !== null) bump(counts, 'districts_with_site');
    districts.push(district.data);

    let lines = boardByReport.get(report.reportId) ?? [];
    if (lines.length === 0) {
      const [fallback] = [...(boardOf.get(id) ?? [])].sort(newerBoard);
      if (fallback === undefined) {
        bump(counts, 'districts_without_board');
        continue;
      }
      bump(counts, 'board_from_earlier_report');
      lines = boardByReport.get(fallback.reportId) ?? [];
    }
    const seen = new Set<string>();
    for (const line of lines) {
      bump(counts, 'board_lines');
      const name = holderName({
        first: line.first,
        middle: line.middle,
        last: line.last,
        full: '',
      });
      if (name === null) {
        bump(counts, 'not_a_name');
        continue;
      }
      const key = nameKey(name.first_name, name.last_name) ?? name.full_name.toLowerCase();
      if (seen.has(key)) {
        bump(counts, 'duplicate_holder');
        continue;
      }
      seen.add(key);
      const title = officerTitle(line.title, counts);
      const quote = boardQuote(line, title);
      if (looksPersonal(quote)) {
        bump(counts, 'personal_data_dropped');
        continue;
      }
      const lineReport = reportById.get(line.reportId);
      const rawAsOf = parseSpdpidEntryDate(lineReport?.enteredAt ?? '');
      const asOf = rawAsOf !== null && rawAsOf <= input.readOn ? rawAsOf : null;
      const holder = SdHolderRowSchema.safeParse({
        source: 'tx-spdpid',
        state: 'TX',
        district_id: id,
        district_name: report.name,
        ...name,
        title,
        seat: null,
        term_start: null,
        term_end: null,
        selection: null,
        report_year: lineReport?.year ?? line.year,
        ...(asOf === null ? {} : { as_of: asOf }),
        source_url: relatedUrl,
        quote,
        read_on: input.readOn,
      });
      if (!holder.success) {
        bump(counts, 'holders_invalid');
        continue;
      }
      holders.push(holder.data);
      bump(counts, 'holders');
    }
  }
  return { districts, holders, counts };
}

// ---------------------------------------------------------------------------------------------
// Colorado: the Department of Local Affairs' files and officials

const INFO_COLUMNS = [
  'LG_ID',
  'DLGNAME',
  'TYPENAME',
  'TYPE_CATEGORY',
  'DESCRIPTION',
  'URL',
] as const;
const LG_COUNTY_COLUMNS = ['LG_ID', 'COUNTY', 'END_DATE'] as const;

/** Type categories that are not special districts: general-purpose governments and schools. */
const NOT_SPECIAL: ReadonlySet<string> = new Set(['Municipality', 'County', 'School']);

const LG_ID = /^\d{1,5}$/;
const COUNTY_CODE = /^0*[1-9]\d{0,2}$/;

export type DolaGovernment = {
  readonly lgId: string;
  readonly name: string;
  readonly typeName: string;
  readonly category: string;
  readonly status: string;
  readonly url: string;
  readonly prevName?: string | null;
};

/** The local governments of the Department's list. */
export async function readDolaGovernments(body: Readable): Promise<readonly DolaGovernment[]> {
  const rows: DolaGovernment[] = [];
  let at: readonly number[] | null = null;
  let prevNameIdx = -1;
  for await (const { record } of readDelimited(body, {
    delimiter: ',',
    header: true,
    encoding: 'utf8',
  })) {
    if (at === null) {
      const header = record.map((name) => name.trim());
      at = INFO_COLUMNS.map((column) => header.indexOf(column));
      if (at.some((index) => index === -1)) {
        throw new SdHeaderError(DOLA_FILES.info);
      }
      prevNameIdx = header.indexOf('PREV_NAME');
      continue;
    }
    const readCol = (i: number): string => cell(record[at?.[i] ?? -1]);
    const lgId = readCol(0);
    const dlgName = readCol(1);
    if (!LG_ID.test(lgId) || dlgName === '') continue;
    const prevName = prevNameIdx >= 0 ? cell(record[prevNameIdx]) : '';
    rows.push({
      lgId: lgId.padStart(5, '0'),
      name: dlgName,
      typeName: readCol(2),
      category: readCol(3),
      status: readCol(4),
      url: readCol(5),
      ...(prevName !== '' ? { prevName } : {}),
    });
  }
  return rows;
}

/** The current counties of each local government: rows with no end date. */
export async function readDolaCounties(
  body: Readable,
): Promise<ReadonlyMap<string, readonly string[]>> {
  const byId = new Map<string, string[]>();
  for await (const row of readColumns(body, DOLA_FILES.counties, LG_COUNTY_COLUMNS)) {
    if (!LG_ID.test(row.LG_ID) || !COUNTY_CODE.test(row.COUNTY) || row.END_DATE !== '') continue;
    const lgId = row.LG_ID.padStart(5, '0');
    const list = byId.get(lgId) ?? [];
    const geoid = `08${row.COUNTY.padStart(3, '0')}`;
    if (!list.includes(geoid)) list.push(geoid);
    byId.set(lgId, list);
  }
  return byId;
}

/** Colorado's counties: the TIGER/Line 2026 county layer has 64 with state FIPS 08. */
export const COLORADO_COUNTY_COUNT = 64;

export type DolaInactiveDistrict = {
  readonly lgId: string;
  readonly name: string;
  readonly typeName: string;
  readonly status: string;
  readonly countyGeoids: readonly string[];
  readonly prevName?: string | null;
};

/**
 * Classifies Colorado DOLA special districts from `lginfo.csv` by their `DESCRIPTION` status
 * column (`Active` vs `Inactive`, `Dissolved`, or any other non-Active status). General-purpose
 * municipalities, counties, and school districts are excluded.
 */
export function dolaSpecialDistrictStatus(input: {
  readonly governments: readonly DolaGovernment[];
  readonly counties: ReadonlyMap<string, readonly string[]>;
}): {
  readonly active: readonly DolaInactiveDistrict[];
  readonly inactive: readonly DolaInactiveDistrict[];
} {
  const active: DolaInactiveDistrict[] = [];
  const inactive: DolaInactiveDistrict[] = [];
  const sorted = [...input.governments].sort((a, b) => (a.lgId < b.lgId ? -1 : 1));
  for (const government of sorted) {
    if (NOT_SPECIAL.has(government.category) || government.category === '') {
      continue;
    }
    const status = government.status.trim();
    if (status === '') continue;
    const entry: DolaInactiveDistrict = {
      lgId: government.lgId,
      name: government.name,
      typeName: government.typeName,
      status,
      countyGeoids: [...new Set(input.counties.get(government.lgId) ?? [])].sort(),
      ...(government.prevName ? { prevName: government.prevName } : {}),
    };
    if (status === 'Active') {
      active.push(entry);
    } else {
      inactive.push(entry);
    }
  }
  return { active, inactive };
}

/**
 * The active special districts of the Department's list, with their current counties and sites. A
 * district whose current counties are all 64 of Colorado's (an authority its member governments
 * hold statewide) is statewide: its `county_geoids` is null. A row the schema refuses is counted as
 * `districts_invalid` and left out; the other rows stand.
 */
export function dolaDistricts(input: {
  readonly governments: readonly DolaGovernment[];
  readonly counties: ReadonlyMap<string, readonly string[]>;
}): { readonly districts: readonly SdDistrict[]; readonly counts: Readonly<Counts> } {
  const counts: Counts = {};
  const infoUrl = `${DOLA_BASE_URL}${DOLA_FILES.info}`;
  const districts: SdDistrict[] = [];
  const sorted = [...input.governments].sort((a, b) => (a.lgId < b.lgId ? -1 : 1));
  for (const government of sorted) {
    if (NOT_SPECIAL.has(government.category) || government.category === '') {
      continue;
    }
    if (government.status !== 'Active') {
      bump(counts, 'districts_inactive');
      continue;
    }
    bump(counts, 'districts');
    const website = repairCoDistrictSiteUrl(government.url);
    const own = [...new Set(input.counties.get(government.lgId) ?? [])].sort();
    const statewide = own.length === COLORADO_COUNTY_COUNT;
    const district = SdDistrictSchema.safeParse({
      source: 'co-dola',
      state: 'CO',
      district_id: government.lgId,
      name: government.name,
      kind: government.typeName === '' ? null : government.typeName,
      county_geoids: statewide ? null : own,
      website,
      website_quote: website === null ? null : `LG_ID ${government.lgId}: URL ${government.url}`,
      report_year: null,
      source_url: infoUrl,
    });
    if (!district.success) {
      bump(counts, 'districts_invalid');
      continue;
    }
    if (statewide) bump(counts, 'districts_statewide');
    if (website !== null) bump(counts, 'districts_with_site');
    districts.push(district.data);
  }
  return { districts, counts };
}

/** The columns of an officials table, by the labels a header may give them (folded). */
const OFFICIALS_LABELS = {
  lgId: ['lg id', 'lgid', 'lg_id', 'local government id'],
  government: [
    'local government',
    'government',
    'government name',
    'entity',
    'entity name',
    'lg name',
    'dlgname',
    'jurisdiction',
  ],
  full: ['name', 'official', 'official name', 'full name', 'officials name'],
  first: ['first name', 'first'],
  middle: ['middle name', 'middle', 'middle initial', 'mi'],
  last: ['last name', 'last'],
  title: ['title', 'position', 'office', 'official title', 'position title'],
  seat: ['seat', 'seat number', 'director district', 'subdistrict'],
  termStart: ['term start', 'term begins', 'term begin', 'term start date', 'term beginning'],
  termEnd: [
    'term end',
    'term ends',
    'term expires',
    'term expiration',
    'term end date',
    'term expiration date',
    'expiration date',
    'term expire',
  ],
  selection: [
    'elected or appointed',
    'elected appointed',
    'elected/appointed',
    'method of selection',
    'selection',
  ],
} as const;
type OfficialsColumn = keyof typeof OFFICIALS_LABELS;

function foldLabel(s: string): string {
  return collapse(s.toLowerCase().replace(/[^a-z0-9/ ]/g, ' '));
}

/** Titles of staff, counsel and agents, who are not members of the board. */
const NON_MEMBER_TITLE =
  /\b(?:manager|attorney|counsel|accountant|auditor|engineer|clerk|administrator|contact|staff|agent|consultant|bookkeeper)\b/i;

const MONTH_NAMES = [
  'january',
  'february',
  'march',
  'april',
  'may',
  'june',
  'july',
  'august',
  'september',
  'october',
  'november',
  'december',
] as const;

/** The month a written month name or its abbreviation of three or more letters names. */
function monthNumber(word: string | undefined): number | null {
  const w = (word ?? '').toLowerCase();
  if (w.length < 3) return null;
  const index = MONTH_NAMES.findIndex((name) => name.startsWith(w));
  return index === -1 ? null : index + 1;
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function validDay(y: number, m: number, d: number): string | null {
  const at = new Date(Date.UTC(y, m - 1, d));
  return at.getUTCFullYear() === y && at.getUTCMonth() === m - 1 && at.getUTCDate() === d
    ? `${String(y)}-${pad2(m)}-${pad2(d)}`
    : null;
}

/**
 * A term date as written: `YYYY-MM-DD`, `M/D/YYYY`, `Month D, YYYY` give a day; `Month YYYY` and
 * `M/YYYY` a month. Anything else (a two-digit year, a year alone) is not read.
 */
export function termDate(raw: string): string | null {
  const s = collapse(raw);
  let m = /^(\d{4})-(\d{2})-(\d{2})(?:[ T].*)?$/.exec(s);
  if (m !== null) return validDay(Number(m[1]), Number(m[2]), Number(m[3]));
  m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(s);
  if (m !== null) return validDay(Number(m[3]), Number(m[1]), Number(m[2]));
  m = /^([A-Za-z]{3,9})\.?\s+(\d{1,2}),?\s+(\d{4})$/.exec(s);
  if (m !== null) {
    const month = monthNumber(m[1]);
    return month === null ? null : validDay(Number(m[3]), month, Number(m[2]));
  }
  m = /^([A-Za-z]{3,9})\.?,?\s+(\d{4})$/.exec(s);
  if (m !== null) {
    const month = monthNumber(m[1]);
    return month === null ? null : `${m[2] ?? ''}-${pad2(month)}`;
  }
  m = /^(\d{1,2})\/(\d{4})$/.exec(s);
  if (m !== null) {
    const month = Number(m[1]);
    return month >= 1 && month <= 12 ? `${m[2] ?? ''}-${pad2(month)}` : null;
  }
  return null;
}

function selectionOf(raw: string): SdHolderRow['selection'] {
  const s = raw.toLowerCase();
  const elected = /\belect/.test(s);
  const appointed = /\bappoint/.test(s);
  return elected === appointed ? null : elected ? 'elected' : 'appointed';
}

export type DolaOfficialsResult =
  | {
      readonly format: 'ok';
      readonly holders: readonly SdHolderRow[];
      /** Governments the table names that are not an active special district of the list. */
      readonly unplaced: readonly string[];
      readonly counts: Readonly<Counts>;
    }
  | { readonly format: 'unknown_header'; readonly counts: Readonly<Counts> };

/**
 * The board members of an owner-saved officials table (a delimited export of the Department's
 * active local officials). Columns are found by their header labels; only the name, title, seat,
 * term and selection columns are read, so a phone, email or address column never is. A table
 * with no name column, or with neither an LG ID nor a government column, is `unknown_header` and
 * gives nothing. A row is placed on a district by its LG ID, else by its government's name when
 * exactly one listed district has that name.
 */
export async function readDolaOfficials(
  body: Readable,
  opts: {
    readonly districts: readonly SdDistrict[];
    readonly sourceUrl: string;
    readonly readOn: string;
    readonly delimiter?: ',' | '|' | ';';
  },
): Promise<DolaOfficialsResult> {
  const counts: Counts = {};
  const byId = new Map(
    opts.districts.filter((d) => d.state === 'CO').map((d) => [d.district_id, d]),
  );
  const byName = new Map<string, SdDistrict[]>();
  for (const district of byId.values()) {
    const key = districtNameKey(district.name);
    byName.set(key, [...(byName.get(key) ?? []), district]);
  }
  const sourceUrl = SafeUrlSchema.parse(opts.sourceUrl);
  let at: Partial<Record<OfficialsColumn, number>> | null = null;
  const holders: SdHolderRow[] = [];
  const unplaced = new Set<string>();
  const seen = new Set<string>();
  for await (const { record } of readDelimited(body, {
    delimiter: opts.delimiter ?? ',',
    header: true,
    encoding: 'utf8',
  })) {
    if (at === null) {
      const header = record.map(foldLabel);
      const found: Partial<Record<OfficialsColumn, number>> = {};
      for (const column of Object.keys(OFFICIALS_LABELS) as OfficialsColumn[]) {
        // the keys of a const table
        const labels: readonly string[] = OFFICIALS_LABELS[column];
        const index = header.findIndex((label) => labels.includes(label));
        if (index !== -1) found[column] = index;
      }
      const hasName = found.full !== undefined || found.last !== undefined;
      const hasUnit = found.lgId !== undefined || found.government !== undefined;
      if (!hasName || !hasUnit) {
        return { format: 'unknown_header', counts };
      }
      at = found;
      continue;
    }
    const columns = at;
    const read = (column: OfficialsColumn): string => {
      const index = columns[column];
      return index === undefined ? '' : cell(record[index]);
    };
    bump(counts, 'rows');
    const rawId = read('lgId');
    const lgId = /^\d{1,5}$/.test(rawId) ? rawId.padStart(5, '0') : '';
    const government = read('government');
    let district = lgId === '' ? undefined : byId.get(lgId);
    if (district === undefined && government !== '') {
      const named = byName.get(districtNameKey(government)) ?? [];
      district = named.length === 1 ? named[0] : undefined;
    }
    if (district === undefined) {
      bump(counts, 'district_unknown');
      if (government !== '' && !looksPersonal(government)) unplaced.add(government);
      continue;
    }
    const rawTitle = read('title');
    if (NON_MEMBER_TITLE.test(rawTitle)) {
      bump(counts, 'non_member');
      continue;
    }
    const name = holderName({
      first: read('first'),
      middle: read('middle'),
      last: read('last'),
      full: read('full'),
    });
    if (name === null) {
      bump(counts, 'not_a_name');
      continue;
    }
    const key = `${district.district_id}|${nameKey(name.first_name, name.last_name) ?? name.full_name.toLowerCase()}`;
    if (seen.has(key)) {
      bump(counts, 'duplicate_holder');
      continue;
    }
    seen.add(key);
    const rawSeat = read('seat');
    const seat = rawSeat === '' || rawSeat.length > 60 || looksPersonal(rawSeat) ? null : rawSeat;
    const rawStart = read('termStart');
    const rawEnd = read('termEnd');
    const termStart = rawStart === '' ? null : termDate(rawStart);
    const termEnd = rawEnd === '' ? null : termDate(rawEnd);
    if ((rawStart !== '' && termStart === null) || (rawEnd !== '' && termEnd === null)) {
      bump(counts, 'date_unread');
    }
    const title = officerTitle(rawTitle, counts);
    const quote = [
      district.name,
      name.full_name,
      title ?? '',
      seat ?? '',
      rawStart,
      rawEnd,
      read('selection'),
    ]
      .filter((part) => part !== '')
      .join(', ');
    if (looksPersonal(quote)) {
      bump(counts, 'personal_data_dropped');
      continue;
    }
    const holder = SdHolderRowSchema.safeParse({
      source: 'co-dola',
      state: 'CO',
      district_id: district.district_id,
      district_name: district.name,
      ...name,
      title,
      seat,
      term_start: termStart,
      term_end: termEnd,
      selection: selectionOf(read('selection')),
      report_year: null,
      source_url: sourceUrl,
      quote,
      read_on: opts.readOn,
    });
    if (!holder.success) {
      bump(counts, 'holders_invalid');
      continue;
    }
    holders.push(holder.data);
    bump(counts, 'holders');
  }
  if (at === null) {
    return { format: 'unknown_header', counts };
  }
  return { format: 'ok', holders, unplaced: [...unplaced].sort(), counts };
}

// ---------------------------------------------------------------------------------------------
// Linking to expanded special-district offices

/** A special-district unit of the state, as stage 4 expands it. */
export type SdUnit = {
  readonly key: string;
  readonly name: string;
  readonly countyGeoid: string | null;
};

/** An expanded office of a special-district unit. */
export type SdOffice = {
  readonly slug: string;
  readonly jurisdictionKey: string;
  readonly officeTypeId: string;
  /** A Census listing county can contradict a match, never establish a new one. */
  readonly countyGeoid: string | null;
  /** The stage 4 office and its reference must agree before any holder can be placed. */
  readonly inventory: 'modeled' | 'placeholder' | 'conflict';
  /** The office's seat label; null for none. */
  readonly label: string | null;
  /** True when `label` came only from a numbered district name (`Emergency Services District 6`). */
  readonly jurisdictionDistrictLabel?: boolean;
};

export type SdUnmatchedReason =
  | 'no_unit'
  | 'ambiguous_unit'
  | 'verify_inventory'
  | 'verify_geography'
  | 'verify_election_and_seats'
  | 'no_office'
  | 'seat_unknown'
  | 'stale_report'
  | 'term_ended'
  | 'not_started';

export type SdLink = {
  readonly holder: SdHolderRow;
  readonly unitKey: string;
  readonly officeSlug: string;
  /** The seat label the holder stands on, when the source gives one. */
  readonly seatLabel: string | null;
};

/** A director or district that was not placed, for the review list. */
export type SdUnmatched = {
  readonly source: SdSource;
  readonly districtId: string;
  readonly districtName: string;
  readonly reason: SdUnmatchedReason;
} & (
  | { readonly holderName: null }
  | {
      readonly holderName: string;
      readonly officeSlug: string | null;
      readonly seat: string | null;
      readonly sourceUrl: string;
    }
);

export type SdLinkResult = {
  readonly links: readonly SdLink[];
  /** The unit each district stands for, by `<source>:<district id>`. */
  readonly districtUnits: ReadonlyMap<string, string>;
  readonly unmatched: readonly SdUnmatched[];
  readonly counts: Readonly<Counts>;
};

/** A report older than the year before today's no longer names a current board. */
export const SD_REPORT_MAX_AGE_YEARS = 1;

/** Maximum age (in days) of a dated Texas Comptroller filing on an unsized placeholder board. */
const TX_PLACEHOLDER_FILING_MAX_DAYS = 420;

/** Special-district governing-board office types eligible for unsized placeholder seating. */
const PLACEHOLDER_SD_OFFICE_TYPES: ReadonlySet<string> = new Set([
  'water-district-board',
  'fire-district-board',
  'hospital-district-board',
  'special-district-other',
]);

/**
 * Texas Comptroller SPDPID IDs of verified voter-elected special-law hospital, groundwater,
 * navigation/port, and combined-powers districts (Tex. Spec. Dist. Local Laws Code). Appointed
 * boards (e.g. Chapter 281 county hospitals) and landowner/conditioned-vote districts are excluded.
 */
export const TX_SPECIAL_ACT_ELECTED_SPDPID_IDS: ReadonlySet<string> = new Set([
  '103225518',
  '103225520',
  '103225521',
  '103225522',
  '103225528',
  '103225529',
  '103225531',
  '103225543',
  '103225544',
  '103225548',
  '103225556',
  '103225565',
  '103225577',
  '103225584',
  '103225595',
  '103225597',
  '103225608',
  '103225627',
  '103225632',
  '103225648',
  '103225654',
  '103225666',
  '103225679',
  '103225684',
  '103225688',
  '103225693',
  '103225694',
  '103225702',
  '103225703',
  '103225718',
  '103225728',
  '103225729',
  '103225736',
  '103225782',
  '103225793',
  '103225809',
  '103225820',
  '103225833',
  '103225835',
  '103225847',
  '103225852',
  '103225860',
  '103225872',
  '103225873',
  '103225883',
  '103225904',
  '103225920',
  '103225944',
  '103226160',
  '103226209',
  '103226367',
  '103226368',
  '103226372',
  '103226382',
  '103226384',
  '103226386',
  '103226388',
  '103226389',
  '103226391',
  '103226395',
  '103226443',
  '103226456',
  '103226461',
  '103226463',
  '103226464',
  '103226502',
  '103226550',
  '103226566',
  '103226663',
  '103226672',
  '103226716',
  '103226734',
  '103226753',
  '103226850',
  '103226880',
  '103226888',
  '103226936',
  '103226950',
  '103227001',
  '103227064',
  '103227175',
  '103227211',
  '103227212',
  '103227232',
  '103227261',
  '103227270',
  '103227355',
  '103227411',
  '103227485',
  '103227490',
  '103227502',
  '103227523',
  '103227562',
  '103227590',
  '103227592',
  '103227609',
  '103227610',
  '103227611',
  '103227613',
  '103227640',
  '103227650',
  '103227687',
  '103227779',
  '103227893',
  '103227945',
  '103228086',
  '103228221',
  '103228313',
  '103228578',
  '103228696',
]);

/**
 * Single-county Texas Emergency Services Districts whose boards are elected under
 * Tex. Health & Safety Code § 775.0345 (Harris, Orange, and Smith counties). All other
 * single-county ESDs have boards appointed by the county commissioners court (§ 775.034),
 * whereas multi-county ESDs elect their boards (§ 775.035).
 */
const ELECTED_TX_SINGLE_COUNTY_ESD_GEOIDS: ReadonlySet<string> = new Set([
  '48201', // Harris County
  '48361', // Orange County
  '48423', // Smith County
]);

/**
 * Texas Comptroller district kinds whose boards are elected by general voters under general law
 * (never appointed boards such as Chapter 281 county hospital districts, river authorities,
 * management districts, transit/tollway/mobility/housing authorities, or landowner-only districts).
 */
const ELECTED_TX_GENERAL_LAW_KINDS: readonly RegExp[] = [
  /^\s*municipal\s+utility\s+district\s*$/iu, // Tex. Water Code § 54.102
  /^\s*water\s+control\s+(?:and|&)\s+improvement\s+district\s*$/iu, // Tex. Water Code § 51.071
  /^\s*fresh\s+water\s+supply\s+district\s*$/iu, // Tex. Water Code § 53.062
  /^\s*special\s+utility\s+district\s*$/iu, // Tex. Water Code § 65.101
  /^\s*library\s+district\s*$/iu, // Tex. Local Gov't Code § 326.043
];

const TX_SD_SOURCES: ReadonlySet<SdSource> = new Set([
  'tx-spdpid',
  'tx-district-directory',
  'tx-district-site',
]);

function isStatutorilyElectedTxDistrict(district: SdDistrict | undefined): boolean {
  if (district === undefined || !TX_SD_SOURCES.has(district.source)) {
    return false;
  }
  if (TX_SPECIAL_ACT_ELECTED_SPDPID_IDS.has(district.district_id)) {
    return true;
  }
  if (district.kind === null) {
    return false;
  }
  const kind = district.kind.trim();
  if (ELECTED_TX_GENERAL_LAW_KINDS.some((pattern) => pattern.test(kind))) {
    return true;
  }
  if (/^\s*emergency\s+services?\s+district\s*$/iu.test(kind)) {
    const counties = district.county_geoids;
    if (counties === null || counties.length === 0) return false;
    if (counties.length > 1) return true;
    return ELECTED_TX_SINGLE_COUNTY_ESD_GEOIDS.has(counties[0] ?? '');
  }
  return false;
}

/**
 * Resolves a Texas special-district term end date (`YYYY-MM-DD` or even-year `YYYY-05`/`YYYY-11`)
 * to an exact ISO calendar date. Even-year May terms map to Texas's uniform May election date
 * (first Saturday in May, Tex. Elec. Code § 41.001(a)(1)), and even-year November terms map to
 * the uniform November election date (first Tuesday after the first Monday in November,
 * § 41.001(a)(2)). Non-uniform month-only dates return null.
 */
export function resolveTxDistrictTermEnd(termEnd: string | null | undefined): string | null {
  if (termEnd === null || termEnd === undefined) return null;
  const trimmed = termEnd.trim();
  if (IsoDateSchema.safeParse(trimmed).success) return trimmed;
  const ym = /^(\d{4})-(05|11)$/u.exec(trimmed);
  if (ym === null) return null;
  const year = Number(ym[1]);
  const month = Number(ym[2]);
  if (year < 1990 || year > 2200 || year % 2 !== 0) return null;
  if (month === 5) {
    // First Saturday in May.
    const firstDow = new Date(Date.UTC(year, 4, 1)).getUTCDay();
    const day = 1 + ((6 - firstDow + 7) % 7);
    return `${String(year)}-05-${String(day).padStart(2, '0')}`;
  }
  // First Tuesday after the first Monday in November.
  const firstDow = new Date(Date.UTC(year, 10, 1)).getUTCDay();
  const firstMonday = 1 + ((1 - firstDow + 7) % 7);
  const tuesday = firstMonday + 1;
  return `${String(year)}-11-${String(tuesday).padStart(2, '0')}`;
}

/**
 * Verified Texas state-file-name to Census unit-key aliases for districts whose state filing name
 * differs from the Census listing spelling (misspellings, Conservancy vs Conservation, omitted
 * County word, or historical name variants). Excludes every annexed, appointed, or stale-filing
 * district held out of publication.
 */
export type TxDistrictNameAlias = {
  readonly stateName: string;
  readonly countyGeoid: string;
  readonly unitKey: string;
};

export const TX_DISTRICT_NAME_ALIASES: readonly TxDistrictNameAlias[] = Object.freeze([
  // 39 empty boards from verified Texas district alias pairs (excluding all HOLD rows)
  {
    stateName: 'Siena Municipal Utility District #1',
    countyGeoid: '48491',
    unitKey: 'census:237100',
  },
  {
    stateName: 'Siena Municipal Utility District No. 1',
    countyGeoid: '48491',
    unitKey: 'census:237100',
  },
  {
    stateName: 'Guadalupe County Groundwater Conservation District',
    countyGeoid: '48187',
    unitKey: 'census:195166',
  },
  {
    stateName: 'Hays Trinity Groundwater Conservation District',
    countyGeoid: '48209',
    unitKey: 'census:215963',
  },
  {
    stateName: 'Fort Bend Municipal Utility District #151',
    countyGeoid: '48157',
    unitKey: 'census:218506',
  },
  {
    stateName: 'Fort Bend Municipal Utility District #161',
    countyGeoid: '48157',
    unitKey: 'census:218508',
  },
  {
    stateName: 'Waller-Harris Emergency Services Distict #200',
    countyGeoid: '48473',
    unitKey: 'census:247126',
  },
  {
    stateName: 'Waller-Harris Emergency Services Distict #200',
    countyGeoid: '48201',
    unitKey: 'census:247126',
  },
  {
    stateName: 'Utopia Vanderpool Emergency SErvices DEistrict #1',
    countyGeoid: '48463',
    unitKey: 'census:247009',
  },
  {
    stateName: 'Utopia Vanderpool Emergency SErvices DEistrict #1',
    countyGeoid: '48019',
    unitKey: 'census:247009',
  },
  {
    stateName: 'Texana Groundwater Conservation District',
    countyGeoid: '48239',
    unitKey: 'census:215957',
  },
  {
    stateName: 'Refugio Groundwater Conservation District',
    countyGeoid: '48391',
    unitKey: 'census:215956',
  },
  {
    stateName: 'Woodcreek Reserve Muncipal Utility District',
    countyGeoid: '48157',
    unitKey: 'census:218499',
  },
  {
    stateName: 'Williamson Liberty Hill Municipal Utility District',
    countyGeoid: '48491',
    unitKey: 'census:237120',
  },
  {
    stateName: 'South Shore Harbour Municipal Utility District #7',
    countyGeoid: '48167',
    unitKey: 'census:218514',
  },
  {
    stateName: 'Fort Bend County Water Control and Improvement District #8',
    countyGeoid: '48157',
    unitKey: 'census:222260',
  },
  {
    stateName: 'Rockwall Municipal Utility District #8',
    countyGeoid: '48397',
    unitKey: 'census:237373',
  },
  {
    stateName: 'Southern Montgomery County Municipal Utility District',
    countyGeoid: '48339',
    unitKey: 'census:205508',
  },
  { stateName: 'Houston County Hosiptal District', countyGeoid: '48225', unitKey: 'census:157930' },
  {
    stateName: 'Fort Bend Municipal Utility District #129',
    countyGeoid: '48157',
    unitKey: 'census:218486',
  },
  {
    stateName: 'Fort Bend Municipal Utility District #149',
    countyGeoid: '48157',
    unitKey: 'census:221803',
  },
  { stateName: 'Brazoria Drainage District #4', countyGeoid: '48039', unitKey: 'census:135327' },
  { stateName: 'Reagan Hospital District', countyGeoid: '48383', unitKey: 'census:158224' },
  {
    stateName: 'Harris County Water Control and Improvment District No. 92',
    countyGeoid: '48201',
    unitKey: 'census:157827',
  },
  {
    stateName: 'Fort Bend Municipal Utility District #189',
    countyGeoid: '48157',
    unitKey: 'census:236911',
  },
  {
    stateName: 'Montgomery County Municpal Utility District #191',
    countyGeoid: '48339',
    unitKey: 'census:252234',
  },
  {
    stateName: 'Northwest Williamson County Municipal Utility District No. 2',
    countyGeoid: '48491',
    unitKey: 'census:252242',
  },
  {
    stateName: 'Bastrop Water Control and Improvement District No. 2',
    countyGeoid: '48021',
    unitKey: 'census:202641',
  },
  {
    stateName: 'Bulverde Area Rural Area Library District',
    countyGeoid: '48091',
    unitKey: 'census:216706',
  },
  {
    stateName: 'Angelina County Fresh Water District #1',
    countyGeoid: '48005',
    unitKey: 'census:191636',
  },
  {
    stateName: 'Galveston Water Supply and Improvement District #19',
    countyGeoid: '48167',
    unitKey: 'census:113870',
  },
  {
    stateName: 'Macedonia-Eylau Municipal Utility District',
    countyGeoid: '48037',
    unitKey: 'census:113765',
  },
  {
    stateName: 'Tom Green County Fresh Water District #3',
    countyGeoid: '48451',
    unitKey: 'census:158315',
  },
  { stateName: 'DeWitt County Drainage District', countyGeoid: '48123', unitKey: 'census:135389' },
  { stateName: 'Meadowcreek Utility District', countyGeoid: '48157', unitKey: 'census:113863' },
  {
    stateName: 'Dripping Springs Community Library District',
    countyGeoid: '48209',
    unitKey: 'census:216708',
  },
  {
    stateName: 'Harris-Brazoria Counties Municipal Utility District #509',
    countyGeoid: '48201',
    unitKey: 'census:236965',
  },
  {
    stateName: 'Sienna Plantation Municipal Utility District #10',
    countyGeoid: '48157',
    unitKey: 'census:218661',
  },
  {
    stateName: 'Sienna Plantation Municipal Utility District #12',
    countyGeoid: '48157',
    unitKey: 'census:218487',
  },
  {
    stateName: 'Sienna Plantation Municipal Utility District #4',
    countyGeoid: '48157',
    unitKey: 'census:191652',
  },
  {
    stateName: 'Sienna Plantation Municipal Utility District #5',
    countyGeoid: '48157',
    unitKey: 'census:157448',
  },
  {
    stateName: 'Belmont Fresh Water Supply District',
    countyGeoid: '48121',
    unitKey: 'census:236879',
  },
  { stateName: 'Midland County Hospital District', countyGeoid: '48329', unitKey: 'census:158090' },
  // Additional non-HOLD sized pairs verified in the same county-exact alias audit
  {
    stateName: 'Fort Bend Municipal Utility District #57',
    countyGeoid: '48157',
    unitKey: 'census:157458',
  },
  {
    stateName: 'Fort Bend Municipal Utility District #124',
    countyGeoid: '48157',
    unitKey: 'census:218485',
  },
  {
    stateName: 'Fort Bend Municipal Utility District #148',
    countyGeoid: '48157',
    unitKey: 'census:218497',
  },
  {
    stateName: 'Fort Bend Municipal Utility District #49',
    countyGeoid: '48157',
    unitKey: 'census:157457',
  },
  {
    stateName: 'Fort Bend Municipal Utility District #132',
    countyGeoid: '48157',
    unitKey: 'census:218488',
  },
  {
    stateName: 'East Hays Municipal Utility District No. 2',
    countyGeoid: '48209',
    unitKey: 'census:253149',
  },
  {
    stateName: 'Harris County Municipal Utility District No. 576',
    countyGeoid: '48201',
    unitKey: 'census:252218',
  },
  {
    stateName: 'Fort Bend Municipal Utility District No. 257',
    countyGeoid: '48157',
    unitKey: 'census:253158',
  },
  // Verified Texas state-number, renamed-board, and same-board deduplication pairs
  {
    stateName: 'NORTHLAKE WCID 1 OF DENTON COUNTY',
    countyGeoid: '48121',
    unitKey: 'census:253214',
  },
  {
    stateName: 'REDBIRD RANCH WCID 2',
    countyGeoid: '48325',
    unitKey: 'census:250910',
  },
  {
    stateName: 'REDBIRD RANCH WCID 3',
    countyGeoid: '48325',
    unitKey: 'census:250911',
  },
  {
    stateName: 'CLOVERCREEK MUD',
    countyGeoid: '48339',
    unitKey: 'census:140489',
  },
  {
    stateName: 'HARRIS-WALLER COUNTIES MUD 7',
    countyGeoid: '48201',
    unitKey: 'census:252211',
  },
  {
    stateName: 'MONTGOMERY-GRIMES COUNTIES MUD 146B',
    countyGeoid: '48339',
    unitKey: 'census:252243',
  },
  {
    stateName: 'TUSCOLA-TAYLOR COUNTY WCID 1',
    countyGeoid: '48441',
    unitKey: 'census:158302',
  },
  {
    stateName: 'DENTON COUNTY MUD 12',
    countyGeoid: '48121',
    unitKey: 'census:250880',
  },
  {
    stateName: 'COLTON MUD 2',
    countyGeoid: '48339',
    unitKey: 'census:252224',
  },
  {
    stateName: 'CENTURY FARMS MUD OF COLLIN COUNTY',
    countyGeoid: '48085',
    unitKey: 'census:253131',
  },
  {
    stateName: 'DENTON COUNTY FWSD 4-A',
    countyGeoid: '48121',
    unitKey: 'census:200916',
  },
  {
    stateName: 'HARRIS COUNTY FWSD 1-B',
    countyGeoid: '48201',
    unitKey: 'census:135463',
  },
  {
    stateName: 'BAMMEL UD',
    countyGeoid: '48201',
    unitKey: 'census:157817',
  },
  {
    stateName: 'CEDAR BAYOU PARK UTLITY DISTRICT',
    countyGeoid: '48201',
    unitKey: 'census:157820',
  },
  {
    stateName: 'RIVER PLACE LIMITED DISTRICT',
    countyGeoid: '48453',
    unitKey: 'census:135729',
  },
  {
    stateName: 'REAGAN COUNTY WSD',
    countyGeoid: '48383',
    unitKey: 'census:158222',
  },
  {
    stateName: 'ATHENS MWA',
    countyGeoid: '48213',
    unitKey: 'census:157888',
  },
  {
    stateName: 'WISE COUNTY WSD',
    countyGeoid: '48497',
    unitKey: 'census:135767',
  },
  {
    stateName: 'LAKEHAVEN MUD OF COLLIN COUNTY',
    countyGeoid: '48085',
    unitKey: 'census:248089',
  },
]);

const TX_ALIAS_INDEX: ReadonlyMap<string, readonly TxDistrictNameAlias[]> = (() => {
  const map = new Map<string, TxDistrictNameAlias[]>();
  for (const entry of TX_DISTRICT_NAME_ALIASES) {
    const key = districtNameKey(entry.stateName);
    const list = map.get(key) ?? [];
    list.push(entry);
    map.set(key, list);
  }
  return map;
})();

const EMERGENCY_KIND_RE = /\b(?:emergency\s+services?\s+dist(?:r?ict)?|esd)\b/iu;
const UTILITY_OR_WATER_KIND_RE =
  /\b(?:municipal\s+utility|water\s+control|fresh\s+water|special\s+utility|utility\s+district|drainage\s+district|levee\s+improvement|groundwater|mud|wcid|fwsd|sud)\b/iu;
const MULTI_COUNTY_ESD_PREFIX_RE =
  /^\s*([a-z][a-z' ]{1,25}?)\s*(?:-|\/|\band\b|&)\s*([a-z][a-z' ]{1,25}?)\s+count(?:y|ies)\s+(?:emergency\s+services?\s+dist(?:r?ict)?|esd)\b/iu;
const SINGLE_COUNTY_ESD_PREFIX_RE =
  /^\s*([a-z][a-z' ]{1,25}?)\s+county\s+(?:emergency\s+services?\s+dist(?:r?ict)?|esd)\b/iu;

function extractMultiCountyEsdPair(name: string): readonly [string, string] | null {
  const m = MULTI_COUNTY_ESD_PREFIX_RE.exec(name.replace(/\s+/gu, ' ').trim());
  if (m?.[1] === undefined || m[2] === undefined) return null;
  const a = m[1].trim().toLowerCase();
  const b = m[2].trim().toLowerCase();
  if (a === '' || b === '' || a === b) return null;
  return [a, b].sort() as [string, string];
}

function extractSingleCountyEsdName(name: string): string | null {
  if (MULTI_COUNTY_ESD_PREFIX_RE.test(name)) return null;
  const m = SINGLE_COUNTY_ESD_PREFIX_RE.exec(name.replace(/\s+/gu, ' ').trim());
  return m?.[1] !== undefined ? m[1].trim().toLowerCase() : null;
}

/**
 * Prevents a multi-county Emergency Services District (such as `Bastrop-Travis Counties ESD 1`)
 * from ever matching or merging with a single-county Emergency Services District that shares a
 * primary county and district number (such as `Bastrop County ESD 1`), and prevents two distinct
 * multi-county ESDs with different county pairs from colliding.
 */
export function hasMultiCountyEsdNameConflict(leftName: string, rightName: string): boolean {
  const leftMulti = extractMultiCountyEsdPair(leftName);
  const rightMulti = extractMultiCountyEsdPair(rightName);
  const leftSingle = extractSingleCountyEsdName(leftName);
  const rightSingle = extractSingleCountyEsdName(rightName);
  if (leftMulti !== null && rightSingle !== null) return true;
  if (rightMulti !== null && leftSingle !== null) return true;
  if (
    leftMulti !== null &&
    rightMulti !== null &&
    (leftMulti[0] !== rightMulti[0] || leftMulti[1] !== rightMulti[1])
  ) {
    return true;
  }
  return false;
}

/**
 * Prevents matching a utility/water district with an emergency services district of the same
 * number (e.g. "Fort Bend MUD 5" vs "Fort Bend ESD 5"), and prevents multi-county ESDs (e.g.
 * "Bastrop-Travis Counties ESD 1") from merging with single-county ESDs ("Bastrop County ESD 1").
 */
export function hasDistrictKindConflict(
  districtName: string,
  districtKind: string | null,
  unitName: string,
): boolean {
  if (hasMultiCountyEsdNameConflict(districtName, unitName)) return true;
  const left = `${districtName} ${districtKind ?? ''}`;
  const leftIsEsd = EMERGENCY_KIND_RE.test(left);
  const rightIsEsd = EMERGENCY_KIND_RE.test(unitName);
  const leftIsUtil = UTILITY_OR_WATER_KIND_RE.test(left);
  const rightIsUtil = UTILITY_OR_WATER_KIND_RE.test(unitName);
  if (leftIsEsd && rightIsUtil && !rightIsEsd) return true;
  if (rightIsEsd && leftIsUtil && !leftIsEsd) return true;
  return false;
}

const TRAILING_COUNTY_QUALIFIER_RE =
  /\s+of\s+[a-z][a-z' -]{1,50}?(?:\s+(?:and|&)\s+[a-z][a-z' -]{1,40}?)?\s+(?:counties|county|co\.?)\s*$/iu;

const BARE_KIND_AND_NUMBER_RE =
  /^(?:municipal utility district|water control and improvement district|fresh water supply district|special utility district|utility district|emergency services district|drainage district|levee improvement district|water district|fire district|hospital district|library district|metropolitan district)(?:\s+\d+[a-z]?)?$/u;

/**
 * Strips a trailing county qualifier ("of X County", "of X and Y Counties", "of X Co") for
 * pass-4 matching, returning empty string when only a generic district kind and number remain.
 */
export function districtCountySuffixKey(name: string): string {
  const withoutParens = name.replace(/\s*\([^)]*\)\s*/gu, ' ').trim();
  const stripped = withoutParens.replace(TRAILING_COUNTY_QUALIFIER_RE, '').trim();
  const key = districtNameKey(stripped);
  if (key === '' || BARE_KIND_AND_NUMBER_RE.test(key)) return '';
  return key;
}

const SD_SOURCE_PRIORITY: Readonly<Record<SdSource, number>> = {
  'tx-district-site': 3,
  'tx-district-directory': 2,
  'tx-spdpid': 1,
  'co-dola': 1,
};

type BoardFreshness = {
  readonly source: SdSource;
  readonly priority: number;
  readonly maxAsOf: string;
  readonly reportYear: number;
  readonly holderCount: number;
  readonly districtId: string;
};

function compareBoardFreshness(a: BoardFreshness, b: BoardFreshness): number {
  // Own district pages always win over shared directories and state filings.
  if ((a.source === 'tx-district-site') !== (b.source === 'tx-district-site')) {
    return a.source === 'tx-district-site' ? -1 : 1;
  }
  // Prefer the board with the newest explicit as_of date (between sources and duplicate filings).
  if (a.maxAsOf !== b.maxAsOf) {
    if (a.maxAsOf === '') return 1;
    if (b.maxAsOf === '') return -1;
    return a.maxAsOf > b.maxAsOf ? -1 : 1;
  }
  if (a.reportYear !== b.reportYear) return b.reportYear - a.reportYear;
  if (a.priority !== b.priority) return b.priority - a.priority;
  if (a.holderCount !== b.holderCount) return b.holderCount - a.holderCount;
  return a.districtId < b.districtId ? -1 : a.districtId > b.districtId ? 1 : 0;
}

function countiesAreCompatible(a: readonly string[] | null, b: readonly string[] | null): boolean {
  if (a === null || b === null || a.length === 0 || b.length === 0) return true;
  const setA = new Set(a);
  return b.some((code) => setA.has(code));
}

function isTxPlaceholderFilingFresh(asOf: string, today: string): boolean {
  if (asOf > today) return false;
  const ageMs = Date.parse(`${today}T00:00:00.000Z`) - Date.parse(`${asOf}T00:00:00.000Z`);
  return ageMs >= 0 && ageMs <= TX_PLACEHOLDER_FILING_MAX_DAYS * 86_400_000;
}

export function districtRef(source: SdSource, districtId: string): string {
  return `${source}:${districtId}`;
}

/**
 * The unit of each district: checks explicit Texas alias pairs first, then exact name key,
 * fallback key, token bag, and county-suffix-stripped key, always enforcing county agreement and
 * refusing cross-kind (utility vs emergency services) matches. When multiple compatible districts
 * claim the same verified unit (duplicate filings or multi-source TX boards), selects the single
 * newest/highest-precedence board instead of dropping both; incompatible county claims remain
 * ambiguous.
 */
function placeDistricts(
  districts: readonly SdDistrict[],
  units: readonly SdUnit[],
  holders: readonly SdHolderRow[] = [],
): {
  readonly placed: Map<string, string>;
  readonly reasons: Map<string, SdUnmatchedReason>;
  readonly multiClaimResolved: number;
} {
  const unitByKey = new Map(units.map((u) => [u.key, u]));
  const byKey = new Map<string, SdUnit[]>();
  const byFallback = new Map<string, SdUnit[]>();
  const byBag = new Map<string, SdUnit[]>();
  const bySuffix = new Map<string, SdUnit[]>();
  for (const unit of units) {
    const key = districtNameKey(unit.name);
    byKey.set(key, [...(byKey.get(key) ?? []), unit]);
    const fallbackKey = districtFallbackKey(unit.name);
    if (fallbackKey !== '') {
      byFallback.set(fallbackKey, [...(byFallback.get(fallbackKey) ?? []), unit]);
    }
    const bagKey = districtTokenBag(unit.name);
    if (bagKey !== '') {
      byBag.set(bagKey, [...(byBag.get(bagKey) ?? []), unit]);
    }
    const suffixKey = districtCountySuffixKey(unit.name);
    if (suffixKey !== '') {
      bySuffix.set(suffixKey, [...(bySuffix.get(suffixKey) ?? []), unit]);
    }
  }
  const districtByRef = new Map(districts.map((d) => [districtRef(d.source, d.district_id), d]));
  const freshnessByRef = new Map<string, BoardFreshness>();
  const holdersByRef = new Map<string, SdHolderRow[]>();
  for (const h of holders) {
    const ref = districtRef(h.source, h.district_id);
    const list = holdersByRef.get(ref) ?? [];
    list.push(h);
    holdersByRef.set(ref, list);
  }
  for (const d of districts) {
    const ref = districtRef(d.source, d.district_id);
    const rows = holdersByRef.get(ref) ?? [];
    let maxAsOf = '';
    for (const r of rows) {
      if (r.as_of && r.as_of > maxAsOf) maxAsOf = r.as_of;
    }
    freshnessByRef.set(ref, {
      source: d.source,
      priority: SD_SOURCE_PRIORITY[d.source],
      maxAsOf,
      reportYear: d.report_year ?? 0,
      holderCount: rows.length,
      districtId: d.district_id,
    });
  }

  const placed = new Map<string, string>();
  const reasons = new Map<string, SdUnmatchedReason>();
  const claims = new Map<string, string[]>();
  const touchedUnits = new Set<string>();
  const unmatchedForPrimary: SdDistrict[] = [];

  // Pass 0: verified explicit Texas state-file-name -> Census unit-key aliases.
  for (const district of districts) {
    const ref = districtRef(district.source, district.district_id);
    if (district.state === 'TX') {
      const aliasList = TX_ALIAS_INDEX.get(districtNameKey(district.name)) ?? [];
      const counties = new Set(district.county_geoids ?? []);
      const fitUnits = aliasList
        .filter((a) => counties.size === 0 || counties.has(a.countyGeoid))
        .map((a) => unitByKey.get(a.unitKey))
        .filter(
          (u): u is SdUnit =>
            u !== undefined &&
            !hasDistrictKindConflict(district.name, district.kind, u.name) &&
            (counties.size === 0 || u.countyGeoid === null || counties.has(u.countyGeoid)),
        );
      const uniqueUnits = [...new Map(fitUnits.map((u) => [u.key, u])).values()];
      if (uniqueUnits.length === 1 && uniqueUnits[0] !== undefined) {
        const only = uniqueUnits[0];
        placed.set(ref, only.key);
        touchedUnits.add(only.key);
        claims.set(only.key, [...(claims.get(only.key) ?? []), ref]);
        continue;
      }
    }
    unmatchedForPrimary.push(district);
  }

  const unmatchedForFallback: SdDistrict[] = [];
  for (const district of unmatchedForPrimary) {
    const ref = districtRef(district.source, district.district_id);
    const named = (byKey.get(districtNameKey(district.name)) ?? []).filter(
      (unit) => !hasDistrictKindConflict(district.name, district.kind, unit.name),
    );
    // A statewide district (null) or one whose source names no county is placed by name alone.
    const counties = new Set(district.county_geoids ?? []);
    const fit =
      counties.size === 0
        ? named
        : named.filter((unit) => unit.countyGeoid === null || counties.has(unit.countyGeoid));
    for (const unit of fit) touchedUnits.add(unit.key);
    const [only] = fit;
    if (fit.length === 1 && only !== undefined) {
      placed.set(ref, only.key);
      claims.set(only.key, [...(claims.get(only.key) ?? []), ref]);
    } else if (fit.length === 0) {
      reasons.set(ref, 'no_unit');
      unmatchedForFallback.push(district);
    } else {
      reasons.set(ref, 'ambiguous_unit');
    }
  }
  // Second pass: only for districts with zero primary matches, against units untouched in pass 1.
  const fallbackClaims = new Map<string, string[]>();
  const fallbackTouched = new Set<string>(touchedUnits);
  const unmatchedForBag: SdDistrict[] = [];
  for (const district of unmatchedForFallback) {
    const ref = districtRef(district.source, district.district_id);
    const fallbackKey = districtFallbackKey(district.name);
    const named = (fallbackKey === '' ? [] : (byFallback.get(fallbackKey) ?? [])).filter(
      (unit) => !hasDistrictKindConflict(district.name, district.kind, unit.name),
    );
    const counties = new Set(district.county_geoids ?? []);
    const fit =
      counties.size === 0
        ? named
        : named.filter((unit) => unit.countyGeoid === null || counties.has(unit.countyGeoid));
    for (const unit of fit) fallbackTouched.add(unit.key);
    const [only] = fit;
    if (fit.length === 1 && only !== undefined && !touchedUnits.has(only.key)) {
      placed.set(ref, only.key);
      reasons.delete(ref);
      fallbackClaims.set(only.key, [...(fallbackClaims.get(only.key) ?? []), ref]);
    } else if (fit.length > 1) {
      reasons.set(ref, 'ambiguous_unit');
    } else if (fit.length === 0) {
      unmatchedForBag.push(district);
    }
  }
  // Third pass: order-independent token-bag matching (e.g. "MUD No. 5 of Harris County" ↔
  // "Harris County MUD No. 5") strictly within verified counties on untouched units.
  const bagClaims = new Map<string, string[]>();
  const bagTouched = new Set<string>(fallbackTouched);
  const unmatchedForSuffix: SdDistrict[] = [];
  for (const district of unmatchedForBag) {
    const ref = districtRef(district.source, district.district_id);
    const bagKey = districtTokenBag(district.name);
    const named = (bagKey === '' ? [] : (byBag.get(bagKey) ?? [])).filter(
      (unit) => !hasDistrictKindConflict(district.name, district.kind, unit.name),
    );
    const counties = new Set(district.county_geoids ?? []);
    const fit =
      counties.size === 0
        ? named
        : named.filter((unit) => unit.countyGeoid === null || counties.has(unit.countyGeoid));
    for (const unit of fit) bagTouched.add(unit.key);
    const [only] = fit;
    if (fit.length === 1 && only !== undefined && !fallbackTouched.has(only.key)) {
      placed.set(ref, only.key);
      reasons.delete(ref);
      bagClaims.set(only.key, [...(bagClaims.get(only.key) ?? []), ref]);
    } else if (fit.length > 1) {
      reasons.set(ref, 'ambiguous_unit');
    } else if (fit.length === 0) {
      unmatchedForSuffix.push(district);
    }
  }
  // Fourth pass: drop a trailing county qualifier ("of X County", "of X and Y Counties",
  // "of X Co") on either side, only when the unit is untouched, one unit fits, the county
  // explicitly agrees, and the stripped name is more than a generic kind and number.
  const suffixClaims = new Map<string, string[]>();
  for (const district of unmatchedForSuffix) {
    const ref = districtRef(district.source, district.district_id);
    const counties = new Set(district.county_geoids ?? []);
    if (counties.size === 0) continue;
    const suffixKey = districtCountySuffixKey(district.name);
    if (suffixKey === '') continue;
    const named = (bySuffix.get(suffixKey) ?? []).filter(
      (unit) =>
        unit.countyGeoid !== null &&
        counties.has(unit.countyGeoid) &&
        !hasDistrictKindConflict(district.name, district.kind, unit.name),
    );
    const [only] = named;
    if (named.length === 1 && only !== undefined && !bagTouched.has(only.key)) {
      placed.set(ref, only.key);
      reasons.delete(ref);
      suffixClaims.set(only.key, [...(suffixClaims.get(only.key) ?? []), ref]);
    } else if (named.length > 1) {
      reasons.set(ref, 'ambiguous_unit');
    }
  }

  let multiClaimResolved = 0;
  for (const map of [claims, fallbackClaims, bagClaims, suffixClaims]) {
    for (const [unitKey, refs] of map) {
      if (refs.length <= 1) continue;
      const unit = unitByKey.get(unitKey);
      const claimingDistricts = refs
        .map((r) => districtByRef.get(r))
        .filter((d): d is SdDistrict => d !== undefined);
      // Resolve competing claims ONLY when the unit has a verified county AND every claiming TX
      // district explicitly names a compatible county containing that unit's county (preventing a
      // county-less or cross-county namesake from ever collapsing an ambiguous unit).
      const unitCounty = unit?.countyGeoid ?? null;
      let compatible =
        unitCounty !== null &&
        claimingDistricts.every(
          (d) =>
            d.state === 'TX' &&
            d.county_geoids !== null &&
            d.county_geoids.length > 0 &&
            d.county_geoids.includes(unitCounty),
        );
      if (compatible) {
        for (let i = 0; i < claimingDistricts.length && compatible; i += 1) {
          for (let j = i + 1; j < claimingDistricts.length; j += 1) {
            const left = claimingDistricts[i];
            const right = claimingDistricts[j];
            if (
              (left !== undefined &&
                right !== undefined &&
                hasMultiCountyEsdNameConflict(left.name, right.name)) ||
              !countiesAreCompatible(left?.county_geoids ?? null, right?.county_geoids ?? null)
            ) {
              compatible = false;
              break;
            }
          }
        }
      }
      if (!compatible) {
        for (const ref of refs) {
          placed.delete(ref);
          reasons.set(ref, 'ambiguous_unit');
        }
        continue;
      }
      // Same verified TX unit claimed by duplicate registrations or multiple sources:
      // keep only the single newest / highest-precedence board (never merge two boards).
      const ranked = [...refs].sort((a, b) => {
        const fa = freshnessByRef.get(a);
        const fb = freshnessByRef.get(b);
        if (fa === undefined || fb === undefined) return a < b ? -1 : 1;
        return compareBoardFreshness(fa, fb);
      });
      const winner = ranked[0];
      multiClaimResolved += 1;
      for (const ref of ranked.slice(1)) {
        if (ref !== winner) {
          placed.delete(ref);
        }
      }
    }
  }
  return { placed, reasons, multiClaimResolved };
}

function isStale(holder: SdHolderRow, today: string): SdUnmatchedReason | null {
  if (holder.report_year !== null) {
    const year = Number(today.slice(0, 4));
    if (holder.report_year < year - SD_REPORT_MAX_AGE_YEARS) return 'stale_report';
  }
  if (holder.term_end !== null && holder.term_end < today.slice(0, holder.term_end.length)) {
    return 'term_ended';
  }
  if (holder.term_start !== null && holder.term_start > today.slice(0, holder.term_start.length)) {
    return 'not_started';
  }
  return null;
}

function sdSeatKey(label: string): string {
  const normalized = label
    .trim()
    .replace(/^(?:director\s+)?dist\.?\s+/iu, 'district ')
    .replace(/\bno\.?\s*|#/giu, '')
    .replace(/\b0+(?=\d)/gu, '');
  return kebab(normalized);
}

/**
 * Links each director to the one expanded office it stands on (PIPE-known-bodies step 3): the
 * district's unit (by name and county), then that unit's only office, or the office whose seat
 * label equals the director's stated seat. A director of a report older than the year before
 * today's, or whose stated term has ended or not begun, is not current and is not linked.
 */
/**
 * Texas special districts where a November 3, 2026 election turned over seats taking their oath
 * on a later verified date while the Texas Comptroller SPDPID filing predates that election.
 * Before the oath date, pre-election SPDPID rows carry the oath date as their term-end ceiling;
 * on and after the oath date, stale pre-election SPDPID filings are held until a post-oath
 * filing or own district site replaces them.
 */
export const TX_SD_OATH_HOLDS: ReadonlyMap<
  string,
  { readonly electionDate: string; readonly oathDate: string }
> = new Map([
  [
    'census:247108', // Orange County ESD #2: 3 seats voted Nov 3, 2026; oath Jan 12, 2027
    { electionDate: '2026-11-03', oathDate: '2027-01-12' },
  ],
]);

export function linkSdHolders(input: {
  readonly districts: readonly SdDistrict[];
  readonly holders: readonly SdHolderRow[];
  readonly units: readonly SdUnit[];
  readonly offices: readonly SdOffice[];
  readonly today: string;
}): SdLinkResult {
  const counts: Counts = {};
  const { placed, reasons, multiClaimResolved } = placeDistricts(
    input.districts,
    input.units,
    input.holders,
  );
  if (multiClaimResolved > 0) bump(counts, 'units_multi_claim_resolved', multiClaimResolved);
  const officesOf = new Map<string, SdOffice[]>();
  const counties = new Map<string, Set<string>>();
  for (const unit of input.units) {
    if (unit.countyGeoid) counties.set(unit.key, new Set([unit.countyGeoid]));
  }
  for (const office of input.offices) {
    const key = office.jurisdictionKey;
    const group = officesOf.get(key) ?? [];
    group.push(office);
    officesOf.set(key, group);
    if (office.countyGeoid) {
      const codes = counties.get(key) ?? new Set<string>();
      codes.add(office.countyGeoid);
      counties.set(key, codes);
    }
  }
  const districtOf = new Map(input.districts.map((d) => [districtRef(d.source, d.district_id), d]));
  // Check only after the original, unique match. Re-filtering names by office
  // county could silently resolve a tie or reassign a district. The site remains
  // a discovery lead, never evidence of the right to elect a board.
  const conflicts = new Set<string>();
  for (const [ref, unit] of placed) {
    const codes = counties.get(unit);
    if (!codes) continue;
    const [code] = codes;
    const reported = districtOf.get(ref)?.county_geoids;
    if (codes.size > 1 || (code && reported?.length && !reported.includes(code)))
      conflicts.add(ref);
  }
  bump(counts, 'district_county_conflicts', conflicts.size);
  bump(counts, 'districts_placed', placed.size);
  const unmatched: SdUnmatched[] = [];
  for (const [ref, reason] of [...reasons].sort(([a], [b]) => (a < b ? -1 : 1))) {
    const district = districtOf.get(ref);
    if (district === undefined) continue;
    bump(counts, `district_${reason}`);
    unmatched.push({
      source: district.source,
      districtId: district.district_id,
      districtName: district.name,
      holderName: null,
      reason,
    });
  }
  const links: SdLink[] = [];
  for (const holder of input.holders) {
    const ref = districtRef(holder.source, holder.district_id);
    const unitKey = placed.get(ref);
    if (unitKey === undefined) {
      bump(counts, 'holder_no_unit');
      continue;
    }
    const miss = (reason: SdUnmatchedReason, officeSlug: string | null = null): void => {
      bump(counts, `holder_${reason}`);
      unmatched.push({
        source: holder.source,
        districtId: holder.district_id,
        districtName: holder.district_name,
        holderName: holder.full_name,
        officeSlug,
        seat: holder.seat,
        sourceUrl: holder.source_url,
        reason,
      });
    };
    const stale = isStale(holder, input.today);
    if (stale !== null) {
      miss(stale);
      continue;
    }
    const oathHold = TX_SD_OATH_HOLDS.get(unitKey);
    let effectiveHolder = holder;
    if (
      oathHold !== undefined &&
      holder.source === 'tx-spdpid' &&
      (holder.as_of === undefined || holder.as_of < oathHold.electionDate)
    ) {
      if (input.today >= oathHold.oathDate) {
        miss('stale_report');
        continue;
      }
      if (holder.term_end === null) {
        effectiveHolder = { ...holder, term_end: oathHold.oathDate };
      }
    }
    const offices = officesOf.get(unitKey) ?? [];
    const [first] = offices;
    if (first === undefined) {
      miss('no_office');
      continue;
    }
    // Retain placeholders in the candidate set so removing one cannot
    // accidentally make a previously ambiguous seat look unique.
    let match = first;
    if (offices.length > 1) {
      const wanted = holder.seat === null ? '' : sdSeatKey(holder.seat);
      const found =
        wanted === ''
          ? []
          : offices.filter((office) => office.label !== null && sdSeatKey(office.label) === wanted);
      const [only] = found;
      if (!only || found.length !== 1) {
        miss('seat_unknown');
        continue;
      }
      match = only;
    }
    if (match.inventory !== 'modeled' && match.inventory !== 'placeholder') {
      miss('verify_inventory', match.slug);
    } else if (conflicts.has(ref)) {
      miss('verify_geography', match.slug);
    } else if (match.inventory === 'placeholder') {
      const asOf = holder.as_of;
      const canSeatTxPlaceholder =
        TX_SD_SOURCES.has(holder.source) &&
        holder.selection !== 'appointed' &&
        offices.length === 1 &&
        (match.label === null || match.jurisdictionDistrictLabel === true) &&
        PLACEHOLDER_SD_OFFICE_TYPES.has(match.officeTypeId) &&
        isStatutorilyElectedTxDistrict(districtOf.get(ref));
      if (!canSeatTxPlaceholder || asOf === undefined) {
        miss('verify_election_and_seats', match.slug);
      } else if (!isTxPlaceholderFilingFresh(asOf, input.today)) {
        miss('stale_report', match.slug);
      } else {
        links.push({
          holder: effectiveHolder,
          unitKey,
          officeSlug: match.slug,
          seatLabel: holder.seat,
        });
        bump(counts, 'holders_linked');
        bump(counts, 'holders_linked_placeholder');
      }
    } else {
      links.push({
        holder: effectiveHolder,
        unitKey,
        officeSlug: match.slug,
        seatLabel: holder.seat,
      });
      bump(counts, 'holders_linked');
    }
  }
  return { links, districtUnits: placed, unmatched, counts };
}

/** A district's site, for the governing-body discovery's candidate list. */
export type SdSiteCandidate = {
  readonly state: SdState;
  /** The unit the district stands for; null when it was not placed. */
  readonly unitKey: string | null;
  readonly name: string;
  readonly site: string;
  readonly foundVia: SdSource;
  readonly sourceUrl: string;
  readonly quote: string;
};

/** Every listed district site, with its unit when the district was placed. */
export function sdSiteCandidates(
  districts: readonly SdDistrict[],
  districtUnits: ReadonlyMap<string, string>,
): readonly SdSiteCandidate[] {
  const out: SdSiteCandidate[] = [];
  for (const district of districts) {
    if (district.website === null || district.website_quote === null) continue;
    out.push({
      state: district.state,
      unitKey: districtUnits.get(districtRef(district.source, district.district_id)) ?? null,
      name: district.name,
      site: district.website,
      foundVia: district.source,
      sourceUrl: district.source_url,
      quote: district.website_quote,
    });
  }
  return out;
}

/**
 * The proof of a linked holder: its roster line, medium until a second source agrees.
 * When the row carries an explicit `as_of` filing date not after `checkedAt`, preserve that
 * date in `checked_at` so downstream freshness reflects the filing rather than the fetch day.
 */
export function sdHolderProof(holder: SdHolderRow, checkedAt: string): FieldMetaRow {
  const filedAt =
    holder.as_of !== undefined && `${holder.as_of}T00:00:00.000Z` <= checkedAt
      ? `${holder.as_of}T00:00:00.000Z`
      : checkedAt;
  return {
    source_url: holder.source_url,
    quote: holder.quote,
    confidence: 'medium',
    checked_at: filedAt,
  };
}

// ---------------------------------------------------------------------------------------------
// Loading through the fetcher

async function newestFile(
  ctx: RunContext,
  dataset: string,
  base: string,
  file: string,
): Promise<Readable> {
  const got = await ensureNewestEdition(ctx, {
    dataset,
    file,
    url: `${base}${file}`,
    maxBytes: DATASET_MAX_BYTES,
  });
  if (got.kind === 'not_found') {
    throw new DatasetUnavailableError(dataset, 'not_found');
  }
  return openDatasetFile(ctx, got.key);
}

/** The Texas roster: the Comptroller's three files, newest edition each, read once per call. */
export async function loadSpdpidRoster(ctx: RunContext): Promise<SdRoster> {
  const reports = await readSpdpidReports(
    await newestFile(ctx, SPDPID_DATASET, SPDPID_BASE_URL, SPDPID_FILES.entity),
  );
  const counties = await readSpdpidCounties(
    await newestFile(ctx, SPDPID_DATASET, SPDPID_BASE_URL, SPDPID_FILES.county),
  );
  const board = await readSpdpidBoard(
    await newestFile(ctx, SPDPID_DATASET, SPDPID_BASE_URL, SPDPID_FILES.relatedParty),
  );
  return spdpidRoster({ reports, counties, board, readOn: ctx.today });
}

/** The Colorado special districts: the Department's list and county file, newest edition each. */
export async function loadDolaDistricts(
  ctx: RunContext,
): Promise<{ readonly districts: readonly SdDistrict[]; readonly counts: Readonly<Counts> }> {
  const governments = await readDolaGovernments(
    await newestFile(ctx, DOLA_DATASET, DOLA_BASE_URL, DOLA_FILES.info),
  );
  const counties = await readDolaCounties(
    await newestFile(ctx, DOLA_DATASET, DOLA_BASE_URL, DOLA_FILES.counties),
  );
  return dolaDistricts({ governments, counties });
}

export type CoDolaLgBasicRow = {
  readonly lgId: string;
  readonly name: string;
  readonly prevName?: string | null;
  readonly status?: string | null;
  readonly districtType?: string | null;
  readonly countyGeoid?: string | null;
};

/**
 * Joins Colorado DOLA `lgbasic.csv` rows to existing Colorado units by `LG_ID` (from `co_dola:<id>`
 * keys), current name, and `PREV_NAME` before surfacing genuinely missing numbered sister districts
 * (such as Legacy Metropolitan Districts 5, 6, 8, 9, 10, and 11). Never drops an inactive district
 * because Colorado law keeps its elections under C.R.S. 32-1-104(4).
 */
export function joinColoradoDolaByLgId(
  rows: readonly CoDolaLgBasicRow[],
  existingUnits: readonly SdUnit[],
): {
  readonly matched: readonly { readonly row: CoDolaLgBasicRow; readonly unitKey: string }[];
  readonly missing: readonly CoDolaLgBasicRow[];
} {
  const byLgId = new Map<string, SdUnit>();
  const byName = new Map<string, SdUnit[]>();
  for (const unit of existingUnits) {
    if (unit.key.startsWith('co_dola:')) {
      byLgId.set(unit.key.slice('co_dola:'.length), unit);
    }
    const nk = districtNameKey(unit.name);
    if (nk !== '') {
      byName.set(nk, [...(byName.get(nk) ?? []), unit]);
    }
  }

  const matched: { readonly row: CoDolaLgBasicRow; readonly unitKey: string }[] = [];
  const missing: CoDolaLgBasicRow[] = [];
  const seenLgIds = new Set<string>();

  for (const row of rows) {
    const lgId = row.lgId.trim();
    if (lgId === '' || seenLgIds.has(lgId)) continue;
    seenLgIds.add(lgId);

    const direct = byLgId.get(lgId);
    if (direct !== undefined) {
      matched.push({ row, unitKey: direct.key });
      continue;
    }

    const nameCandidates = [
      ...(byName.get(districtNameKey(row.name)) ?? []),
      ...(row.prevName ? (byName.get(districtNameKey(row.prevName)) ?? []) : []),
    ];
    const compatible =
      row.countyGeoid !== undefined && row.countyGeoid !== null
        ? nameCandidates.filter((u) => u.countyGeoid === null || u.countyGeoid === row.countyGeoid)
        : nameCandidates;
    const uniqueMatches = [...new Map(compatible.map((u) => [u.key, u])).values()];
    if (uniqueMatches.length === 1 && uniqueMatches[0] !== undefined) {
      matched.push({ row, unitKey: uniqueMatches[0].key });
    } else if (uniqueMatches.length === 0) {
      missing.push(row);
    }
  }

  return { matched, missing };
}

const COMMUNITY_AUTHORITY_HEADING_RE = /\bcommunity\s+authority\b/iu;

/**
 * Truncates shared Colorado metropolitan-district family board text before any
 * `Community Authority` heading so member names belonging to a separate authority board are never
 * mixed into numbered sister district boards (e.g. Legacy Metropolitan Districts 1-12).
 */
export function stopBeforeCommunityAuthorityHeading(lines: readonly string[]): readonly string[] {
  const out: string[] = [];
  for (const line of lines) {
    if (COMMUNITY_AUTHORITY_HEADING_RE.test(line)) break;
    out.push(line);
  }
  return out;
}
