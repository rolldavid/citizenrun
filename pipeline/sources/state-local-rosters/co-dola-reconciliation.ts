// Colorado DOLA local-government registration reconciliation (`lginfo.csv` + `lg2cnty.csv`),
// cross-county disambiguation, documented rename/merger lineage guards, inactive-unit
// verification, and school-board roster conflict guards.
//
// Critical safeguards:
// - Reads `lginfo.csv` and `lg2cnty.csv` together, preserving zero-padded 5-digit `LG_ID`s
//   and complete multi-county FIPS sets.
// - County-scoped disambiguation: Four Mile FPD in Boulder County (LG 07011 -> census:143522)
//   never collides with Four Mile FPD in Teller County (LG 60018 -> census:144049).
// - Documented renames and TIGER crosswalks:
//   - Kings Point Nos. 1–3 (LG 65018, 65019, 65525) -> Prairie Point Nos. 1–3 (effective 2022-06-06).
//   - Centennial Water & Sanitation -> Highlands Ranch Water (census:143637).
//   - Platte Valley RE-3 / Revere school district (TIGER GEOID 0806000).
// - Documented mergers/consolidations:
//   - Wescott FPD -> Monument FPD (2025 inclusion).
//   - Fairmount FPD -> Arvada FPD (2025-01-01 merger).
//   - Wildwing MDs 1–5 (LG 65959, 65960, 66652, 66653, 66654) -> Wildwing MD (LG 68165, census:223440).
// - Negative / hold guards:
//   - Flat Rock MDs 5–7 are NOT Foundry MDs 5–7 (prior names Parklands Village 2 Nos. 1–3).
//   - Issuer-declared inactivity (e.g. SW Prospect Nos. 1–6) is preserved separately from DOLA
//     Active status; Twin Mesa (LG 68053) Pending Formation holds activation.
//   - Election cancellation notices without an explicit declaration of elected winners (e.g.
//     De Beque 2025 cancellation vs 2023 Res 2023-08) never promote listed candidates as elected.
//   - School-board roster guard separates appointed vs elected members (e.g. Sargent) and holds
//     cards with conflicting district/officer metadata (e.g. Weld RE-3J).
import { parse } from 'csv-parse/sync';
import { looksPersonal } from '@citizenrun/shared';
import { classifyCoSpecialDistrictFranchise } from './co-conservation-irrigation-rosters.ts';
import { cleanRows, directoryRow, holderName, isTermEndBeyondReaderFloor, words } from './types.ts';
import type { DirectoryRow } from './types.ts';

export const CO_DOLA_LGINFO_URL = 'https://storage.googleapis.com/co-publicdata/lginfo.csv';
export const CO_DOLA_LG2CNTY_URL = 'https://storage.googleapis.com/co-publicdata/lg2cnty.csv';

const LG_ID_RE = /^\d{5}$/u;

export type CoDolaRegistration = {
  readonly lgId: string;
  readonly name: string;
  readonly priorName: string | null;
  readonly typeName: string;
  readonly typeCategory: string;
  readonly status: string;
  readonly url: string | null;
  readonly counties: readonly string[];
};

/**
 * Joins Colorado DOLA `lginfo.csv` and `lg2cnty.csv` by zero-padded 5-digit `LG_ID`, preserving
 * prior names, registration status (`Active`, `Pending Formation`, `Inactive`), and full multi-county sets.
 */
export function parseCoDolaRegistryWithCounties(
  lginfoCsv: string,
  lg2cntyCsv: string,
): readonly CoDolaRegistration[] | null {
  let infoRows: Record<string, string>[];
  let cntyRows: Record<string, string>[];
  try {
    infoRows = parse(lginfoCsv, { bom: true, columns: true, skip_empty_lines: true });
    cntyRows = parse(lg2cntyCsv, { bom: true, columns: true, skip_empty_lines: true });
  } catch {
    return null;
  }

  const countiesByLg = new Map<string, Set<string>>();
  for (const row of cntyRows) {
    const rawId = words(row['LG_ID'] ?? '').padStart(5, '0');
    const county = words(row['COUNTY'] ?? row['COUNTY_NAME'] ?? row['CNTY_NAME'] ?? '');
    if (!LG_ID_RE.test(rawId) || county === '') continue;
    const set = countiesByLg.get(rawId) ?? new Set<string>();
    set.add(county);
    countiesByLg.set(rawId, set);
  }

  const out: CoDolaRegistration[] = [];
  for (const row of infoRows) {
    const rawId = words(row['LG_ID'] ?? '').padStart(5, '0');
    if (!LG_ID_RE.test(rawId)) continue;
    const name = words(row['DLGNAME'] ?? '');
    if (name === '') continue;
    const priorRaw = words(row['PREV_NAME'] ?? row['PRIOR_NAME'] ?? '');
    const urlRaw = words(row['URL'] ?? '');
    const counties = [...(countiesByLg.get(rawId) ?? [])].sort();
    out.push({
      lgId: rawId,
      name,
      priorName: priorRaw !== '' && priorRaw.toUpperCase() !== 'NA' ? priorRaw : null,
      typeName: words(row['TYPENAME'] ?? ''),
      typeCategory: words(row['TYPE_CATEGORY'] ?? ''),
      status: words(row['DESCRIPTION'] ?? ''),
      url: urlRaw !== '' && urlRaw.toUpperCase() !== 'NA' ? urlRaw : null,
      counties,
    });
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Documented Colorado lineage, disambiguation, merger, and hold tables

export type CoDistrictLineageRule = {
  readonly kind:
    'rename' | 'merger' | 'county_disambiguation' | 'blocked_false_match' | 'pending_hold';
  readonly sourceLgIds: readonly string[];
  readonly targetCensusKey: string | null;
  readonly county: string | null;
  readonly effectiveDate: string | null;
  readonly note: string;
};

export const CO_DOCUMENTED_LINEAGE_RULES: readonly CoDistrictLineageRule[] = Object.freeze([
  {
    kind: 'county_disambiguation',
    sourceLgIds: ['07011'],
    targetCensusKey: 'census:143522',
    county: 'Boulder',
    effectiveDate: null,
    note: 'Four Mile Fire Protection District (Boulder County) maps strictly to census:143522.',
  },
  {
    kind: 'county_disambiguation',
    sourceLgIds: ['60018'],
    targetCensusKey: 'census:144049',
    county: 'Teller',
    effectiveDate: null,
    note: 'Four Mile Fire Protection District (Teller County) remains bound to census:144049.',
  },
  {
    kind: 'rename',
    sourceLgIds: ['65018', '65019', '65525'],
    targetCensusKey: null,
    county: 'Arapahoe',
    effectiveDate: '2022-06-06',
    note: 'Prairie Point Metropolitan Districts Nos. 1-3 preserve prior names Kings Point Nos. 1-3.',
  },
  {
    kind: 'rename',
    sourceLgIds: ['18007'],
    targetCensusKey: 'census:143637',
    county: 'Douglas',
    effectiveDate: null,
    note: 'Highlands Ranch Water (formerly Centennial Water & Sanitation District) matches census:143637.',
  },
  {
    kind: 'rename',
    sourceLgIds: ['58004'],
    targetCensusKey: 'tiger:sduni:0806000',
    county: 'Sedgwick',
    effectiveDate: null,
    note: 'Platte Valley RE-3 / Revere school district shares TIGER unified school district GEOID 0806000.',
  },
  {
    kind: 'merger',
    sourceLgIds: ['21045'],
    targetCensusKey: 'census:236598',
    county: 'El Paso',
    effectiveDate: '2025-01-01',
    note: 'Donald Wescott Fire Protection District merged by inclusion into Monument Fire Protection District in 2025.',
  },
  {
    kind: 'merger',
    sourceLgIds: ['30025'],
    targetCensusKey: 'census:143506',
    county: 'Jefferson',
    effectiveDate: '2025-01-01',
    note: 'Fairmount Fire Protection District merged into Arvada Fire Protection District effective 2025-01-01.',
  },
  {
    kind: 'merger',
    sourceLgIds: ['65959', '65960', '66652', '66653', '66654'],
    targetCensusKey: 'census:223440',
    county: 'Larimer',
    effectiveDate: '2025-06-01',
    note: 'Wildwing Metropolitan Districts Nos. 1-5 consolidated into single Wildwing Metropolitan District (LG 68165, census:223440).',
  },
  {
    kind: 'blocked_false_match',
    sourceLgIds: [],
    targetCensusKey: null,
    county: null,
    effectiveDate: null,
    note: 'Flat Rock Metropolitan Districts Nos. 5-7 (prior names Parklands Village 2 Nos. 1-3) must never be linked to Foundry Nos. 5-7 by number.',
  },
  {
    kind: 'pending_hold',
    sourceLgIds: ['68053'],
    targetCensusKey: null,
    county: null,
    effectiveDate: null,
    note: 'Twin Mesa (LG 68053) is marked Pending Formation in DOLA and remains held until activation is confirmed.',
  },
]);

/**
 * Evaluates whether a DOLA registration may be reactivated or matched to an active general
 * resident-elected office, separating DOLA registration status, issuer operational inactivity,
 * pending formation, appointed statutory exclusions, and restricted-electorate (landowner /
 * taxpaying-elector) owner holds.
 */
export function evaluateCoDolaActivation(params: {
  readonly registration: CoDolaRegistration;
  readonly issuerDeclaresInactive: boolean;
  readonly unitKey?: string | null;
}): {
  readonly allowActiveOffice: boolean;
  readonly status:
    | 'active'
    | 'hold_pending_formation'
    | 'hold_issuer_inactive'
    | 'hold_restricted_electorate'
    | 'hold_appointed_excluded'
    | 'inactive_in_dola';
} {
  const franchiseRule = classifyCoSpecialDistrictFranchise(
    params.registration.typeName,
    params.unitKey ?? null,
  );
  if (franchiseRule !== null && !franchiseRule.includeInGeneralResidentInventory) {
    return {
      allowActiveOffice: false,
      status: franchiseRule.elected ? 'hold_restricted_electorate' : 'hold_appointed_excluded',
    };
  }
  const dolaStatus = params.registration.status.toLowerCase();
  if (dolaStatus.includes('pending')) {
    return { allowActiveOffice: false, status: 'hold_pending_formation' };
  }
  if (dolaStatus !== 'active') {
    return { allowActiveOffice: false, status: 'inactive_in_dola' };
  }
  if (params.issuerDeclaresInactive) {
    return { allowActiveOffice: false, status: 'hold_issuer_inactive' };
  }
  return { allowActiveOffice: true, status: 'active' };
}

/**
 * Prevents linking two Colorado districts by shared trailing number when their registered prior
 * names conflict (e.g. Flat Rock 5-7 whose prior names are Parklands Village 2 Nos. 1-3 must
 * never be equated with Foundry 5-7).
 */
export function canLinkByPriorName(
  candidateName: string,
  registration: CoDolaRegistration,
): boolean {
  const norm = (s: string): string =>
    words(s)
      .toLowerCase()
      .replace(/\b(?:metropolitan|metro|district|dist|no\.?|nos\.?|number)\b/gu, '')
      .replace(/[^a-z0-9]+/gu, ' ')
      .trim();
  const target = norm(candidateName);
  if (target === '') return false;
  if (norm(registration.name) === target) return true;
  if (registration.priorName !== null && norm(registration.priorName) === target) return true;
  return false;
}

/**
 * Evaluates a Colorado special-district election cancellation notice: only notices carrying an
 * explicit statutory declaration that named candidates are declared elected (C.R.S. § 1-13.5-513,
 * e.g. De Beque Res 2023-08) authorize promoting unopposed winners. A cancellation listing names
 * without a declaration of election is held for review.
 */
export function hasExplicitCoCancellationElectionDeclaration(text: string): boolean {
  const clean = words(text).toLowerCase();
  const hasCancellation = /\bcancel(?:ed|led|lation)\b/u.test(clean);
  const hasDeclaration =
    /\b(?:hereby\s+declared\s+elected|are\s+declared\s+elected|declared\s+elected\s+by\s+acclamation|declared\s+duly\s+elected|deemed\s+elected)\b/u.test(
      clean,
    );
  return hasCancellation && hasDeclaration;
}

// ---------------------------------------------------------------------------------------------
// Colorado school board roster guard (appointed-vs-elected split & card-conflict hold)

export type CoSchoolBoardCardInput = {
  readonly rawName: string;
  readonly rawRole?: string | null;
  readonly districtLabel?: string | null;
  readonly conflictingDistrictLabel?: string | null;
  readonly selectionMethod?: 'elected' | 'appointed' | 'unknown';
  readonly termEnd?: string | null;
};

export type CoSchoolBoardRosterResult = {
  readonly rows: readonly DirectoryRow[];
  readonly heldConflicts: readonly { readonly seatLabel: string | null; readonly reason: string }[];
  readonly appointedCount: number;
};

/**
 * Parses Colorado school board cards (such as the 18 previously unsized Colorado school boards),
 * preserving appointed-vs-elected entry methods (e.g. Sargent) and quarantining cards with
 * conflicting district/officer metadata (e.g. Weld RE-3J) while enforcing `isTermEndBeyondReaderFloor`.
 */
export function parseCoSchoolBoardCards(
  cards: readonly CoSchoolBoardCardInput[],
  meta: {
    readonly districtName: string;
    readonly county: string | null;
    readonly sourceUrl: string;
    readonly readOn: string;
  },
): CoSchoolBoardRosterResult {
  const rawRows: DirectoryRow[] = [];
  const heldConflicts: { readonly seatLabel: string | null; readonly reason: string }[] = [];
  let appointedCount = 0;

  for (const card of cards) {
    const rawName = words(card.rawName);
    const seatLabel = card.districtLabel ? words(card.districtLabel) : null;
    if (
      card.conflictingDistrictLabel !== undefined &&
      card.conflictingDistrictLabel !== null &&
      words(card.conflictingDistrictLabel) !== '' &&
      words(card.conflictingDistrictLabel).toLowerCase() !== (seatLabel ?? '').toLowerCase()
    ) {
      heldConflicts.push({
        seatLabel,
        reason: `conflicting district labels (${seatLabel ?? 'none'} vs ${words(card.conflictingDistrictLabel)})`,
      });
      continue;
    }

    if (looksPersonal(rawName) || /[@\d]|https?:/iu.test(rawName)) continue;
    const parsed = holderName(rawName);
    if (parsed === null) continue;

    if (card.selectionMethod === 'appointed') appointedCount++;

    const termEnd = card.termEnd ? words(card.termEnd) : null;
    if (isTermEndBeyondReaderFloor(termEnd, meta.readOn)) continue;

    const methodTag =
      card.selectionMethod === 'appointed'
        ? ' [appointed]'
        : card.selectionMethod === 'elected'
          ? ' [elected]'
          : '';
    rawRows.push(
      directoryRow({
        directory: 'co-school-board-rosters',
        unit: {
          state: 'CO',
          name: meta.districtName,
          kind: 'school_district',
          county: meta.county,
        },
        officeTitle: 'Board Member',
        bodyName: 'Board of Education',
        role: card.rawRole ? words(card.rawRole) : 'Board Member',
        holder: parsed,
        seat: seatLabel,
        selection:
          card.selectionMethod === 'elected' || card.selectionMethod === 'appointed'
            ? card.selectionMethod
            : null,
        termEnd,
        sourceUrl: meta.sourceUrl,
        quote: `${meta.districtName}${seatLabel ? ` (${seatLabel})` : ''}${methodTag}: ${parsed.full}`,
        readOn: meta.readOn,
      }),
    );
  }

  return {
    rows: cleanRows(rawRows).rows,
    heldConflicts,
    appointedCount,
  };
}
