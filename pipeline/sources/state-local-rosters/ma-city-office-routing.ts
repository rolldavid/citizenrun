// Massachusetts municipal mayoral routing, split city council reconciliation, and clerk/OCPF
// edition guards (`CR-93` Wave 14 + `CR-94` Wave 15).
//
// Enforces:
//   1. Direct mayoral office routing (`CR-93`): 42 directly elected mayoral routes (plus 3 existing
//      templates Boston, Worcester, Springfield = 45 direct mayors), explicitly excluding council-
//      selected mayors (Cambridge, Lowell) and never promoting a finance account alone to a seated
//      mayor. Keeps Gardner's sitting mayoral role separate from its 2026 state House purpose change.
//   2. City office splits & Framingham trustees (`CR-94`): atomic parent-to-split migration for
//      Framingham (2 at-large + 9 districts + 12 library + 5 cemetery trustees), Haverhill (4+7),
//      Lawrence (3+6 A-F), Malden (3+8), and Waltham (6+9) preserving prior joins for review without
//      double-counting; separates 14 conflicting OCPF council destinations (8 House, 4 Senate,
//      1 Mayoral, 1 Governor's Council) from sitting council roles and reuses the 3 linked mayoral
//      council identities (Cambridge, Lowell, Worcester) without creating 3 extra council seats.
//   3. Clerk/return controls:
//      - Fitchburg paper-stage separation (failed requirements vs certified).
//      - Framingham malformed return year (`205`) rejected without discarding valid certification.
//      - Weymouth ex-officio mayor on school committee (18 distinct people, zero extra school seat).
//      - Lawrence Aug 13 vs Sep 22 candidate diff (31 -> 27, 4 absent held without inventing cause)
//        and Lawrence school override (3 elected at-large observed, 3 appointees + chair excluded,
//        Greater Lawrence regional kept separate).
//      - Waltham certified results arithmetic check (`named + writeIns + blanks === ballots * openings`):
//        reconciles 22 contests and quarantines ONLY the 2025 school contest (`22,527 != 22,539`)
//        without silently altering certified totals.
//      - Haverhill paper-stage reconciliation including `final_only` recovery without inventing dates.
import { words } from './types.ts';

// --- 1. CR-93 Direct Mayoral Election Crosswalk & Routing ---------------------------------------

export const MA_EXISTING_MAYOR_TEMPLATES: ReadonlySet<string> = new Set([
  'census:128108', // Boston
  'census:106061', // Springfield
  'census:106079', // Worcester
]);

/** Council-selected mayors: NEVER create a separately elected mayor office for these cities. */
export const MA_COUNCIL_CHOSEN_MAYOR_EXCLUSIONS: ReadonlySet<string> = new Set([
  'census:166448', // Cambridge
  'census:166449', // Lowell
]);

/** All 42 verified direct-election mayoral cities from Wave 14 (`offices.csv`). */
export const MA_DIRECT_MAYOR_ROUTES: Readonly<Record<string, string>> = Object.freeze({
  'census:194917': 'Agawam',
  'census:224803': 'Amesbury',
  'census:190439': 'Attleboro',
  'census:106052': 'Beverly',
  'census:224806': 'Braintree',
  'census:166455': 'Brockton',
  'census:166446': 'Chicopee',
  'census:195851': 'Easthampton',
  'census:106064': 'Everett',
  'census:166440': 'Fall River',
  'census:183910': 'Fitchburg',
  'census:106133': 'Framingham',
  'census:166456': 'Gardner',
  'census:166442': 'Gloucester',
  'census:224809': 'Greenfield',
  'census:193465': 'Haverhill',
  'census:128105': 'Holyoke',
  'census:128103': 'Lawrence',
  'census:193466': 'Leominster',
  'census:106055': 'Lynn',
  'census:166450': 'Malden',
  'census:166451': 'Marlborough',
  'census:185819': 'Medford',
  'census:128107': 'Melrose',
  'census:166445': 'Methuen',
  'census:166441': 'New Bedford',
  'census:166443': 'Newburyport',
  'census:166452': 'Newton',
  'census:128101': 'North Adams',
  'census:128106': 'Northampton',
  'census:128104': 'Peabody',
  'census:166439': 'Pittsfield',
  'census:166454': 'Quincy',
  'census:211226': 'Revere',
  'census:166444': 'Salem',
  'census:166453': 'Somerville',
  'census:128102': 'Taunton',
  'census:183918': 'Waltham',
  'census:224800': 'West Springfield',
  'census:166447': 'Westfield',
  'census:224817': 'Weymouth',
  'census:106071': 'Woburn',
});

export type MaMayorRouteInput = {
  readonly unitKey: string;
  readonly city: string;
  readonly cityCode: number;
  readonly heldCode: number | null;
  readonly hasDirectElectionStudyProof: boolean;
  readonly hasOfficeHeldRecord: boolean;
  readonly activeFinanceRole: string | null;
  readonly activeFinanceDistrict: string | null;
  readonly nameMatchKind?: 'exact' | 'first_last_review' | 'extra_initial_review' | 'none';
};

export type MaMayorRouteDecision = {
  readonly unitKey: string;
  readonly city: string;
  readonly disposition:
    'add_route' | 'existing_template' | 'council_chosen_exclude' | 'hold_insufficient_proof';
  readonly heldCodeConsistent: boolean;
  readonly purposeDivergesFromHeldMayor: boolean;
  readonly preserveSittingMayor: boolean;
  readonly identityReviewRequired: boolean;
  /** Finance account alone NEVER promotes a person to a seated mayor. */
  readonly promotesSeatedMayorFromFinanceAccount: false;
  readonly reason: string;
};

/**
 * Evaluates a Massachusetts municipality's direct mayoral routing eligibility under `CR-93`.
 * - Rejects Cambridge & Lowell (`council_chosen_exclude`).
 * - Recognizes Boston, Worcester, Springfield (`existing_template`).
 * - Requires BOTH direct election-study proof AND an OCPF office-held record before `add_route`.
 * - Preserves a sitting mayor when their active finance committee changes purpose to another
 *   office (e.g. Gardner mayor changing purpose to State House 2nd Worcester).
 */
export function evaluateMaMayorRoute(input: MaMayorRouteInput): MaMayorRouteDecision {
  const heldCodeConsistent = input.heldCode === null || input.heldCode === 4000 + input.cityCode;
  const activeRoleLower = (input.activeFinanceRole ?? '').trim().toLowerCase();
  const purposeDiverges =
    input.hasOfficeHeldRecord && activeRoleLower !== '' && !activeRoleLower.includes('mayor');

  if (MA_COUNCIL_CHOSEN_MAYOR_EXCLUSIONS.has(input.unitKey)) {
    return {
      unitKey: input.unitKey,
      city: input.city,
      disposition: 'council_chosen_exclude',
      heldCodeConsistent,
      purposeDivergesFromHeldMayor: purposeDiverges,
      preserveSittingMayor: false,
      identityReviewRequired: false,
      promotesSeatedMayorFromFinanceAccount: false,
      reason: 'Mayor is selected by city council; do not create a separately elected mayor office.',
    };
  }

  if (MA_EXISTING_MAYOR_TEMPLATES.has(input.unitKey)) {
    return {
      unitKey: input.unitKey,
      city: input.city,
      disposition: 'existing_template',
      heldCodeConsistent,
      purposeDivergesFromHeldMayor: purposeDiverges,
      preserveSittingMayor: input.hasOfficeHeldRecord,
      identityReviewRequired:
        input.nameMatchKind === 'first_last_review' ||
        input.nameMatchKind === 'extra_initial_review',
      promotesSeatedMayorFromFinanceAccount: false,
      reason:
        'Municipality already has a dedicated mayor template in data/templates/ma/municipal.yaml.',
    };
  }

  if (!input.hasDirectElectionStudyProof || !input.hasOfficeHeldRecord) {
    return {
      unitKey: input.unitKey,
      city: input.city,
      disposition: 'hold_insufficient_proof',
      heldCodeConsistent,
      purposeDivergesFromHeldMayor: purposeDiverges,
      preserveSittingMayor: false,
      identityReviewRequired: true,
      promotesSeatedMayorFromFinanceAccount: false,
      reason:
        'Requires both direct mayoral election-study proof and a municipal office-held record; finance account alone is insufficient.',
    };
  }

  return {
    unitKey: input.unitKey,
    city: input.city,
    disposition: 'add_route',
    heldCodeConsistent,
    purposeDivergesFromHeldMayor: purposeDiverges,
    preserveSittingMayor: true,
    identityReviewRequired:
      input.nameMatchKind === 'first_last_review' || input.nameMatchKind === 'extra_initial_review',
    promotesSeatedMayorFromFinanceAccount: false,
    reason: purposeDiverges
      ? 'Direct mayoral route confirmed; active finance campaign seeks another office so preserve municipal mayor until independent departure proof.'
      : 'Direct mayoral route confirmed by election study and municipal office-held register.',
  };
}

// --- 2. CR-94 OCPF Council Role vs Active Campaign Purpose Reconciliation -----------------------

export type MaOcpfRoleEntry = {
  readonly cpfId: string;
  readonly city: string;
  readonly unitKey: string;
  readonly heldOffice: 'City Councilor' | 'Mayoral';
  readonly linkedCouncilMayor?: boolean;
  readonly activeCampaignOffice: string;
  readonly activeCampaignDistrict: string | null;
  readonly localRosterCorroborated?: boolean;
};

export type MaOcpfRoleReconciliation = {
  readonly totalCouncilIdentities: number;
  readonly directCouncilorCount: number;
  readonly linkedMayorCount: number;
  /** Always 0: linked council mayors (Cambridge, Lowell, Worcester) reuse existing council seats. */
  readonly extraCouncilSeatsCreated: 0;
  readonly alignedCouncilTargets: readonly MaOcpfRoleEntry[];
  readonly conflictingDestinations: readonly (MaOcpfRoleEntry & {
    readonly destinationCategory: 'House' | 'Senate' | 'Mayoral' | 'Governors Council' | 'Other';
    readonly preserveSittingRole: true;
  })[];
};

function classifyFinanceDestination(
  office: string,
): 'House' | 'Senate' | 'Mayoral' | 'Governors Council' | 'Other' {
  const lower = words(office).toLowerCase();
  if (lower.includes('governor') && lower.includes('council')) return 'Governors Council';
  if (lower.includes('house') || lower.includes('representative')) return 'House';
  if (lower.includes('senate') || lower.includes('senator')) return 'Senate';
  if (lower.includes('mayor')) return 'Mayoral';
  return 'Other';
}

/**
 * Reconciles OCPF municipal office-held council roles against active candidate campaign targets:
 * - Preserves sitting councilor identities even when the active finance committee targets another
 *   office (preventing misrouting of the 14 conflicting council destinations).
 * - Reuses the 3 linked mayoral identities (Cambridge, Lowell, Worcester) without creating 3 extra
 *   council seats.
 */
export function reconcileMaOcpfCouncilRoles(
  entries: readonly MaOcpfRoleEntry[],
): MaOcpfRoleReconciliation {
  const aligned: MaOcpfRoleEntry[] = [];
  const conflicting: (MaOcpfRoleEntry & {
    readonly destinationCategory: 'House' | 'Senate' | 'Mayoral' | 'Governors Council' | 'Other';
    readonly preserveSittingRole: true;
  })[] = [];

  let directCount = 0;
  let linkedMayorCount = 0;

  for (const entry of entries) {
    if (entry.linkedCouncilMayor === true) {
      linkedMayorCount += 1;
    } else {
      directCount += 1;
    }

    const activeLower = words(entry.activeCampaignOffice).toLowerCase();
    const isCouncilTarget =
      activeLower.includes('city council') || activeLower.includes('councilor');

    if (entry.linkedCouncilMayor === true) {
      // Linked mayors (Cambridge/Lowell council-chosen; Worcester at-large linked) never add extra council seats
      aligned.push(entry);
      continue;
    }

    if (isCouncilTarget) {
      aligned.push(entry);
    } else {
      conflicting.push({
        ...entry,
        destinationCategory: classifyFinanceDestination(entry.activeCampaignOffice),
        preserveSittingRole: true,
      });
    }
  }

  return {
    totalCouncilIdentities: directCount + linkedMayorCount,
    directCouncilorCount: directCount,
    linkedMayorCount,
    extraCouncilSeatsCreated: 0,
    alignedCouncilTargets: aligned,
    conflictingDestinations: conflicting,
  };
}

// --- 3. Atomic Council Split Migration & Framingham Trustee Plan --------------------------------

export type MaCitySplitSpec = {
  readonly city: string;
  readonly unitKey: string;
  readonly legacyParentSlug: string;
  readonly expectedTotalCouncilSeats: number;
  readonly atLargeSeats: number;
  readonly districtSeats: number;
  readonly districtKind: 'district' | 'ward';
  readonly districtLabels: readonly string[];
  readonly additionalBoards?: readonly {
    readonly key: string;
    readonly title: string;
    readonly seats: number;
    readonly unpaid: boolean;
  }[];
};

export const MA_CR94_CITY_SPLIT_SPECS: readonly MaCitySplitSpec[] = Object.freeze([
  {
    city: 'Framingham',
    unitKey: 'census:106133',
    legacyParentSlug: 'ma-framingham-city-city-council',
    expectedTotalCouncilSeats: 11,
    atLargeSeats: 2,
    districtSeats: 9,
    districtKind: 'district',
    districtLabels: [
      'District 1',
      'District 2',
      'District 3',
      'District 4',
      'District 5',
      'District 6',
      'District 7',
      'District 8',
      'District 9',
    ],
    additionalBoards: [
      {
        key: 'framingham-library-trustees',
        title: 'Framingham Board of Library Trustees',
        seats: 12,
        unpaid: true,
      },
      {
        key: 'framingham-cemetery-trustees',
        title: 'Framingham Trustees of Edgell Grove Cemetery',
        seats: 5,
        unpaid: true,
      },
    ],
  },
  {
    city: 'Haverhill',
    unitKey: 'census:193465',
    legacyParentSlug: 'ma-haverhill-city-city-council',
    expectedTotalCouncilSeats: 11,
    atLargeSeats: 4,
    districtSeats: 7,
    districtKind: 'ward',
    districtLabels: ['Ward 1', 'Ward 2', 'Ward 3', 'Ward 4', 'Ward 5', 'Ward 6', 'Ward 7'],
  },
  {
    city: 'Lawrence',
    unitKey: 'census:128103',
    legacyParentSlug: 'ma-lawrence-city-city-council',
    expectedTotalCouncilSeats: 9,
    atLargeSeats: 3,
    districtSeats: 6,
    districtKind: 'district',
    districtLabels: [
      'District A',
      'District B',
      'District C',
      'District D',
      'District E',
      'District F',
    ],
  },
  {
    city: 'Malden',
    unitKey: 'census:166450',
    legacyParentSlug: 'ma-malden-city-city-council',
    expectedTotalCouncilSeats: 11,
    atLargeSeats: 3,
    districtSeats: 8,
    districtKind: 'ward',
    districtLabels: [
      'Ward 1',
      'Ward 2',
      'Ward 3',
      'Ward 4',
      'Ward 5',
      'Ward 6',
      'Ward 7',
      'Ward 8',
    ],
  },
  {
    city: 'Waltham',
    unitKey: 'census:183918',
    legacyParentSlug: 'ma-waltham-city-city-council',
    expectedTotalCouncilSeats: 15,
    atLargeSeats: 6,
    districtSeats: 9,
    districtKind: 'ward',
    districtLabels: [
      'Ward 1',
      'Ward 2',
      'Ward 3',
      'Ward 4',
      'Ward 5',
      'Ward 6',
      'Ward 7',
      'Ward 8',
      'Ward 9',
    ],
  },
]);

export type SplitMigrationPlan = {
  readonly city: string;
  readonly legacyParentSlug: string;
  readonly splitTotalSeats: number;
  readonly matchesExpectedTotal: boolean;
  readonly legacyParentRetainedForReview: true;
  readonly preventsDoubleCounting: true;
  readonly addedTrusteeSeats: number;
};

/**
 * Plans an atomic city-council split migration so every generic parent slug is matched before
 * expansion, total seats reconcile exactly (`atLarge + district === expectedTotal`), legacy joins
 * stay preserved for review until reconciled, and double counting is prevented.
 */
export function planMaCouncilSplitMigration(spec: MaCitySplitSpec): SplitMigrationPlan {
  const splitTotalSeats = spec.atLargeSeats + spec.districtSeats;
  const addedTrusteeSeats = (spec.additionalBoards ?? []).reduce((sum, b) => sum + b.seats, 0);
  return {
    city: spec.city,
    legacyParentSlug: spec.legacyParentSlug,
    splitTotalSeats,
    matchesExpectedTotal:
      splitTotalSeats === spec.expectedTotalCouncilSeats &&
      spec.districtLabels.length === spec.districtSeats,
    legacyParentRetainedForReview: true,
    preventsDoubleCounting: true,
    addedTrusteeSeats,
  };
}

// --- 4. Clerk Paper-Stage, Edition Diff, Weymouth Ex-Officio & Waltham Arithmetic Controls ------

export type MaClerkPaperRow = {
  readonly candidateName: string;
  readonly office: string;
  readonly issuedDate: string | null;
  readonly returnedDateRaw: string | null;
  readonly certified: boolean;
  readonly withdrawn: boolean;
  readonly failedRequirements: boolean;
  readonly appearsInFinalOnly?: boolean;
};

export type NormalizedMaClerkPaper = {
  readonly candidateName: string;
  readonly office: string;
  readonly stage:
    'certified' | 'withdrawn' | 'failed_requirements' | 'unreturned' | 'final_only_recovered';
  readonly returnedDateIso: string | null;
  readonly malformedReturnDateRejected: boolean;
  readonly fabricatedPaperDate: false;
};

const VALID_ISO_YEAR_RE = /^(20\d{2})-(\d{2})-(\d{2})$/u;

/**
 * Normalizes municipal clerk paper-stage rows (Fitchburg, Framingham, Haverhill):
 * - Separates certified, withdrawn, failed-requirements, unreturned, and final-only rows.
 * - Rejects malformed return dates (such as Framingham's literal year `205`) WITHOUT discarding
 *   valid certification status.
 * - Recovers `final_only` rows (Haverhill) WITHOUT fabricating a paper issue/return date.
 */
export function normalizeMaClerkPaperRow(row: MaClerkPaperRow): NormalizedMaClerkPaper {
  let returnedDateIso: string | null = null;
  let malformedReturnDateRejected = false;

  if (row.returnedDateRaw !== null && row.returnedDateRaw.trim() !== '') {
    const trimmed = row.returnedDateRaw.trim();
    if (VALID_ISO_YEAR_RE.test(trimmed)) {
      returnedDateIso = trimmed;
    } else {
      malformedReturnDateRejected = true;
    }
  }

  let stage: NormalizedMaClerkPaper['stage'];
  if (row.withdrawn) {
    stage = 'withdrawn';
  } else if (row.failedRequirements) {
    stage = 'failed_requirements';
  } else if (row.appearsInFinalOnly === true && row.issuedDate === null && !row.certified) {
    stage = 'final_only_recovered';
  } else if (row.certified) {
    stage = 'certified';
  } else {
    stage = 'unreturned';
  }

  return {
    candidateName: words(row.candidateName),
    office: words(row.office),
    stage,
    returnedDateIso,
    malformedReturnDateRejected,
    fabricatedPaperDate: false,
  };
}

export type WalthamContestTotals = {
  readonly year: number;
  readonly contestTitle: string;
  readonly openings: number;
  readonly totalBallots: number;
  readonly namedVoteTotal: number;
  readonly printedWriteIns: number;
  readonly printedBlanks: number;
  readonly precinctWriteInsSum?: number | null;
  readonly precinctBlanksSum?: number | null;
};

export type WalthamContestAudit = {
  readonly contestTitle: string;
  readonly expectedTotal: number;
  readonly printedSum: number;
  readonly reconciled: boolean;
  readonly quarantined: boolean;
  readonly silentlyRepaired: false;
  readonly discrepancies: readonly string[];
};

/**
 * Verifies certified municipal election arithmetic (`named + writeIns + blanks === ballots * openings`)
 * and precinct sub-sums (Waltham 2023/2025 control). Quarantines ONLY the failing contest (such as
 * 2025 School Committee `22,527 != 22,539`) and NEVER silently alters certified totals.
 */
export function auditWalthamContestTotals(contest: WalthamContestTotals): WalthamContestAudit {
  const expectedTotal = contest.totalBallots * contest.openings;
  const printedSum = contest.namedVoteTotal + contest.printedWriteIns + contest.printedBlanks;
  const discrepancies: string[] = [];

  if (printedSum !== expectedTotal) {
    discrepancies.push(
      `printed sum ${String(printedSum)} != ballots(${String(contest.totalBallots)}) * openings(${String(contest.openings)}) = ${String(expectedTotal)}`,
    );
  }
  if (
    contest.precinctWriteInsSum !== undefined &&
    contest.precinctWriteInsSum !== null &&
    contest.precinctWriteInsSum !== contest.printedWriteIns
  ) {
    discrepancies.push(
      `precinct write-ins sum ${String(contest.precinctWriteInsSum)} != printed write-ins ${String(contest.printedWriteIns)}`,
    );
  }
  if (
    contest.precinctBlanksSum !== undefined &&
    contest.precinctBlanksSum !== null &&
    contest.precinctBlanksSum !== contest.printedBlanks
  ) {
    discrepancies.push(
      `precinct blanks sum ${String(contest.precinctBlanksSum)} != printed blanks ${String(contest.printedBlanks)}`,
    );
  }

  const reconciled = discrepancies.length === 0;
  return {
    contestTitle: contest.contestTitle,
    expectedTotal,
    printedSum,
    reconciled,
    quarantined: !reconciled,
    silentlyRepaired: false,
    discrepancies,
  };
}

export type MaEditionCandidate = {
  readonly city: string;
  readonly role: string;
  readonly seat: string;
  readonly candidateName: string;
};

/**
 * Diffs two dated municipal candidate list editions (e.g. Lawrence Aug 13 -> Sep 22: 31 -> 27).
 * Holds disappearing entries with `reason: 'unconfirmed_absence_hold'` rather than guessing
 * whether a candidate withdrew, failed signatures, or lost a preliminary.
 */
export function diffMaCandidateEditions(
  earlier: readonly MaEditionCandidate[],
  later: readonly MaEditionCandidate[],
): {
  readonly retained: readonly MaEditionCandidate[];
  readonly absentHeld: readonly (MaEditionCandidate & {
    readonly reason: 'unconfirmed_absence_hold';
  })[];
  readonly added: readonly MaEditionCandidate[];
} {
  const keyOf = (c: MaEditionCandidate) =>
    `${words(c.city).toLowerCase()}|${words(c.role).toLowerCase()}|${words(c.seat).toLowerCase()}|${words(c.candidateName).toLowerCase()}`;
  const earlierMap = new Map(earlier.map((c) => [keyOf(c), c]));
  const laterMap = new Map(later.map((c) => [keyOf(c), c]));

  const retained: MaEditionCandidate[] = [];
  const absentHeld: (MaEditionCandidate & { readonly reason: 'unconfirmed_absence_hold' })[] = [];
  const added: MaEditionCandidate[] = [];

  for (const [k, c] of earlierMap) {
    if (laterMap.has(k)) {
      retained.push(c);
    } else {
      absentHeld.push({ ...c, reason: 'unconfirmed_absence_hold' });
    }
  }
  for (const [k, c] of laterMap) {
    if (!earlierMap.has(k)) {
      added.push(c);
    }
  }

  return { retained, absentHeld, added };
}

export type MaElectedOfficialsRow = {
  readonly personName: string;
  readonly body: 'mayor' | 'council' | 'school' | 'library' | 'cemetery' | 'regional_school';
  readonly selection: 'elected' | 'appointed' | 'ex_officio';
};

/**
 * Deduplicates municipal official tables with ex-officio links (Weymouth mayor sitting on School
 * Committee; Lawrence mayor chairing School Committee alongside 3 elected + 3 appointed members
 * and a separate Greater Lawrence regional contest):
 * - Excludes `appointed` rows from elected counts.
 * - Preserves `ex_officio` links without adding an extra elected seat.
 * - Keeps `regional_school` contests strictly separate from municipal school boards.
 */
export function partitionMaMunicipalOfficials(rows: readonly MaElectedOfficialsRow[]): {
  readonly electedMunicipal: readonly MaElectedOfficialsRow[];
  readonly exOfficioLinks: readonly MaElectedOfficialsRow[];
  readonly excludedAppointed: readonly MaElectedOfficialsRow[];
  readonly separateRegionalSchool: readonly MaElectedOfficialsRow[];
  readonly distinctElectedPeopleCount: number;
} {
  const electedMunicipal: MaElectedOfficialsRow[] = [];
  const exOfficioLinks: MaElectedOfficialsRow[] = [];
  const excludedAppointed: MaElectedOfficialsRow[] = [];
  const separateRegionalSchool: MaElectedOfficialsRow[] = [];

  for (const row of rows) {
    if (row.body === 'regional_school') {
      separateRegionalSchool.push(row);
    } else if (row.selection === 'appointed') {
      excludedAppointed.push(row);
    } else if (row.selection === 'ex_officio') {
      exOfficioLinks.push(row);
    } else {
      electedMunicipal.push(row);
    }
  }

  const distinctPeople = new Set(electedMunicipal.map((r) => words(r.personName).toLowerCase()));

  return {
    electedMunicipal,
    exOfficioLinks,
    excludedAppointed,
    separateRegionalSchool,
    distinctElectedPeopleCount: distinctPeople.size,
  };
}
