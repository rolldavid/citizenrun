// Missouri Public Water Supply District (Chapter 247 RSMo) director subdistrict binding,
// JCEB odd-page printed-cycle projection, local filing-window conflict detection, and
// subdistrict-level disposition & roster reconciliation (CR-40 / CR-45).
//
// Guardrails:
// - Enforces the December 30 landowner-only hold: landowner-only, private co-op, and
//   unknown-electorate water bodies are never admitted, published, or counted.
// - Never assigns subdistrict numbers from row order or assumes a 2/2/1 stagger.
// - Separates local clerk service hours (e.g., Phelps #1 09:00-15:00) from the statutory
//   17:00 legal filing cutoff (RSMo 115.127.5) in America/Chicago.
// - Distinguishes declining_to_file, authoritative_zero, missing_list/no_data, one_valid_filer,
//   multiple_filers, explicit vacancy, and cohort_conflict under RSMo 247.180.2.
// - Strips personal contact details in memory before returning any structured record.
import { looksPersonal } from '@citizenrun/shared';
import { words } from './types.ts';

export const MO_PWSD_STATUTORY_WINDOW_2027 = Object.freeze({
  electionDate: '2027-04-06',
  filingOpensDate: '2026-12-15',
  filingClosesDate: '2027-01-05',
  statutoryOpenLocal: '08:00',
  statutoryCloseLocal: '17:00',
  finalCertificationDate: '2027-01-26',
  timezone: 'America/Chicago',
  citation: 'RSMo 115.127.5; RSMo 247.180.2',
});

export type MoPwsdElectorateBasis =
  'resident_voter_ch247' | 'landowner_only' | 'private_coop' | 'unknown_electorate';

export type MoPwsdEligibilityResult =
  | { readonly eligible: true; readonly basis: 'resident_voter_ch247' }
  | {
      readonly eligible: false;
      readonly basis: Exclude<MoPwsdElectorateBasis, 'resident_voter_ch247'> | 'paused_host';
      readonly action: 'hold_on_electorate' | 'skip_paused_host';
      readonly reason: string;
    };

/**
 * Enforces the resident-voter eligibility requirement (RSMo 247.060.1) and shared host pause
 * stops (including redirects/aliases). Landowner-only, private co-op, and unknown-electorate
 * bodies remain strictly on hold.
 */
export function evaluateMoPwsdEligibility(input: {
  readonly electorateBasis: MoPwsdElectorateBasis;
  readonly sourceUrl?: string | null;
  readonly pausedHosts?: readonly string[];
}): MoPwsdEligibilityResult {
  if (input.electorateBasis !== 'resident_voter_ch247') {
    return {
      eligible: false,
      basis: input.electorateBasis,
      action: 'hold_on_electorate',
      reason: `electorate basis "${input.electorateBasis}" is held outside active coverage`,
    };
  }
  if (
    input.sourceUrl !== undefined &&
    input.sourceUrl !== null &&
    input.pausedHosts !== undefined
  ) {
    try {
      const host = new URL(input.sourceUrl).hostname.toLowerCase().replace(/^www\./u, '');
      const paused = new Set(
        input.pausedHosts.map((h) =>
          h
            .toLowerCase()
            .trim()
            .replace(/^www\./u, ''),
        ),
      );
      if (paused.has(host)) {
        return {
          eligible: false,
          basis: 'paused_host',
          action: 'skip_paused_host',
          reason: `host "${host}" is on the shared pause list`,
        };
      }
    } catch {
      // Unparseable URL handled by caller validation.
    }
  }
  return { eligible: true, basis: 'resident_voter_ch247' };
}

export type JcebPrintedCycleRow = {
  readonly censusKey: string;
  readonly districtName: string;
  readonly districtCounty: string;
  readonly publishingCounty: string;
  readonly position: 1 | 2 | 3 | 4 | 5;
  readonly firstPage: number;
  readonly rosterPage: number;
  readonly cycles: readonly [number, number, number];
  readonly rosterEndYear: number | null;
  readonly mod3Aligned: boolean;
  readonly dueIn2027: boolean;
};

const JCEB_DISTRICT_HEADER_RE =
  /^(?:Public\s+Water\s+Supply\s+District\s+(?:No\.?\s*|#)?(\d+)|PWSD\s*#?\s*(\d+))(?:\s+of\s+([A-Za-z .]+?)\s+County)?/iu;
const JCEB_SUBDISTRICT_CYCLE_RE =
  /\b(?:Sub-?district|Director|Position)\s*#?\s*([1-5]|I{1,3}|IV|V)\b[^0-9]{0,30}(20\d{2})\s*[,/;\-\s]+\s*(20\d{2})\s*[,/;\-\s]+\s*(20\d{2})/iu;

const ROMAN_POSITION: Readonly<Record<string, 1 | 2 | 3 | 4 | 5>> = {
  '1': 1,
  '2': 2,
  '3': 3,
  '4': 4,
  '5': 5,
  I: 1,
  II: 2,
  III: 3,
  IV: 4,
  V: 5,
};

/** Parses Arabic (`1`-`5`) or Roman (`I`-`V`) Missouri PWSD director subdistrict numbers. */
export function parseDirectorPositionNumber(raw: string): (1 | 2 | 3 | 4 | 5) | null {
  const token = raw.trim().toUpperCase().replace(/^#/u, '');
  return ROMAN_POSITION[token] ?? null;
}

/**
 * Narrowly projects ONLY the five numbered director cycle lines from odd pages of the Jackson
 * County Election Board water district PDF (`2026-All-Water.pdf`), discarding all contact and
 * non-cycle text in memory. Preserves each district's own county (including Lafayette #1 and
 * Clay #5) independently of the publishing county (Jackson), and checks term-end alignment mod 3.
 */
export function parseJcebPrintedCycles(input: {
  readonly oddPageText: string;
  readonly censusKey: string;
  readonly districtName: string;
  readonly districtCounty: string;
  readonly firstPage: number;
  readonly publishingCounty?: string;
  readonly rosterTermEndsByPosition?: Readonly<Partial<Record<1 | 2 | 3 | 4 | 5, number>>>;
}): {
  readonly rows: readonly JcebPrintedCycleRow[];
  readonly skippedContactLines: number;
  readonly missingPositions: readonly (1 | 2 | 3 | 4 | 5)[];
} {
  const publishingCounty = input.publishingCounty ?? 'Jackson';
  const byPos = new Map<1 | 2 | 3 | 4 | 5, JcebPrintedCycleRow>();
  let skippedContactLines = 0;

  for (const rawLine of input.oddPageText.split(/\r?\n/u)) {
    const line = words(rawLine);
    if (line === '') continue;
    if (looksPersonal(line)) {
      skippedContactLines += 1;
      continue;
    }
    const match = JCEB_SUBDISTRICT_CYCLE_RE.exec(line);
    if (match === null) continue;
    const pos = parseDirectorPositionNumber(match[1] ?? '');
    if (pos === null) continue;
    const c1 = Number(match[2]);
    const c2 = Number(match[3]);
    const c3 = Number(match[4]);
    if (c2 !== c1 + 3 || c3 !== c2 + 3) continue;

    const rosterEndYear = input.rosterTermEndsByPosition?.[pos] ?? null;
    const mod3Aligned = rosterEndYear === null ? true : rosterEndYear % 3 === c1 % 3;
    const cycles: readonly [number, number, number] = [c1, c2, c3];
    if (!byPos.has(pos)) {
      byPos.set(pos, {
        censusKey: input.censusKey,
        districtName: input.districtName,
        districtCounty: input.districtCounty,
        publishingCounty,
        position: pos,
        firstPage: input.firstPage,
        rosterPage: input.firstPage + 1,
        cycles,
        rosterEndYear,
        mod3Aligned,
        dueIn2027: cycles.includes(2027),
      });
    }
  }

  const allPositions: readonly (1 | 2 | 3 | 4 | 5)[] = [1, 2, 3, 4, 5];
  const rows = allPositions
    .map((p) => byPos.get(p))
    .filter((r): r is JcebPrintedCycleRow => r !== undefined);
  const missingPositions = allPositions.filter((p) => !byPos.has(p));

  return { rows, skippedContactLines, missingPositions };
}

export type MoPwsdNoticeSourceState = 'direct' | 'direct_conflict' | 'expired_index';

export type MoPwsdFilingWindowAssessment = {
  readonly censusKey: string;
  readonly slug: string;
  readonly positions: readonly (1 | 2 | 3 | 4 | 5)[];
  readonly unexpiredPositions: readonly (1 | 2 | 3 | 4 | 5)[];
  readonly electionDate: string;
  readonly filingOpensDate: string;
  readonly filingClosesDate: string;
  readonly timezone: 'America/Chicago';
  readonly statutoryOpenLocal: string;
  readonly statutoryCloseLocal: string;
  readonly localOpenLocal: string | null;
  readonly localCloseLocal: string | null;
  readonly openingDayCloseLocal: string | null;
  readonly holidayClosures: readonly string[];
  readonly operationalAlertCloseLocal: string;
  readonly hoursConflict: boolean;
  readonly sourceState: MoPwsdNoticeSourceState;
  readonly publicAssertionAllowed: boolean;
  readonly preservePositionCountWithoutStaggerCoercion: true;
  readonly conflictReasons: readonly string[];
  readonly excludedSignatoryTitles: readonly string[];
};

const TIME_HHMM_RE = /^\d{2}:\d{2}$/u;

/**
 * Evaluates a Missouri PWSD director filing notice, preserving separate local office hours vs
 * statutory default (08:00-17:00 America/Chicago), alerting before an earlier local close
 * (e.g., Phelps #1 15:00), preserving unexpired subdistricts (e.g., Jackson #15 #4) and
 * multi-seat notices (e.g., Cole #2 3 positions without forcing a 2/2/1 stagger), and holding
 * expired newspaper-index leads (`expired_index`) out of public assertions until clerk proof.
 */
export function evaluateMoPwsdFilingNotice(input: {
  readonly censusKey: string;
  readonly slug: string;
  readonly positions: readonly (string | number)[];
  readonly unexpiredPositions?: readonly (string | number)[];
  readonly localOpenLocal?: string | null;
  readonly localCloseLocal?: string | null;
  readonly openingDayCloseLocal?: string | null;
  readonly holidayClosures?: readonly string[];
  readonly sourceLive: boolean;
  readonly electionDate?: string;
  readonly filingOpensDate?: string;
  readonly filingClosesDate?: string;
  readonly signatoryLines?: readonly string[];
}): MoPwsdFilingWindowAssessment {
  const parsedPositions = [
    ...new Set(
      input.positions
        .map((p) => parseDirectorPositionNumber(String(p)))
        .filter((p): p is 1 | 2 | 3 | 4 | 5 => p !== null),
    ),
  ].sort((a, b) => a - b);

  const unexpiredPositions = [
    ...new Set(
      (input.unexpiredPositions ?? [])
        .map((p) => parseDirectorPositionNumber(String(p)))
        .filter((p): p is 1 | 2 | 3 | 4 | 5 => p !== null),
    ),
  ].sort((a, b) => a - b);

  const statutoryOpen = MO_PWSD_STATUTORY_WINDOW_2027.statutoryOpenLocal;
  const statutoryClose = MO_PWSD_STATUTORY_WINDOW_2027.statutoryCloseLocal;
  const localOpen =
    input.localOpenLocal !== undefined &&
    input.localOpenLocal !== null &&
    TIME_HHMM_RE.test(input.localOpenLocal)
      ? input.localOpenLocal
      : null;
  const localClose =
    input.localCloseLocal !== undefined &&
    input.localCloseLocal !== null &&
    TIME_HHMM_RE.test(input.localCloseLocal)
      ? input.localCloseLocal
      : null;
  const openingDayClose =
    input.openingDayCloseLocal !== undefined &&
    input.openingDayCloseLocal !== null &&
    TIME_HHMM_RE.test(input.openingDayCloseLocal)
      ? input.openingDayCloseLocal
      : null;

  const conflictReasons: string[] = [];
  if (localClose !== null && localClose !== statutoryClose) {
    conflictReasons.push(
      `local close ${localClose} conflicts with statutory default ${statutoryClose}; confirm clerk availability`,
    );
  }
  if (localOpen !== null && localOpen !== statutoryOpen) {
    conflictReasons.push(
      `local open ${localOpen} differs from statutory default ${statutoryOpen}; confirm clerk hours`,
    );
  }
  if (openingDayClose !== null && openingDayClose !== statutoryClose) {
    conflictReasons.push(
      `opening-day close ${openingDayClose} differs from final-day close ${localClose ?? statutoryClose}`,
    );
  }
  if (localClose === null && !input.sourceLive) {
    conflictReasons.push('final-day close unconfirmed on expired index lead');
  }

  const hoursConflict =
    (localClose !== null && localClose !== statutoryClose) ||
    (localOpen !== null && localOpen !== statutoryOpen);

  const sourceState: MoPwsdNoticeSourceState = !input.sourceLive
    ? 'expired_index'
    : hoursConflict
      ? 'direct_conflict'
      : 'direct';

  const operationalAlertCloseLocal =
    localClose !== null && localClose < statutoryClose ? localClose : statutoryClose;

  const excludedSignatoryTitles = (input.signatoryLines ?? [])
    .map(words)
    .filter((line) =>
      /\b(?:manager|district\s+clerk|secretary|office\s+manager|superintendent)\b/iu.test(line),
    );

  return {
    censusKey: input.censusKey,
    slug: input.slug,
    positions: parsedPositions,
    unexpiredPositions,
    electionDate: input.electionDate ?? MO_PWSD_STATUTORY_WINDOW_2027.electionDate,
    filingOpensDate: input.filingOpensDate ?? MO_PWSD_STATUTORY_WINDOW_2027.filingOpensDate,
    filingClosesDate: input.filingClosesDate ?? MO_PWSD_STATUTORY_WINDOW_2027.filingClosesDate,
    timezone: 'America/Chicago',
    statutoryOpenLocal: statutoryOpen,
    statutoryCloseLocal: statutoryClose,
    localOpenLocal: localOpen,
    localCloseLocal: localClose,
    openingDayCloseLocal: openingDayClose,
    holidayClosures: [...(input.holidayClosures ?? [])],
    operationalAlertCloseLocal,
    hoursConflict,
    sourceState,
    publicAssertionAllowed: input.sourceLive,
    preservePositionCountWithoutStaggerCoercion: true,
    conflictReasons,
    excludedSignatoryTitles,
  };
}

export type MoPwsdPositionEvidenceKind =
  | 'one_valid_filer'
  | 'multiple_filers'
  | 'authoritative_zero'
  | 'declined_to_file'
  | 'missing_list'
  | 'explicit_vacancy'
  | 'cohort_conflict';

export type MoPwsdPositionDisposition = {
  readonly censusKey: string;
  readonly position: 1 | 2 | 3 | 4 | 5;
  readonly evidenceKind: MoPwsdPositionEvidenceKind;
  readonly ballotRequired: boolean;
  readonly assumesOfficeWithoutBallot: boolean;
  readonly suppressPublicIncumbent: boolean;
  readonly holdFromAutomaticCohort: boolean;
  readonly requiresOathOrMinutesCheck: boolean;
  readonly termStartConflict: string | null;
  readonly notes: readonly string[];
};

/**
 * Evaluates one Missouri PWSD subdistrict under RSMo 247.180.2 and 247.060.4:
 * - `one_valid_filer`: assumes office as if elected (still requires oath/reorg verification)
 * - `multiple_filers`: ballot, canvass, and certified result required
 * - `authoritative_zero`: explicit clerk zero -> statutory vacancy procedure
 * - `declined_to_file`: incumbent non-filing signal only (does NOT establish zero total filers)
 * - `missing_list`: silence/missing feed NEVER proves zero filers or vacancy
 * - `explicit_vacancy`: district explicitly states seat is vacant (suppresses stale public name)
 * - `cohort_conflict`: conflicting prior unopposed PDFs (e.g., Clinton #3 subdistrict 3) -> held
 */
export function evaluateMoPwsdPositionState(input: {
  readonly censusKey: string;
  readonly position: 1 | 2 | 3 | 4 | 5;
  readonly evidenceKind: MoPwsdPositionEvidenceKind;
  readonly noticeTermStartMonth?: number | null;
}): MoPwsdPositionDisposition {
  const notes: string[] = [];
  let termStartConflict: string | null = null;
  if (
    input.noticeTermStartMonth !== undefined &&
    input.noticeTermStartMonth !== null &&
    input.noticeTermStartMonth !== 4
  ) {
    termStartConflict = `notice prints month ${String(input.noticeTermStartMonth)} start while RSMo 247.060.4 specifies April`;
    notes.push(termStartConflict);
  }

  switch (input.evidenceKind) {
    case 'one_valid_filer':
      notes.push(
        'RSMo 247.180.2 single valid filer assumes office as if elected; verify oath/reorg minutes',
      );
      return {
        censusKey: input.censusKey,
        position: input.position,
        evidenceKind: input.evidenceKind,
        ballotRequired: false,
        assumesOfficeWithoutBallot: true,
        suppressPublicIncumbent: false,
        holdFromAutomaticCohort: false,
        requiresOathOrMinutesCheck: true,
        termStartConflict,
        notes,
      };
    case 'multiple_filers':
      notes.push('Multiple valid filers require ballot, canvass, and certified result');
      return {
        censusKey: input.censusKey,
        position: input.position,
        evidenceKind: input.evidenceKind,
        ballotRequired: true,
        assumesOfficeWithoutBallot: false,
        suppressPublicIncumbent: false,
        holdFromAutomaticCohort: false,
        requiresOathOrMinutesCheck: true,
        termStartConflict,
        notes,
      };
    case 'authoritative_zero':
      notes.push(
        'Authoritative zero filers from filing authority triggers statutory vacancy procedure',
      );
      return {
        censusKey: input.censusKey,
        position: input.position,
        evidenceKind: input.evidenceKind,
        ballotRequired: false,
        assumesOfficeWithoutBallot: false,
        suppressPublicIncumbent: false,
        holdFromAutomaticCohort: false,
        requiresOathOrMinutesCheck: true,
        termStartConflict,
        notes,
      };
    case 'declined_to_file':
      notes.push(
        'Incumbent declining to file does not establish zero total filers or an immediate vacancy',
      );
      return {
        censusKey: input.censusKey,
        position: input.position,
        evidenceKind: input.evidenceKind,
        ballotRequired: false,
        assumesOfficeWithoutBallot: false,
        suppressPublicIncumbent: false,
        holdFromAutomaticCohort: false,
        requiresOathOrMinutesCheck: true,
        termStartConflict,
        notes,
      };
    case 'missing_list':
      notes.push('Missing list or silent feed never establishes zero filers or vacancy');
      return {
        censusKey: input.censusKey,
        position: input.position,
        evidenceKind: input.evidenceKind,
        ballotRequired: false,
        assumesOfficeWithoutBallot: false,
        suppressPublicIncumbent: false,
        holdFromAutomaticCohort: false,
        requiresOathOrMinutesCheck: false,
        termStartConflict,
        notes,
      };
    case 'explicit_vacancy':
      notes.push(
        'Explicit district vacancy notice suppresses stale county roster name pending appointment',
      );
      return {
        censusKey: input.censusKey,
        position: input.position,
        evidenceKind: input.evidenceKind,
        ballotRequired: false,
        assumesOfficeWithoutBallot: false,
        suppressPublicIncumbent: true,
        holdFromAutomaticCohort: false,
        requiresOathOrMinutesCheck: true,
        termStartConflict,
        notes,
      };
    case 'cohort_conflict':
      notes.push(
        'Conflicting prior unopposed disposition cohorts; hold out of automatic cycle until clerk/decree review',
      );
      return {
        censusKey: input.censusKey,
        position: input.position,
        evidenceKind: input.evidenceKind,
        ballotRequired: false,
        assumesOfficeWithoutBallot: false,
        suppressPublicIncumbent: false,
        holdFromAutomaticCohort: true,
        requiresOathOrMinutesCheck: true,
        termStartConflict,
        notes,
      };
  }
}

export type MoPwsdRosterEntryInput = {
  readonly name: string | null;
  readonly position: (1 | 2 | 3 | 4 | 5) | null;
  readonly roleTitle: string;
  readonly explicitVacant?: boolean;
};

export type MoPwsdRosterReconciliation = {
  readonly censusKey: string;
  readonly directors: readonly {
    readonly name: string;
    readonly position: (1 | 2 | 3 | 4 | 5) | null;
    readonly internalOfficerTitle: string | null;
  }[];
  readonly explicitVacancies: readonly (1 | 2 | 3 | 4 | 5)[];
  readonly omittedPositionsUnresolved: readonly (1 | 2 | 3 | 4 | 5)[];
  readonly excludedStaff: readonly string[];
  readonly vacancyInferredFromOmission: false;
  readonly authoritativeBoardMatched: boolean;
};

const NON_DIRECTOR_STAFF_RE =
  /^(?:district\s+)?(?:clerk|treasurer|secretary|secretary\s*\/\s*treasurer|office\s+manager|manager|general\s+manager|bookkeeper|operator|superintendent|billing)$/iu;
const INTERNAL_OFFICER_RE =
  /\b(president|vice[\s-]?president|secretary\s*\/\s*treasurer|treasurer|secretary|chairman|chair)\b/iu;

/**
 * Reconciles a Missouri PWSD director roster:
 * - Counts a director who also serves as Treasurer/Secretary ONCE (never adding a second office);
 * - Excludes non-director staff (clerk, treasurer, office manager);
 * - Separates explicit vacancies from omitted seats (an omitted 5th member on a 4-card page is
 *   unresolved, NEVER inferred as vacant);
 * - Preserves authoritative Census keys (e.g. Cape Girardeau #5 `census:218882`) and rejects
 *   unmatched phantom district titles (e.g. unverified Gentry #3) without auto-correcting.
 */
export function reconcileMoPwsdBoardRoster(input: {
  readonly censusKey: string | null;
  readonly knownCensusKeys?: ReadonlySet<string>;
  readonly entries: readonly MoPwsdRosterEntryInput[];
}): MoPwsdRosterReconciliation {
  const authoritativeBoardMatched =
    input.censusKey !== null &&
    (input.knownCensusKeys === undefined || input.knownCensusKeys.has(input.censusKey));

  const directors: {
    readonly name: string;
    readonly position: (1 | 2 | 3 | 4 | 5) | null;
    readonly internalOfficerTitle: string | null;
  }[] = [];
  const explicitVacancies = new Set<1 | 2 | 3 | 4 | 5>();
  const excludedStaff: string[] = [];
  const seenNames = new Set<string>();
  const occupiedPositions = new Set<1 | 2 | 3 | 4 | 5>();

  if (!authoritativeBoardMatched) {
    return {
      censusKey: input.censusKey ?? 'unresolved',
      directors: [],
      explicitVacancies: [],
      omittedPositionsUnresolved: [1, 2, 3, 4, 5],
      excludedStaff: [],
      vacancyInferredFromOmission: false,
      authoritativeBoardMatched: false,
    };
  }

  for (const entry of input.entries) {
    const role = words(entry.roleTitle);
    const cleanedName = entry.name !== null ? words(entry.name) : '';

    if (entry.explicitVacant === true && entry.position !== null) {
      explicitVacancies.add(entry.position);
      continue;
    }

    if (cleanedName === '' || looksPersonal(cleanedName)) continue;

    const nameKey = cleanedName.toLowerCase();
    // Deduplicate a director who is also listed separately under an internal officer title.
    if (seenNames.has(nameKey)) continue;

    // Exclude standalone staff when no numbered director position is attached.
    if (entry.position === null && NON_DIRECTOR_STAFF_RE.test(role)) {
      excludedStaff.push(`${role}: ${cleanedName}`);
      continue;
    }

    seenNames.add(nameKey);

    if (entry.position !== null) {
      occupiedPositions.add(entry.position);
    }

    const officerMatch = INTERNAL_OFFICER_RE.exec(role);
    directors.push({
      name: cleanedName,
      position: entry.position,
      internalOfficerTitle: officerMatch?.[1] ?? null,
    });
  }

  const allPos: readonly (1 | 2 | 3 | 4 | 5)[] = [1, 2, 3, 4, 5];
  const omittedPositionsUnresolved = allPos.filter(
    (p) => !occupiedPositions.has(p) && !explicitVacancies.has(p),
  );

  // Never manufacture a position number from row order.
  return {
    censusKey: input.censusKey,
    directors,
    explicitVacancies: [...explicitVacancies].sort((a, b) => a - b),
    omittedPositionsUnresolved,
    excludedStaff,
    vacancyInferredFromOmission: false,
    authoritativeBoardMatched: true,
  };
}

export { JCEB_DISTRICT_HEADER_RE };
