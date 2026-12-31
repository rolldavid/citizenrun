// Annual New York Department of Taxation and Finance Special District Tax Base Growth Factor
// (TBGF) table parser and bidirectional collision-safe crosswalk (`CR-64`, Dec 30 Wave 6b).
//
// Reads annual state tax tables (2025, 2026, 2027) by county FIPS, district function, number,
// and effective year:
//   - Retains BOTH `listed factor` rows and `listed check value` / missing numeric factor rows.
//   - Preserves duplicate tax rows and keeps numbers (`No. 1`, `No. 2`) and functional qualifiers
//     (`Fire`, `Water`, `Water Pollution Control`, `Fire and Water`, `Park`, `Library`, `Joint`)
//     distinct so separate legal boards are NEVER merged.
//   - Checks collisions in BOTH directions (forward multiple-candidate / duplicate tax row AND
//     reverse state-code uniqueness across all counties), blocking disputed state-code controls
//     pending confirmation (`109825`, `131504`/`153076`, `131597`, `153002`, `216693`, and
//     shared-commission candidates `Garden City Park` / `Manhasset-Lakeville`).
//   - Treats missing editions as review items ONLY — never dissolution or automatic deletion.
//   - Discovery & routing only: respects the landowner-only electorate hold (`CR-33` / `DN-87`)
//     and never infers board seat counts or creates seats from fiscal rows alone.
import { parse as parseCsv } from 'csv-parse/sync';
import { words } from './state-local-rosters/types.ts';

export const NY_TBGF_URLS: Readonly<Record<2025 | 2026 | 2027, string>> = Object.freeze({
  2025: 'https://www.tax.ny.gov/research/property/2025-special-district-tbgf.htm',
  2026: 'https://www.tax.ny.gov/research/property/2026-special-district-tbgf.htm',
  2027: 'https://www.tax.ny.gov/research/property/2027-special-district-tbgf.htm',
});

/** Canonical NY county FIPS map (preserving `36089` St. Lawrence cleanly). */
export const NY_COUNTY_FIPS: Readonly<Record<string, string>> = Object.freeze({
  albany: '36001',
  allegany: '36003',
  broome: '36007',
  cattaraugus: '36009',
  cayuga: '36011',
  chautauqua: '36013',
  chemung: '36015',
  chenango: '36017',
  clinton: '36019',
  columbia: '36021',
  cortland: '36023',
  delaware: '36025',
  dutchess: '36027',
  erie: '36029',
  essex: '36031',
  franklin: '36033',
  fulton: '36035',
  genesee: '36037',
  greene: '36039',
  hamilton: '36041',
  herkimer: '36043',
  jefferson: '36045',
  lewis: '36049',
  livingston: '36051',
  madison: '36053',
  monroe: '36055',
  montgomery: '36057',
  nassau: '36059',
  niagara: '36063',
  oneida: '36065',
  onondaga: '36067',
  ontario: '36069',
  orange: '36071',
  orleans: '36073',
  oswego: '36075',
  otsego: '36077',
  putnam: '36079',
  rensselaer: '36083',
  rockland: '36087',
  'st lawrence': '36089',
  'saint lawrence': '36089',
  saratoga: '36091',
  schenectady: '36093',
  schoharie: '36095',
  schuyler: '36097',
  seneca: '36099',
  steuben: '36101',
  suffolk: '36103',
  sullivan: '36105',
  tioga: '36107',
  tompkins: '36109',
  ulster: '36111',
  warren: '36113',
  washington: '36115',
  wayne: '36117',
  westchester: '36119',
  wyoming: '36121',
  yates: '36123',
});

export type NyTaxFamilyHint =
  'fire' | 'library' | 'water' | 'pollution' | 'sanitation' | 'park' | 'ferry' | 'other';

export type NyTaxRow = {
  readonly taxYear: number;
  readonly tableRow: number;
  readonly county: string;
  readonly fips: string;
  readonly district: string;
  readonly normalizedKey: string;
  readonly familyHint: NyTaxFamilyHint;
  readonly taxStatus: 'listed factor' | 'listed check value';
  readonly rows2025: string | null;
  readonly rows2026: string | null;
  readonly appCandidates: readonly string[];
  readonly p5Candidates: readonly string[];
  readonly existingReviewFlags: readonly string[];
};

export type NyTaxCrosswalkBlockReason =
  | 'duplicate_tax_row'
  | 'reverse_state_code_collision'
  | 'county_mismatch'
  | 'combined_commission_review'
  | 'state_code_control_hold'
  | 'multi_county_or_namesake'
  | 'absent_in_prior_edition'
  | 'owner_electorate_hold';

export type NyTaxCrosswalkEntry = {
  readonly row: NyTaxRow;
  readonly status: 'clean_direct_candidate' | 'blocked_pending_review' | 'unmatched_discovery';
  readonly candidateKey: string | null;
  readonly blockReasons: readonly NyTaxCrosswalkBlockReason[];
  readonly preservesPriorWatch: string | null;
  /** Tax rows are discovery/routing only and NEVER establish board seat counts. */
  readonly establishesSeatCount: false;
};

export type NyTaxEditionDelta = {
  readonly county: string;
  readonly fips: string;
  readonly district: string;
  readonly priorRow: number | null;
  readonly row2025: number | null;
  readonly status: 'prior_only_missing_current' | 'current_missing_prior';
  /** Missing editions NEVER establish dissolution or trigger automatic deletion. */
  readonly suggestsDissolution: false;
  readonly action: string;
};

export type NyTaxCrosswalkReport = {
  readonly totalRows: number;
  readonly countyCount: number;
  readonly directCandidateCount: number;
  readonly cleanCandidateCount: number;
  readonly blockedCount: number;
  readonly unmatchedCount: number;
  readonly entries: readonly NyTaxCrosswalkEntry[];
  readonly reverseCollisions: readonly {
    readonly stateCode: string;
    readonly tableRows: readonly number[];
    readonly districts: readonly string[];
  }[];
  readonly duplicateTaxKeys: readonly {
    readonly normalizedKey: string;
    readonly tableRows: readonly number[];
  }[];
};

/**
 * Known disputed state-code / combined-commission control keys from CR-64 & CR-59 that MUST be
 * blocked pending primary confirmation before any write or state-code assignment.
 */
export const NY_BLOCKED_STATE_CODE_CONTROLS: Readonly<Record<string, string>> = Object.freeze({
  'census:109825': 'Hoosick Fire District vs Hoosick Joint Fire District state-code collision.',
  'census:131504':
    'Erie Lake View Fire District vs Nassau Lakeview tentative P5 join (review Nassau census:153076).',
  'census:131597':
    'Niskayuna Fire District No. 1 vs No. 2 numbering guard; verify exact district number before assignment.',
  'census:153002':
    'Waverly-Barton listed in Tioga while fixture assigns census:153002 to Franklin.',
  'census:216693':
    'South Dayton duplicate Chautauqua tax rows vs Cattaraugus census:216693 county footprint conflict.',
  'census:131547':
    'Manhasset-Lakeville Fire District shared-commission test against Water District census:249545.',
  'census:249545':
    'Manhasset-Lakeville Water District shared-commission test against Fire District census:131547.',
});

/** Confirmed tax listing watches that explicitly preserve prior watches (e.g. Hyde Park FD019). */
export const NY_CONFIRMED_TAX_WATCHES: Readonly<Record<string, string>> = Object.freeze({
  'census:152975': 'FD019',
});

/** Resolves a NY county name (including `St. Lawrence` / `St Lawrence`) to its 5-digit FIPS. */
export function resolveNyCountyFips(county: string): string {
  const norm = words(county)
    .toLowerCase()
    .replace(/\./gu, '')
    .replace(/\s+county$/u, '')
    .trim();
  return NY_COUNTY_FIPS[norm] ?? '';
}

/** Classifies a NY special district label into its functional family without collapsing distinct roles. */
export function classifyNyTaxFamily(district: string): NyTaxFamilyHint {
  const lower = words(district).toLowerCase();
  if (/\bferry\b/u.test(lower)) return 'ferry';
  if (/\bwater\s+pollution\s+control\b|\bsewer\b|\bsewage\b/u.test(lower)) return 'pollution';
  if (/\bsanitation\b|\bgarbage\b|\brefuse\b|\bwaste\s+management\b/u.test(lower)) {
    return 'sanitation';
  }
  if (/\blibrary\b/u.test(lower)) return 'library';
  if (/\bpark\b/u.test(lower)) return 'park';
  if (/\bfire\b/u.test(lower)) return 'fire';
  if (/\bwater\b/u.test(lower)) return 'water';
  return 'other';
}

/**
 * Normalizes a NY special district label inside its county FIPS:
 * - Normalizes punctuation, ampersands (`&` -> `and`), whitespace, and `No.`/`#` numbering tokens.
 * - STRICTLY PRESERVES district numbers (`1`, `2`, `5`), `joint`, and functional qualifiers
 *   (`fire`, `water`, `pollution control`, `park`, `library`, `waste management`) so distinct
 *   boards in the same county (like Niskayuna No. 1 vs No. 2, or Port Washington Water vs Water
 *   Pollution Control) NEVER collapse to the same key.
 */
export function normalizeNyTaxDistrictKey(fips: string, district: string): string {
  const cleanFips = fips.trim();
  const normLabel = words(district)
    .toLowerCase()
    .replace(/&/gu, ' and ')
    .replace(/\bno\.?\s*#?\s*(\d+)/gu, ' no $1 ')
    .replace(/#\s*(\d+)/gu, ' no $1 ')
    .replace(/[^a-z0-9\s]+/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
  return `${cleanFips}|${normLabel}`;
}

/** Extracts community stem (stripping fire/water/park/district suffix) for combined-commission checks. */
function communityStem(district: string): string {
  return words(district)
    .toLowerCase()
    .replace(/\b(?:fire|water|pollution|control|park|district|joint|no\.?\s*\d+)\b/gu, ' ')
    .replace(/[^a-z0-9\s]+/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
}

function splitCandidateList(raw: string | undefined): readonly string[] {
  if (raw === undefined) return [];
  return raw
    .split(/[|;,]+/u)
    .map((s) => words(s))
    .filter((s) => s !== '');
}

/**
 * Parses an annual NY special-district tax index CSV (matching the 1,626-row 2027 TBGF index
 * format) while retaining both `listed factor` and `listed check value` rows and preserving
 * duplicate rows for collision analysis.
 */
export function parseNySpecialDistrictTaxCsv(csvText: string): readonly NyTaxRow[] {
  const text = csvText.replace(/^\uFEFF/u, '').trim();
  if (text === '') return [];
  const records = parseCsv<Record<string, string>>(text, {
    columns: true,
    skip_empty_lines: true,
    trim: true,
    relax_column_count: true,
  });

  const rows: NyTaxRow[] = [];
  for (const rec of records) {
    const county = words(rec['county'] ?? '');
    const district = words(rec['district'] ?? '');
    if (county === '' || district === '') continue;

    const fips = words(rec['fips'] ?? '') || resolveNyCountyFips(county);
    const taxYear = Number(rec['tax_year'] ?? 2027) || 2027;
    const tableRow = Number(rec['table_row'] ?? rows.length + 1) || rows.length + 1;
    const rawFamily = words(rec['family_hint'] ?? '').toLowerCase();
    const familyHint: NyTaxFamilyHint =
      rawFamily === 'fire' ||
      rawFamily === 'library' ||
      rawFamily === 'water' ||
      rawFamily === 'pollution' ||
      rawFamily === 'sanitation' ||
      rawFamily === 'park' ||
      rawFamily === 'ferry' ||
      rawFamily === 'other'
        ? rawFamily
        : classifyNyTaxFamily(district);

    const rawStatus = words(rec['tax_status'] ?? '').toLowerCase();
    const taxStatus: 'listed factor' | 'listed check value' =
      rawStatus === 'listed check value' || rawStatus === '' || rawStatus === 'n/a'
        ? 'listed check value'
        : 'listed factor';

    const rows2025 = words(rec['rows_2025'] ?? '') || null;
    const rows2026 = words(rec['rows_2026'] ?? '') || null;
    const appCandidates = splitCandidateList(rec['app_candidates']);
    const p5Candidates = splitCandidateList(rec['p5_candidates']);
    const existingReviewFlags = splitCandidateList(rec['review']);

    rows.push({
      taxYear,
      tableRow,
      county,
      fips,
      district,
      normalizedKey: normalizeNyTaxDistrictKey(fips, district),
      familyHint,
      taxStatus,
      rows2025,
      rows2026,
      appCandidates,
      p5Candidates,
      existingReviewFlags,
    });
  }

  return rows;
}

/**
 * Computes non-destructive edition diffs between current and prior annual NY tax tables.
 * Missing rows in 2027 or 2026 NEVER imply dissolution or automatic board deletion.
 */
export function diffNyTaxTableEditions(
  currentRows: readonly NyTaxRow[],
  priorRows: readonly {
    readonly county: string;
    readonly district: string;
    readonly priorRow: number | null;
    readonly row2025: number | null;
  }[],
): readonly NyTaxEditionDelta[] {
  const currentKeys = new Set(currentRows.map((r) => r.normalizedKey));
  const deltas: NyTaxEditionDelta[] = [];

  for (const row of currentRows) {
    if (row.rows2026 === null) {
      deltas.push({
        county: row.county,
        fips: row.fips,
        district: row.district,
        priorRow: null,
        row2025: row.rows2025 !== null ? Number(row.rows2025) || null : null,
        status: 'current_missing_prior',
        suggestsDissolution: false,
        action: 'verify label, consolidation, or filing change; never delete automatically',
      });
    }
  }

  for (const prior of priorRows) {
    const fips = resolveNyCountyFips(prior.county);
    const key = normalizeNyTaxDistrictKey(fips, prior.district);
    if (!currentKeys.has(key)) {
      deltas.push({
        county: prior.county,
        fips,
        district: prior.district,
        priorRow: prior.priorRow,
        row2025: prior.row2025,
        status: 'prior_only_missing_current',
        suggestsDissolution: false,
        action: 'review rename, cross-county or omission; no deletion',
      });
    }
  }

  return deltas;
}

export type NyTaxCrosswalkOptions = {
  /** Optional map of `censusKey -> expected 5-digit NY county FIPS` for county-mismatch detection. */
  readonly unitCountyFips?: Readonly<Record<string, string>>;
  /** Optional additional state-code keys to block pending confirmation. */
  readonly blockedStateCodes?: ReadonlySet<string>;
};

/**
 * Runs bidirectional collision checks and state-code guards over annual NY special district tax
 * rows without ever merging distinct boards or inferring seat counts from tax rows.
 */
export function crosswalkNyTaxTable(
  rows: readonly NyTaxRow[],
  opts: NyTaxCrosswalkOptions = {},
): NyTaxCrosswalkReport {
  // 1. Forward duplicate tax-row check inside county FIPS.
  const rowsByNormKey = new Map<string, NyTaxRow[]>();
  for (const row of rows) {
    const list = rowsByNormKey.get(row.normalizedKey) ?? [];
    list.push(row);
    rowsByNormKey.set(row.normalizedKey, list);
  }

  // 2. Reverse uniqueness check: every state/Census key referenced by app OR P5 across all rows.
  const rowsByStateCode = new Map<string, NyTaxRow[]>();
  for (const row of rows) {
    const keys = new Set([...row.appCandidates, ...row.p5Candidates]);
    for (const key of keys) {
      const list = rowsByStateCode.get(key) ?? [];
      list.push(row);
      rowsByStateCode.set(key, list);
    }
  }

  // 3. Combined fire + water commission detector in the same county & community stem.
  const familiesByStem = new Map<string, Set<NyTaxFamilyHint>>();
  for (const row of rows) {
    if (row.familyHint !== 'fire' && row.familyHint !== 'water') continue;
    const stemKey = `${row.fips}|${communityStem(row.district)}`;
    const set = familiesByStem.get(stemKey) ?? new Set<NyTaxFamilyHint>();
    set.add(row.familyHint);
    familiesByStem.set(stemKey, set);
  }

  const reverseCollisions = [...rowsByStateCode.entries()]
    .filter(([, matched]) => matched.length > 1)
    .map(([stateCode, matched]) => ({
      stateCode,
      tableRows: matched.map((m) => m.tableRow),
      districts: matched.map((m) => `${m.county}: ${m.district}`),
    }));

  const duplicateTaxKeys = [...rowsByNormKey.entries()]
    .filter(([, matched]) => matched.length > 1)
    .map(([normalizedKey, matched]) => ({
      normalizedKey,
      tableRows: matched.map((m) => m.tableRow),
    }));

  const entries: NyTaxCrosswalkEntry[] = [];
  let directCandidateCount = 0;
  let cleanCandidateCount = 0;
  let blockedCount = 0;
  let unmatchedCount = 0;

  for (const row of rows) {
    const reasons = new Set<NyTaxCrosswalkBlockReason>();
    const hasAppCandidate = row.appCandidates.length > 0;
    const primaryAppKey = row.appCandidates.length === 1 ? (row.appCandidates[0] ?? null) : null;
    const allReferencedKeys = new Set([...row.appCandidates, ...row.p5Candidates]);

    if (hasAppCandidate) {
      directCandidateCount += 1;
    }

    // Duplicate tax rows in same county
    if ((rowsByNormKey.get(row.normalizedKey)?.length ?? 0) > 1) {
      reasons.add('duplicate_tax_row');
    }

    // Reverse state-code uniqueness collision
    for (const key of allReferencedKeys) {
      if ((rowsByStateCode.get(key)?.length ?? 0) > 1) {
        reasons.add('reverse_state_code_collision');
      }
      if (key in NY_BLOCKED_STATE_CODE_CONTROLS || opts.blockedStateCodes?.has(key) === true) {
        reasons.add('state_code_control_hold');
      }
      const expectedFips = opts.unitCountyFips?.[key];
      if (expectedFips !== undefined && row.fips !== '' && expectedFips !== row.fips) {
        reasons.add('county_mismatch');
      }
    }

    // Existing review annotations from annual index
    for (const flag of row.existingReviewFlags) {
      const lower = flag.toLowerCase();
      if (lower.includes('duplicate tax row')) reasons.add('duplicate_tax_row');
      if (lower.includes('county mismatch')) reasons.add('county_mismatch');
      if (lower.includes('combined commission')) reasons.add('combined_commission_review');
      if (lower.includes('multi-county') || lower.includes('namesake')) {
        reasons.add('multi_county_or_namesake');
      }
      if (lower.includes('absent in 2026')) reasons.add('absent_in_prior_edition');
      if (lower.includes('p5 review')) reasons.add('state_code_control_hold');
    }

    // Combined fire + water commission review in Nassau (e.g. Garden City Park, Manhasset-Lakeville)
    if (row.fips === '36059' && (row.familyHint === 'fire' || row.familyHint === 'water')) {
      const stemKey = `${row.fips}|${communityStem(row.district)}`;
      const fams = familiesByStem.get(stemKey);
      if (fams !== undefined && fams.has('fire') && fams.has('water')) {
        const stem = communityStem(row.district);
        if (stem === 'garden city park' || stem === 'manhasset lakeville') {
          reasons.add('combined_commission_review');
        }
      }
    }

    // Ferry district owner/electorate hold (Fishers Island Ferry District)
    if (row.familyHint === 'ferry') {
      reasons.add('owner_electorate_hold');
    }

    const blockReasons = [...reasons];
    const preservesPriorWatch =
      primaryAppKey !== null ? (NY_CONFIRMED_TAX_WATCHES[primaryAppKey] ?? null) : null;

    if (hasAppCandidate && blockReasons.length === 0) {
      cleanCandidateCount += 1;
      entries.push({
        row,
        status: 'clean_direct_candidate',
        candidateKey: primaryAppKey,
        blockReasons: [],
        preservesPriorWatch,
        establishesSeatCount: false,
      });
    } else if (blockReasons.length > 0) {
      blockedCount += 1;
      entries.push({
        row,
        status: 'blocked_pending_review',
        candidateKey: null,
        blockReasons,
        preservesPriorWatch,
        establishesSeatCount: false,
      });
    } else {
      unmatchedCount += 1;
      entries.push({
        row,
        status: 'unmatched_discovery',
        candidateKey: null,
        blockReasons: [],
        preservesPriorWatch,
        establishesSeatCount: false,
      });
    }
  }

  return {
    totalRows: rows.length,
    countyCount: new Set(rows.map((r) => r.fips || r.county)).size,
    directCandidateCount,
    cleanCandidateCount,
    blockedCount,
    unmatchedCount,
    entries,
    reverseCollisions,
    duplicateTaxKeys,
  };
}
