// Universal declarative FOIA roster ingestion factory for CSV and XLSX public-records responses.
// Maps arbitrary source columns onto canonical local-official fields via a validated YAML/object
// schema, drops explicit and auto-detected PII columns plus inline PII patterns before assembly,
// enforces a >= 95% unit-match rate gate, guards against board-size overflows, preserves the
// `non_commercial_restricted` provenance flag, and outputs a deterministic 30-row verification sample.
import { Readable } from 'node:stream';
import { parseSafeUrl, SOURCE_URL_MAX } from '@citizenrun/shared';
import { z } from 'zod';
import { canonicalDistrictKey, unitNameKey } from '../crawlers/website-confirm.ts';
import { readDelimited } from '../lib/csv.ts';
import { PIPELINE_STATES } from '../lib/states.ts';
import { readSheetsSync } from '../lib/xlsx-sync.ts';
import { parseYamlWith } from '../lib/yaml.ts';
import {
  containsAnyPii,
  checkOfficerFreshness,
  isAppointedOrStaffTitle,
  isPiiColumnHeader,
  normalizeAuditDate,
  stripInlinePii,
} from './audit-rosters/officer-page-extract.ts';
import {
  directoryRow,
  holderName,
  rowCarriesContact,
  words,
  type DirectoryRow,
  type DirectoryUnitKind,
  type HolderName,
} from './state-local-rosters/types.ts';

export const DEFAULT_MIN_UNIT_MATCH_RATE = 0.95;
export const DEFAULT_MAX_BOARD_SIZE = 25;
export const DEFAULT_VERIFICATION_SAMPLE_SIZE = 30;

const VALID_STATES: ReadonlySet<string> = new Set(PIPELINE_STATES.map((s) => s.code));

export const CANONICAL_FOIA_FIELDS = [
  'unit',
  'county',
  'office',
  'seat',
  'name',
  'first_name',
  'last_name',
  'party',
  'term_start',
  'term_end',
  'as_of',
  'body',
  'role',
  'unit_kind',
] as const;

export type CanonicalFoiaField = (typeof CANONICAL_FOIA_FIELDS)[number];

const CanonicalFoiaFieldSchema = z.enum(CANONICAL_FOIA_FIELDS);

const UnitKindSchema = z.enum([
  'county',
  'city',
  'town',
  'village',
  'township',
  'borough',
  'municipality',
  'school_district',
  'special_district',
]);

/** Declarative YAML/object mapping schema for any returned FOIA CSV/XLSX roster. */
export const FoiaMappingSchema = z
  .object({
    source_key: z.string().regex(/^[a-z0-9][a-z0-9_-]{1,80}$/u),
    state: z
      .string()
      .transform((s) => s.trim().toUpperCase())
      .refine((s) => VALID_STATES.has(s), { message: 'unknown US state code' }),
    source_url: z.string().refine((u) => parseSafeUrl(u, SOURCE_URL_MAX) !== null, {
      message: 'must be a safe https URL',
    }),
    format: z.enum(['csv', 'xlsx']).default('csv'),
    delimiter: z.enum([',', '|', ';']).default(','),
    sheet: z.union([z.string().min(1), z.number().int().nonnegative()]).optional(),
    header_row: z.number().int().positive().default(1),
    default_unit_kind: UnitKindSchema.nullable().default(null),
    as_of: z.string().nullable().default(null),
    last_election_date: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/u)
      .nullable()
      .default(null),
    non_commercial_restricted: z.boolean().default(false),
    min_unit_match_rate: z.number().min(0).max(1).default(DEFAULT_MIN_UNIT_MATCH_RATE),
    max_board_size: z.number().int().min(1).max(200).default(DEFAULT_MAX_BOARD_SIZE),
    sample_size: z.number().int().min(1).max(200).default(DEFAULT_VERIFICATION_SAMPLE_SIZE),
    columns: z.record(z.string().min(1), CanonicalFoiaFieldSchema),
    pii_drop_columns: z.array(z.string().min(1)).default([]),
  })
  .strict()
  .superRefine((val, ctx) => {
    const mappedFields = new Set(Object.values(val.columns));
    if (!mappedFields.has('unit')) {
      ctx.addIssue({
        code: 'custom',
        path: ['columns'],
        message: 'columns must map a source header to canonical field "unit"',
      });
    }
    if (!mappedFields.has('office')) {
      ctx.addIssue({
        code: 'custom',
        path: ['columns'],
        message: 'columns must map a source header to canonical field "office"',
      });
    }
    if (
      !mappedFields.has('name') &&
      !(mappedFields.has('first_name') && mappedFields.has('last_name'))
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['columns'],
        message: 'columns must map either "name" or both "first_name" and "last_name"',
      });
    }
  });

export type FoiaMapping = z.infer<typeof FoiaMappingSchema>;
export type FoiaMappingInput = z.input<typeof FoiaMappingSchema>;

/** Parses and validates a declarative YAML FOIA mapping file. */
export function parseFoiaMappingYaml(
  yamlText: string,
  fileLabel = 'foia-mapping.yaml',
): FoiaMapping {
  return parseYamlWith(yamlText, fileLabel, FoiaMappingSchema);
}

/** Validates an in-memory FOIA mapping object against `FoiaMappingSchema`. */
export function validateFoiaMapping(input: FoiaMappingInput): FoiaMapping {
  return FoiaMappingSchema.parse(input);
}

/** One known Census/jurisdiction unit used to validate the FOIA unit-match rate gate. */
export type FoiaCatalogUnit = {
  readonly pid6: string;
  readonly name: string;
  readonly kind?: DirectoryUnitKind;
  readonly county?: string | null;
};

export type FoiaIngestFlag = 'unit_match_below_threshold' | 'board_size_overflow' | 'pii_dropped';

export type FoiaBoardOverflow = {
  readonly unit: string;
  readonly matchedPid6: string | null;
  readonly office: string;
  readonly holderCount: number;
  readonly maxAllowed: number;
};

export type FoiaUnitMatchGate = {
  readonly passed: boolean;
  readonly rate: number;
  readonly threshold: number;
  readonly matchedRows: number;
  readonly totalRows: number;
  readonly unmatchedUnits: readonly string[];
};

export type FoiaProvenance = {
  readonly sourceKey: string;
  readonly sourceUrl: string;
  readonly state: string;
  readonly readOn: string;
  readonly asOf: string | null;
  readonly nonCommercialRestricted: boolean;
};

export type FoiaIngestedRecord = {
  readonly row: DirectoryRow;
  readonly matchedPid6: string | null;
  readonly nonCommercialRestricted: boolean;
};

export type FoiaVerificationSampleRow = {
  readonly index: number;
  readonly unit: string;
  readonly matchedPid6: string | null;
  readonly county: string | null;
  readonly officeTitle: string | null;
  readonly seat: string | null;
  readonly holder: string | null;
  readonly party: string | null;
  readonly termStart: string | null;
  readonly termEnd: string | null;
  readonly asOf: string | null;
  readonly nonCommercialRestricted: boolean;
};

export type FoiaIngestResult = {
  readonly provenance: FoiaProvenance;
  readonly records: readonly FoiaIngestedRecord[];
  readonly rows: readonly DirectoryRow[];
  readonly unitMatchGate: FoiaUnitMatchGate;
  readonly overflowedBoards: readonly FoiaBoardOverflow[];
  readonly flagged: boolean;
  readonly flags: readonly FoiaIngestFlag[];
  readonly piiColumnsDropped: readonly string[];
  readonly piiValuesStripped: number;
  readonly rowsDroppedContact: number;
  readonly rowsDroppedStale: number;
  readonly rowsDroppedInvalid: number;
  readonly verificationSample: readonly FoiaVerificationSampleRow[];
};

export type FoiaIngestOptions = {
  readonly mapping: FoiaMapping;
  readonly catalog: readonly FoiaCatalogUnit[];
  /** Current run date (`YYYY-MM-DD`). */
  readonly today: string;
  /** Optional per-unit or per-board max seat overrides keyed by `pid6` or lowercase `unit|office`. */
  readonly maxBoardSizeByKey?: ReadonlyMap<string, number>;
  /** Optional strict freshness enforcement when `mapping.last_election_date` is provided (default true). */
  readonly enforceFreshness?: boolean;
};

function normHeader(header: string): string {
  return words(header).toLowerCase();
}

function normalizeCounty(county: string | null | undefined): string {
  if (county === null || county === undefined) return '';
  return words(county)
    .toLowerCase()
    .replace(/\b(?:county|parish|borough)\b/gu, '')
    .replace(/[^a-z0-9 ]/gu, '')
    .replace(/\s+/gu, ' ')
    .trim();
}

function parseFoiaHolder(raw: string): HolderName | null {
  let clean = words(raw)
    .replace(/^(?:hon\.?|honorable|mr\.?|mrs\.?|ms\.?|dr\.?)\s+/iu, '')
    .trim();
  if (clean === '' || containsAnyPii(clean)) return null;

  const lastFirst = /^([A-Z][\p{L}'’-]+),\s+([A-Z][\p{L}'’-]+(?:\s+[A-Z]\.?)?)$/u.exec(clean);
  if (lastFirst !== null) {
    const first = lastFirst[2] ?? '';
    const last = lastFirst[1] ?? '';
    if (!/^(?:Jr\.?|Sr\.?|II|III|IV|V|VI)$/iu.test(first)) {
      clean = `${first} ${last}`;
    }
  }

  const parsed = holderName(clean);
  if (parsed === null || parsed.first === null || parsed.last === null) return null;
  return parsed;
}

function parseUnitKindCell(
  raw: string | null,
  fallback: DirectoryUnitKind | null,
): DirectoryUnitKind | null {
  if (raw === null || raw === '') return fallback;
  const lower = raw.toLowerCase();
  if (/\bschool\b/u.test(lower)) return 'school_district';
  if (
    /\b(?:special|fire|water|sewer|sanitary|cemetery|ambulance|road|hospital|library|park|conservation|drainage|utility|911)\b/u.test(
      lower,
    )
  ) {
    return 'special_district';
  }
  if (/\bcounty|parish\b/u.test(lower)) return 'county';
  if (/\btownship|twp\b/u.test(lower)) return 'township';
  if (/\bvillage\b/u.test(lower)) return 'village';
  if (/\bborough\b/u.test(lower)) return 'borough';
  if (/\btown\b/u.test(lower)) return 'town';
  if (/\bcity\b/u.test(lower)) return 'city';
  if (/\bmunicipal/u.test(lower)) return 'municipality';
  return fallback;
}

type CatalogIndex = {
  readonly byKey: ReadonlyMap<string, readonly FoiaCatalogUnit[]>;
  readonly byDistrictKey: ReadonlyMap<string, readonly FoiaCatalogUnit[]>;
};

function buildCatalogIndex(catalog: readonly FoiaCatalogUnit[]): CatalogIndex {
  const byKey = new Map<string, FoiaCatalogUnit[]>();
  const byDistrictKey = new Map<string, FoiaCatalogUnit[]>();

  const push = (map: Map<string, FoiaCatalogUnit[]>, key: string, unit: FoiaCatalogUnit): void => {
    if (key === '') return;
    const list = map.get(key);
    if (list === undefined) map.set(key, [unit]);
    else list.push(unit);
  };

  for (const unit of catalog) {
    const key = unitNameKey(unit.name);
    push(byKey, key, unit);
    const distKey = canonicalDistrictKey(key);
    if (distKey !== null) push(byDistrictKey, distKey, unit);
  }

  return { byKey, byDistrictKey };
}

function matchCatalogUnit(
  index: CatalogIndex,
  unitName: string,
  county: string | null,
  kind: DirectoryUnitKind | null,
): FoiaCatalogUnit | null {
  const key = unitNameKey(unitName);
  if (key === '') return null;
  let candidates = index.byKey.get(key);
  if (candidates === undefined || candidates.length === 0) {
    const distKey = canonicalDistrictKey(key);
    if (distKey !== null) {
      candidates = index.byDistrictKey.get(distKey);
    }
  }
  if (candidates === undefined || candidates.length === 0) return null;
  if (candidates.length === 1) return candidates[0] ?? null;

  // Narrow by county when multiple units share the same normalized name (e.g. rural townships).
  const normCounty = normalizeCounty(county);
  if (normCounty !== '') {
    const byCounty = candidates.filter((c) => normalizeCounty(c.county) === normCounty);
    if (byCounty.length === 1) return byCounty[0] ?? null;
    if (byCounty.length > 1) candidates = byCounty;
  }

  // Narrow by unit kind when still ambiguous.
  if (kind !== null) {
    const byKind = candidates.filter((c) => c.kind === kind);
    if (byKind.length === 1) return byKind[0] ?? null;
  }

  return null;
}

/**
 * Deterministic evenly-spaced verification sampler (default 30 rows) for quick human spot-checks.
 * Guarantees zero PII in every sampled entry.
 */
export function sampleVerificationRows(
  records: readonly FoiaIngestedRecord[],
  sampleSize = DEFAULT_VERIFICATION_SAMPLE_SIZE,
): readonly FoiaVerificationSampleRow[] {
  if (records.length === 0 || sampleSize <= 0) return [];
  const count = Math.min(records.length, sampleSize);
  const pickedIndices: number[] = [];
  if (count === records.length) {
    for (let i = 0; i < records.length; i += 1) pickedIndices.push(i);
  } else {
    const step = (records.length - 1) / (count - 1);
    const used = new Set<number>();
    for (let i = 0; i < count; i += 1) {
      let idx = Math.round(i * step);
      while (used.has(idx) && idx + 1 < records.length) idx += 1;
      used.add(idx);
      pickedIndices.push(idx);
    }
  }

  return pickedIndices.map((index) => {
    const item = records[index];
    if (item === undefined) {
      throw new RangeError(`sample index ${String(index)} out of bounds`);
    }
    const { row, matchedPid6, nonCommercialRestricted } = item;
    return {
      index,
      unit: row.unit.name,
      matchedPid6,
      county: row.unit.county,
      officeTitle: row.officeTitle,
      seat: row.seat,
      holder: row.holder?.full ?? null,
      party: row.party,
      termStart: row.termStart,
      termEnd: row.termEnd,
      asOf: row.asOf,
      nonCommercialRestricted,
    };
  });
}

function byText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Core table-level FOIA roster ingestion engine operating on normalized string/null row grids.
 * Drops explicit and auto-detected PII columns BEFORE inspecting values, strips residual inline
 * PII, checks the >= 95% unit-match gate, quarantines overflowed boards, preserves provenance,
 * and builds a deterministic 30-row verification sample.
 */
export function ingestFoiaTableRows(
  tableRows: readonly (readonly (string | null)[])[],
  options: FoiaIngestOptions,
): FoiaIngestResult {
  const { mapping, catalog, today } = options;
  const headerIdx = mapping.header_row - 1;
  const rawHeaderRow = tableRows[headerIdx] ?? [];
  const dataRows = tableRows.slice(headerIdx + 1);

  const explicitPiiDrop = new Set(mapping.pii_drop_columns.map(normHeader));
  const columnMap = new Map<string, CanonicalFoiaField>();
  for (const [colName, canonical] of Object.entries(mapping.columns)) {
    columnMap.set(normHeader(colName), canonical);
  }

  const piiDropIndices = new Set<number>();
  const piiColumnsDropped: string[] = [];
  const fieldToColIdx = new Map<CanonicalFoiaField, number>();

  rawHeaderRow.forEach((rawCol, idx) => {
    const header = rawCol === null ? '' : words(rawCol);
    const normalized = normHeader(header);
    if (normalized === '') return;

    if (explicitPiiDrop.has(normalized) || isPiiColumnHeader(header)) {
      piiDropIndices.add(idx);
      piiColumnsDropped.push(header);
      return;
    }

    const mapped = columnMap.get(normalized);
    if (mapped !== undefined && !fieldToColIdx.has(mapped)) {
      fieldToColIdx.set(mapped, idx);
    }
  });

  const catalogIndex = buildCatalogIndex(catalog);
  const enforceFreshness = options.enforceFreshness ?? true;

  let piiValuesStripped = 0;
  let rowsDroppedContact = 0;
  let rowsDroppedStale = 0;
  let rowsDroppedInvalid = 0;
  let totalValidRows = 0;
  let matchedRowsCount = 0;
  const unmatchedUnitSet = new Set<string>();

  type CandidateRecord = {
    readonly row: DirectoryRow;
    readonly matchedPid6: string | null;
    readonly boardKey: string;
    readonly officeLabel: string;
  };

  const candidates: CandidateRecord[] = [];
  let effectiveBatchAsOf = normalizeAuditDate(mapping.as_of);

  for (const rawRow of dataRows) {
    const readField = (field: CanonicalFoiaField): string | null => {
      const idx = fieldToColIdx.get(field);
      if (idx === undefined || piiDropIndices.has(idx)) return null;
      const cell = rawRow[idx];
      if (cell === null || cell === undefined) return null;
      const trimmed = words(cell);
      if (trimmed === '') return null;
      const stripped = stripInlinePii(trimmed);
      piiValuesStripped += stripped.stripped;
      return stripped.cleaned === '' ? null : stripped.cleaned;
    };

    const unitName = readField('unit');
    const officeTitle = readField('office');
    const combinedName =
      readField('name') ??
      (() => {
        const first = readField('first_name');
        const last = readField('last_name');
        if (first !== null && last !== null) return `${first} ${last}`;
        return null;
      })();

    if (unitName === null || officeTitle === null || combinedName === null) {
      rowsDroppedInvalid += 1;
      continue;
    }

    if (isAppointedOrStaffTitle(officeTitle)) {
      rowsDroppedInvalid += 1;
      continue;
    }

    const holder = parseFoiaHolder(combinedName);
    if (holder === null) {
      rowsDroppedInvalid += 1;
      continue;
    }

    const county = readField('county');
    const seat = readField('seat');
    const party = readField('party');
    const bodyName = readField('body');
    const role = readField('role');
    const termStart = normalizeAuditDate(readField('term_start'));
    const termEnd = normalizeAuditDate(readField('term_end'));
    const rowAsOf = normalizeAuditDate(readField('as_of')) ?? normalizeAuditDate(mapping.as_of);
    if (effectiveBatchAsOf === null && rowAsOf !== null) {
      effectiveBatchAsOf = rowAsOf;
    }
    const unitKind = parseUnitKindCell(readField('unit_kind'), mapping.default_unit_kind);

    if (enforceFreshness && mapping.last_election_date !== null) {
      const freshness = checkOfficerFreshness({
        asOfDate: rowAsOf,
        lastElectionDate: mapping.last_election_date,
        termEnd,
        today,
      });
      if (freshness === null) {
        rowsDroppedStale += 1;
        continue;
      }
    }

    const quoteParts = [unitName, county, officeTitle, seat, holder.full, termEnd].filter(
      (part): part is string => part !== null && part !== '',
    );

    const row = directoryRow({
      directory: mapping.source_key,
      unit: {
        state: mapping.state,
        name: unitName,
        kind: unitKind,
        county,
      },
      officeTitle,
      bodyName,
      seat,
      holder,
      role,
      party,
      termStart,
      termEnd,
      selection: 'elected',
      asOf: rowAsOf,
      readOn: today,
      sourceUrl: mapping.source_url,
      quote: words(quoteParts.join(' — ')),
    });

    if (rowCarriesContact(row) || containsAnyPii(row.quote)) {
      rowsDroppedContact += 1;
      continue;
    }

    totalValidRows += 1;
    const matched = matchCatalogUnit(catalogIndex, unitName, county, unitKind);
    const matchedPid6 = matched?.pid6 ?? null;
    if (matchedPid6 !== null) {
      matchedRowsCount += 1;
    } else {
      unmatchedUnitSet.add(unitName);
    }

    const boardKey = `${matchedPid6 ?? unitNameKey(unitName)}|${officeTitle.toLowerCase()}`;
    candidates.push({ row, matchedPid6, boardKey, officeLabel: officeTitle });
  }

  // Board-size overflow guard: count distinct holders per (unit, office) board.
  const boardHolders = new Map<string, Set<string>>();
  const boardMeta = new Map<
    string,
    { readonly unit: string; readonly matchedPid6: string | null; readonly office: string }
  >();
  for (const candidate of candidates) {
    const holderKey = candidate.row.holder?.full.toLowerCase() ?? '';
    const set = boardHolders.get(candidate.boardKey) ?? new Set<string>();
    set.add(holderKey);
    boardHolders.set(candidate.boardKey, set);
    if (!boardMeta.has(candidate.boardKey)) {
      boardMeta.set(candidate.boardKey, {
        unit: candidate.row.unit.name,
        matchedPid6: candidate.matchedPid6,
        office: candidate.officeLabel,
      });
    }
  }

  const overflowedKeys = new Set<string>();
  const overflowedBoards: FoiaBoardOverflow[] = [];
  for (const [boardKey, holders] of boardHolders) {
    const meta = boardMeta.get(boardKey);
    if (meta === undefined) continue;
    const maxAllowed =
      (meta.matchedPid6 !== null ? options.maxBoardSizeByKey?.get(meta.matchedPid6) : undefined) ??
      options.maxBoardSizeByKey?.get(`${meta.unit.toLowerCase()}|${meta.office.toLowerCase()}`) ??
      mapping.max_board_size;
    if (holders.size > maxAllowed) {
      overflowedKeys.add(boardKey);
      overflowedBoards.push({
        unit: meta.unit,
        matchedPid6: meta.matchedPid6,
        office: meta.office,
        holderCount: holders.size,
        maxAllowed,
      });
    }
  }

  const acceptedRecords: FoiaIngestedRecord[] = candidates
    .filter((c) => !overflowedKeys.has(c.boardKey))
    .map((c) => ({
      row: c.row,
      matchedPid6: c.matchedPid6,
      nonCommercialRestricted: mapping.non_commercial_restricted,
    }));

  const matchRate = totalValidRows === 0 ? 0 : matchedRowsCount / totalValidRows;
  const unitMatchPassed = totalValidRows > 0 && matchRate >= mapping.min_unit_match_rate;

  const flags: FoiaIngestFlag[] = [];
  if (!unitMatchPassed) flags.push('unit_match_below_threshold');
  if (overflowedBoards.length > 0) flags.push('board_size_overflow');
  if (piiColumnsDropped.length > 0 || piiValuesStripped > 0 || rowsDroppedContact > 0) {
    flags.push('pii_dropped');
  }

  const flagged = !unitMatchPassed || overflowedBoards.length > 0;

  return {
    provenance: {
      sourceKey: mapping.source_key,
      sourceUrl: mapping.source_url,
      state: mapping.state,
      readOn: today,
      asOf: effectiveBatchAsOf,
      nonCommercialRestricted: mapping.non_commercial_restricted,
    },
    records: acceptedRecords,
    rows: acceptedRecords.map((r) => r.row),
    unitMatchGate: {
      passed: unitMatchPassed,
      rate: matchRate,
      threshold: mapping.min_unit_match_rate,
      matchedRows: matchedRowsCount,
      totalRows: totalValidRows,
      unmatchedUnits: [...unmatchedUnitSet].sort(byText),
    },
    overflowedBoards,
    flagged,
    flags,
    piiColumnsDropped,
    piiValuesStripped,
    rowsDroppedContact,
    rowsDroppedStale,
    rowsDroppedInvalid,
    verificationSample: sampleVerificationRows(acceptedRecords, mapping.sample_size),
  };
}

/** Ingests a delimited FOIA CSV/PSV/SSV response through the declarative mapping factory. */
export async function ingestFoiaCsv(
  input: string | Readable,
  options: FoiaIngestOptions,
): Promise<FoiaIngestResult> {
  const stream = typeof input === 'string' ? Readable.from([input]) : input;
  const rows: (string | null)[][] = [];
  for await (const { record } of readDelimited(stream, {
    delimiter: options.mapping.delimiter,
    header: true,
    encoding: 'utf8',
  })) {
    rows.push(record.map((cell) => (cell === '' ? null : cell)));
  }
  return ingestFoiaTableRows(rows, options);
}

/** Ingests an XLSX FOIA workbook response through the declarative mapping factory. */
export function ingestFoiaXlsx(bytes: Uint8Array, options: FoiaIngestOptions): FoiaIngestResult {
  const sheets = readSheetsSync(bytes);
  const targetSpec = options.mapping.sheet;
  let chosen = sheets[0];
  if (typeof targetSpec === 'number') {
    chosen = sheets[targetSpec];
  } else if (typeof targetSpec === 'string') {
    chosen = sheets.find((s) => s.name.toLowerCase() === targetSpec.toLowerCase());
  }
  if (chosen === undefined) {
    return ingestFoiaTableRows([], options);
  }
  return ingestFoiaTableRows(chosen.rows, options);
}
