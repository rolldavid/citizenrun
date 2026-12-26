// Open Data Works local governing-body officials and terms reader.
//
// Reads the daily pack index (`https://opendataworks.org/data/latest/manifest.json`) and fetches
// the directory (`odw-directory-csv.zip`) and officials (`odw-officials-csv.zip`) CSV packs only
// when their `content_sha256` changes. Filters strictly to elected municipal councils and county
// governing boards (excluding planning boards, zoning boards, committees, advisory bodies, and
// appointed commissions), discards bogus placeholder end dates (>= 2033), strips all personal
// contact data, preserves last good rows on fetch failure, and carries CC BY 4.0 attribution.
import { createHash } from 'node:crypto';
import { Readable } from 'node:stream';
import { IsoDateSchema, IsoInstantSchema, looksPersonal } from '@citizenrun/shared';
import yauzl from 'yauzl';
import { z } from 'zod';
import { readDelimited } from '../../lib/csv.ts';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  failureOf,
  hasUnsafeComma,
  holderName,
  officialUrl,
  readFailure,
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

export const SOURCE_IDS = ['open-data-works-officials'] as const;

export const ODW_MANIFEST_URL = 'https://opendataworks.org/data/latest/manifest.json';
export const ODW_PACK_BASE_URL = 'https://opendataworks.org/data/latest/';
export const ODW_DATA_URL = 'https://opendataworks.org/data';
export const ODW_LICENSE_SPDX = 'CC-BY-4.0';
export const ODW_ATTRIBUTION =
  'Open Data Works (https://opendataworks.org/data), licensed under CC BY 4.0';

/** Sentinel term end years (such as 2099 or 9999) above this threshold are omitted. */
export const ODW_MAX_TERM_END_YEAR = 2032;

const MAX_MANIFEST_BYTES = 2_000_000;
const MAX_PACK_BYTES = 150_000_000;

export const OPEN_DATA_WORKS_OFFICIALS: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'US',
  name: 'Open Data Works Local Governing-Body Officials & Terms',
  publisher: 'Open Data Works',
  url: ODW_MANIFEST_URL,
  hosts: ['opendataworks.org'],
  form: 'csv',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: ODW_DATA_URL,
    sentence: 'Published by Open Data Works under CC BY 4.0 with required attribution.',
    readOn: '2026-12-24',
  },
  fields: [
    'officeTitle',
    'bodyName',
    'seat',
    'holder',
    'role',
    'termStart',
    'termEnd',
    'selection',
    'unitSite',
    'asOf',
  ],
  notes:
    'Reads the Open Data Works manifest and downloads directory and officials CSV packs only when content_sha256 changes. Retains elected councils and county boards only, excludes planning/zoning and appointed boards, strips personal contacts, and preserves last good rows on fetch failure.',
};

// --- manifest schema ---

const Sha256HexSchema = z.string().regex(/^[0-9a-f]{64}$/i);

export const OdwManifestTableSchema = z.object({
  table: z.string().min(1),
  rows: z.number().int().min(0),
  governments: z.number().int().min(0).optional(),
});

export const OdwManifestFileSchema = z.object({
  name: z.string().min(1).max(200),
  pack: z.string().min(1).max(60),
  format: z.enum(['csv', 'parquet']),
  rows: z.number().int().min(0),
  bytes: z.number().int().min(0),
  sha256: Sha256HexSchema,
  content_sha256: Sha256HexSchema,
  tables: z.array(OdwManifestTableSchema).optional(),
});
export type OdwManifestFile = z.infer<typeof OdwManifestFileSchema>;

export const OdwManifestSchema = z.object({
  schema_version: z.string().min(1),
  build_date: IsoDateSchema,
  built_at: IsoInstantSchema,
  files: z.array(OdwManifestFileSchema).min(1),
  fingerprint: z.record(z.string(), z.unknown()).optional(),
});
export type OdwManifest = z.infer<typeof OdwManifestSchema>;

/** Parses an Open Data Works `manifest.json` payload; returns null on invalid JSON or schema. */
export function parseOdwManifest(input: Uint8Array | string): OdwManifest | null {
  const text = typeof input === 'string' ? input : new TextDecoder('utf-8').decode(input);
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return null;
  }
  const parsed = OdwManifestSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

/** Finds a pack entry in the manifest by pack name and format (defaults to `csv`). */
export function findOdwPack(
  manifest: OdwManifest,
  pack: 'directory' | 'officials' | 'meetings' | 'finance',
  format: 'csv' | 'parquet' = 'csv',
): OdwManifestFile | null {
  return manifest.files.find((file) => file.pack === pack && file.format === format) ?? null;
}

/** Builds a safe pack download URL under `packBaseUrl` for a manifest file name. */
export function odwPackUrl(fileName: string, packBaseUrl: string = ODW_PACK_BASE_URL): string {
  const cleaned = fileName.trim();
  if (!/^[a-z0-9._-]+\.zip$/iu.test(cleaned)) {
    throw new RangeError(`invalid pack file name: ${cleaned}`);
  }
  const base = packBaseUrl.endsWith('/') ? packBaseUrl : `${packBaseUrl}/`;
  return `${base}${cleaned}`;
}

// --- CSV & ZIP helpers ---

/** Parses a UTF-8 CSV string with header row into keyed string records. */
export async function parseCsvRecords(csvText: string): Promise<readonly Record<string, string>[]> {
  if (csvText.trim() === '') return [];
  const rows: Record<string, string>[] = [];
  let headers: readonly string[] | null = null;
  const stream = Readable.from([Buffer.from(csvText, 'utf8')]);
  for await (const { record } of readDelimited(stream, {
    delimiter: ',',
    header: true,
    encoding: 'utf8',
  })) {
    if (headers === null) {
      headers = record.map((col) => col.trim().toLowerCase());
      continue;
    }
    const entry: Record<string, string> = {};
    for (let i = 0; i < headers.length; i += 1) {
      const col = headers[i];
      if (col !== undefined && col !== '') {
        entry[col] = record[i] ?? '';
      }
    }
    rows.push(entry);
  }
  return rows;
}

function validateZipEntryName(name: string): boolean {
  return !name.includes('..') && !name.startsWith('/') && yauzl.validateFileName(name) === null;
}

/**
 * Extracts requested CSV entries from an in-memory ZIP archive, rejecting unsafe paths and
 * streaming each matched entry through the shared CSV parser.
 */
export async function readOdwZipCsvTables(
  zipBytes: Uint8Array,
  wantedFiles: readonly string[],
): Promise<ReadonlyMap<string, readonly Record<string, string>[]>> {
  const wanted = new Set(wantedFiles.map((name) => name.toLowerCase()));
  const out = new Map<string, readonly Record<string, string>[]>();
  const zip = await yauzl.fromBufferPromise(
    Buffer.from(zipBytes.buffer, zipBytes.byteOffset, zipBytes.byteLength),
    { lazyEntries: true, autoClose: true },
  );

  const entries: yauzl.Entry[] = await new Promise((resolvePromise, reject) => {
    const seen: yauzl.Entry[] = [];
    zip.on('error', reject);
    zip.on('end', () => {
      resolvePromise(seen);
    });
    zip.on('entry', (entry: yauzl.Entry) => {
      seen.push(entry);
      zip.readEntry();
    });
    zip.readEntry();
  });

  try {
    for (const entry of entries) {
      if (!validateZipEntryName(entry.fileName)) {
        throw new RangeError(`unsafe zip entry name: ${entry.fileName}`);
      }
      const base = entry.fileName.split('/').at(-1)?.toLowerCase() ?? '';
      if (!wanted.has(base) && !wanted.has(entry.fileName.toLowerCase())) continue;
      const stream = await zip.openReadStreamPromise(entry);
      const rows: Record<string, string>[] = [];
      let headers: readonly string[] | null = null;
      for await (const { record } of readDelimited(stream, {
        delimiter: ',',
        header: true,
        encoding: 'utf8',
      })) {
        if (headers === null) {
          headers = record.map((col) => col.trim().toLowerCase());
          continue;
        }
        const obj: Record<string, string> = {};
        for (let i = 0; i < headers.length; i += 1) {
          const col = headers[i];
          if (col !== undefined && col !== '') {
            obj[col] = record[i] ?? '';
          }
        }
        rows.push(obj);
      }
      out.set(base, rows);
    }
  } finally {
    zip.close();
  }
  return out;
}

// --- governing body classification ---

const NON_GOVERNING_BODY_KINDS = new Set([
  'appointed',
  'advisory',
  'committee',
  'subcommittee',
  'planning',
  'zoning',
  'authority',
  'staff',
  'board_appointed',
  'commission_appointed',
  'judicial',
  'court',
  'quasi_judicial',
  'special',
  'school',
]);

const NON_GOVERNING_BODY_RE =
  /\b(?:planning|zoning|plan\s+commission|plan\s+board|board\s+of\s+adjustment|land\s+use|design\s+review|architectural\s+review|historic\s+preservation|heritage\s+preservation|development\s+review|platting|subdivision|site\s+plan|subcommittee|advisory|task\s+force|working\s+group|study\s+group|steering|appeals|board\s+of\s+review|equalization|assessment|pension|retirement|investment|audit|ethics|civil\s+service|personnel|licensing|liquor|beer\s+board|canvassing|board\s+of\s+elections|election\s+board|board\s+of\s+health|health\s+board|parks?(?:\s+(?:and|&)\s+recreation)?|recreation|library|museum|cemetery|tree\s+board|shade\s+tree|environmental|sustainability|climate|bicycle|pedestrian|accessibility|youth|senior|aging|veterans|women|diversity|human\s+rights|human\s+relations|community\s+relations|neighborhood|beautification|tourism|convention|visitors|economic\s+development|redevelopment|industrial\s+development|downtown\s+development|urban\s+renewal|blight|code\s+enforcement|nuisance|animal|agriculture|fair\s+board|airport|port\s+authority|housing\s+authority|housing\s+commission|transit\s+authority|transit\s+commission|traffic\s+commission|parking\s+authority|water\s+authority|water\s+commission|sewer\s+authority|utility\s+commission|building\s+authority|hospital\s+authority|police\s+commission|fire\s+commission|charter\s+(?:commission|review)|arts?\s+commission|cultural|school\s+board|board\s+of\s+education|school\s+committee|council\s+of\s+governments|regional\s+(?:planning|commission|council|authority)|metropolitan\s+planning|staff|internal|authority)\b/iu;

const COMMITTEE_EXCLUSION_RE = /\bcommittee\b/iu;
const TOWNSHIP_COMMITTEE_RE = /\btownship\s+committee\b/iu;

const ELECTED_GOVERNING_BODY_RE =
  /\b(?:city\s+council|town\s+council|village\s+council|borough\s+council|common\s+council|municipal\s+council|metro(?:politan)?\s+council|urban\s+county\s+council|consolidated\s+council|parish\s+council|district\s+council|county\s+council|county\s+board|county\s+commission(?:ers)?|board\s+of\s+county\s+commissioners|board\s+of\s+commission(?:ers)?|city\s+commission|board\s+of\s+supervisors|commissioner(?:s['’]?|['’]s)\s+court|fiscal\s+court|quorum\s+court|police\s+jury|board\s+of\s+chosen\s+freeholders|board\s+of\s+county\s+legislators|county\s+legislature|(?:county|borough|municipal|city(?:\s+and\s+borough)?)\s+assembly|board\s+of\s+(?:mayor\s+(?:and|&)\s+)?alder(?:men|persons)|aldermanic\s+board|board\s+of\s+trustees|town\s+board|village\s+board|township\s+board|township\s+committee|board\s+of\s+select(?:men|persons)|select\s*board|mayor\s+(?:and|&)\s+(?:city\s+|town\s+)?council|mayor\s+(?:and|&)\s+board|governing\s+body|legislative\s+(?:body|council))\b|^(?:council|assembly)$/iu;

/**
 * True only for elected municipal councils and county governing boards.
 * Strictly excludes planning boards, zoning boards, committees (except New Jersey township
 * committees), advisory boards, authorities, and non-governing `body_kind` classifications.
 */
export function isElectedGoverningBody(
  bodyName: string | null | undefined,
  bodyKind?: string | null,
): boolean {
  const kind = bodyKind?.trim().toLowerCase() ?? '';
  if (kind !== '' && NON_GOVERNING_BODY_KINDS.has(kind)) return false;

  const cleaned = words(bodyName ?? '');
  if (cleaned === '') return false;
  if (NON_GOVERNING_BODY_RE.test(cleaned)) return false;
  if (COMMITTEE_EXCLUSION_RE.test(cleaned) && !TOWNSHIP_COMMITTEE_RE.test(cleaned)) {
    return false;
  }
  return ELECTED_GOVERNING_BODY_RE.test(cleaned);
}

// --- government index ---

export type OdwGovernment = {
  readonly governmentId: string;
  readonly state: string;
  readonly govType: string;
  readonly rawName: string;
  readonly unitName: string;
  readonly unitKind: DirectoryUnitKind | null;
  readonly isActive: boolean;
  readonly websiteUrl: string | null;
};

function truthyFlag(value: string | undefined): boolean {
  const normalized = value?.trim().toLowerCase() ?? '';
  return normalized === '1' || normalized === 'true' || normalized === 'yes' || normalized === 't';
}

function falsyFlag(value: string | undefined): boolean {
  const normalized = value?.trim().toLowerCase() ?? '';
  return normalized === '0' || normalized === 'false' || normalized === 'no' || normalized === 'f';
}

function pickField(record: Record<string, string>, keys: readonly string[]): string {
  for (const key of keys) {
    const val = record[key];
    if (val !== undefined && val.trim() !== '') return words(val);
  }
  return '';
}

const UPPER_PARTICLES = new Set(['of', 'and', 'the', 'in', 'on', 'at', 'de', 'la', 'del']);

function titleCaseName(raw: string): string {
  return words(raw)
    .split(' ')
    .map((word, index) =>
      word
        .split('-')
        .map((part) => {
          const lower = part.toLowerCase();
          if (index > 0 && UPPER_PARTICLES.has(lower)) return lower;
          if (/^(?:st\.?|mt\.?)$/iu.test(part)) {
            return part.charAt(0).toUpperCase() + part.slice(1).toLowerCase();
          }
          return part.charAt(0).toUpperCase() + part.slice(1).toLowerCase();
        })
        .join('-'),
    )
    .join(' ')
    .replace(/\bMc([a-z])/gu, (_, ch: string) => `Mc${ch.toUpperCase()}`);
}

/** Normalizes a Census-style government name and `gov_type` into a `DirectoryUnit` name and kind. */
export function normalizeOdwGovernmentName(
  rawName: string,
  govType: string,
): { readonly name: string; readonly kind: DirectoryUnitKind | null } {
  const cleaned = words(rawName);
  const type = govType.trim().toLowerCase();

  const cityCounty = /^CITY\s+AND\s+COUNTY\s+OF\s+(.+)$/iu.exec(cleaned);
  if (cityCounty?.[1]) {
    return { name: titleCaseName(cityCounty[1]), kind: 'city' };
  }
  const metro = /^(?:METRO(?:POLITAN)?\s+GOVERNMENT\s+OF|UNIFIED\s+GOVERNMENT\s+OF)\s+(.+)$/iu.exec(
    cleaned,
  );
  if (metro?.[1]) {
    return { name: titleCaseName(metro[1]), kind: 'city' };
  }
  const county = /^(?:COUNTY|PARISH|BOROUGH)\s+OF\s+(.+)$/iu.exec(cleaned);
  if (county?.[1] && (type === 'county' || /^COUNTY\s+OF\b/iu.test(cleaned))) {
    const label = /^PARISH\s+OF\b/iu.test(cleaned)
      ? `${titleCaseName(county[1])} Parish`
      : /^BOROUGH\s+OF\b/iu.test(cleaned)
        ? `${titleCaseName(county[1])} Borough`
        : `${titleCaseName(county[1])} County`;
    return { name: label, kind: 'county' };
  }
  const city = /^CITY\s+OF\s+(.+)$/iu.exec(cleaned);
  if (city?.[1]) return { name: titleCaseName(city[1]), kind: 'city' };

  const town = /^TOWN\s+OF\s+(.+)$/iu.exec(cleaned);
  if (town?.[1]) {
    return {
      name: titleCaseName(town[1]),
      kind: type === 'township' ? 'township' : 'town',
    };
  }
  const village = /^VILLAGE\s+OF\s+(.+)$/iu.exec(cleaned);
  if (village?.[1]) return { name: titleCaseName(village[1]), kind: 'village' };

  const township = /^(?:CHARTER\s+)?TOWNSHIP\s+OF\s+(.+)$/iu.exec(cleaned);
  if (township?.[1]) return { name: titleCaseName(township[1]), kind: 'township' };

  const borough = /^BOROUGH\s+OF\s+(.+)$/iu.exec(cleaned);
  if (borough?.[1]) return { name: titleCaseName(borough[1]), kind: 'borough' };

  const fallbackKind: DirectoryUnitKind | null =
    type === 'county'
      ? 'county'
      : type === 'township'
        ? 'township'
        : type === 'municipal' || type === 'municipality' || type === 'city'
          ? 'city'
          : type === 'school' || type === 'school_district'
            ? 'school_district'
            : type === 'special' || type === 'special_district'
              ? 'special_district'
              : null;

  const formatted = titleCaseName(cleaned);
  if (fallbackKind === 'county' && !/\b(?:County|Parish|Borough)$/iu.test(formatted)) {
    return { name: `${formatted} County`, kind: 'county' };
  }
  return { name: formatted, kind: fallbackKind };
}

/** Parses `odw-governments.csv` records into a map keyed by Census PID6 `government_id`. */
export function parseOdwGovernments(
  records: readonly Record<string, string>[],
): ReadonlyMap<string, OdwGovernment> {
  const byId = new Map<string, OdwGovernment>();
  for (const record of records) {
    const governmentId = pickField(record, ['government_id', 'census_id_pid6', 'pid6']);
    const state = pickField(record, ['state', 'state_code', 'state_abbr']).toUpperCase();
    const rawName = pickField(record, ['name', 'government_name']);
    if (governmentId === '' || !/^[A-Z]{2}$/u.test(state) || rawName === '') continue;
    const activeRaw = record['is_active'];
    const isActive = activeRaw === undefined || activeRaw.trim() === '' || truthyFlag(activeRaw);
    if (!isActive) continue;
    const govType = pickField(record, ['gov_type', 'government_type', 'type']).toLowerCase();
    const normalized = normalizeOdwGovernmentName(rawName, govType);
    const websiteRaw = pickField(record, ['website_url', 'website']);
    const websiteStatus = pickField(record, ['website_status']).toLowerCase();
    const websiteUrl =
      websiteStatus === 'confirmed_none' || websiteRaw === '' ? null : officialUrl(websiteRaw);
    byId.set(governmentId, {
      governmentId,
      state,
      govType,
      rawName,
      unitName: normalized.name,
      unitKind: normalized.kind,
      isActive: true,
      websiteUrl,
    });
  }
  return byId;
}

// --- officials & terms parsing ---

const HONORIFIC_PREFIX_RE =
  /^(?:Hon\.?|Honorable|Mayor|Vice\s+Mayor|Deputy\s+Mayor|Council\s*member|Councilman|Councilwoman|Councilor|Councillor|Alder(?:man|woman|person)|Commissioner|Supervisor|Trustee|Select(?:man|woman|person)|Chair(?:man|woman|person)?|President|Mr\.?|Mrs\.?|Ms\.?|Dr\.?)\s+/iu;

const SUFFIX_AFTER_COMMA_RE = /^(?:Jr\.?|Junior|Sr\.?|Senior|II|III|IV|V|VI)$/iu;

const NON_HOLDER_NAME_RE =
  /\b(?:vacant|vacancy|unfilled|open\s+seat|tbd|unknown|none|position\s+\d+|district\s+\d+|seat\s+\d+|city\s+clerk|county\s+clerk|staff|administrator|manager|attorney)\b/iu;

const ROLE_PATTERNS: readonly (readonly [RegExp, string])[] = [
  [/\bmayor\s+pro\s+tem(?:pore)?\b/iu, 'Mayor Pro Tem'],
  [/\bvice\s+mayor\b/iu, 'Vice Mayor'],
  [/\bdeputy\s+mayor\b/iu, 'Deputy Mayor'],
  [/\bvice[\s-]+chair(?:man|woman|person)?\b/iu, 'Vice Chair'],
  [/\bchair(?:man|woman|person)?\b/iu, 'Chair'],
  [/\bvice[\s-]+president\b/iu, 'Vice President'],
  [/\bpresident\b/iu, 'President'],
];

function stripInlineContact(raw: string): string {
  return words(
    raw
      .replace(/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/gu, ' ')
      .replace(/https?:\/\/\S+|www\.\S+/giu, ' ')
      .replace(/(?:\+?1[\s.-]?)?\(?\b[2-9]\d{2}\)?[\s.-]?\d{3}[\s.-]?\d{4}\b/gu, ' ')
      .replace(/\bP\.?\s*O\.?\s*Box\s+\d+\b/giu, ' '),
  );
}

/** Parses an official name from an Open Data Works record, rejecting titles, vacancies, and PII. */
export function parseOdwOfficialName(raw: string): HolderName | null {
  let text = stripInlineContact(raw);
  if (text === '' || looksPersonal(text) || NON_HOLDER_NAME_RE.test(text)) return null;
  // Strip repeated honorifics/titles before the personal name.
  let previous = '';
  while (text !== previous) {
    previous = text;
    text = text.replace(HONORIFIC_PREFIX_RE, '').trim();
  }
  if (text === '' || NON_HOLDER_NAME_RE.test(text)) return null;

  // Convert "Last, First [Middle]" to "First [Middle] Last" unless the part after the comma is a suffix.
  const comma = text.indexOf(',');
  if (comma > 0 && text.indexOf(',', comma + 1) === -1) {
    const left = words(text.slice(0, comma));
    const right = words(text.slice(comma + 1));
    if (left !== '' && right !== '' && !SUFFIX_AFTER_COMMA_RE.test(right)) {
      text = `${right} ${left}`;
    }
  }

  const parsed = holderName(text);
  if (parsed === null || hasUnsafeComma(text, parsed)) return null;
  if (parsed.first === null || parsed.last === null) return null;
  return parsed;
}

/** Parses a date (`YYYY-MM-DD`, `YYYY-MM`, or `YYYY`) and drops bogus sentinel end years (>= 2033). */
export function parseOdwTermDate(raw: string, isEndDate: boolean): string | null {
  const cleaned = raw.trim();
  if (cleaned === '') return null;
  const isoPrefix = /^(\d{4}-\d{2}-\d{2})/u.exec(cleaned)?.[1];
  if (isoPrefix !== undefined) {
    if (!IsoDateSchema.safeParse(isoPrefix).success) return null;
    const year = Number.parseInt(isoPrefix.slice(0, 4), 10);
    if (year < 1950 || (isEndDate && year > ODW_MAX_TERM_END_YEAR) || (!isEndDate && year > 2035)) {
      return null;
    }
    return isoPrefix;
  }
  const yearMonth = /^(\d{4}-\d{2})$/u.exec(cleaned)?.[1];
  if (yearMonth !== undefined) {
    const year = Number.parseInt(yearMonth.slice(0, 4), 10);
    const month = Number.parseInt(yearMonth.slice(5, 7), 10);
    if (month < 1 || month > 12) return null;
    if (year < 1950 || (isEndDate && year > ODW_MAX_TERM_END_YEAR) || (!isEndDate && year > 2035)) {
      return null;
    }
    return yearMonth;
  }
  const yearOnly = /^(\d{4})$/u.exec(cleaned)?.[1];
  if (yearOnly !== undefined) {
    const year = Number.parseInt(yearOnly, 10);
    if (year < 1950 || (isEndDate && year > ODW_MAX_TERM_END_YEAR) || (!isEndDate && year > 2035)) {
      return null;
    }
    return yearOnly;
  }
  return null;
}

function isExpiredTerm(termEnd: string | null, readOn: string): boolean {
  if (termEnd === null) return false;
  if (termEnd.length === 10) return termEnd < readOn;
  if (termEnd.length === 7) return termEnd < readOn.slice(0, 7);
  if (termEnd.length === 4) return termEnd < readOn.slice(0, 4);
  return false;
}

function defaultOfficeTitle(bodyName: string, unitKind: DirectoryUnitKind | null): string {
  const lower = bodyName.toLowerCase();
  if (lower.includes('supervisor')) return 'County Supervisor';
  if (lower.includes('commissioner')) {
    return unitKind === 'county' ? 'County Commissioner' : 'Commissioner';
  }
  if (lower.includes('alder')) return 'Alderman';
  if (lower.includes('select')) return 'Selectboard Member';
  if (lower.includes('trustee')) return 'Trustee';
  if (lower.includes('legislator') || lower.includes('legislature')) return 'County Legislator';
  if (lower.includes('assembly')) return 'Assembly Member';
  if (unitKind === 'county') return 'County Council Member';
  return 'City Council Member';
}

function extractRole(rawTitle: string, rawRole: string): string | null {
  const source = rawRole !== '' ? rawRole : rawTitle;
  for (const [pattern, canonical] of ROLE_PATTERNS) {
    if (pattern.test(source)) return canonical;
  }
  return null;
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

export type ParseOdwOfficialsInput = {
  readonly governments: ReadonlyMap<string, OdwGovernment>;
  readonly officials: readonly Record<string, string>[];
  readonly terms?: readonly Record<string, string>[];
  readonly readOn: string;
  readonly asOf?: string | null;
  readonly stateFilter?: string;
};

export type ParseOdwOfficialsResult = {
  readonly rows: readonly DirectoryRow[];
  readonly droppedContact: number;
  readonly skippedNonGoverning: number;
  readonly skippedExpired: number;
  readonly unread: readonly string[];
};

type TermInfo = {
  readonly bodyName: string;
  readonly bodyKind: string;
  readonly title: string;
  readonly seat: string;
  readonly role: string;
  readonly termStart: string | null;
  readonly termEnd: string | null;
  readonly sourceUrl: string | null;
  readonly isCurrent: boolean;
  readonly expired: boolean;
};

/**
 * Parses Open Data Works `odw-officials.csv` and `odw-official-terms.csv` joined with
 * `odw-governments.csv` into contact-free `DirectoryRow` records for elected councils and county
 * boards only.
 */
export function parseOdwOfficials(input: ParseOdwOfficialsInput): ParseOdwOfficialsResult {
  if (!IsoDateSchema.safeParse(input.readOn).success) {
    return { rows: [], droppedContact: 0, skippedNonGoverning: 0, skippedExpired: 0, unread: [] };
  }
  const stateFilter = input.stateFilter?.trim().toUpperCase();

  // Index current governing terms by official_id when `odw-official-terms.csv` is supplied.
  const termsByOfficial = new Map<string, TermInfo[]>();
  const termsSeenOfficials = new Set<string>();
  const standaloneTerms: Record<string, string>[] = [];
  let skippedNonGoverning = 0;
  let skippedExpired = 0;

  for (const term of input.terms ?? []) {
    const officialId = pickField(term, ['official_id', 'person_id']);
    if (officialId !== '') termsSeenOfficials.add(officialId);
    const bodyName = pickField(term, ['body_name', 'body', 'governing_body']);
    const bodyKind = pickField(term, ['body_kind', 'body_type']);
    if (!isElectedGoverningBody(bodyName, bodyKind)) {
      skippedNonGoverning += 1;
      continue;
    }
    const currentFlag = term['is_current'] ?? term['active'];
    if (falsyFlag(currentFlag)) {
      skippedExpired += 1;
      continue;
    }
    const termStart = parseOdwTermDate(
      pickField(term, ['start_date', 'term_start', 'started_on']),
      false,
    );
    const termEnd = parseOdwTermDate(pickField(term, ['end_date', 'term_end', 'ends_on']), true);
    if (isExpiredTerm(termEnd, input.readOn)) {
      skippedExpired += 1;
      continue;
    }
    const info: TermInfo = {
      bodyName,
      bodyKind,
      title: pickField(term, ['office_title', 'title', 'position']),
      seat: pickField(term, ['district', 'ward', 'seat', 'seat_label']),
      role: pickField(term, ['role', 'officer_role']),
      termStart,
      termEnd,
      sourceUrl: officialUrl(pickField(term, ['source_url', 'official_url', 'page_url'])),
      isCurrent: true,
      expired: false,
    };
    if (officialId !== '') {
      const list = termsByOfficial.get(officialId) ?? [];
      list.push(info);
      termsByOfficial.set(officialId, list);
    }
    if (pickField(term, ['full_name', 'official_name', 'name']) !== '') {
      standaloneTerms.push(term);
    }
  }

  const rawRows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();
  const matchedOfficialIds = new Set<string>();

  const emitRow = (params: {
    gov: OdwGovernment;
    rawName: string;
    bodyName: string;
    bodyKind: string;
    rawTitle: string;
    rawSeat: string;
    rawRole: string;
    termStart: string | null;
    termEnd: string | null;
    sourceUrl: string | null;
  }): void => {
    if (stateFilter !== undefined && params.gov.state !== stateFilter) return;
    if (!isElectedGoverningBody(params.bodyName, params.bodyKind)) {
      skippedNonGoverning += 1;
      return;
    }
    if (isExpiredTerm(params.termEnd, input.readOn)) {
      skippedExpired += 1;
      return;
    }
    const holder = parseOdwOfficialName(params.rawName);
    if (holder === null) {
      if (params.rawName !== '' && !looksPersonal(params.rawName)) {
        unread.push(`${params.gov.state} ${params.gov.unitName} | ${params.rawName}`);
      }
      return;
    }

    const cleanTitle = stripInlineContact(params.rawTitle);
    const officeTitle =
      cleanTitle !== '' && !looksPersonal(cleanTitle)
        ? cleanTitle
        : defaultOfficeTitle(params.bodyName, params.gov.unitKind);
    const cleanSeat = stripInlineContact(params.rawSeat);
    const seat = cleanSeat !== '' && !looksPersonal(cleanSeat) ? cleanSeat : null;
    const role = extractRole(cleanTitle, stripInlineContact(params.rawRole));
    const sourceUrl = params.sourceUrl ?? params.gov.websiteUrl ?? ODW_DATA_URL;
    const dedupeKey = [
      params.gov.governmentId,
      params.bodyName.toLowerCase(),
      (seat ?? '').toLowerCase(),
      holder.full.toLowerCase(),
    ].join('|');
    if (seen.has(dedupeKey)) return;
    seen.add(dedupeKey);

    rawRows.push(
      directoryRow({
        directory: OPEN_DATA_WORKS_OFFICIALS.key,
        unit: {
          state: params.gov.state,
          name: params.gov.unitName,
          kind: params.gov.unitKind,
          county: null,
        },
        officeTitle,
        bodyName: params.bodyName,
        seat,
        holder,
        role,
        termStart: params.termStart,
        termEnd: params.termEnd,
        selection: 'elected',
        unitSite: params.gov.websiteUrl,
        sourceUrl,
        quote: words(
          `census:${params.gov.governmentId} | ${params.gov.unitName} | ${params.bodyName} | ${officeTitle}${seat ? ` (${seat})` : ''} | ${holder.full} | ${ODW_ATTRIBUTION}`,
        ),
        readOn: input.readOn,
        asOf: input.asOf ?? null,
      }),
    );
  };

  for (const official of input.officials) {
    const govId = pickField(official, ['government_id', 'census_id_pid6', 'pid6']);
    const gov = input.governments.get(govId);
    if (gov === undefined) continue;

    const currentFlag = official['is_current'] ?? official['active'];
    if (falsyFlag(currentFlag)) {
      skippedExpired += 1;
      continue;
    }

    const officialId = pickField(official, ['official_id', 'id', 'person_id']);
    const rawName = pickField(official, ['full_name', 'official_name', 'name']);
    const officialSourceUrl = officialUrl(
      pickField(official, ['source_url', 'official_url', 'page_url', 'portal_url']),
    );
    const joinedTerms = officialId !== '' ? termsByOfficial.get(officialId) : undefined;

    if (joinedTerms !== undefined && joinedTerms.length > 0) {
      matchedOfficialIds.add(officialId);
      for (const term of joinedTerms) {
        emitRow({
          gov,
          rawName,
          bodyName: term.bodyName,
          bodyKind: term.bodyKind,
          rawTitle: term.title || pickField(official, ['office_title', 'title', 'position']),
          rawSeat: term.seat || pickField(official, ['district', 'ward', 'seat', 'seat_label']),
          rawRole: term.role || pickField(official, ['role', 'officer_role']),
          termStart: term.termStart,
          termEnd: term.termEnd,
          sourceUrl: term.sourceUrl ?? officialSourceUrl,
        });
      }
      continue;
    }

    // If the official appeared in `odw-official-terms.csv` but all of their terms were filtered
    // out (non-governing or expired), skip without double-counting.
    if (officialId !== '' && termsSeenOfficials.has(officialId)) {
      continue;
    }

    const bodyName = pickField(official, ['body_name', 'body', 'governing_body']);
    const bodyKind = pickField(official, ['body_kind', 'body_type']);
    emitRow({
      gov,
      rawName,
      bodyName,
      bodyKind,
      rawTitle: pickField(official, ['office_title', 'title', 'position']),
      rawSeat: pickField(official, ['district', 'ward', 'seat', 'seat_label']),
      rawRole: pickField(official, ['role', 'officer_role']),
      termStart: parseOdwTermDate(
        pickField(official, ['start_date', 'term_start', 'started_on']),
        false,
      ),
      termEnd: parseOdwTermDate(pickField(official, ['end_date', 'term_end', 'ends_on']), true),
      sourceUrl: officialSourceUrl,
    });
  }

  // Also emit any standalone rows from `odw-official-terms.csv` whose official_id was not in `officials`.
  for (const term of standaloneTerms) {
    const officialId = pickField(term, ['official_id', 'person_id']);
    if (officialId !== '' && matchedOfficialIds.has(officialId)) continue;
    const govId = pickField(term, ['government_id', 'census_id_pid6', 'pid6']);
    const gov = input.governments.get(govId);
    if (gov === undefined) continue;
    emitRow({
      gov,
      rawName: pickField(term, ['full_name', 'official_name', 'name']),
      bodyName: pickField(term, ['body_name', 'body', 'governing_body']),
      bodyKind: pickField(term, ['body_kind', 'body_type']),
      rawTitle: pickField(term, ['office_title', 'title', 'position']),
      rawSeat: pickField(term, ['district', 'ward', 'seat', 'seat_label']),
      rawRole: pickField(term, ['role', 'officer_role']),
      termStart: parseOdwTermDate(
        pickField(term, ['start_date', 'term_start', 'started_on']),
        false,
      ),
      termEnd: parseOdwTermDate(pickField(term, ['end_date', 'term_end', 'ends_on']), true),
      sourceUrl: officialUrl(pickField(term, ['source_url', 'official_url', 'page_url'])),
    });
  }

  rawRows.sort(
    (a, b) =>
      byteOrder(a.unit.state, b.unit.state) ||
      byteOrder(a.unit.name, b.unit.name) ||
      byteOrder(a.bodyName ?? '', b.bodyName ?? '') ||
      byteOrder(a.seat ?? '', b.seat ?? '') ||
      byteOrder(a.holder?.full ?? '', b.holder?.full ?? ''),
  );

  const cleaned = cleanRows(rawRows);
  return {
    rows: cleaned.rows,
    droppedContact: cleaned.droppedContact,
    skippedNonGoverning,
    skippedExpired,
    unread,
  };
}

// --- network reader with content_sha256 gating & last-good preservation ---

export type OdwOfficialsFetchState = {
  readonly officialsContentSha256: string | null;
  readonly directoryContentSha256: string | null;
  readonly lastBuildDate: string | null;
};

export type ReadOdwOfficialsOptions = {
  readonly state?: string;
  readonly previousState?: OdwOfficialsFetchState | null;
  readonly lastGoodRows?: readonly DirectoryRow[];
  readonly manifestUrl?: string;
  readonly packBaseUrl?: string;
};

export type OdwOfficialsReadResult = {
  readonly read: DirectoryRead;
  readonly state: OdwOfficialsFetchState;
  readonly unchanged: boolean;
  readonly preservedLastGood: boolean;
  readonly licenseSpdx: typeof ODW_LICENSE_SPDX;
  readonly attribution: typeof ODW_ATTRIBUTION;
};

type StreamBytesResult =
  { readonly kind: 'ok'; readonly url: string; readonly bytes: Uint8Array } | FetchFailure;

export async function streamOdwBytes(
  ctx: RunContext,
  url: string,
  maxBytes: number,
  state: string = 'US',
): Promise<StreamBytesResult> {
  const chunks: Uint8Array[] = [];
  let total = 0;
  const res = await ctx.fetcher.stream(
    {
      url,
      class: 'dataset',
      state,
      maxBytes,
      transientStream: true,
    },
    async (body) => {
      for await (const chunk of body) {
        if (!(chunk instanceof Uint8Array) || total + chunk.length > maxBytes) return 'abort';
        chunks.push(chunk);
        total += chunk.length;
      }
      return 'done';
    },
  );
  if (res.kind !== 'streamed') return failureOf(url, res);
  if (res.aborted || res.status !== 200) return { kind: 'fetch_error', url };
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.length;
  }
  return { kind: 'ok', url: res.finalUrl, bytes: merged };
}

function preserveOrFail(
  directory: string,
  failure: DirectoryRead,
  previousState: OdwOfficialsFetchState,
  lastGoodRows: readonly DirectoryRow[] | undefined,
  failedUrl: string,
): OdwOfficialsReadResult {
  if (lastGoodRows !== undefined && lastGoodRows.length > 0) {
    const cleaned = cleanRows(lastGoodRows);
    return {
      read: {
        kind: 'ok',
        directory,
        rows: cleaned.rows,
        counts: countsOf(cleaned.rows, 0, cleaned.droppedContact, 0),
        refused: failure.kind === 'refused' ? [failedUrl] : [],
        failed: failure.kind === 'refused' ? [] : [failedUrl],
        unreadLines: [],
      },
      state: previousState,
      unchanged: false,
      preservedLastGood: true,
      licenseSpdx: ODW_LICENSE_SPDX,
      attribution: ODW_ATTRIBUTION,
    };
  }
  return {
    read: failure,
    state: previousState,
    unchanged: false,
    preservedLastGood: false,
    licenseSpdx: ODW_LICENSE_SPDX,
    attribution: ODW_ATTRIBUTION,
  };
}

/**
 * Reads Open Data Works council and county board officials through the manifest, downloading packs
 * only when `content_sha256` changes and preserving `lastGoodRows` if any fetch fails.
 */
export async function readOpenDataWorksOfficials(
  ctx: RunContext,
  opts: ReadOdwOfficialsOptions = {},
): Promise<OdwOfficialsReadResult> {
  const directory = OPEN_DATA_WORKS_OFFICIALS.key;
  const manifestUrl = opts.manifestUrl ?? ODW_MANIFEST_URL;
  const packBaseUrl = opts.packBaseUrl ?? ODW_PACK_BASE_URL;
  const fetchState = opts.state ?? 'US';
  const previousState: OdwOfficialsFetchState = opts.previousState ?? {
    officialsContentSha256: null,
    directoryContentSha256: null,
    lastBuildDate: null,
  };

  const manifestRes = await streamOdwBytes(ctx, manifestUrl, MAX_MANIFEST_BYTES, fetchState);
  if (manifestRes.kind !== 'ok') {
    return preserveOrFail(
      directory,
      readFailure(directory, manifestRes),
      previousState,
      opts.lastGoodRows,
      manifestUrl,
    );
  }

  const manifest = parseOdwManifest(manifestRes.bytes);
  if (manifest === null) {
    return preserveOrFail(
      directory,
      { kind: 'format', directory, url: manifestUrl },
      previousState,
      opts.lastGoodRows,
      manifestUrl,
    );
  }

  const dirPack = findOdwPack(manifest, 'directory', 'csv');
  const offPack = findOdwPack(manifest, 'officials', 'csv');
  if (dirPack === null || offPack === null) {
    return preserveOrFail(
      directory,
      { kind: 'format', directory, url: manifestUrl },
      previousState,
      opts.lastGoodRows,
      manifestUrl,
    );
  }

  const hashesUnchanged =
    previousState.officialsContentSha256 === offPack.content_sha256 &&
    previousState.directoryContentSha256 === dirPack.content_sha256;

  if (hashesUnchanged && opts.lastGoodRows !== undefined && opts.lastGoodRows.length > 0) {
    const cleaned = cleanRows(opts.lastGoodRows);
    return {
      read: {
        kind: 'ok',
        directory,
        rows: cleaned.rows,
        counts: countsOf(cleaned.rows, 1, cleaned.droppedContact, 0),
        refused: [],
        failed: [],
        unreadLines: [],
      },
      state: previousState,
      unchanged: true,
      preservedLastGood: false,
      licenseSpdx: ODW_LICENSE_SPDX,
      attribution: ODW_ATTRIBUTION,
    };
  }

  const dirUrl = odwPackUrl(dirPack.name, packBaseUrl);
  const offUrl = odwPackUrl(offPack.name, packBaseUrl);

  const dirRes = await streamOdwBytes(ctx, dirUrl, MAX_PACK_BYTES, fetchState);
  if (dirRes.kind !== 'ok') {
    return preserveOrFail(
      directory,
      readFailure(directory, dirRes),
      previousState,
      opts.lastGoodRows,
      dirUrl,
    );
  }
  const offRes = await streamOdwBytes(ctx, offUrl, MAX_PACK_BYTES, fetchState);
  if (offRes.kind !== 'ok') {
    return preserveOrFail(
      directory,
      readFailure(directory, offRes),
      previousState,
      opts.lastGoodRows,
      offUrl,
    );
  }

  // Verify downloaded archive SHA-256 digests against the manifest before unpacking.
  const dirDigest = createHash('sha256').update(dirRes.bytes).digest('hex');
  const offDigest = createHash('sha256').update(offRes.bytes).digest('hex');
  if (
    dirDigest.toLowerCase() !== dirPack.sha256.toLowerCase() ||
    offDigest.toLowerCase() !== offPack.sha256.toLowerCase()
  ) {
    return preserveOrFail(
      directory,
      { kind: 'format', directory, url: offUrl },
      previousState,
      opts.lastGoodRows,
      offUrl,
    );
  }

  let dirTables: ReadonlyMap<string, readonly Record<string, string>[]>;
  let offTables: ReadonlyMap<string, readonly Record<string, string>[]>;
  try {
    dirTables = await readOdwZipCsvTables(dirRes.bytes, ['odw-governments.csv']);
    offTables = await readOdwZipCsvTables(offRes.bytes, [
      'odw-officials.csv',
      'odw-official-terms.csv',
    ]);
  } catch {
    return preserveOrFail(
      directory,
      { kind: 'format', directory, url: offUrl },
      previousState,
      opts.lastGoodRows,
      offUrl,
    );
  }

  const govRecords = dirTables.get('odw-governments.csv') ?? [];
  const officialRecords = offTables.get('odw-officials.csv') ?? [];
  const termRecords = offTables.get('odw-official-terms.csv') ?? [];
  if (govRecords.length === 0 || (officialRecords.length === 0 && termRecords.length === 0)) {
    return preserveOrFail(
      directory,
      { kind: 'format', directory, url: offUrl },
      previousState,
      opts.lastGoodRows,
      offUrl,
    );
  }

  const governments = parseOdwGovernments(govRecords);
  const parsed = parseOdwOfficials({
    governments,
    officials: officialRecords,
    terms: termRecords,
    readOn: ctx.today,
    asOf: manifest.build_date,
    ...(opts.state !== undefined ? { stateFilter: opts.state } : {}),
  });

  if (parsed.rows.length === 0) {
    return preserveOrFail(
      directory,
      { kind: 'format', directory, url: offUrl },
      previousState,
      opts.lastGoodRows,
      offUrl,
    );
  }

  return {
    read: {
      kind: 'ok',
      directory,
      rows: parsed.rows,
      counts: countsOf(parsed.rows, 3, parsed.droppedContact, parsed.unread.length),
      refused: [],
      failed: [],
      unreadLines: parsed.unread,
    },
    state: {
      officialsContentSha256: offPack.content_sha256,
      directoryContentSha256: dirPack.content_sha256,
      lastBuildDate: manifest.build_date,
    },
    unchanged: false,
    preservedLastGood: false,
    licenseSpdx: ODW_LICENSE_SPDX,
    attribution: ODW_ATTRIBUTION,
  };
}
