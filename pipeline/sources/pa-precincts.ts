// Pennsylvania voting precinct inventory and 2020 Census VTD shape-agreement guard.
// Reads official Pennsylvania Department of State headerless bulk precinct files
// (both voter registration statistics by precinct and bulk precinct election returns),
// collapses split rows that differ only by a congressional, legislative, or school
// district suffix into one precinct unit, zero-pads county FIPS and six-character
// Census VTD codes, disambiguates duplicate VTD codes deterministically, and attaches
// a 2020 Census VTD polygon only when both the padded VTD code and precinct name agree.
import { BDistrictFallbackSchema, BDistrictSchema } from '@citizenrun/shared';
import type { BDistrict, BDistrictFallback, BGeometry } from '@citizenrun/shared';
import { precinctMapDistrictName, precinctMapLabel, statePrecinctKey } from './precinct-keys.ts';

/** Pennsylvania FIPS state prefix. */
export const PA_STATE = 'PA';
export const PA_STATE_FIPS = '42';

/**
 * Official statutory notice for vacant district election board seats (Election Code sec. 405(a),
 * 25 P.S. § 2675(a)): vacancies are filled by appointment of the county court of common pleas.
 */
export const PA_ELECTION_BOARD_VACANCY_NOTE =
  'No holder on record. The county court of common pleas fills a vacancy';

/** Official Pennsylvania county names indexed by the Department of State 1-67 county code. */
export const PA_COUNTY_NAMES: Readonly<Record<number, string>> = {
  1: 'Adams',
  2: 'Allegheny',
  3: 'Armstrong',
  4: 'Beaver',
  5: 'Bedford',
  6: 'Berks',
  7: 'Blair',
  8: 'Bradford',
  9: 'Bucks',
  10: 'Butler',
  11: 'Cambria',
  12: 'Cameron',
  13: 'Carbon',
  14: 'Centre',
  15: 'Chester',
  16: 'Clarion',
  17: 'Clearfield',
  18: 'Clinton',
  19: 'Columbia',
  20: 'Crawford',
  21: 'Cumberland',
  22: 'Dauphin',
  23: 'Delaware',
  24: 'Elk',
  25: 'Erie',
  26: 'Fayette',
  27: 'Forest',
  28: 'Franklin',
  29: 'Fulton',
  30: 'Greene',
  31: 'Huntingdon',
  32: 'Indiana',
  33: 'Jefferson',
  34: 'Juniata',
  35: 'Lackawanna',
  36: 'Lancaster',
  37: 'Lawrence',
  38: 'Lebanon',
  39: 'Lehigh',
  40: 'Luzerne',
  41: 'Lycoming',
  42: 'McKean',
  43: 'Mercer',
  44: 'Mifflin',
  45: 'Monroe',
  46: 'Montgomery',
  47: 'Montour',
  48: 'Northampton',
  49: 'Northumberland',
  50: 'Perry',
  51: 'Philadelphia',
  52: 'Pike',
  53: 'Potter',
  54: 'Schuylkill',
  55: 'Snyder',
  56: 'Somerset',
  57: 'Sullivan',
  58: 'Susquehanna',
  59: 'Tioga',
  60: 'Union',
  61: 'Venango',
  62: 'Warren',
  63: 'Washington',
  64: 'Wayne',
  65: 'Westmoreland',
  66: 'Wyoming',
  67: 'York',
};

/** Official PA DOS municipality type labels (README table: 2 City, 4 Township, 5 Town, 6 Borough). */
const MUNI_TYPE_LABELS: Readonly<Record<string, string>> = {
  '2': 'City',
  '4': 'Township',
  '5': 'Town',
  '6': 'Borough',
};

const PAREN_DISTRICT_SUFFIX = /\s*\((?:USC|STS|STH|Congr?\.?)\s*\d+\)\s*$/iu;
const SCHOOL_DISTRICT_SUFFIX = /\s+School\s+District\s+\d+\s*$/iu;

export type PaPrecinctFileKind = 'vr' | 'er';

export type PaRawPrecinctRow = {
  readonly countyCode: number;
  readonly countyFips3: string;
  readonly countyGeoid: string;
  readonly countyName: string;
  readonly precinctCode: string;
  readonly municipalityTypeCode: string;
  readonly mcdCode: string;
  readonly rawName: string;
  readonly vtdCodeRaw: string;
};

export type PaPrecinct = {
  /** Unique deterministic district key (`precinct:PA:<countyGeoid>:<codeId>`). */
  readonly districtKey: string;
  readonly countyCode: number;
  readonly countyGeoid: string;
  readonly countyName: string;
  /** Canonical lowest numeric state precinct code among collapsed rows. */
  readonly precinctCode: string;
  /** All state precinct codes collapsed into this precinct unit, sorted numerically. */
  readonly precinctCodes: readonly string[];
  readonly municipalityTypeCode: string;
  /** Collapsed precinct label without district split suffix (e.g. `YORK W 4 P 1`). */
  readonly name: string;
  /** Six-character zero-padded uppercase voting district code, or null when absent/zero. */
  readonly vtdCodePadded: string | null;
  /** Eleven-character Census 2020 VTD GEOID20 (`<countyGeoid><vtdCodePadded>`), or null. */
  readonly vtdGeoid20: string | null;
  /** True when two or more distinct precincts in the county share `vtdGeoid20`. */
  readonly vtdCodeShared: boolean;
  /** Number of source rows collapsed into this precinct (2+ for district splits). */
  readonly splitCount: number;
};

export type PaMatchedPrecinct = PaPrecinct & {
  /** Matching `tiger:vtd:<GEOID20>` district key only when code is unique and name agrees; else null. */
  readonly shapeVtdKey: string | null;
  /** Matching Census 2020 VTD `geom_hash` when `shapeVtdKey` is set; else null. */
  readonly shapeGeomHash: string | null;
  readonly shapeReason:
    'agreed' | 'no_vtd_code' | 'shared_vtd_code' | 'vtd_not_found' | 'name_mismatch';
};

export type PaPrecinctContinuityReport = {
  readonly ok: boolean;
  readonly totalPrevious: number;
  readonly totalCurrent: number;
  readonly missingCounties: readonly string[];
  /** Counties whose precinct count dropped by more than 5%. */
  readonly shrunkCounties: readonly {
    readonly countyGeoid: string;
    readonly countyName: string;
    readonly previous: number;
    readonly current: number;
    readonly dropRatio: number;
  }[];
  /** State precinct codes whose collapsed name changed between snapshots. */
  readonly renamedCodes: readonly {
    readonly countyGeoid: string;
    readonly precinctCode: string;
    readonly previousName: string;
    readonly currentName: string;
  }[];
};

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

function cleanField(raw: string | undefined): string {
  return (raw ?? '').trim().replace(/\s+/gu, ' ');
}

function parseIntCell(raw: string | undefined): number | null {
  const cleaned = cleanField(raw).replace(/\.0+$/u, '');
  if (!/^\d{1,10}$/u.test(cleaned)) return null;
  return Number(cleaned);
}

/** Splits one RFC-4180 CSV line into raw fields. */
function splitCsvLine(line: string): string[] {
  const fields: string[] = [];
  const len = line.length;
  let i = 0;
  while (i <= len) {
    if (i < len && line[i] === '"') {
      i += 1;
      let field = '';
      while (i < len) {
        const ch = line[i];
        if (ch === '"') {
          if (i + 1 < len && line[i + 1] === '"') {
            field += '"';
            i += 2;
          } else {
            i += 1;
            break;
          }
        } else {
          field += ch ?? '';
          i += 1;
        }
      }
      fields.push(field);
      if (i < len && line[i] === ',') {
        i += 1;
      } else {
        break;
      }
    } else {
      const next = line.indexOf(',', i);
      if (next === -1) {
        fields.push(line.slice(i));
        break;
      }
      fields.push(line.slice(i, next));
      i = next + 1;
    }
  }
  return fields;
}

/** Returns the five-digit PA county GEOID (`42001`..`42133`) for PA DOS county code 1..67. */
export function paCountyGeoidFromCode(countyCode: number): string | null {
  if (!Number.isInteger(countyCode) || countyCode < 1 || countyCode > 67) return null;
  const fips3 = String(2 * countyCode - 1).padStart(3, '0');
  return `${PA_STATE_FIPS}${fips3}`;
}

/**
 * Pads a PA county FIPS value (which may omit leading zeros, e.g. `11`, `79`, `91`) to a
 * three-digit FIPS code (`011`, `079`, `091`). Returns null if invalid.
 */
export function padPaCountyFips(raw: string): string | null {
  const cleaned = cleanField(raw).replace(/\.0+$/u, '');
  if (!/^\d{1,3}$/u.test(cleaned)) return null;
  const n = Number(cleaned);
  if (!Number.isInteger(n) || n < 1 || n > 133 || n % 2 !== 1) return null;
  return String(n).padStart(3, '0');
}

/**
 * Pads a PA DOS voting district (VTD) code to six uppercase characters matching Census 2020
 * VTDST20 (`91` -> `000091`, `936` -> `000936`, `F750` -> `00F750`). Returns null for empty,
 * zero (`0`, `0000`), or invalid values.
 */
export function padPaVtdCode(raw: string): string | null {
  const cleaned = cleanField(raw).replace(/\.0+$/u, '').toUpperCase();
  if (cleaned === '' || /^0+$/u.test(cleaned)) return null;
  if (!/^[A-Z0-9]{1,6}$/u.test(cleaned)) return null;
  return cleaned.padStart(6, '0');
}

/** Builds the 11-character Census 2020 VTD GEOID20 (`<countyGeoid><vtd6>`), or null. */
export function paVtdGeoid20(countyGeoid: string, rawVtd: string): string | null {
  if (!/^42\d{3}$/u.test(countyGeoid)) return null;
  const padded = padPaVtdCode(rawVtd);
  return padded === null ? null : `${countyGeoid}${padded}`;
}

/**
 * Strips congressional, legislative, and school-district split suffixes from a PA precinct name
 * (e.g. `(USC 10)`, `(STH 157)`, `(Cong 12)`, `(Congr. 9)`, `School District 1`) while preserving
 * non-district parentheticals such as `(HUB)`.
 */
export function stripDistrictSuffix(name: string): string {
  let out = name.trim().replace(/\s+/gu, ' ');
  for (;;) {
    const next = out.replace(PAREN_DISTRICT_SUFFIX, '').replace(SCHOOL_DISTRICT_SUFFIX, '').trim();
    if (next === out) break;
    out = next;
  }
  return out.replace(/\s+/gu, ' ');
}

function joinPrecinctNameParts(
  muniName: string,
  b1c: string,
  b1n: string,
  b2c: string,
  b2n: string,
): string {
  const base = cleanField(muniName);
  const tailParts = [b1c, b1n, b2c, b2n].map(cleanField).filter((p) => p !== '');
  if (tailParts.length === 0) return base;
  const tail = tailParts.join(' ');
  // Bulk election-returns files already include the breakdown tokens in Municipality Name.
  if (base.toUpperCase().endsWith(` ${tail.toUpperCase()}`)) {
    return base;
  }
  return `${base} ${tail}`.replace(/\s+/gu, ' ').trim();
}

function detectFileKind(fields: readonly string[]): PaPrecinctFileKind | null {
  if (fields.length >= 39) {
    const party1 = cleanField(fields[5]).toUpperCase();
    const party2 = cleanField(fields[8]).toUpperCase();
    if (
      (party1 === 'DEM' || party1 === 'REP' || party1 === 'LIB' || party1 === 'OTH') &&
      (party2 === 'DEM' || party2 === 'REP' || party2 === 'LIB' || party2 === 'OTH')
    ) {
      return 'vr';
    }
  }
  if (fields.length >= 37) {
    const office = cleanField(fields[8]).toUpperCase();
    if (/^[A-Z0-9]{2,6}$/u.test(office) && parseIntCell(fields[15]) !== null) {
      return 'er';
    }
  }
  return null;
}

/**
 * Parses raw precinct rows from a PA DOS bulk precinct voter registration statistics (`vr/`) or
 * bulk precinct election returns (`er/`) file, deduplicating repeated candidate rows per
 * `(countyGeoid, precinctCode)`.
 */
export function parsePaRawPrecinctRows(text: string): {
  readonly kind: PaPrecinctFileKind;
  readonly rows: readonly PaRawPrecinctRow[];
} {
  const stripped = text.startsWith('\uFEFF') ? text.slice(1) : text;
  const seenPrecincts = new Map<string, PaRawPrecinctRow>();
  let kind: PaPrecinctFileKind | null = null;

  for (const line of stripped.split(/\r?\n/u)) {
    if (line.trim() === '') continue;
    const fields = splitCsvLine(line);
    if (kind === null) {
      kind = detectFileKind(fields);
      if (kind === null) {
        throw new Error('Unsupported Pennsylvania bulk precinct file format');
      }
    }
    const minCols = kind === 'vr' ? 39 : 37;
    if (fields.length < minCols) {
      throw new Error(`PA bulk precinct row has fewer than ${String(minCols)} columns`);
    }

    const countyCode = parseIntCell(fields[2]);
    const precinctCodeNum = parseIntCell(fields[3]);
    const countyName = countyCode === null ? undefined : PA_COUNTY_NAMES[countyCode];
    const expectedGeoid = countyCode === null ? null : paCountyGeoidFromCode(countyCode);
    if (
      countyCode === null ||
      countyName === undefined ||
      expectedGeoid === null ||
      precinctCodeNum === null
    ) {
      throw new Error('PA bulk precinct row has an invalid county or precinct code');
    }
    const precinctCode = String(precinctCodeNum);

    // Extra unquoted commas inside municipality names shift trailing fields right; anchor from end
    // for ER files (5 trailing fields after VTD: BallotQuestion, RecordType, PrevPrecinct, PrevUSC, PrevSTS, PrevSTH -> VTD is length - 7, FIPS is length - 8)
    // and for VR files (4 trailing fields after VTD -> VTD is length - 5, FIPS is length - 6).
    const mtypeIdx = kind === 'vr' ? 25 : 21;
    const mnameIdx = kind === 'vr' ? 26 : 22;
    const fipsIdx = kind === 'vr' ? fields.length - 6 : fields.length - 8;
    const vtdIdx = kind === 'vr' ? fields.length - 5 : fields.length - 7;
    const mcdIdx = fipsIdx - 1;
    const b2nIdx = mcdIdx - 2;
    const b2cIdx = mcdIdx - 3;
    const b1nIdx = mcdIdx - 4;
    const b1cIdx = mcdIdx - 5;

    const muniNameParts = fields.slice(mnameIdx, b1cIdx);
    const muniName = cleanField(muniNameParts.join(','));
    const mtype = cleanField(fields[mtypeIdx]).replace(/\.0+$/u, '');
    const mcdCode = cleanField(fields[mcdIdx]).replace(/\.0+$/u, '');
    const fips3 = padPaCountyFips(fields[fipsIdx] ?? '') ?? expectedGeoid.slice(2);
    const countyGeoid = `${PA_STATE_FIPS}${fips3}`;
    if (countyGeoid !== expectedGeoid) {
      throw new Error(
        `PA bulk precinct county code ${String(countyCode)} disagrees with FIPS ${countyGeoid}`,
      );
    }

    const rawName = joinPrecinctNameParts(
      muniName,
      fields[b1cIdx] ?? '',
      fields[b1nIdx] ?? '',
      fields[b2cIdx] ?? '',
      fields[b2nIdx] ?? '',
    );
    const vtdCodeRaw = cleanField(fields[vtdIdx]).replace(/\.0+$/u, '');
    const dedupKey = `${countyGeoid}|${precinctCode}`;
    if (!seenPrecincts.has(dedupKey)) {
      seenPrecincts.set(dedupKey, {
        countyCode,
        countyFips3: fips3,
        countyGeoid,
        countyName,
        precinctCode,
        municipalityTypeCode: mtype,
        mcdCode,
        rawName,
        vtdCodeRaw,
      });
    }
  }

  if (kind === null || seenPrecincts.size === 0) {
    throw new Error('PA bulk precinct file is empty');
  }
  return { kind, rows: [...seenPrecincts.values()] };
}

/**
 * Collapses PA raw precinct rows that differ only by a congressional, legislative, or school
 * district suffix into one precinct unit per `(countyGeoid, municipalityTypeCode, baseName)`,
 * keeping distinct municipalities of different types (e.g. Baldwin Borough vs Baldwin Township)
 * separate and disambiguating shared VTD codes deterministically.
 */
export function collapsePaPrecinctRows(rows: readonly PaRawPrecinctRow[]): readonly PaPrecinct[] {
  type Group = {
    readonly countyCode: number;
    readonly countyGeoid: string;
    readonly countyName: string;
    readonly municipalityTypeCode: string;
    readonly name: string;
    readonly rows: PaRawPrecinctRow[];
  };
  const groups = new Map<string, Group>();
  for (const row of rows) {
    const baseName = stripDistrictSuffix(row.rawName);
    const groupKey = `${row.countyGeoid}|${row.municipalityTypeCode}|${baseName.toUpperCase()}`;
    const existing = groups.get(groupKey);
    if (existing === undefined) {
      groups.set(groupKey, {
        countyCode: row.countyCode,
        countyGeoid: row.countyGeoid,
        countyName: row.countyName,
        municipalityTypeCode: row.municipalityTypeCode,
        name: baseName,
        rows: [row],
      });
    } else {
      existing.rows.push(row);
    }
  }

  // Disambiguate display name when two distinct municipality types in the same county share the
  // exact same base name (e.g., Baldwin Borough D 1 vs Baldwin Township D 1).
  const nameCountsByCounty = new Map<string, number>();
  for (const group of groups.values()) {
    const key = `${group.countyGeoid}|${group.name.toUpperCase()}`;
    nameCountsByCounty.set(key, (nameCountsByCounty.get(key) ?? 0) + 1);
  }

  type Draft = {
    readonly countyCode: number;
    readonly countyGeoid: string;
    readonly countyName: string;
    readonly precinctCode: string;
    readonly precinctCodes: readonly string[];
    readonly municipalityTypeCode: string;
    readonly name: string;
    readonly vtdCodePadded: string | null;
    readonly vtdGeoid20: string | null;
    readonly splitCount: number;
  };
  const drafts: Draft[] = [];
  const vtdCounts = new Map<string, number>();

  for (const group of groups.values()) {
    const sortedRows = [...group.rows].sort(
      (a, b) => Number(a.precinctCode) - Number(b.precinctCode),
    );
    const precinctCodes = sortedRows.map((r) => r.precinctCode);
    const precinctCode = precinctCodes[0] ?? '';
    const vtdCodes = [
      ...new Set(
        sortedRows
          .map((r) => padPaVtdCode(r.vtdCodeRaw))
          .filter((code): code is string => code !== null),
      ),
    ];
    // Only keep a VTD code when every collapsed split row agrees on it.
    const vtdCodePadded = vtdCodes.length === 1 ? (vtdCodes[0] ?? null) : null;
    const vtdGeoid20 = vtdCodePadded !== null ? `${group.countyGeoid}${vtdCodePadded}` : null;
    if (vtdGeoid20 !== null) {
      vtdCounts.set(vtdGeoid20, (vtdCounts.get(vtdGeoid20) ?? 0) + 1);
    }
    const countyNameKey = `${group.countyGeoid}|${group.name.toUpperCase()}`;
    const muniTypeSuffix = MUNI_TYPE_LABELS[group.municipalityTypeCode];
    const displayName =
      (nameCountsByCounty.get(countyNameKey) ?? 0) > 1 && muniTypeSuffix !== undefined
        ? `${group.name} (${muniTypeSuffix})`
        : group.name;

    drafts.push({
      countyCode: group.countyCode,
      countyGeoid: group.countyGeoid,
      countyName: group.countyName,
      precinctCode,
      precinctCodes,
      municipalityTypeCode: group.municipalityTypeCode,
      name: displayName,
      vtdCodePadded,
      vtdGeoid20,
      splitCount: sortedRows.length,
    });
  }

  const out: PaPrecinct[] = [];
  for (const draft of drafts) {
    const vtdCodeShared = draft.vtdGeoid20 !== null && (vtdCounts.get(draft.vtdGeoid20) ?? 0) > 1;
    const codeSegment =
      draft.vtdCodePadded === null
        ? `p${draft.precinctCode}`
        : vtdCodeShared
          ? `${draft.vtdCodePadded}-p${draft.precinctCode}`
          : draft.vtdCodePadded;
    const districtKey = statePrecinctKey(PA_STATE, draft.countyGeoid, codeSegment);
    if (districtKey === null) {
      throw new Error(
        `Invalid PA precinct key for ${draft.countyGeoid} precinct ${draft.precinctCode}`,
      );
    }
    out.push({
      districtKey,
      countyCode: draft.countyCode,
      countyGeoid: draft.countyGeoid,
      countyName: draft.countyName,
      precinctCode: draft.precinctCode,
      precinctCodes: draft.precinctCodes,
      municipalityTypeCode: draft.municipalityTypeCode,
      name: draft.name,
      vtdCodePadded: draft.vtdCodePadded,
      vtdGeoid20: draft.vtdGeoid20,
      vtdCodeShared,
      splitCount: draft.splitCount,
    });
  }
  return out.sort((a, b) => byteOrder(a.districtKey, b.districtKey));
}

/** Parses and collapses a PA DOS bulk precinct file (`vr/` or `er/`) in one call. */
export function parsePaPrecinctText(text: string): {
  readonly kind: PaPrecinctFileKind;
  readonly rawRowCount: number;
  readonly precincts: readonly PaPrecinct[];
} {
  const { kind, rows } = parsePaRawPrecinctRows(text);
  return {
    kind,
    rawRowCount: rows.length,
    precincts: collapsePaPrecinctRows(rows),
  };
}

const ORDINAL_SUFFIX = /^0*(\d+)(?:ST|ND|RD|TH)$/u;
const PURE_DIGITS = /^0*(\d+)$/u;
const MUNI_KIND_WORDS = new Set(['BORO', 'BOROUGH', 'TWP', 'TOWNSHIP', 'CITY', 'TOWN']);

/**
 * Normalizes a PA DOS precinct name or a Census 2020 VTD NAME20 into comparable uppercase tokens.
 * Expands PA DOS single-letter breakdown markers (`W` -> `WARD`, `P` -> `PRECINCT`,
 * `D` -> `DISTRICT`), drops PA's generic `X` separator, normalizes leading zeros and ordinals
 * (`04` / `4TH` -> `4`), and preserves directional/subdivision tokens so renamed precincts never
 * falsely agree.
 */
export function normalizePaPrecinctNameForVtdMatch(
  raw: string,
  opts: { readonly dropMuniKind?: boolean } = {},
): string {
  const cleaned = stripDistrictSuffix(raw)
    .replace(/\s*\((?:City|Township|Town|Borough)\)\s*$/iu, '')
    .toUpperCase()
    .replace(/[.,'’/()-]+/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
  if (cleaned === '') return '';
  const tokens = cleaned.split(' ');
  const out: string[] = [];
  for (let i = 0; i < tokens.length; i += 1) {
    const tok = tokens[i] ?? '';
    if (tok === '' || tok === 'X') continue;
    if (opts.dropMuniKind && i > 0 && MUNI_KIND_WORDS.has(tok)) continue;
    if (tok === 'W' || tok === 'WD') {
      out.push('WARD');
      continue;
    }
    if (tok === 'P' || tok === 'PCT' || tok === 'DIV' || tok === 'DIVISION') {
      out.push('PRECINCT');
      continue;
    }
    if (tok === 'D' || tok === 'DIST') {
      out.push('DISTRICT');
      continue;
    }
    if (tok === 'MT') {
      out.push('MOUNT');
      continue;
    }
    if (tok === 'ST') {
      out.push('SAINT');
      continue;
    }
    const ord = ORDINAL_SUFFIX.exec(tok);
    if (ord?.[1] !== undefined) {
      out.push(String(Number(ord[1])));
      continue;
    }
    const num = PURE_DIGITS.exec(tok);
    if (num?.[1] !== undefined) {
      out.push(String(Number(num[1])));
      continue;
    }
    out.push(tok);
  }
  return out.join(' ');
}

/**
 * True when a PA DOS precinct name and a Census 2020 VTD NAME20 refer to the same named precinct.
 * Requires exact token agreement after abbreviation and zero-padding normalization, allowing only
 * an explicit municipality-type word (`TOWNSHIP`/`BOROUGH`/`CITY`) to be omitted on one side.
 */
export function namesAgreeForVtd(stateName: string, censusName20: string): boolean {
  const a = normalizePaPrecinctNameForVtdMatch(stateName);
  const b = normalizePaPrecinctNameForVtdMatch(censusName20);
  if (a === '' || b === '') return false;
  if (a === b) return true;
  const aNoKind = normalizePaPrecinctNameForVtdMatch(stateName, { dropMuniKind: true });
  const bNoKind = normalizePaPrecinctNameForVtdMatch(censusName20, { dropMuniKind: true });
  return aNoKind !== '' && aNoKind === bNoKind;
}

export type CensusVtdRef = Pick<
  BDistrict,
  'source_key' | 'name' | 'geometry_quality' | 'geom_hash' | 'jurisdiction_key'
>;

/**
 * Attaches a 2020 Census VTD polygon to a PA precinct ONLY when:
 * 1. The precinct has a non-null 11-char VTD GEOID20;
 * 2. That VTD code is NOT shared by multiple PA precincts (`!vtdCodeShared`);
 * 3. An exact `tiger:vtd:<GEOID20>` district exists in `censusVtds`; and
 * 4. Both the VTD code AND the normalized precinct name agree (`namesAgreeForVtd`).
 * Leaves `shapeVtdKey` and `shapeGeomHash` null everywhere else so a wrong polygon is never attached.
 */
export function attachCensusVtdShapes(
  precincts: readonly PaPrecinct[],
  censusVtds: readonly CensusVtdRef[],
): readonly PaMatchedPrecinct[] {
  const byKey = new Map<string, CensusVtdRef>();
  for (const vtd of censusVtds) {
    if (
      vtd.jurisdiction_key === `state:${PA_STATE}` &&
      vtd.geometry_quality === 'exact' &&
      vtd.source_key.startsWith(`tiger:vtd:${PA_STATE_FIPS}`)
    ) {
      byKey.set(vtd.source_key, vtd);
    }
  }
  return precincts.map((precinct): PaMatchedPrecinct => {
    if (precinct.vtdGeoid20 === null) {
      return { ...precinct, shapeVtdKey: null, shapeGeomHash: null, shapeReason: 'no_vtd_code' };
    }
    if (precinct.vtdCodeShared) {
      return {
        ...precinct,
        shapeVtdKey: null,
        shapeGeomHash: null,
        shapeReason: 'shared_vtd_code',
      };
    }
    const vtdKey = `tiger:vtd:${precinct.vtdGeoid20}`;
    const censusVtd = byKey.get(vtdKey);
    if (censusVtd === undefined) {
      return { ...precinct, shapeVtdKey: null, shapeGeomHash: null, shapeReason: 'vtd_not_found' };
    }
    const censusLabel = precinctMapLabel(censusVtd.name) ?? censusVtd.name;
    if (!namesAgreeForVtd(precinct.name, censusLabel)) {
      return { ...precinct, shapeVtdKey: null, shapeGeomHash: null, shapeReason: 'name_mismatch' };
    }
    return {
      ...precinct,
      shapeVtdKey: censusVtd.source_key,
      shapeGeomHash: censusVtd.geom_hash,
      shapeReason: 'agreed',
    };
  });
}

/**
 * Builds schema-valid `BDistrict` rows (and `county_approx` fallbacks where no Census VTD shape
 * agreed) for PA's collapsed precinct inventory. Precincts with an agreed 2020 VTD shape carry
 * `geometry_quality: 'exact'` and that VTD's `geom_hash`; precincts without a verified shape carry
 * `geometry_quality: 'county_approx'` backed by the county's geometry and a fallback row.
 */
export function buildPaPrecinctDistricts(
  matched: readonly PaMatchedPrecinct[],
  countyGeometry: ReadonlyMap<string, Pick<BGeometry, 'geom_hash'>>,
  mapYear: number = 2026,
): {
  readonly districts: readonly BDistrict[];
  readonly fallbacks: readonly BDistrictFallback[];
} {
  const districts: BDistrict[] = [];
  const fallbacks: BDistrictFallback[] = [];
  for (const precinct of matched) {
    const countyKey = `tiger:county:${precinct.countyGeoid}`;
    const exact = precinct.shapeVtdKey !== null && precinct.shapeGeomHash !== null;
    const geomHash = exact ? precinct.shapeGeomHash : countyGeometry.get(countyKey)?.geom_hash;
    if (geomHash === undefined) {
      throw new Error(`Missing county geometry for ${countyKey}`);
    }
    districts.push(
      BDistrictSchema.parse({
        source_key: precinct.districtKey,
        jurisdiction_key: `state:${PA_STATE}`,
        name: precinctMapDistrictName(precinct.name, mapYear),
        level: 'special',
        geometry_quality: exact ? 'exact' : 'county_approx',
        geom_hash: geomHash,
        population: null,
        population_18: null,
        lean: null,
        lean_basis: null,
        field_meta: {},
      }),
    );
    if (!exact) {
      fallbacks.push(
        BDistrictFallbackSchema.parse({
          source_key: `${precinct.districtKey}|${countyKey}`,
          district_key: precinct.districtKey,
          via_district_key: countyKey,
        }),
      );
    }
  }
  return {
    districts: districts.sort((a, b) => byteOrder(a.source_key, b.source_key)),
    fallbacks: fallbacks.sort((a, b) => byteOrder(a.source_key, b.source_key)),
  };
}

/**
 * Continuity guard across two PA precinct snapshots: alarms on empty output, missing counties,
 * any county dropping more than 5% of its precincts, and reports reused precinct codes whose name
 * changed (so downstream loaders never join holders by code alone).
 */
export function checkPaPrecinctContinuity(
  previous: readonly PaPrecinct[],
  current: readonly PaPrecinct[],
  maxCountyDropRatio: number = 0.05,
): PaPrecinctContinuityReport {
  const prevByCounty = new Map<string, { name: string; count: number }>();
  const currByCounty = new Map<string, number>();
  const prevByCode = new Map<string, string>();
  for (const p of previous) {
    const row = prevByCounty.get(p.countyGeoid);
    prevByCounty.set(p.countyGeoid, { name: p.countyName, count: (row?.count ?? 0) + 1 });
    prevByCode.set(`${p.countyGeoid}|${p.precinctCode}`, p.name);
  }
  const renamedCodes: {
    countyGeoid: string;
    precinctCode: string;
    previousName: string;
    currentName: string;
  }[] = [];
  for (const p of current) {
    currByCounty.set(p.countyGeoid, (currByCounty.get(p.countyGeoid) ?? 0) + 1);
    const prevName = prevByCode.get(`${p.countyGeoid}|${p.precinctCode}`);
    if (prevName !== undefined && !namesAgreeForVtd(prevName, p.name)) {
      renamedCodes.push({
        countyGeoid: p.countyGeoid,
        precinctCode: p.precinctCode,
        previousName: prevName,
        currentName: p.name,
      });
    }
  }
  const missingCounties: string[] = [];
  const shrunkCounties: {
    countyGeoid: string;
    countyName: string;
    previous: number;
    current: number;
    dropRatio: number;
  }[] = [];
  for (const [countyGeoid, { name, count: prevCount }] of [...prevByCounty].sort(([a], [b]) =>
    byteOrder(a, b),
  )) {
    const currCount = currByCounty.get(countyGeoid) ?? 0;
    if (currCount === 0) {
      missingCounties.push(countyGeoid);
    }
    const dropRatio = prevCount > 0 ? (prevCount - currCount) / prevCount : 0;
    if (dropRatio > maxCountyDropRatio) {
      shrunkCounties.push({
        countyGeoid,
        countyName: name,
        previous: prevCount,
        current: currCount,
        dropRatio,
      });
    }
  }
  return {
    ok: current.length > 0 && missingCounties.length === 0 && shrunkCounties.length === 0,
    totalPrevious: previous.length,
    totalCurrent: current.length,
    missingCounties,
    shrunkCounties,
    renamedCodes,
  };
}
