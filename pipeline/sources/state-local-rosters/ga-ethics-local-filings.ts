// Georgia State Ethics Commission (PeachFile): Local Filings Personal Financial
// Disclosure Statement (PFDS) public CSV grid reader and dated second-proof
// corroborator.
//
// Reads the public PeachFile local filings CSV export via HTTP POST:
// `https://api-peachfile.ethics.ga.gov/api/PublicGridDownload/DownloadPublicGridData`
// (public portal: `https://peachfile.ethics.ga.gov/`).
//
// Under O.C.G.A. §§ 21-5-3(22)(G) and 21-5-50(a)(3.1), elected municipal officials
// file annual Personal Financial Disclosure Statements with their city clerk, who
// forwards them to the Ethics Commission. This module streams the CSV strictly in
// memory (`transientStream: true`), skips the title line above the real CSV header,
// reads `Local Filing Office Name` and `Document Type`, never opens individual
// disclosure forms, and strips any contact or address columns at parse time.
//
// CRITICAL CORROBORATION-ONLY RULE:
// PeachFile omits the seat/post on most rows and mixes incumbents with candidates,
// judges, and municipal staff. It ONLY confirms and dates an existing GMA or
// official municipal roster name (`corroborateWithPeachFile`) and MUST NEVER seat
// a person by itself.
import { nameKey } from '@citizenrun/shared';
import { parse } from 'csv-parse/sync';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  failureOf,
  hasUnsafeComma,
  holderName,
  readFailure,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource, DirectoryUnitKind } from './types.ts';

export const SOURCE_IDS = ['ga-ethics-local-filings'] as const;

export const GA_PEACHFILE_PORTAL_URL = 'https://peachfile.ethics.ga.gov/';
export const GA_PEACHFILE_LOCAL_GRID_URL =
  'https://api-peachfile.ethics.ga.gov/api/PublicGridDownload/DownloadPublicGridData';

export const GA_ETHICS_LOCAL_FILINGS: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'GA',
  name: 'Georgia Ethics Commission PeachFile Local Filings Directory',
  publisher: 'Georgia State Ethics Commission',
  url: GA_PEACHFILE_LOCAL_GRID_URL,
  hosts: ['api-peachfile.ethics.ga.gov'],
  form: 'csv',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://ethics.ga.gov/privacy-security/',
    sentence:
      'Public financial disclosure filing index offered by the Georgia State Ethics Commission via PeachFile; its privacy and security policy states no limit on reading or public reuse.',
    readOn: '2026-12-24',
  },
  fields: ['asOf'],
  notes:
    'Streams the PeachFile LocalFilingsPublicGrid CSV strictly in memory (`transientStream: true`), skipping the leading title line and reading `Local Filing Office Name` across Georgia cities as a dated second-proof corroborator only. Never seats a person by itself, holds Declaration of Intent filers, never opens individual disclosure PDFs, and discards all address or contact columns.',
};

const MAX_CSV_BYTES = 20_000_000;
const MAX_HEADER_SCAN_LINES = 8;

/** Known municipal clerk spelling variants in PeachFile local filing office names. */
export const GA_CLERK_CITY_ALIASES: Readonly<Record<string, string>> = {
  'warner robbins': 'Warner Robins',
  lincolton: 'Lincolnton',
  camilia: 'Camilla',
  woosley: 'Woolsey',
  'east elijay': 'East Ellijay',
  'peachtree city': 'Peachtree City',
  'st marys': 'St. Marys',
  'st. marys': 'St. Marys',
  'ft oglethorpe': 'Fort Oglethorpe',
  'ft valley': 'Fort Valley',
  'mt airy': 'Mount Airy',
  'mt vernon': 'Mount Vernon',
  'mt zion': 'Mount Zion',
  'la fayette': 'LaFayette',
  lagrange: 'LaGrange',
  mcdonough: 'McDonough',
  'mcrae-helena': 'McRae-Helena',
  mccaysville: 'McCaysville',
  mcintyre: 'McIntyre',
  'de soto': 'De Soto',
  'du pont': 'Du Pont',
};

/** Consolidated or unified Georgia city-county governments recognized in PeachFile. */
const GA_CONSOLIDATED_GOVERNMENTS: ReadonlyArray<readonly [pattern: RegExp, canonical: string]> = [
  [/\b(?:columbus|muscogee\s+county\s*[-–/]\s*columbus)\b/iu, 'Columbus'],
  [/\baugusta[\s-]+richmond(?:\s+county)?\b/iu, 'Augusta-Richmond County'],
  [/\bathens[\s-]+clarke(?:\s+county)?\b/iu, 'Athens-Clarke County'],
  [/\bmacon[\s-]+bibb(?:\s+county)?\b/iu, 'Macon-Bibb County'],
  [/\bcusseta[\s-]+chattahoochee(?:\s+county)?\b/iu, 'Cusseta-Chattahoochee County'],
  [/\bgeorgetown(?:\s+and\s+|[\s-]+)quitman(?:\s+county)?\b/iu, 'Georgetown-Quitman County'],
  [/\bunified\s+government\s+of\s+webster\s+county\b/iu, 'Webster County'],
];

/** Cities whose municipal PFDS filings are routinely forwarded through county offices. */
const GA_COUNTY_FILED_CITIES: ReadonlySet<string> = new Set([
  'arabi',
  'baxley',
  'glennville',
  'graham',
  'surrency',
]);

const VACANT_OR_PLACEHOLDER_RE =
  /\b(?:vacant|vacancy|unknown|unfilled|none|tbd|open|acting|interim|pending|resigned|deceased|former|committee|friends\s+of|citizens\s+for|elect\s+|campaign)\b/iu;

const NON_MUNICIPAL_OR_APPOINTED_RE =
  /\b(?:sheriff|tax\s+commissioner|coroner|probate\s+judge|magistrate|clerk\s+of\s+superior\s+court|district\s+attorney|solicitor|surveyor|county\s+commission|board\s+of\s+commissioners|city\s+manager|town\s+manager|city\s+clerk|town\s+clerk|city\s+attorney|municipal\s+judge|municipal\s+court|police\s+chief|fire\s+chief|planning\s+commission|zoning\s+board|housing\s+authority|development\s+authority|hospital\s+authority|water\s+authority|airport\s+authority|downtown\s+development|superintendent)\b/iu;

const PFDS_DOCUMENT_RE = /\b(?:Personal\s+Financial\s+Disclosure\s+Statement|PFDS)\b/iu;

const DECLARATION_OF_INTENT_RE = /\b(?:Declaration\s+of\s+Intent|DOI)\b/iu;

const HEADER_COLUMN_TOKENS: ReadonlySet<string> = new Set([
  'filer name',
  'filername',
  'name',
  'official name',
  'local filing office name',
  'local filing office',
  'localfilingoffice',
  'filing office',
  'filing office name',
  'jurisdiction',
  'local office',
  'document type',
  'documenttype',
  'document name',
  'documentname',
  'document type code',
  'documenttypecode',
  'form type',
  'report type',
  'date received',
  'datereceived',
  'received date',
  'filed date',
  'filing date',
]);

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Builds the PeachFile LocalFilingsPublicGrid CSV download POST payload. */
export function buildGaLocalFilingsPayload(): Readonly<Record<string, unknown>> {
  return {
    publicGridName: 'LocalFilingsPublicGrid',
    localFilingDetailsSearch: {
      pageNumber: 1,
      pageSize: 10,
      sortBy: 'Date Received',
      sortType: 'desc',
      filerName: null,
      documentName: null,
      documentTypeCode: null,
      localFilingOffice: null,
    },
    fileName: 'LocalFilingsDownload',
    type: 'CSV',
  };
}

/**
 * Strips any leading title/banner lines above the real PeachFile CSV header row.
 * Returns null if no recognizable CSV header line appears near the top of the file.
 */
export function stripPeachFileTitleLine(csvText: string): string | null {
  const withoutBom = csvText.replace(/^\uFEFF/u, '');
  const lines = withoutBom.split(/\r?\n/u);
  let nonEmptySeen = 0;

  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i] ?? '';
    const trimmed = raw.trim();
    if (trimmed === '') continue;
    nonEmptySeen++;

    let parsedRow: string[][];
    try {
      parsedRow = parse(trimmed, {
        columns: false,
        relax_column_count: true,
        relax_quotes: true,
        trim: true,
      });
    } catch {
      parsedRow = [];
    }

    const cells = (parsedRow[0] ?? []).map((cell) => words(cell).toLowerCase());
    const matchedHeaders = cells.filter((cell) => HEADER_COLUMN_TOKENS.has(cell));
    if (matchedHeaders.length >= 2) {
      return lines.slice(i).join('\n');
    }

    if (nonEmptySeen >= MAX_HEADER_SCAN_LINES) break;
  }

  return null;
}

function parseDateToIso(raw: string): string | null {
  const cleaned = words(raw);
  if (cleaned === '') return null;
  const iso = /^(\d{4}-\d{2}-\d{2})/u.exec(cleaned);
  if (iso?.[1]) {
    const d = new Date(`${iso[1]}T00:00:00.000Z`);
    return Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== iso[1] ? null : iso[1];
  }
  const mdy = /^(\d{1,2})\/(\d{1,2})\/(\d{4})/u.exec(cleaned);
  if (mdy?.[1] && mdy[2] && mdy[3]) {
    const out = `${mdy[3]}-${mdy[1].padStart(2, '0')}-${mdy[2].padStart(2, '0')}`;
    const d = new Date(`${out}T00:00:00.000Z`);
    return Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== out ? null : out;
  }
  return null;
}

function flipLastFirst(raw: string): string {
  const cleaned = words(raw);
  const commaIdx = cleaned.indexOf(',');
  if (commaIdx < 0) return cleaned;
  const before = words(cleaned.slice(0, commaIdx));
  const after = words(cleaned.slice(commaIdx + 1));
  if (/^(?:Jr\.?|Junior|Sr\.?|Senior|II|III|IV|V|VI)$/iu.test(after)) {
    return cleaned;
  }
  if (before === '' || after === '') return cleaned;
  return `${after} ${before}`;
}

function titleCaseCity(raw: string): string {
  return words(raw)
    .toLowerCase()
    .replace(/\b([a-z])/gu, (_, ch: string) => ch.toUpperCase())
    .replace(/\bOf\b/gu, 'of')
    .replace(/\bSt\b\.?/gu, 'St.');
}

/** Normalizes a Georgia municipal unit name for cross-source name matching. */
export function normalizeGaUnitKey(name: string): string {
  const cleaned = words(name)
    .toLowerCase()
    .replace(/^(?:city|town)\s+of\s+/iu, '')
    .replace(/\s+(?:city|town)$/iu, '')
    .replace(/\bsaint\b/gu, 'st')
    .replace(/\bmount\b/gu, 'mt')
    .replace(/\bfort\b/gu, 'ft')
    .replace(/[^a-z0-9]+/gu, ' ')
    .trim();
  const alias = GA_CLERK_CITY_ALIASES[cleaned];
  if (alias !== undefined) {
    return alias
      .toLowerCase()
      .replace(/\bsaint\b/gu, 'st')
      .replace(/\bmount\b/gu, 'mt')
      .replace(/\bfort\b/gu, 'ft')
      .replace(/[^a-z0-9]+/gu, ' ')
      .trim();
  }
  return cleaned;
}

export type ResolvedGaPlace = {
  readonly unitName: string;
  readonly unitKind: DirectoryUnitKind;
  readonly reportedTitle: string | null;
};

const NON_MUNICIPAL_OFFICE_RE =
  /\b(?:housing\s+authority|development\s+authority|hospital\s+authority|water\s+authority|airport\s+authority|downtown\s+development|municipal\s+court|probate\s+court|superior\s+court|magistrate\s+court|state\s+court)\b/iu;

/**
 * Resolves a PeachFile `Local Filing Office Name` (and optional office/title column)
 * to a Georgia municipality or city school board, normalizing clerk spelling aliases.
 * Never fabricates a council or mayor post when the file leaves the title blank.
 */
export function resolveGaLocalFilingOffice(
  rawFilingOffice: string,
  rawOfficeTitle: string = '',
): ResolvedGaPlace | null {
  const officeStr = words(rawFilingOffice);
  const titleStr = words(rawOfficeTitle);
  const combined = `${officeStr} ${titleStr}`;

  if (
    officeStr === '' ||
    NON_MUNICIPAL_OFFICE_RE.test(officeStr) ||
    (titleStr !== '' && NON_MUNICIPAL_OR_APPOINTED_RE.test(titleStr))
  ) {
    return null;
  }

  // City school boards filed at the municipal clerk.
  const isCitySchool =
    /\b(?:City\s+Schools?|City\s+Board\s+of\s+Education|Independent\s+School\s+System)\b/iu.test(
      combined,
    ) ||
    (/\b(?:City\s+of|Town\s+of)\b/iu.test(officeStr) &&
      /\b(?:School\s+Board|Board\s+of\s+Education)\b/iu.test(combined));

  // Consolidated / unified Georgia city-county governments.
  for (const [pattern, canonical] of GA_CONSOLIDATED_GOVERNMENTS) {
    if (pattern.test(officeStr)) {
      if (isCitySchool) {
        return {
          unitName: `${canonical} City Schools`,
          unitKind: 'school_district',
          reportedTitle: titleStr === '' ? null : titleStr,
        };
      }
      return {
        unitName: canonical,
        unitKind: 'city',
        reportedTitle: titleStr === '' ? null : titleStr,
      };
    }
  }

  // Extract municipal name from `City of X`, `Town of X`, `X, City of`, `X City Clerk`,
  // or county-filed city notes.
  let rawCity: string | null = null;
  let unitKind: DirectoryUnitKind = 'city';

  const cityOf =
    /\bCity\s+of\s+([A-Za-z .'-]+?)(?:\s+(?:Clerk|City\s+Clerk|Municipal|Board\s+of\s+Education|Schools?|Elections?)|,|\s*-|\s*$)/iu.exec(
      officeStr,
    );
  const townOf =
    /\bTown\s+of\s+([A-Za-z .'-]+?)(?:\s+(?:Clerk|Town\s+Clerk|Municipal|Elections?)|,|\s*-|\s*$)/iu.exec(
      officeStr,
    );
  const invertedCity = /^([A-Za-z .'-]+?),\s*(City|Town)\s+of\b/iu.exec(officeStr);
  const trailingClerk =
    /^([A-Za-z .'-]+?)\s+(?:City|Town)\s+(?:Clerk|Council|Hall|Schools?)\b/iu.exec(officeStr);

  if (cityOf?.[1]) {
    rawCity = words(cityOf[1]);
    unitKind = 'city';
  } else if (townOf?.[1]) {
    rawCity = words(townOf[1]);
    unitKind = 'town';
  } else if (invertedCity?.[1]) {
    rawCity = words(invertedCity[1]);
    unitKind = invertedCity[2]?.toLowerCase() === 'town' ? 'town' : 'city';
  } else if (trailingClerk?.[1]) {
    rawCity = words(trailingClerk[1]);
    unitKind = /\bTown\b/iu.test(officeStr) ? 'town' : 'city';
  } else {
    // Check known county-filed city names mentioned in county office rows.
    for (const countyCity of GA_COUNTY_FILED_CITIES) {
      if (new RegExp(`\\b${countyCity}\\b`, 'iu').test(combined)) {
        rawCity = countyCity;
        unitKind = 'city';
        break;
      }
    }
  }

  if (rawCity === null) return null;

  // Exclude bare county offices that did not name a city.
  if (/\bCounty\b/iu.test(rawCity)) return null;

  const alias = GA_CLERK_CITY_ALIASES[rawCity.toLowerCase()];
  const unitName = alias ?? titleCaseCity(rawCity);
  if (unitName === '' || !/^[A-Za-z][A-Za-z .'-]{1,45}$/u.test(unitName)) return null;

  if (isCitySchool) {
    return {
      unitName: `${unitName} City Schools`,
      unitKind: 'school_district',
      reportedTitle: titleStr === '' ? null : titleStr,
    };
  }

  return {
    unitName,
    unitKind,
    reportedTitle: titleStr === '' ? null : titleStr,
  };
}

function pickColumn(record: Record<string, string>, candidates: readonly string[]): string {
  const entries = Object.entries(record);
  for (const want of candidates) {
    const wantLow = want.toLowerCase();
    for (const [k, v] of entries) {
      if (words(k).toLowerCase() === wantLow) {
        const cleaned = words(v);
        if (cleaned !== '') return cleaned;
      }
    }
  }
  return '';
}

export type ParseGaLocalFilingsOptions = {
  readonly sourceUrl: string;
  readonly readOn: string;
  readonly filingYear: number;
};

/**
 * A dated PeachFile disclosure record used strictly as a second-proof corroboration
 * signal for an existing GMA or municipal official row. Never seats a person alone.
 */
export type PeachFileProof = {
  readonly unitName: string;
  readonly unitKind: DirectoryUnitKind;
  readonly personKey: string;
  readonly filerName: string;
  readonly receivedIso: string;
  readonly docType: string;
  readonly reportedTitle: string | null;
};

export type ParsedGaLocalFilings = {
  /** Always empty: PeachFile is corroboration-only and never seats a person by itself. */
  readonly rows: readonly DirectoryRow[];
  readonly proofs: readonly PeachFileProof[];
  readonly unread: readonly string[];
};

/**
 * Parses the Georgia PeachFile LocalFilingsPublicGrid CSV strictly in memory:
 * - Skips the leading title line above the real CSV header.
 * - Reads `Local Filing Office Name` (and legacy aliases) plus `Document Type`.
 * - Keeps current-year PFDS filers as dated `PeachFileProof` records.
 * - Holds any filer with a Declaration of Intent (DOI) in the target year.
 * - Deduplicates amended filings to the latest receipt date.
 * - Strips all home addresses, emails, and phones at parse time.
 * - ALWAYS returns `rows: []` so PeachFile can NEVER seat a person by itself.
 */
export function parseGaLocalFilingsCsv(
  csvText: string,
  opts: ParseGaLocalFilingsOptions,
): ParsedGaLocalFilings | null {
  const body = stripPeachFileTitleLine(csvText);
  if (body === null) return null;

  let records: Record<string, string>[];
  try {
    records = parse<Record<string, string>>(body, {
      columns: true,
      skip_empty_lines: true,
      relax_column_count: true,
      bom: true,
      trim: true,
    });
  } catch {
    return null;
  }

  if (records.length === 0) return { rows: [], proofs: [], unread: [] };

  const targetYearStr = String(opts.filingYear);

  type NormalizedFiling = {
    readonly place: ResolvedGaPlace;
    readonly filerName: string;
    readonly personKey: string;
    readonly docType: string;
    readonly receivedIso: string;
  };

  // Pass 1: identify every (cityKey, personKey) with a Declaration of Intent in the target year.
  const doiHoldKeys = new Set<string>();
  const pfdsFilings: NormalizedFiling[] = [];

  for (const rec of records) {
    const rawFiler = pickColumn(rec, ['Filer Name', 'FilerName', 'Name', 'Official Name']);
    const rawDocType = pickColumn(rec, [
      'Document Type',
      'DocumentType',
      'Form Type',
      'Report Type',
    ]);
    const rawDocName = pickColumn(rec, ['Document Name', 'DocumentName']);
    const rawDocCode = pickColumn(rec, ['Document Type Code', 'DocumentTypeCode']);
    const rawFilingOffice = pickColumn(rec, [
      'Local Filing Office Name',
      'Local Filing Office',
      'LocalFilingOffice',
      'Filing Office Name',
      'Filing Office',
      'Jurisdiction',
      'Local Office',
    ]);
    const rawOfficeTitle = pickColumn(rec, ['Office', 'Office Held', 'Office Sought', 'Title']);
    const rawReceived = pickColumn(rec, [
      'Date Received',
      'DateReceived',
      'Received Date',
      'Filed Date',
      'Filing Date',
    ]);

    if (rawFiler === '' || rawFilingOffice === '' || rawReceived === '') continue;
    const receivedIso = parseDateToIso(rawReceived);
    if (receivedIso === null || !receivedIso.startsWith(`${targetYearStr}-`)) continue;

    const place = resolveGaLocalFilingOffice(rawFilingOffice, rawOfficeTitle);
    if (place === null) continue;

    const candidateName = flipLastFirst(rawFiler)
      .replace(
        /^(?:Hon\.?|Mayor|Councilmember|Councilman|Councilwoman|Dr\.|Mr\.|Mrs\.|Ms\.)\s+/iu,
        '',
      )
      .trim();
    if (candidateName === '' || VACANT_OR_PLACEHOLDER_RE.test(candidateName)) continue;
    const parsedHolder = holderName(candidateName);
    if (parsedHolder === null || hasUnsafeComma(candidateName, parsedHolder)) continue;

    const personKey =
      nameKey(parsedHolder.first, parsedHolder.last) ?? parsedHolder.full.toLowerCase();

    const docCombined = `${rawDocType} ${rawDocName} ${rawDocCode}`.trim();
    const cityPersonKey = `${normalizeGaUnitKey(place.unitName)}|${personKey}`;

    if (DECLARATION_OF_INTENT_RE.test(docCombined)) {
      doiHoldKeys.add(cityPersonKey);
      continue;
    }

    if (PFDS_DOCUMENT_RE.test(docCombined)) {
      pfdsFilings.push({
        place,
        filerName: parsedHolder.full,
        personKey,
        docType: rawDocType || rawDocCode || rawDocName,
        receivedIso,
      });
    }
  }

  // Pass 2: deduplicate amended PFDS filings per (unit, person) while holding DOI filers.
  const deduped = new Map<string, PeachFileProof>();
  const unread: string[] = [];

  for (const filing of pfdsFilings) {
    const cityPersonKey = `${normalizeGaUnitKey(filing.place.unitName)}|${filing.personKey}`;
    if (doiHoldKeys.has(cityPersonKey)) {
      unread.push(
        `GA PeachFile ${filing.place.unitName}: held filer with ${targetYearStr} Declaration of Intent`,
      );
      continue;
    }

    const proofKey = `${filing.place.unitKind}|${cityPersonKey}`;
    const existing = deduped.get(proofKey);
    if (existing === undefined || filing.receivedIso > existing.receivedIso) {
      deduped.set(proofKey, {
        unitName: filing.place.unitName,
        unitKind: filing.place.unitKind,
        personKey: filing.personKey,
        filerName: filing.filerName,
        receivedIso: filing.receivedIso,
        docType: filing.docType,
        reportedTitle: filing.place.reportedTitle ?? existing?.reportedTitle ?? null,
      });
    }
  }

  const proofs = [...deduped.values()].sort((a, b) => {
    const byUnit = byteOrder(a.unitName.toLowerCase(), b.unitName.toLowerCase());
    if (byUnit !== 0) return byUnit;
    return byteOrder(a.filerName.toLowerCase(), b.filerName.toLowerCase());
  });

  // CRITICAL: `rows` is ALWAYS empty so PeachFile never seats a person by itself.
  return { rows: [], proofs, unread };
}

/**
 * Applies PeachFile disclosure proofs to existing Georgia municipal directory rows
 * (such as GMA or official city pages) strictly as a dated second-proof confirmation.
 *
 * Guarantees:
 * - Never creates a new row or seats any person not already present in `rows`.
 * - Never alters `officeTitle`, `bodyName`, `seat`, `role`, or `sourceUrl`.
 * - Stamps `asOf` with the PeachFile filing receipt date when corroborated and newer.
 */
export function corroborateWithPeachFile(
  rows: readonly DirectoryRow[],
  proofs: readonly PeachFileProof[],
): {
  readonly rows: readonly DirectoryRow[];
  readonly corroborated: number;
} {
  if (rows.length === 0 || proofs.length === 0) {
    return { rows: [...rows], corroborated: 0 };
  }

  const proofByKey = new Map<string, PeachFileProof>();
  for (const proof of proofs) {
    const key = `${normalizeGaUnitKey(proof.unitName)}|${proof.personKey}`;
    const existing = proofByKey.get(key);
    if (existing === undefined || proof.receivedIso > existing.receivedIso) {
      proofByKey.set(key, proof);
    }
  }

  let corroborated = 0;
  const updated = rows.map((row) => {
    if (row.unit.state !== 'GA' || row.holder === null) return row;
    const personKey = nameKey(row.holder.first, row.holder.last) ?? row.holder.full.toLowerCase();
    const match = proofByKey.get(`${normalizeGaUnitKey(row.unit.name)}|${personKey}`);
    if (match === undefined) return row;

    corroborated++;
    const nextAsOf =
      row.asOf === null || match.receivedIso > row.asOf ? match.receivedIso : row.asOf;
    if (nextAsOf === row.asOf) return row;
    return {
      ...row,
      asOf: nextAsOf,
    };
  });

  return { rows: updated, corroborated };
}

export const FILING_YEAR_ROLLOVER_MIN_SHARE = 0.8;

/** Returns true when the prior filing year should be retained because the new year has fewer than 80% as many filers. */
export function shouldKeepPriorFilingYear(currentCount: number, priorCount: number): boolean {
  return priorCount > 0 && currentCount < priorCount * FILING_YEAR_ROLLOVER_MIN_SHARE;
}

export type GaLocalFilingsOptions = {
  readonly filingYear?: number | undefined;
  /**
   * Optional existing Georgia municipal directory rows (e.g. from GMA or official city pages)
   * to corroborate with dated PeachFile receipt dates. When omitted, `readGaEthicsLocalFilings`
   * returns zero rows so PeachFile never seats a person by itself.
   */
  readonly corroborateRows?: readonly DirectoryRow[] | undefined;
};

export type GaPeachFileFetchResult =
  | {
      readonly kind: 'ok';
      readonly proofs: readonly PeachFileProof[];
      readonly unread: readonly string[];
      readonly filingYear: number;
    }
  | Exclude<DirectoryRead, { readonly kind: 'ok' }>;

/**
 * Streams the Georgia Ethics Commission PeachFile LocalFilingsPublicGrid CSV strictly
 * in memory via HTTP POST and returns dated second-proof disclosure records only.
 */
export async function fetchGaPeachFileProofs(
  ctx: RunContext,
  options: Pick<GaLocalFilingsOptions, 'filingYear'> = {},
): Promise<GaPeachFileFetchResult> {
  const directory = GA_ETHICS_LOCAL_FILINGS.key;
  const currentYear = options.filingYear ?? Number(ctx.today.slice(0, 4));
  const payloadBytes = new TextEncoder().encode(JSON.stringify(buildGaLocalFilingsPayload()));

  const chunks: Uint8Array[] = [];
  const res = await ctx.fetcher.stream(
    {
      url: GA_PEACHFILE_LOCAL_GRID_URL,
      class: 'adapter',
      state: 'GA',
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'text/csv, */*',
      },
      body: payloadBytes,
      maxBytes: MAX_CSV_BYTES,
      transientStream: true,
    },
    async (body) => {
      for await (const chunk of body) {
        if (!(chunk instanceof Uint8Array)) return 'abort';
        chunks.push(chunk);
      }
      return 'done';
    },
  );

  if (res.kind !== 'streamed') {
    const failed = readFailure(directory, failureOf(GA_PEACHFILE_LOCAL_GRID_URL, res));
    return failed.kind === 'ok'
      ? { kind: 'fetch_error', directory, url: GA_PEACHFILE_LOCAL_GRID_URL }
      : failed;
  }
  if (res.aborted || res.status !== 200) {
    return { kind: 'fetch_error', directory, url: GA_PEACHFILE_LOCAL_GRID_URL };
  }

  const csvText = Buffer.concat(chunks).toString('utf8');
  const primary = parseGaLocalFilingsCsv(csvText, {
    sourceUrl: GA_PEACHFILE_PORTAL_URL,
    readOn: ctx.today,
    filingYear: currentYear,
  });
  if (primary === null) {
    return { kind: 'format', directory, url: res.finalUrl };
  }

  let chosenParsed = primary;
  let chosenYear = currentYear;

  // On calendar rollover, keep reading the prior filing year until the new year has at least 80% as many filers.
  if (options.filingYear === undefined) {
    const prior = parseGaLocalFilingsCsv(csvText, {
      sourceUrl: GA_PEACHFILE_PORTAL_URL,
      readOn: ctx.today,
      filingYear: currentYear - 1,
    });
    if (
      prior !== null &&
      shouldKeepPriorFilingYear(chosenParsed.proofs.length, prior.proofs.length)
    ) {
      chosenParsed = prior;
      chosenYear = currentYear - 1;
    }
  }

  if (chosenParsed.proofs.length === 0) {
    return { kind: 'format', directory, url: res.finalUrl };
  }

  return {
    kind: 'ok',
    proofs: chosenParsed.proofs,
    unread: chosenParsed.unread,
    filingYear: chosenYear,
  };
}

/**
 * Streams the Georgia Ethics Commission PeachFile LocalFilingsPublicGrid CSV strictly
 * in memory via HTTP POST.
 *
 * CRITICAL CORROBORATION-ONLY RULE:
 * - When called standalone (without `corroborateRows`), emits ZERO `DirectoryRow`s so
 *   PeachFile NEVER seats a person by itself.
 * - When called with `corroborateRows`, returns only those existing rows with dated
 *   `asOf` confirmations applied where matched, never adding any new seat or person.
 */
export async function readGaEthicsLocalFilings(
  ctx: RunContext,
  options: GaLocalFilingsOptions = {},
): Promise<DirectoryRead> {
  const directory = GA_ETHICS_LOCAL_FILINGS.key;
  const fetched = await fetchGaPeachFileProofs(ctx, { filingYear: options.filingYear });
  if (fetched.kind !== 'ok') return fetched;

  const baseRows = options.corroborateRows ?? [];
  const { rows: corroboratedRows } = corroborateWithPeachFile(baseRows, fetched.proofs);
  const cleaned = cleanRows(corroboratedRows);

  return {
    kind: 'ok',
    directory,
    rows: cleaned.rows,
    counts: countsOf(cleaned.rows, 1, cleaned.droppedContact, fetched.unread.length),
    refused: [],
    failed: [],
    unreadLines: [...fetched.unread],
  };
}
