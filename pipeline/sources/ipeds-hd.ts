// NCES Integrated Postsecondary Education Data System (IPEDS) Institutional Characteristics
// Directory (HD2024): official list of public college and community-college governing board
// websites (`WEBADDR`) and federal second names (`INSTNM` and multi-word `IALIAS`).
//
// Privacy invariant: `CHFNM`, `CHFTITLE`, and `GENTELE` are never read. `ADDR` is converted
// strictly into an ephemeral in-memory matcher for joining and is never stored or serialized.
import type { Readable } from 'node:stream';
import { parseSafeUrl, SOURCE_URL_MAX } from '@citizenrun/shared';
import { isSuspiciousDomain } from '../crawlers/domain-guard.ts';
import { normalizeAddressText } from '../crawlers/site-identity.ts';
import { unitNameKey } from '../crawlers/website-confirm.ts';
import { readDelimited } from '../lib/csv.ts';
import { IPEDS_HD_DATASET, IPEDS_HD_EDITION, IPEDS_HD_URL } from '../lib/ipeds-college-boards.ts';
import type { RunContext } from '../lib/runner.ts';
import { openZipEntry } from '../lib/zip.ts';
import { DatasetUnavailableError, datasetTempFile, requireDatasetFile } from './dataset.ts';

export const SOURCE_IDS = ['nces-ipeds-hd'] as const;

export const IPEDS_HD = Object.freeze({
  dataset: IPEDS_HD_DATASET,
  edition: IPEDS_HD_EDITION,
  url: IPEDS_HD_URL,
  file: 'HD2024.zip',
  entry: 'HD2024.csv',
} as const);

/** Exact 72-column header of `HD2024.csv`; personal/phone columns are verified in header only and never read. */
export const IPEDS_HD_HEADER = [
  'UNITID',
  'INSTNM',
  'IALIAS',
  'ADDR',
  'CITY',
  'STABBR',
  'ZIP',
  'FIPS',
  'OBEREG',
  'CHFNM',
  'CHFTITLE',
  'GENTELE',
  'EIN',
  'UEIS',
  'OPEID',
  'OPEFLAG',
  'WEBADDR',
  'ADMINURL',
  'FAIDURL',
  'APPLURL',
  'NPRICURL',
  'VETURL',
  'ATHURL',
  'DISAURL',
  'SECTOR',
  'ICLEVEL',
  'CONTROL',
  'HLOFFER',
  'UGOFFER',
  'GROFFER',
  'HDEGOFR1',
  'DEGGRANT',
  'HBCU',
  'HOSPITAL',
  'MEDICAL',
  'TRIBAL',
  'LOCALE',
  'OPENPUBL',
  'ACT',
  'NEWID',
  'DEATHYR',
  'CLOSEDAT',
  'CYACTIVE',
  'POSTSEC',
  'PSEFLAG',
  'PSET4FLG',
  'RPTMTH',
  'INSTCAT',
  'C00CARNEGIE',
  'C21BASIC',
  'CARNEGIEIC',
  'CARNEGIESAEC',
  'CARNEGIERSCH',
  'CARNEGIESIZE',
  'CARNEGIEALF',
  'CARNEGIEAPM',
  'CARNEGIEGPM',
  'LANDGRNT',
  'INSTSIZE',
  'F1SYSTYP',
  'F1SYSNAM',
  'F1SYSCOD',
  'CBSA',
  'CBSATYPE',
  'CSA',
  'COUNTYCD',
  'COUNTYNM',
  'CNGDSTCD',
  'LONGITUD',
  'LATITUDE',
  'DFRCGID',
  'DFRCUSCG',
] as const;

export class IpedsLayoutError extends Error {
  override readonly name = 'IpedsLayoutError';
}

/** Public institution sectors eligible for college governing board joins (0 = district/system office, 1 = public 4-yr, 4 = public 2-yr). */
export const IPEDS_PUBLIC_BOARD_SECTORS: ReadonlySet<number> = new Set([0, 1, 4]);

export type IpedsInstitution = {
  readonly unitid: string;
  readonly instnm: string;
  /** Filtered multi-word aliases (strictly 2+ words) from `IALIAS`, excluding one-word acronyms. */
  readonly aliases: readonly string[];
  readonly state: string;
  readonly city: string | null;
  readonly zip5: string | null;
  readonly county: string | null;
  readonly sector: 0 | 1 | 4;
  readonly control: 1;
  /** Normalized safe HTTPS URL from `WEBADDR`, or null when absent/invalid. */
  readonly webAddress: string | null;
  /** Normalized bare host (stripping leading `www\d?.`), or null when `webAddress` is null. */
  readonly host: string | null;
  /** Ephemeral in-memory street matcher built from `ADDR`; never exposes raw street text. */
  readonly matchesStreetAddress: (candidateAddress: string | null | undefined) => boolean;
};

const UNITID_RE = /^\d{6}$/;
const STATE_RE = /^[A-Z]{2}$/;
const NO_WEBADDR = new Set(['', 'N', 'M', '-1', '-2', '-9']);
const SCHEME_RE = /^[a-z][a-z0-9+.-]*:\/\//i;
const COLLEGE_ALIAS_HINT =
  /\b(?:college|colleges|ccd|cc|juco|sac|district|tech|technical|university|institute)\b/i;

function collapseSpaces(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

/** Bare lowercase host with leading `www.` or `www2.` stripped (Palomar prints `www2.palomar.edu`). */
export function normalizeCollegeHost(rawUrlOrHost: string | null | undefined): string | null {
  if (!rawUrlOrHost) return null;
  const trimmed = rawUrlOrHost.trim().toLowerCase();
  if (trimmed === '') return null;
  let host: string;
  if (SCHEME_RE.test(trimmed)) {
    try {
      host = new URL(trimmed).hostname.toLowerCase();
    } catch {
      return null;
    }
  } else {
    host = (trimmed.split(/[/?#]/u, 1)[0] ?? '').replace(/:\d+$/u, '');
  }
  host = host.replace(/\.+$/u, '').replace(/^www\d?\./u, '');
  return host.includes('.') ? host : null;
}

/**
 * Normalizes an IPEDS `WEBADDR` value into a safe HTTPS URL (stripping fragments such as
 * `#gsc.tab=0`, upgrading bare hosts and `http://` to `https://`, preserving `www2.` and paths
 * such as `alamo.edu/district/`). Returns null for missing, malformed, or suspicious URLs.
 */
export function normalizeIpedsWebAddress(raw: string | null | undefined): string | null {
  const trimmed = (raw ?? '').trim();
  if (NO_WEBADDR.has(trimmed) || /\s/.test(trimmed)) return null;
  const withScheme = SCHEME_RE.test(trimmed) ? trimmed : `https://${trimmed}`;
  let parsed: URL;
  try {
    parsed = new URL(withScheme);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
  if (parsed.username !== '' || parsed.password !== '') return null;
  const hostname = parsed.hostname.toLowerCase();
  if (!hostname.includes('.') || isSuspiciousDomain(hostname)) return null;
  const path = parsed.pathname || '/';
  const normalized = `https://${hostname}${path}`;
  return parseSafeUrl(normalized, SOURCE_URL_MAX)?.url ?? null;
}

/**
 * Extracts multi-word institutional aliases (`>= 2` words after `unitNameKey`) from an IPEDS
 * `IALIAS` cell. One-word short names (such as `COM` for College of the Mainland, `AWC`, `A.W.C.`,
 * `The Hills`, etc.) and bare campus/county fragments without a college/district keyword are
 * strictly rejected so they cannot match unrelated sites.
 */
export function extractIpedsAliases(instnm: string, rawIalias: string): readonly string[] {
  const trimmed = rawIalias.trim();
  if (trimmed === '') return [];
  const parts = trimmed.split(/[|,;]/u);
  const rawItems: string[] = [];
  for (const part of parts) {
    const cleaned = collapseSpaces(part);
    if (cleaned === '') continue;
    if (cleaned.includes('/') && !/yuma\/la\s*paz/iu.test(cleaned)) {
      for (const sub of cleaned.split('/')) {
        const subClean = collapseSpaces(sub);
        if (subClean !== '') rawItems.push(subClean);
      }
    } else {
      rawItems.push(cleaned);
    }
  }
  const seen = new Set<string>([unitNameKey(instnm)]);
  const out: string[] = [];
  for (const item of rawItems) {
    // Strip trailing acronym dumps such as "Vernon Regional Junior College VRJC VC Vernon".
    const cleaned = collapseSpaces(
      item.replace(/\s+(?:[A-Z]{2,5}\s+){2,}.*$/u, '').replace(/\s+SCC$/u, ''),
    );
    const key = unitNameKey(cleaned);
    const tokens = key.split(' ').filter(Boolean);
    if (tokens.length < 2) continue;
    if (seen.has(key)) continue;
    if (!COLLEGE_ALIAS_HINT.test(cleaned)) continue;
    if (cleaned.toLowerCase() === 'university park') continue;
    seen.add(key);
    out.push(cleaned);
  }
  return out;
}

function buildStreetMatcher(rawAddr: string): (candidate: string | null | undefined) => boolean {
  const norm = normalizeAddressText(rawAddr);
  const match = /^(\d{1,6})\s+([a-z0-9]{2,})/u.exec(norm);
  if (!match?.[1] || !match[2]) return () => false;
  const num = match[1];
  const word = match[2];
  return (candidate: string | null | undefined): boolean => {
    const other = normalizeAddressText(candidate);
    if (other === '') return false;
    return new RegExp(`\\b${num}\\s+(?:(?:n|s|e|w|ne|nw|se|sw)\\s+)?${word}\\b`, 'u').test(other);
  };
}

const AT_UNITID = IPEDS_HD_HEADER.indexOf('UNITID');
const AT_INSTNM = IPEDS_HD_HEADER.indexOf('INSTNM');
const AT_IALIAS = IPEDS_HD_HEADER.indexOf('IALIAS');
const AT_ADDR = IPEDS_HD_HEADER.indexOf('ADDR');
const AT_CITY = IPEDS_HD_HEADER.indexOf('CITY');
const AT_STABBR = IPEDS_HD_HEADER.indexOf('STABBR');
const AT_ZIP = IPEDS_HD_HEADER.indexOf('ZIP');
const AT_WEBADDR = IPEDS_HD_HEADER.indexOf('WEBADDR');
const AT_SECTOR = IPEDS_HD_HEADER.indexOf('SECTOR');
const AT_CONTROL = IPEDS_HD_HEADER.indexOf('CONTROL');
const AT_CYACTIVE = IPEDS_HD_HEADER.indexOf('CYACTIVE');
const AT_COUNTYNM = IPEDS_HD_HEADER.indexOf('COUNTYNM');

/**
 * Reads an IPEDS `HD2024.csv` stream, validating the exact 72-column header and returning active
 * public institutions in sectors 0 (district/system office), 1 (public 4-yr), and 4 (public 2-yr).
 * Never reads `CHFNM`, `CHFTITLE`, or `GENTELE`, and never stores raw `ADDR`.
 */
export async function readIpedsDirectory(
  body: Readable,
): Promise<ReadonlyMap<string, IpedsInstitution>> {
  const out = new Map<string, IpedsInstitution>();
  let headed = false;
  for await (const { line, record } of readDelimited(body, {
    delimiter: ',',
    header: true,
    encoding: 'utf8',
  })) {
    if (!headed) {
      const normalizedHeader = record.map((col, idx) =>
        (idx === 0 ? col.replace(/^\uFEFF/u, '') : col).trim(),
      );
      if (
        normalizedHeader.length !== IPEDS_HD_HEADER.length ||
        IPEDS_HD_HEADER.some((col, idx) => normalizedHeader[idx] !== col)
      ) {
        throw new IpedsLayoutError('the IPEDS HD directory header is not the recorded one');
      }
      headed = true;
      continue;
    }

    const unitid = (record[AT_UNITID] ?? '').trim();
    const state = (record[AT_STABBR] ?? '').trim().toUpperCase();
    const control = Number((record[AT_CONTROL] ?? '').trim());
    const sector = Number((record[AT_SECTOR] ?? '').trim());
    const active = Number((record[AT_CYACTIVE] ?? '').trim());
    if (!UNITID_RE.test(unitid) || !Number.isInteger(control) || !Number.isInteger(sector)) {
      throw new IpedsLayoutError(`IPEDS HD directory line ${String(line)} is not of the layout`);
    }
    if (control !== 1 || active !== 1 || !IPEDS_PUBLIC_BOARD_SECTORS.has(sector)) continue;
    if (!STATE_RE.test(state)) continue;

    const instnm = collapseSpaces(record[AT_INSTNM] ?? '');
    if (instnm === '') continue;

    const webAddress = normalizeIpedsWebAddress(record[AT_WEBADDR]);
    const zipMatch = /^(\d{5})/.exec((record[AT_ZIP] ?? '').trim());
    const city = collapseSpaces(record[AT_CITY] ?? '');
    const county = collapseSpaces(record[AT_COUNTYNM] ?? '');

    out.set(unitid, {
      unitid,
      instnm,
      aliases: extractIpedsAliases(instnm, record[AT_IALIAS] ?? ''),
      state,
      city: city === '' ? null : city,
      zip5: zipMatch?.[1] ?? null,
      county: county === '' ? null : county,
      sector: sector as 0 | 1 | 4,
      control: 1,
      webAddress,
      host: normalizeCollegeHost(webAddress),
      matchesStreetAddress: buildStreetMatcher(record[AT_ADDR] ?? ''),
    });
  }
  return out;
}

export type CollegeBoardJoinUnit = {
  readonly pid6: string;
  readonly state: string;
  readonly name: string;
  readonly webAddress?: string | null;
  readonly zip?: string | null;
  /** In-memory only for matching; never returned or persisted. */
  readonly address1?: string | null;
};

const COLLEGE_STOP_WORDS: ReadonlySet<string> = new Set([
  'community',
  'cmty',
  'cmnty',
  'comm',
  'junior',
  'jr',
  'college',
  'colleges',
  'district',
  'dist',
  'county',
  'co',
  'area',
  'joint',
  'serv',
  'service',
  'system',
  'office',
  'technical',
  'tech',
  'public',
  'board',
  'of',
  'the',
  'and',
  'for',
  'in',
]);

function distinctiveWords(name: string): Set<string> {
  return new Set(
    unitNameKey(name)
      .split(' ')
      .filter((w) => w.length >= 2 && !COLLEGE_STOP_WORDS.has(w) && !/^\d+$/.test(w)),
  );
}

/**
 * Joins Census public college board units to IPEDS HD2024 rows by state, host, name words,
 * in-memory street address, and ZIP, strictly preferring `SECTOR 0` district/system offices over
 * member colleges (`SECTOR 1` / `SECTOR 4`).
 */
export function joinCollegeBoardsToIpeds(
  units: readonly CollegeBoardJoinUnit[],
  institutions: readonly IpedsInstitution[],
): ReadonlyMap<string, IpedsInstitution> {
  const byState = new Map<string, IpedsInstitution[]>();
  for (const inst of institutions) {
    const list = byState.get(inst.state) ?? [];
    list.push(inst);
    byState.set(inst.state, list);
  }

  const out = new Map<string, IpedsInstitution>();
  for (const unit of units) {
    const pool = byState.get(unit.state.trim().toUpperCase()) ?? [];
    if (pool.length === 0) continue;
    const unitHost = normalizeCollegeHost(unit.webAddress);
    const unitKey = unitNameKey(unit.name);
    const unitWords = distinctiveWords(unit.name);
    const unitZip = /^(\d{5})/.exec((unit.zip ?? '').trim())?.[1] ?? null;

    let best: { readonly inst: IpedsInstitution; readonly score: number } | null = null;
    for (const inst of pool) {
      let score = 0;
      const instHost = inst.host;
      const exactHost = unitHost !== null && instHost !== null && unitHost === instHost;
      if (exactHost) score += 60;

      const names = [inst.instnm, ...inst.aliases];
      const exactName = names.some((n) => unitNameKey(n) === unitKey);
      if (exactName) score += 50;

      const instWords = new Set<string>();
      for (const n of names) {
        for (const w of distinctiveWords(n)) instWords.add(w);
      }
      let overlap = 0;
      for (const w of unitWords) {
        if (instWords.has(w)) overlap += 1;
      }
      if (unitWords.size > 0 && overlap > 0) {
        score += Math.round((overlap / unitWords.size) * 40);
      }

      const zipMatch = unitZip !== null && inst.zip5 !== null && unitZip === inst.zip5;
      const streetMatch = unit.address1 ? inst.matchesStreetAddress(unit.address1) : false;
      if (zipMatch && streetMatch) score += 45;
      else if (zipMatch) score += 10;

      if (score < 40) continue;
      // Strongly prefer SECTOR 0 district/system office rows over member colleges.
      if (inst.sector === 0) score += 25;

      if (
        best === null ||
        score > best.score ||
        (score === best.score && inst.sector < best.inst.sector) ||
        (score === best.score && inst.sector === best.inst.sector && inst.unitid < best.inst.unitid)
      ) {
        best = { inst, score };
      }
    }

    if (best !== null) {
      out.set(unit.pid6, best.inst);
    }
  }
  return out;
}

const ZIP_TYPE = /zip/i;

/** Loads the IPEDS HD2024 directory from the dataset cache (or downloads it via `requireDatasetFile`). */
export async function loadIpedsDirectory(ctx: RunContext): Promise<{
  readonly institutions: ReadonlyMap<string, IpedsInstitution> | null;
  readonly needsSeed: boolean;
}> {
  let key: string;
  try {
    key = await requireDatasetFile(ctx, {
      dataset: IPEDS_HD.dataset,
      edition: IPEDS_HD.edition,
      url: IPEDS_HD.url,
      file: IPEDS_HD.file,
      expectContentType: ZIP_TYPE,
    });
  } catch (error) {
    if (error instanceof DatasetUnavailableError) {
      return { institutions: null, needsSeed: error.reason === 'needs_seed' };
    }
    throw error;
  }
  const temp = await datasetTempFile(ctx, key, '.zip');
  try {
    const stream = await openZipEntry(temp.path, IPEDS_HD.entry);
    const institutions = await readIpedsDirectory(stream);
    return { institutions, needsSeed: false };
  } finally {
    await temp.remove();
  }
}
