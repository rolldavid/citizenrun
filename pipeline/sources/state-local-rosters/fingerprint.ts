// Structural verification, privacy-safe read fingerprinting, and layout straightening for local
// directory readers. Fingerprints keep only structural metadata and salted digests — never raw
// personal names, addresses, phone numbers, or email addresses.
import { createHash } from 'node:crypto';
import { load } from 'cheerio';
import { IsoDateSchema, looksPersonal } from '@citizenrun/shared';
import { z } from 'zod';
import { rowCarriesContact, words } from './types.ts';
import type { DirectoryRow } from './types.ts';

type DomElement = {
  tagName: string;
  name: string;
  attribs: Record<string, string>;
  type: string;
  parent: { type: string } | null;
};

function isDomElement(node: unknown): node is DomElement {
  return (
    typeof node === 'object' &&
    node !== null &&
    'tagName' in node &&
    typeof node.tagName === 'string' &&
    'attribs' in node &&
    typeof node.attribs === 'object'
  );
}

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

function normalizeKeyPart(value: string): string {
  return words(value).toLowerCase();
}

function hostOfUrl(raw: string): string | null {
  try {
    return new URL(raw).hostname.toLowerCase();
  } catch {
    return null;
  }
}

function saltedDigest(salt: string, value: string): string {
  return createHash('sha256').update(`${salt}\u0000${value}`).digest('hex');
}

// ---------------------------------------------------------------------------------------------
// Structural read verification (right page, seat capacity, office words, headings, contact).

export type ReadVerificationCode =
  | 'wrong_page'
  | 'seat_over_capacity'
  | 'office_word_holder'
  | 'place_heading_mismatch'
  | 'contact_data';

export type ReadVerificationIssue = {
  readonly code: ReadVerificationCode;
  readonly message: string;
  readonly unit?: string;
  readonly office?: string;
  readonly expected?: number;
  readonly actual?: number;
};

export type ReadVerificationInput = {
  readonly directory: string;
  readonly sourceUrl: string;
  readonly rows: readonly DirectoryRow[];
  /** Allowed hosts for the fetched page; matched case-insensitively (www. optional). */
  readonly expectedHosts?: readonly string[];
  /** Place or body tokens expected in the page title or leading text (case-insensitive). */
  readonly expectedPageTokens?: readonly string[];
  /** Leading text or title of the fetched page for right-page verification. */
  readonly pageLeadText?: string;
  /**
   * Template-derived seat capacity limits keyed by normalized office title (e.g. `mayor`,
   * `fiscal officer`, `board supervisor`) or `unitKey|officeKey` (`unitKind:unitName|officeTitle`).
   * Always sourced from office templates rather than a hardcoded office word list.
   */
  readonly seatLimits?: ReadonlyMap<string, number>;
  /** Count of place headings detected on the source page, when available. */
  readonly expectedPlaceHeadings?: number;
};

export type ReadVerificationResult = {
  readonly ok: boolean;
  readonly issues: readonly ReadVerificationIssue[];
  readonly stats: {
    readonly totalRows: number;
    readonly holderRows: number;
    readonly distinctPlaces: number;
    readonly checkedSeatGroups: number;
  };
};

/** Whole-word office and structural terms that cannot stand as a person's name. */
const OFFICE_WORDS = new Set([
  'acting',
  'alderman',
  'alderperson',
  'alderwoman',
  'appointed',
  'assessor',
  'assistant',
  'associate',
  'attorney',
  'auditor',
  'board',
  'borough',
  'chair',
  'chairman',
  'chairperson',
  'chairwoman',
  'chief',
  'circuit',
  'city',
  'clerk',
  'collector',
  'commission',
  'commissioner',
  'committee',
  'committeeman',
  'committeeperson',
  'committeewoman',
  'constable',
  'coroner',
  'council',
  'councilor',
  'councilman',
  'councilmember',
  'councilperson',
  'councilwoman',
  'county',
  'court',
  'deputy',
  'director',
  'district',
  'elected',
  'fiscal',
  'highway',
  'interim',
  'judge',
  'justice',
  'magistrate',
  'marshal',
  'mayor',
  'member',
  'municipal',
  'office',
  'officer',
  'official',
  'open',
  'position',
  'precinct',
  'president',
  'presiding',
  'pro',
  'probate',
  'prosecutor',
  'recorder',
  'register',
  'road',
  'school',
  'seat',
  'secretary',
  'selectman',
  'selectperson',
  'selectwoman',
  'sheriff',
  'supervisor',
  'surveyor',
  'tbd',
  'tem',
  'town',
  'township',
  'treasurer',
  'trustee',
  'vacant',
  'vice',
  'village',
  'ward',
]);

/** Common surnames that also appear in office titles and are valid in surname position. */
const ALLOWED_SURNAME_WORDS = new Set([
  'bishop',
  'clerk',
  'dean',
  'judge',
  'justice',
  'king',
  'knight',
  'lord',
  'marshal',
  'mayor',
  'page',
  'park',
  'porter',
  'sheriff',
  'ward',
]);

/** Prefixes that invalidate a holder string when attached to the start of a name. */
const LEADING_OFFICE_PREFIXES = new Set([
  'acting',
  'alderman',
  'alderperson',
  'alderwoman',
  'assessor',
  'assistant',
  'attorney',
  'auditor',
  'chair',
  'chairman',
  'chairperson',
  'chairwoman',
  'chief',
  'clerk',
  'collector',
  'commissioner',
  'constable',
  'coroner',
  'council',
  'councilor',
  'councilman',
  'councilmember',
  'councilperson',
  'councilwoman',
  'deputy',
  'director',
  'district',
  'fiscal',
  'interim',
  'judge',
  'justice',
  'mayor',
  'member',
  'office',
  'officer',
  'precinct',
  'president',
  'presiding',
  'recorder',
  'secretary',
  'selectman',
  'sheriff',
  'supervisor',
  'surveyor',
  'treasurer',
  'trustee',
  'vice',
  'ward',
]);

function normalizeHost(host: string): string {
  return host.toLowerCase().replace(/^www\./u, '');
}

function tokenizeName(full: string): string[] {
  return words(full)
    .toLowerCase()
    .replace(/[.,()'"“”‘’]/gu, ' ')
    .split(/\s+/u)
    .filter((token) => token !== '');
}

/**
 * True when a parsed holder name looks like an office title, role phrase, or a name with an
 * office word stuck to the front (e.g. `Vice Chair`, `Town Clerk`, `Ward John Smith`), while
 * letting ordinary surnames like `Mary Ward` or `John Judge` pass.
 */
export function isOfficeWordHolder(fullName: string): boolean {
  const tokens = tokenizeName(fullName);
  if (tokens.length === 0) return true;
  if (tokens.every((token) => OFFICE_WORDS.has(token))) return true;
  const first = tokens[0];
  if (first !== undefined && LEADING_OFFICE_PREFIXES.has(first)) return true;

  // Reject any non-surname token that is an office word (e.g. "John Fiscal Smith" or "Jane Vice").
  const lastIndex = tokens.length - 1;
  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i];
    if (token === undefined || !OFFICE_WORDS.has(token)) continue;
    const isSurnameSlot = i === lastIndex && tokens.length >= 2;
    if (isSurnameSlot && ALLOWED_SURNAME_WORDS.has(token)) continue;
    return true;
  }
  return false;
}

function checkRightPage(input: ReadVerificationInput): ReadVerificationIssue | null {
  const hosts = input.expectedHosts ?? [];
  const tokens = input.expectedPageTokens ?? [];
  if (hosts.length === 0 && tokens.length === 0) return null;

  const actualHost = hostOfUrl(input.sourceUrl);
  const hostMatched =
    actualHost !== null &&
    hosts.some((expected) => normalizeHost(expected) === normalizeHost(actualHost));

  const lead = words(input.pageLeadText ?? '').toLowerCase();
  const tokenMatched =
    lead !== '' &&
    tokens.some((token) => {
      const needle = words(token).toLowerCase();
      return needle !== '' && lead.includes(needle);
    });

  if (hosts.length > 0 && tokens.length > 0) {
    if (!hostMatched && !tokenMatched) {
      return {
        code: 'wrong_page',
        message: `Fetched page host (${actualHost ?? 'invalid'}) and leading text do not match expected source markers for ${input.directory}`,
      };
    }
    return null;
  }
  if (hosts.length > 0 && !hostMatched) {
    return {
      code: 'wrong_page',
      message: `Fetched host (${actualHost ?? 'invalid'}) does not match expected hosts for ${input.directory}`,
    };
  }
  if (tokens.length > 0 && !tokenMatched) {
    return {
      code: 'wrong_page',
      message: `Page leading text does not contain any expected place or body marker for ${input.directory}`,
    };
  }
  return null;
}

function unitId(row: DirectoryRow): string {
  return `${row.unit.state.toUpperCase()}|${row.unit.kind ?? 'unknown'}|${normalizeKeyPart(row.unit.name)}`;
}

function resolveSeatLimit(
  seatLimits: ReadonlyMap<string, number>,
  row: DirectoryRow,
): number | null {
  if (row.officeTitle === null) return null;
  const officeKey = normalizeKeyPart(row.officeTitle);
  const specific = seatLimits.get(`${unitId(row)}|${officeKey}`);
  if (specific !== undefined) return specific;
  const kindSpecific = seatLimits.get(`${row.unit.kind ?? 'unknown'}|${officeKey}`);
  if (kindSpecific !== undefined) return kindSpecific;
  const generic = seatLimits.get(officeKey);
  return generic ?? null;
}

/** Runs structural sanity checks on a directory read's rows and source page metadata. */
export function verifyDirectoryRead(input: ReadVerificationInput): ReadVerificationResult {
  const issues: ReadVerificationIssue[] = [];
  const pageIssue = checkRightPage(input);
  if (pageIssue !== null) issues.push(pageIssue);

  const distinctPlaces = new Set<string>();
  const groups = new Map<
    string,
    {
      readonly unit: string;
      readonly office: string;
      readonly limit: number;
      readonly holders: Set<string>;
    }
  >();

  let holderRows = 0;
  for (const row of input.rows) {
    distinctPlaces.add(unitId(row));

    if (rowCarriesContact(row)) {
      issues.push({
        code: 'contact_data',
        message: 'Directory row carries personal contact information',
        unit: row.unit.name,
        ...(row.officeTitle !== null ? { office: row.officeTitle } : {}),
      });
    }

    if (row.holder !== null) {
      holderRows += 1;
      if (isOfficeWordHolder(row.holder.full)) {
        issues.push({
          code: 'office_word_holder',
          message: 'Parsed holder contains an office title or structural label',
          unit: row.unit.name,
          ...(row.officeTitle !== null ? { office: row.officeTitle } : {}),
        });
      }

      if (input.seatLimits !== undefined && row.officeTitle !== null) {
        const limit = resolveSeatLimit(input.seatLimits, row);
        if (limit !== null && limit > 0) {
          const groupKey = `${unitId(row)}|${normalizeKeyPart(row.officeTitle)}`;
          let group = groups.get(groupKey);
          if (group === undefined) {
            group = {
              unit: row.unit.name,
              office: row.officeTitle,
              limit,
              holders: new Set<string>(),
            };
            groups.set(groupKey, group);
          }
          group.holders.add(normalizeKeyPart(row.holder.full));
        }
      }
    }
  }

  for (const group of [...groups.values()].sort(
    (a, b) => byteOrder(a.unit, b.unit) || byteOrder(a.office, b.office),
  )) {
    if (group.holders.size > group.limit) {
      issues.push({
        code: 'seat_over_capacity',
        message: `Office ${group.office} in ${group.unit} returned ${String(group.holders.size)} holders for ${String(group.limit)} seat(s)`,
        unit: group.unit,
        office: group.office,
        expected: group.limit,
        actual: group.holders.size,
      });
    }
  }

  if (
    input.expectedPlaceHeadings !== undefined &&
    input.expectedPlaceHeadings > 0 &&
    distinctPlaces.size !== input.expectedPlaceHeadings
  ) {
    issues.push({
      code: 'place_heading_mismatch',
      message: `Expected ${String(input.expectedPlaceHeadings)} places from page headings, returned ${String(distinctPlaces.size)}`,
      expected: input.expectedPlaceHeadings,
      actual: distinctPlaces.size,
    });
  }

  return {
    ok: issues.length === 0,
    issues,
    stats: {
      totalRows: input.rows.length,
      holderRows,
      distinctPlaces: distinctPlaces.size,
      checkedSeatGroups: groups.size,
    },
  };
}

// ---------------------------------------------------------------------------------------------
// Privacy-safe page fingerprinting (no personal names or contact strings stored).

const HashHexSchema = z.string().regex(/^[0-9a-f]{64}$/u);

export const FingerprintStructureSchema = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('table'),
    tables: z.array(
      z.strictObject({
        headers: z.array(z.string()),
        cellHashes: z.array(z.array(HashHexSchema)),
      }),
    ),
  }),
  z.strictObject({
    kind: z.literal('pdf'),
    columnXs: z.array(z.number()),
    headings: z.array(z.string()),
  }),
  z.strictObject({
    kind: z.literal('html'),
    nameTagPaths: z.array(z.string()),
  }),
  z.strictObject({
    kind: z.literal('none'),
  }),
]);

export const ReadFingerprintSchema = z.strictObject({
  directory: z.string().min(1),
  readOn: IsoDateSchema,
  sourceUrl: z.url(),
  byteLength: z.int().nonnegative(),
  editionDate: z.string().nullable(),
  rowCount: z.int().nonnegative(),
  holderCount: z.int().nonnegative(),
  placeOfficeCounts: z.array(
    z.strictObject({
      place: z.string().min(1),
      office: z.string().min(1),
      holders: z.int().nonnegative(),
    }),
  ),
  holderHashes: z.array(HashHexSchema),
  structure: FingerprintStructureSchema,
});

export type FingerprintStructure = z.infer<typeof FingerprintStructureSchema>;
export type ReadFingerprint = z.infer<typeof ReadFingerprintSchema>;

export type PdfLayoutItem = {
  readonly str: string;
  readonly x: number;
  readonly y: number;
};

export type BuildFingerprintInput = {
  readonly directory: string;
  readonly readOn: string;
  readonly sourceUrl: string;
  readonly byteLength: number;
  readonly editionDate?: string | null;
  readonly rows: readonly DirectoryRow[];
  /** Per-deployment or per-reader salt for holder and cell hashes. */
  readonly salt: string;
  /** Optional raw HTML body used to extract table headers, cell hashes, or name tag paths. */
  readonly html?: string;
  /** Optional PDF positioned items used to extract column X positions and non-personal headings. */
  readonly pdfItems?: readonly PdfLayoutItem[];
};

function sanitizeHeading(text: string): string | null {
  const clean = words(text);
  if (clean === '' || clean.length > 120 || looksPersonal(clean)) return null;
  return clean;
}

function elementTagPath(el: DomElement): string {
  const parts: string[] = [];
  let current: DomElement | null = el;
  let depth = 0;
  while (current !== null && depth < 5) {
    const tag = current.tagName.toLowerCase();
    if (tag === 'html' || tag === 'body') break;
    const cls = (current.attribs['class'] ?? '')
      .trim()
      .split(/\s+/u)
      .filter((c) => c !== '' && !/\d{4,}/u.test(c))
      .slice(0, 2);
    parts.unshift(cls.length > 0 ? `${tag}.${cls.join('.')}` : tag);
    const parent: unknown = current.parent;
    current = isDomElement(parent) ? parent : null;
    depth += 1;
  }
  return parts.join(' > ');
}

function extractHtmlStructure(
  html: string,
  rows: readonly DirectoryRow[],
  salt: string,
): FingerprintStructure {
  const $ = load(html);
  const tables = $('table')
    .toArray()
    .filter((table) => $(table).find('table').length === 0);

  if (tables.length > 0) {
    const tableSummaries = tables.map((table) => {
      const trs = $(table).find('tr').toArray();
      const firstRow = trs[0];
      const headers =
        firstRow !== undefined
          ? $(firstRow)
              .children('th,td')
              .toArray()
              .map((cell) => sanitizeHeading($(cell).text()) ?? '')
          : [];
      const cellHashes = trs.map((tr) =>
        $(tr)
          .children('th,td')
          .toArray()
          .map((cell) => saltedDigest(salt, normalizeKeyPart($(cell).text()))),
      );
      return { headers, cellHashes };
    });
    return { kind: 'table', tables: tableSummaries };
  }

  const holderNames = new Set(
    rows
      .map((row) => (row.holder !== null ? normalizeKeyPart(row.holder.full) : ''))
      .filter((name) => name !== ''),
  );
  const paths = new Set<string>();
  if (holderNames.size > 0) {
    $('h1,h2,h3,h4,h5,h6,strong,b,p,span,div,li,a,td,dd').each((_, node) => {
      if (!isDomElement(node)) return;
      if ($(node).children().length > 1) return;
      const text = normalizeKeyPart($(node).text());
      if (text !== '' && holderNames.has(text)) {
        const path = elementTagPath(node);
        if (path !== '') paths.add(path);
      }
    });
  }
  return { kind: 'html', nameTagPaths: [...paths].sort(byteOrder) };
}

function extractPdfStructure(items: readonly PdfLayoutItem[]): FingerprintStructure {
  const xBuckets = new Map<number, number>();
  const headings = new Set<string>();
  for (const item of items) {
    const text = words(item.str);
    if (text === '') continue;
    const roundedX = Math.round(item.x / 2) * 2;
    xBuckets.set(roundedX, (xBuckets.get(roundedX) ?? 0) + 1);
    if (
      text.length >= 4 &&
      text.length <= 80 &&
      /^(?:[A-Z0-9][A-Z0-9 .&/'-]{3,}|(?:Town|City|Village|County)\s+of\s+[A-Z])/u.test(text)
    ) {
      const clean = sanitizeHeading(text);
      if (clean !== null) headings.add(clean);
    }
  }
  const columnXs = [...xBuckets.entries()]
    .filter(([, count]) => count >= 2)
    .map(([x]) => x)
    .sort((a, b) => a - b);
  return {
    kind: 'pdf',
    columnXs,
    headings: [...headings].sort(byteOrder).slice(0, 100),
  };
}

/** Builds a compact, zero-PII fingerprint of a completed directory read. */
export function buildReadFingerprint(input: BuildFingerprintInput): ReadFingerprint {
  const countMap = new Map<string, { place: string; office: string; holders: number }>();
  const holderHashes = new Set<string>();

  let holderCount = 0;
  for (const row of input.rows) {
    const place = `${row.unit.state.toUpperCase()}:${row.unit.kind ?? 'unknown'}:${words(row.unit.name)}`;
    const office = words(row.officeTitle ?? 'unspecified');
    const bucketKey = `${place}|${office}`;
    const entry = countMap.get(bucketKey) ?? { place, office, holders: 0 };
    if (row.holder !== null) {
      holderCount += 1;
      entry.holders += 1;
      holderHashes.add(
        saltedDigest(
          input.salt,
          `${normalizeKeyPart(place)}|${normalizeKeyPart(office)}|${normalizeKeyPart(row.holder.full)}`,
        ),
      );
    }
    countMap.set(bucketKey, entry);
  }

  const placeOfficeCounts = [...countMap.values()].sort(
    (a, b) => byteOrder(a.place, b.place) || byteOrder(a.office, b.office),
  );

  let structure: FingerprintStructure = { kind: 'none' };
  if (input.html !== undefined) {
    structure = extractHtmlStructure(input.html, input.rows, input.salt);
  } else if (input.pdfItems !== undefined) {
    structure = extractPdfStructure(input.pdfItems);
  }

  return ReadFingerprintSchema.parse({
    directory: input.directory,
    readOn: input.readOn,
    sourceUrl: input.sourceUrl,
    byteLength: input.byteLength,
    editionDate: input.editionDate ?? null,
    rowCount: input.rows.length,
    holderCount,
    placeOfficeCounts,
    holderHashes: [...holderHashes].sort(byteOrder),
    structure,
  });
}

export type FingerprintDiff = {
  readonly holderOverlapRatio: number;
  readonly sharedHolders: number;
  readonly previousHolders: number;
  readonly currentHolders: number;
  readonly rowDelta: number;
  readonly editionDateChanged: boolean;
  readonly layoutChanged: boolean;
  /** Straightening is safe only when at least half of the previous holders remain present. */
  readonly canStraighten: boolean;
};

/** Minimum fraction of prior holders that must still appear before layout straightening is safe. */
export const MIN_STRAIGHTEN_HOLDER_OVERLAP = 0.5;

/** Compares two fingerprints from consecutive editions of the same directory. */
export function compareFingerprints(
  previous: ReadFingerprint,
  current: ReadFingerprint,
): FingerprintDiff {
  const prevSet = new Set(previous.holderHashes);
  let sharedHolders = 0;
  for (const digest of current.holderHashes) {
    if (prevSet.has(digest)) sharedHolders += 1;
  }
  const holderOverlapRatio =
    previous.holderHashes.length === 0 ? 0 : sharedHolders / previous.holderHashes.length;

  let layoutChanged = previous.structure.kind !== current.structure.kind;
  if (!layoutChanged) {
    if (previous.structure.kind === 'table' && current.structure.kind === 'table') {
      const prevHeaders = previous.structure.tables.map((t) => t.headers.join('|')).join('||');
      const currHeaders = current.structure.tables.map((t) => t.headers.join('|')).join('||');
      layoutChanged = prevHeaders !== currHeaders;
    } else if (previous.structure.kind === 'pdf' && current.structure.kind === 'pdf') {
      layoutChanged =
        previous.structure.columnXs.join(',') !== current.structure.columnXs.join(',');
    } else if (previous.structure.kind === 'html' && current.structure.kind === 'html') {
      layoutChanged =
        previous.structure.nameTagPaths.join('|') !== current.structure.nameTagPaths.join('|');
    }
  }

  return {
    holderOverlapRatio,
    sharedHolders,
    previousHolders: previous.holderHashes.length,
    currentHolders: current.holderHashes.length,
    rowDelta: current.rowCount - previous.rowCount,
    editionDateChanged: previous.editionDate !== current.editionDate,
    layoutChanged,
    canStraighten:
      previous.holderHashes.length > 0 && holderOverlapRatio >= MIN_STRAIGHTEN_HOLDER_OVERLAP,
  };
}

// ---------------------------------------------------------------------------------------------
// Layout straightening (HTML table/tag restoration and PDF horizontal margin shift).

const STRAIGHTEN_TAGS = 'h1,h2,h3,h4,h5,h6,strong,b,p,span,div,li,a,em';

export type StraightenHtmlOptions = {
  /** Precomputed holder overlap ratio; when below 0.5, straightening is skipped. */
  readonly holderOverlapRatio?: number;
  /** Minimum fraction of cells shared per matched table column (default 0.5). */
  readonly minColumnOverlap?: number;
};

export type StraightenHtmlResult = {
  readonly html: string;
  readonly actions: readonly string[];
  readonly skippedReason: string | null;
};

function tableColumns(
  $: ReturnType<typeof load>,
  table: ReturnType<ReturnType<typeof load>>[number],
): Set<string>[] {
  const columns: Set<string>[] = [];
  $(table)
    .find('tr')
    .each((_, tr) => {
      $(tr)
        .children('td,th')
        .each((index, cell) => {
          const bucket = columns[index] ?? new Set<string>();
          columns[index] = bucket;
          const text = words($(cell).text());
          if (text !== '') bucket.add(text);
        });
    });
  return columns;
}

function ownTagMap($: ReturnType<typeof load>): Map<string, Set<string>> {
  const map = new Map<string, Set<string>>();
  $(STRAIGHTEN_TAGS).each((_, node) => {
    if (!isDomElement(node)) return;
    if ($(node).children().length > 1) return;
    const text = words($(node).text());
    if (text.length < 3 || text.length > 80) return;
    const tags = map.get(text) ?? new Set<string>();
    tags.add(node.tagName.toLowerCase());
    map.set(text, tags);
  });
  return map;
}

/**
 * Restores simple layout drift in a new HTML edition (inserted table columns or renamed structural
 * tags) back to the previous edition's shape so an unchanged reader can parse it without code
 * edits. Skips straightening when holder overlap drops below 50% (e.g. post-election turnover).
 */
export function straightenHtmlPage(
  previousHtml: string,
  currentHtml: string,
  options: StraightenHtmlOptions = {},
): StraightenHtmlResult {
  if (
    options.holderOverlapRatio !== undefined &&
    options.holderOverlapRatio < MIN_STRAIGHTEN_HOLDER_OVERLAP
  ) {
    return { html: currentHtml, actions: [], skippedReason: 'low_holder_overlap' };
  }

  const minColOverlap = options.minColumnOverlap ?? 0.5;
  const oldDom = load(previousHtml);
  const newDom = load(currentHtml);
  const actions: string[] = [];

  // 1. Columns: match each old column to the new column sharing the most non-empty cells and drop extras.
  const oldTables = oldDom('table').toArray();
  const newTables = newDom('table').toArray();
  for (let ti = 0; ti < newTables.length; ti += 1) {
    const newTable = newTables[ti];
    const oldTable = oldTables[ti];
    if (newTable === undefined || oldTable === undefined) continue;
    if (newDom(newTable).find('table').length > 0) continue;

    const oldCols = tableColumns(oldDom, oldTable);
    const newCols = tableColumns(newDom, newTable);
    if (oldCols.length === 0 || newCols.length <= oldCols.length) continue;

    const mapping = oldCols.map((oldSet) => {
      if (oldSet.size === 0) return -1;
      let bestIndex = -1;
      let bestScore = 0;
      for (let j = 0; j < newCols.length; j += 1) {
        const newSet = newCols[j];
        if (newSet === undefined) continue;
        let hits = 0;
        for (const value of oldSet) {
          if (newSet.has(value)) hits += 1;
        }
        const score = hits / oldSet.size;
        if (score > bestScore) {
          bestScore = score;
          bestIndex = j;
        }
      }
      return bestScore >= minColOverlap ? bestIndex : -1;
    });

    const missingRequired = mapping.some((m, i) => m < 0 && (oldCols[i]?.size ?? 0) > 0);
    const matchedIndices = mapping.filter((m) => m >= 0);
    const hasDuplicates = new Set(matchedIndices).size !== matchedIndices.length;
    if (missingRequired || hasDuplicates) continue;

    const kept = new Set(matchedIndices);
    const extras = newCols.map((_, j) => j).filter((j) => !kept.has(j));
    const toDrop = extras.slice(0, newCols.length - oldCols.length);
    if (toDrop.length === 0) continue;

    actions.push(`drop_columns:${toDrop.join(',')}`);
    const firstDrop = toDrop[0] ?? 0;
    newDom(newTable)
      .find('tr')
      .each((_, tr) => {
        const cells = newDom(tr).children('td,th').toArray();
        if (cells.length !== newCols.length && cells.length <= firstDrop) return;
        for (const colIndex of [...toDrop].reverse()) {
          if (colIndex === newCols.length - 1 && cells.length < newCols.length) {
            const tail = cells.at(-1);
            if (tail !== undefined) newDom(tail).remove();
          } else {
            const target = cells[colIndex];
            if (target !== undefined) newDom(target).remove();
          }
        }
      });
  }

  // 2. Structural tags: vote on tag renames for text strings present in both editions.
  const oldTags = ownTagMap(oldDom);
  const newTags = ownTagMap(newDom);
  const votes = new Map<string, Map<string, number>>();
  for (const [text, currTagSet] of newTags) {
    const prevTagSet = oldTags.get(text);
    if (prevTagSet === undefined) continue;
    for (const currTag of currTagSet) {
      let tally = votes.get(currTag);
      if (tally === undefined) {
        tally = new Map<string, number>();
        votes.set(currTag, tally);
      }
      if (prevTagSet.has(currTag)) {
        tally.set(currTag, (tally.get(currTag) ?? 0) + 1);
      } else {
        for (const prevTag of prevTagSet) {
          if (!currTagSet.has(prevTag)) {
            tally.set(prevTag, (tally.get(prevTag) ?? 0) + 1);
          }
        }
      }
    }
  }

  const renames: [string, string][] = [];
  for (const [currTag, tally] of votes) {
    const top = [...tally.entries()].sort((a, b) => b[1] - a[1] || byteOrder(a[0], b[0]))[0];
    if (top === undefined) continue;
    const [targetTag, count] = top;
    const unchanged = tally.get(currTag) ?? 0;
    if (targetTag !== currTag && count > unchanged) {
      renames.push([currTag, targetTag]);
    }
  }

  if (renames.length > 0) {
    actions.push(`rename_tags:${renames.map(([from, to]) => `${from}>${to}`).join(',')}`);
    const batches = renames.map(([from, to]) => [newDom(from).toArray(), to] as const);
    for (const [elements, targetTag] of batches) {
      for (const el of elements) {
        if (isDomElement(el)) {
          el.tagName = targetTag;
          el.name = targetTag;
        }
      }
    }
  }

  return { html: newDom.html(), actions, skippedReason: null };
}

export type PdfShiftResult = {
  readonly shift: number;
  readonly matchedTokens: number;
  readonly consensusRatio: number;
};

/**
 * Computes a horizontal PDF margin shift between two editions using unique tokens (length > 3)
 * printed in both copies. Returns a non-zero shift only when at least 5 tokens agree with >60%
 * consensus.
 */
export function computePdfXShift(
  previousItems: readonly PdfLayoutItem[],
  currentItems: readonly PdfLayoutItem[],
): PdfShiftResult {
  const prevX = new Map<string, number | null>();
  for (const item of previousItems) {
    const token = words(item.str);
    if (token.length <= 3) continue;
    prevX.set(token, prevX.has(token) ? null : item.x);
  }

  const deltas = new Map<number, number>();
  let matchedTokens = 0;
  for (const item of currentItems) {
    const token = words(item.str);
    const oldX = prevX.get(token);
    if (oldX === undefined || oldX === null) continue;
    const delta = Math.round((item.x - oldX) * 2) / 2;
    deltas.set(delta, (deltas.get(delta) ?? 0) + 1);
    matchedTokens += 1;
  }

  const best = [...deltas.entries()].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0];
  if (best === undefined || matchedTokens === 0) {
    return { shift: 0, matchedTokens: 0, consensusRatio: 0 };
  }
  const [delta, count] = best;
  const consensusRatio = count / matchedTokens;
  const shift = matchedTokens >= 5 && consensusRatio > 0.6 ? delta : 0;
  return { shift, matchedTokens, consensusRatio };
}

/** Shifts every PDF item back by `shift` points along the X axis. */
export function shiftPdfItems<T extends PdfLayoutItem>(items: readonly T[], shift: number): T[] {
  if (shift === 0) return [...items];
  return items.map((item) => ({ ...item, x: item.x - shift }));
}
