// Wisconsin local 2027 candidate filings, EL-163 noncandidacy receipts & overrides,
// judicial ethics (SEI) separation, joint municipal court constituent routing, and
// official Wisconsin spring election clocks (CR-51).
//
// Core invariants:
// 1. Noncandidacy receipts (Form EL-163) are preserved alongside candidate filings and NEVER dropped
//    on structured paths. An EL-163 is nonbinding: a later declaration/nomination or write-in
//    supersedes candidacy intent while preserving the original EL-163 receipt and timestamp.
// 2. An incumbent flag (`I` or Type A asterisk) is NEVER promoted to a candidacy.
// 3. Exact normalized position matching: District 1 NEVER matches District 10; a missing seat
//    label NEVER breaks a tie; prior-cycle notices NEVER suppress a later run; office-unresolved
//    declarations (e.g., Cleveland) stay held rather than assigned by incumbency or row order.
// 4. Judicial ethics (SEI workbook) stays strictly separate from local candidate filings:
//    - Excludes `Municipal Court Reserve Judge`;
//    - Preserves all 6 double-incumbent pairs as explicit `ambiguous_double_incumbent` conflicts;
//    - Keeps `I` (source incumbent), `C` (potential challenger), and `seiDate` separate from ballot
//      access;
//    - Routes joint courts cleanly (including proposed Somers joint court as ONE seat spanning
//      `census:244848` village + `census:205696` town, Eastern Columbia with `Columbus city`, and
//      Suamico with `Little Suamico town` in Oconto + `Chase town` + `Suamico village`).
// 5. Enforces separate official Wisconsin Central-time clocks (CK01-CK04, CK11-CK21), keeping
//    16:30 Ethics SEI distinct from 17:00 clerk deadlines and restricting 72-hour extensions strictly
//    to affected offices & other eligible candidates upon clerk confirmation.
import { looksPersonal } from '@citizenrun/shared';

export const WI_SPRING_2027_ELECTION_DATE = '2027-04-06';

function clean(raw: string | null | undefined): string {
  return (raw ?? '').replace(/\s+/gu, ' ').trim();
}

export type WiClockId =
  | 'CK01'
  | 'CK02'
  | 'CK03'
  | 'CK04'
  | 'CK11'
  | 'CK12'
  | 'CK13'
  | 'CK14'
  | 'CK15'
  | 'CK16'
  | 'CK17'
  | 'CK18'
  | 'CK19'
  | 'CK20'
  | 'CK21';

export type WiSpringClockEntry = {
  readonly id: WiClockId;
  readonly authority: 'local' | 'filing_clerk' | 'wisconsin_ethics' | 'municipal_clerk';
  readonly whenLocal: string;
  readonly timezone: 'America/Chicago';
  readonly scope: string;
  readonly note: string;
};

/** Official Wisconsin 2027 spring election clocks in Central time (CK05-CK10 intentionally unassigned). */
export const WI_SPRING_2027_CLOCKS: readonly WiSpringClockEntry[] = Object.freeze([
  {
    id: 'CK01',
    authority: 'local',
    whenLocal: '2026-12-28T17:00',
    timezone: 'America/Chicago',
    scope: 'nomination_paper_incumbent_noncandidacy',
    note: 'EL-163 holiday roll from Dec 25; distinguish receipt from posting and signing; retain later reversals.',
  },
  {
    id: 'CK02',
    authority: 'filing_clerk',
    whenLocal: '2027-01-05T17:00',
    timezone: 'America/Chicago',
    scope: 'regular_nomination_papers',
    note: 'Compare all expiring incumbents for the same office; conditional extension requires authority confirmation.',
  },
  {
    id: 'CK03',
    authority: 'wisconsin_ethics',
    whenLocal: '2027-01-08T16:30',
    timezone: 'America/Chicago',
    scope: 'ordinary_spring_judicial_sei',
    note: 'Completed SEI due 16:30 CT at Wisconsin Ethics (distinct from 17:00 clerk filing extension).',
  },
  {
    id: 'CK04',
    authority: 'filing_clerk',
    whenLocal: '2027-01-08T17:00',
    timezone: 'America/Chicago',
    scope: 'confirmed_72h_extension',
    note: 'Only affected office and other eligible candidates; never automatic for incumbent or blanket at-large.',
  },
  {
    id: 'CK11',
    authority: 'municipal_clerk',
    whenLocal: 'relative:+5dT17:00_after_caucus_notice',
    timezone: 'America/Chicago',
    scope: 'caucus_declaration',
    note: 'Track nomination, certification, notification, declaration, and qualification separately.',
  },
  {
    id: 'CK12',
    authority: 'wisconsin_ethics',
    whenLocal: 'relative:+5dT16:30_after_caucus_notice',
    timezone: 'America/Chicago',
    scope: 'caucus_municipal_judge_sei',
    note: 'Completed SEI by 16:30 on fifth day after nomination notice is mailed or personally delivered.',
  },
  {
    id: 'CK13',
    authority: 'wisconsin_ethics',
    whenLocal: 'relative:+3dT16:30_after_special_close',
    timezone: 'America/Chicago',
    scope: 'special_judicial_sei',
    note: 'Completed SEI by 16:30 third day after special filing close.',
  },
  {
    id: 'CK14',
    authority: 'local',
    whenLocal: '2027-02-12T12:00',
    timezone: 'America/Chicago',
    scope: 'registered_write_ins_primary',
    note: 'Read local CF-1L events and publicly released clerk lists.',
  },
  {
    id: 'CK15',
    authority: 'filing_clerk',
    whenLocal: '2027-02-16',
    timezone: 'America/Chicago',
    scope: 'conditional_spring_primary',
    note: 'Only offices actually voting.',
  },
  {
    id: 'CK16',
    authority: 'local',
    whenLocal: '2027-04-02T12:00',
    timezone: 'America/Chicago',
    scope: 'registered_write_ins_regular',
    note: 'Use local CF-1L for local registrants; separate intent/eligibility from write-in vote totals.',
  },
  {
    id: 'CK17',
    authority: 'filing_clerk',
    whenLocal: '2027-04-06',
    timezone: 'America/Chicago',
    scope: 'regular_spring_election',
    note: 'Split multi-county results; keep returns separate from authorized certification.',
  },
  {
    id: 'CK18',
    authority: 'filing_clerk',
    whenLocal: '2027-04-19',
    timezone: 'America/Chicago',
    scope: 'county_executive_term_expiry',
    note: 'Printed Brown County executive expiry; verify successor and effective service.',
  },
  {
    id: 'CK19',
    authority: 'filing_clerk',
    whenLocal: '2027-04-20',
    timezone: 'America/Chicago',
    scope: 'village_office_term_expiry',
    note: 'Do not copy civic village expiry onto municipal courts.',
  },
  {
    id: 'CK20',
    authority: 'filing_clerk',
    whenLocal: '2027-04-30',
    timezone: 'America/Chicago',
    scope: 'joint_municipal_court_term_expiry',
    note: 'Recheck April 30 and May 1; confirm qualification and current roster.',
  },
  {
    id: 'CK21',
    authority: 'wisconsin_ethics',
    whenLocal: '2027-12-01',
    timezone: 'America/Chicago',
    scope: 'ml11_local_cf1l_transition',
    note: 'Do not redirect 2027 spring local CF-1L monitoring to Ethics before Dec 1, 2027.',
  },
]);

export type WiNoncandidacyDateType =
  'filed' | 'received' | 'notice' | 'posted' | 'signed' | 'as_of' | 'memo' | 'unknown';

export type WiNoncandidacyTiming =
  | 'timely_individual'
  | 'notice_by_cutoff_verify_receipt'
  | 'same_day_clock_missing'
  | 'date_unresolved'
  | 'explicit_no_extension';

export type WiNoncandidacyReceipt = {
  readonly authorityKey: string;
  readonly officeSlug: string;
  readonly role: string;
  readonly position: string | null;
  readonly electionDate: string;
  readonly incumbentName: string;
  readonly date: string | null;
  readonly dateType: WiNoncandidacyDateType;
  readonly timing: WiNoncandidacyTiming;
  readonly sourceUrl: string;
  readonly nonbinding: true;
  readonly supersededByLaterFiling: boolean;
  readonly supersededOn: string | null;
};

/**
 * Classifies an EL-163 Notification of Noncandidacy receipt against the holiday-rolled
 * December 28, 2026 17:00 CT cutoff (`CK01`). Distinguishes legal receipt/filing dates from
 * posting dates, signing dates, and memos, and respects explicit `no_extension` notices (Cassville).
 */
export function classifyWiNoncandidacyReceipt(input: {
  readonly authorityKey: string;
  readonly officeSlug: string;
  readonly role: string;
  readonly position?: string | null;
  readonly electionDate?: string;
  readonly incumbentName: string;
  readonly date: string | null;
  readonly dateType: WiNoncandidacyDateType;
  readonly explicitNoExtension?: boolean;
  readonly sourceUrl: string;
  readonly laterFilingDate?: string | null;
}): WiNoncandidacyReceipt {
  const cutoffDate = '2026-12-28';
  let timing: WiNoncandidacyTiming;

  if (input.explicitNoExtension === true) {
    timing = 'explicit_no_extension';
  } else if (
    input.date === null ||
    input.dateType === 'signed' ||
    input.dateType === 'memo' ||
    input.dateType === 'unknown'
  ) {
    timing = 'date_unresolved';
  } else if (input.date === cutoffDate) {
    timing = 'same_day_clock_missing';
  } else if (
    input.date < cutoffDate &&
    (input.dateType === 'filed' || input.dateType === 'received')
  ) {
    timing = 'timely_individual';
  } else if (input.date < cutoffDate) {
    timing = 'notice_by_cutoff_verify_receipt';
  } else {
    timing = 'date_unresolved';
  }

  const superseded =
    input.laterFilingDate !== undefined &&
    input.laterFilingDate !== null &&
    input.laterFilingDate !== '';

  return {
    authorityKey: input.authorityKey,
    officeSlug: input.officeSlug,
    role: clean(input.role),
    position:
      input.position !== undefined && input.position !== null
        ? clean(input.position) || null
        : null,
    electionDate: input.electionDate ?? WI_SPRING_2027_ELECTION_DATE,
    incumbentName: clean(input.incumbentName),
    date: input.date,
    dateType: input.dateType,
    timing,
    sourceUrl: input.sourceUrl,
    nonbinding: true,
    supersededByLaterFiling: superseded,
    supersededOn: superseded ? (input.laterFilingDate ?? null) : null,
  };
}

export type WiConditionalExtensionDecision = {
  readonly officeSlug: string;
  readonly extensionApplies: boolean;
  readonly deadlineLocal: '2027-01-08T17:00' | null;
  readonly appliesToIncumbent: false;
  readonly appliesToOtherEligibleCandidates: boolean;
  readonly reason: string;
};

/**
 * Evaluates Wisconsin's conditional 72-hour nomination-paper extension (`CK04`, Jan 8, 2027 17:00 CT).
 * Applies ONLY when:
 * - The authority uses nomination papers (not caucus, or separate caucus rule);
 * - No explicit `no_extension` notice applies;
 * - A clerk confirms an expiring incumbent failed to file BOTH timely EL-163 AND qualifying papers;
 * - On an at-large multi-seat board, only when the triggering failure occurs (never blanket extension
 *   when an incumbent files timely);
 * - NEVER extends eligibility for the non-filing incumbent themselves.
 */
export function evaluateWiConditionalExtension(input: {
  readonly officeSlug: string;
  readonly track: 'nomination_papers' | 'caucus';
  readonly clerkConfirmedFailureOfBothNoncandidacyAndPapers: boolean;
  readonly explicitNoExtensionPrinted?: boolean;
}): WiConditionalExtensionDecision {
  if (input.explicitNoExtensionPrinted === true) {
    return {
      officeSlug: input.officeSlug,
      extensionApplies: false,
      deadlineLocal: null,
      appliesToIncumbent: false,
      appliesToOtherEligibleCandidates: false,
      reason: 'local notice explicitly rules out an extension for this position',
    };
  }
  if (input.track !== 'nomination_papers') {
    return {
      officeSlug: input.officeSlug,
      extensionApplies: false,
      deadlineLocal: null,
      appliesToIncumbent: false,
      appliesToOtherEligibleCandidates: false,
      reason:
        'caucus track follows CK11 relative five-day rule rather than CK04 January 8 paper extension',
    };
  }
  if (!input.clerkConfirmedFailureOfBothNoncandidacyAndPapers) {
    return {
      officeSlug: input.officeSlug,
      extensionApplies: false,
      deadlineLocal: null,
      appliesToIncumbent: false,
      appliesToOtherEligibleCandidates: false,
      reason:
        'requires direct clerk confirmation that an expiring incumbent missed both EL-163 and qualifying papers',
    };
  }
  return {
    officeSlug: input.officeSlug,
    extensionApplies: true,
    deadlineLocal: '2027-01-08T17:00',
    appliesToIncumbent: false,
    appliesToOtherEligibleCandidates: true,
    reason: 'confirmed 72-hour extension for other eligible candidates on this office only',
  };
}

/** Exact normalized Wisconsin position matcher: District 1 NEVER matches District 10; blank seat NEVER breaks a tie. */
export function matchWiExactPosition(
  expectedPosition: string | null,
  observedPosition: string | null,
): boolean {
  const norm = (s: string | null): string | null => {
    if (s === null) return null;
    const c = clean(s)
      .toLowerCase()
      .replace(/\b0+(\d+)\b/gu, '$1');
    return c === '' ? null : c;
  };
  const a = norm(expectedPosition);
  const b = norm(observedPosition);
  if (a === null || b === null) return false;
  return a === b;
}

export type WiLocalCandidateStage =
  | 'incumbent_only'
  | 'declared'
  | 'declared_with_papers'
  | 'pending'
  | 'met_requirements'
  | 'ballot_access_approved'
  | 'office_unresolved_hold';

export type WiLocalCandidateRecord = {
  readonly clerkKey: string;
  readonly officeSlug: string | null;
  readonly officeTitle: string | null;
  readonly position: string | null;
  readonly candidateName: string;
  readonly electionDate: string;
  readonly registrationDate: string | null;
  readonly declarationDate: string | null;
  readonly nominationDate: string | null;
  readonly validSignatures: number | null;
  readonly stage: WiLocalCandidateStage;
  readonly malformedDates: readonly string[];
  readonly sourceUrl: string;
};

export type WiNeenahRowToken = {
  readonly text: string;
  readonly x: number;
  readonly y: number;
  readonly page: number;
};

const MDY_RE = /^(\d{1,2})\/(\d{1,2})\/(20\d{2})$/u;
const ISO_RE = /^20\d{2}-\d{2}-\d{2}$/u;

/** Parses a valid WI clerk date (`MM/DD/YYYY` or `YYYY-MM-DD`) and flags malformed strings like `1216/2026`. */
export function parseWiClerkDateStrict(raw: string): {
  readonly iso: string | null;
  readonly malformed: boolean;
} {
  const s = clean(raw);
  if (s === '' || s === '-' || s === '--') return { iso: null, malformed: false };
  if (ISO_RE.test(s)) return { iso: s, malformed: false };
  const mdy = MDY_RE.exec(s);
  if (mdy !== null) {
    const m = Number(mdy[1]);
    const d = Number(mdy[2]);
    const y = Number(mdy[3]);
    if (m >= 1 && m <= 12 && d >= 1 && d <= 31) {
      const iso = `${String(y)}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      return { iso, malformed: false };
    }
  }
  return { iso: null, malformed: true };
}

/**
 * Reconstructs Neenah-style x/y coordinate candidate tables (anchors around x=20 Name, x=531
 * Registration, x=615 Nomination Papers, x=703 Declaration), distinguishing `declared` from
 * `declared_with_papers`, ignoring blank trailing pages, and stripping any personal contact tokens.
 */
export function parseWiCoordinateCandidateTable(input: {
  readonly tokens: readonly WiNeenahRowToken[];
  readonly clerkKey: string;
  readonly officeSlug: string;
  readonly sourceUrl: string;
  readonly anchors?: {
    readonly nameX: number;
    readonly registrationX: number;
    readonly nominationX: number;
    readonly declarationX: number;
  };
}): {
  readonly candidates: readonly WiLocalCandidateRecord[];
  readonly countsByPosition: Readonly<Record<string, number>>;
  readonly silentSubsetLossWarning: boolean;
} {
  const anchors = input.anchors ?? {
    nameX: 20,
    registrationX: 531,
    nominationX: 615,
    declarationX: 703,
  };
  const nonEmpty = input.tokens.filter((t) => clean(t.text) !== '');
  if (nonEmpty.length === 0) {
    return { candidates: [], countsByPosition: {}, silentSubsetLossWarning: false };
  }

  // Group tokens by (page, y within tolerance 4)
  const sorted = [...nonEmpty].sort((a, b) => a.page - b.page || a.y - b.y || a.x - b.x);
  const rows: WiNeenahRowToken[][] = [];
  for (const tok of sorted) {
    const prev = rows.at(-1);
    const prevFirst = prev?.[0];
    if (
      prev === undefined ||
      prevFirst === undefined ||
      prevFirst.page !== tok.page ||
      Math.abs(prevFirst.y - tok.y) > 4
    ) {
      rows.push([tok]);
    } else {
      prev.push(tok);
    }
  }

  const colOf = (x: number): 'name' | 'registration' | 'nomination' | 'declaration' => {
    const entries: readonly ['name' | 'registration' | 'nomination' | 'declaration', number][] = [
      ['name', anchors.nameX],
      ['registration', anchors.registrationX],
      ['nomination', anchors.nominationX],
      ['declaration', anchors.declarationX],
    ];
    let best: 'name' | 'registration' | 'nomination' | 'declaration' = 'name';
    let dist = Number.POSITIVE_INFINITY;
    for (const [k, cx] of entries) {
      const d = Math.abs(x - cx);
      if (d < dist) {
        dist = d;
        best = k;
      }
    }
    return best;
  };

  const candidates: WiLocalCandidateRecord[] = [];
  const countsByPosition: Record<string, number> = {};
  let currentPosition: string | null = null;

  for (const rowTokens of rows) {
    const joined = clean(rowTokens.map((t) => t.text).join(' '));
    if (looksPersonal(joined)) continue;

    const distHeading = /^(?:Aldermanic\s+)?District\s+(\d+)\b/iu.exec(joined);
    if (distHeading?.[1] !== undefined) {
      currentPosition = `district ${String(Number(distHeading[1]))}`;
      continue;
    }
    if (/^(?:candidate\s+name|name\s+registration|spring\s+election|updated)/iu.test(joined)) {
      continue;
    }

    const cols = {
      name: [] as string[],
      registration: [] as string[],
      nomination: [] as string[],
      declaration: [] as string[],
    };
    for (const tok of rowTokens) {
      cols[colOf(tok.x)].push(clean(tok.text));
    }

    const name = clean(cols.name.join(' '));
    if (name === '' || looksPersonal(name) || name.split(/\s+/u).length < 2) continue;

    const reg = parseWiClerkDateStrict(cols.registration.join(' '));
    const nom = parseWiClerkDateStrict(cols.nomination.join(' '));
    const dec = parseWiClerkDateStrict(cols.declaration.join(' '));
    const malformedDates: string[] = [];
    if (reg.malformed) malformedDates.push(clean(cols.registration.join(' ')));
    if (nom.malformed) malformedDates.push(clean(cols.nomination.join(' ')));
    if (dec.malformed) malformedDates.push(clean(cols.declaration.join(' ')));

    const stage: WiLocalCandidateStage =
      nom.iso !== null ? 'declared_with_papers' : dec.iso !== null ? 'declared' : 'pending';

    if (currentPosition !== null) {
      countsByPosition[currentPosition] = (countsByPosition[currentPosition] ?? 0) + 1;
    }

    candidates.push({
      clerkKey: input.clerkKey,
      officeSlug: input.officeSlug,
      officeTitle: currentPosition !== null ? `Alderperson, ${currentPosition}` : 'Alderperson',
      position: currentPosition,
      candidateName: name,
      electionDate: WI_SPRING_2027_ELECTION_DATE,
      registrationDate: reg.iso,
      declarationDate: dec.iso,
      nominationDate: nom.iso,
      validSignatures: null,
      stage,
      malformedDates,
      sourceUrl: input.sourceUrl,
    });
  }

  return {
    candidates,
    countsByPosition,
    silentSubsetLossWarning: nonEmpty.length > 0 && candidates.length === 0,
  };
}

// --- Judicial Ethics (SEI) & Joint Municipal Court Constituent Routing (CR-51) ----------------

export type WiJointCourtConstituent = {
  readonly courtTemplate: string;
  readonly canonicalTitle: string;
  readonly ethicsAlias: string;
  readonly seatCount: 1;
  readonly proposed: boolean;
  readonly members: readonly {
    readonly censusKey: string;
    readonly name: string;
    readonly kind: 'city' | 'township';
    readonly county: string;
  }[];
};

/**
 * Verified constituent routing for the three Wisconsin joint municipal courts highlighted in CR-51:
 * 1. Proposed Somers Joint Municipal Court (ONE joint seat spanning Somers village + Somers town)
 * 2. Eastern Columbia County Joint Municipal Court (14 constituents including Columbus city)
 * 3. Suamico Area Joint Municipal Court (Chase town + Little Suamico town in Oconto + Suamico village in Brown)
 */
export const WI_JOINT_COURT_CONSTITUENTS: readonly WiJointCourtConstituent[] = Object.freeze([
  {
    courtTemplate: 'proposed-municipal-judge-joint-somers',
    canonicalTitle: 'Municipal Judge, Somers Joint Municipal Court',
    ethicsAlias: 'Kenosha County (Village and Town of Somers)',
    seatCount: 1,
    proposed: true,
    members: [
      {
        censusKey: 'census:244848',
        name: 'Somers village',
        kind: 'city',
        county: 'Kenosha County',
      },
      {
        censusKey: 'census:205696',
        name: 'Somers town',
        kind: 'township',
        county: 'Kenosha County',
      },
    ],
  },
  {
    courtTemplate: 'municipal-judge-joint-eastern-columbia-county-joint',
    canonicalTitle: 'Municipal Judge, Eastern Columbia County Joint Municipal Court',
    ethicsAlias:
      'Columbia County (City of Lodi, City of Columbus, Villages of Arlington, Cambria, Fall River, Friesland, Pardeeville, Poynette, Randolph, Rio and Wyocena, Towns of Columbus, Dekorra, Lodi)',
    seatCount: 1,
    proposed: false,
    members: [
      { censusKey: 'census:177106', name: 'Lodi city', kind: 'city', county: 'Columbia County' },
      {
        censusKey: 'census:177104',
        name: 'Columbus city',
        kind: 'city',
        county: 'Columbia County',
      },
      {
        censusKey: 'census:177108',
        name: 'Poynette village',
        kind: 'city',
        county: 'Columbia County',
      },
      {
        censusKey: 'census:115051',
        name: 'Fall River village',
        kind: 'city',
        county: 'Columbia County',
      },
      { censusKey: 'census:177109', name: 'Rio village', kind: 'city', county: 'Columbia County' },
      {
        censusKey: 'census:205647',
        name: 'Cambria village',
        kind: 'city',
        county: 'Columbia County',
      },
      {
        censusKey: 'census:205648',
        name: 'Friesland village',
        kind: 'city',
        county: 'Columbia County',
      },
      {
        censusKey: 'census:177128',
        name: 'Randolph village',
        kind: 'city',
        county: 'Dodge County',
      },
      {
        censusKey: 'census:177107',
        name: 'Pardeeville village',
        kind: 'city',
        county: 'Columbia County',
      },
      {
        censusKey: 'census:177375',
        name: 'Dekorra town',
        kind: 'township',
        county: 'Columbia County',
      },
      {
        censusKey: 'census:191855',
        name: 'Lodi town',
        kind: 'township',
        county: 'Columbia County',
      },
      {
        censusKey: 'census:177103',
        name: 'Arlington village',
        kind: 'city',
        county: 'Columbia County',
      },
      {
        censusKey: 'census:177374',
        name: 'Columbus town',
        kind: 'township',
        county: 'Columbia County',
      },
      {
        censusKey: 'census:177110',
        name: 'Wyocena village',
        kind: 'city',
        county: 'Columbia County',
      },
    ],
  },
  {
    courtTemplate: 'municipal-judge-joint-suamico-area-joint',
    canonicalTitle: 'Municipal Judge, Suamico Area Joint Municipal Court',
    ethicsAlias: 'Brown and Oconto Counties (Village and Town of Suamico, Town of Chase)',
    seatCount: 1,
    proposed: false,
    members: [
      { censusKey: 'census:177597', name: 'Chase town', kind: 'township', county: 'Oconto County' },
      {
        censusKey: 'census:177600',
        name: 'Little Suamico town',
        kind: 'township',
        county: 'Oconto County',
      },
      { censusKey: 'census:214806', name: 'Suamico village', kind: 'city', county: 'Brown County' },
    ],
  },
]);

export type WiEthicsSeiRowInput = {
  readonly filerName: string;
  readonly status: 'I' | 'C';
  readonly seiDate: string | null;
  readonly postDescription: string;
  readonly workbookHeadingYear: number;
};

export type WiEthicsSeiEvaluation = {
  readonly singletonIncumbents: readonly {
    readonly courtKey: string;
    readonly filerName: string;
    readonly seiDate: string | null;
    readonly provesBallotAccess: false;
  }[];
  readonly doubleIncumbentConflicts: readonly {
    readonly courtKey: string;
    readonly incumbents: readonly string[];
    readonly status: 'ambiguous_double_incumbent';
  }[];
  readonly challengers: readonly {
    readonly courtKey: string;
    readonly filerName: string;
    readonly seiDate: string | null;
    readonly provesBallotAccess: false;
    readonly seatedAsIncumbent: false;
  }[];
  readonly excludedReserveCount: number;
  readonly unmappedPosts: readonly {
    readonly postDescription: string;
    readonly filerName: string;
  }[];
  readonly april2027InferredFromHeadingAlone: false;
};

const JOINT_ALIAS_LOOKUP = new Map<string, string>(
  WI_JOINT_COURT_CONSTITUENTS.map((c) => [c.ethicsAlias.toLowerCase(), c.courtTemplate]),
);

/**
 * Evaluates Wisconsin Ethics Commission municipal-judge SEI rows strictly separately from local
 * candidate ballot filings:
 * - Excludes `Municipal Court Reserve Judge`;
 * - Preserves all double-incumbent courts as explicit `ambiguous_double_incumbent` conflicts;
 * - Keeps challengers (`C`) out of seated incumbents and retains unmapped-post leads (never dropping
 *   them silently);
 * - Never treats `I`, `C`, or `seiDate` alone as ballot access, and never infers an April 2027
 *   election from a 2027 workbook heading (Verona Nov 3, 2026 special remainder regression guard).
 */
export function evaluateWiJudicialEthicsRows(
  rows: readonly WiEthicsSeiRowInput[],
): WiEthicsSeiEvaluation {
  const byCourt = new Map<string, WiEthicsSeiRowInput[]>();
  const unmappedPosts: { readonly postDescription: string; readonly filerName: string }[] = [];
  let excludedReserveCount = 0;

  for (const row of rows) {
    const post = clean(row.postDescription);
    const name = clean(row.filerName);
    if (post === '' || name === '' || looksPersonal(name)) continue;

    if (/^municipal\s+court\s+reserve\s+judge$/iu.test(post)) {
      excludedReserveCount += 1;
      continue;
    }

    const jointTemplate = JOINT_ALIAS_LOOKUP.get(post.toLowerCase());
    let courtKey: string | null = jointTemplate ?? null;

    if (courtKey === null) {
      // Single municipality format: "City of Verona" / "Verona, City of" / "Town of Burlington"
      const suffix = /^([^(),/]+),\s*(City|Village|Town)\s+of$/iu.exec(post);
      const prefix = /^(City|Village|Town)\s+of\s+([^(),/]+)$/iu.exec(post);
      const rawPlace = suffix?.[1] ?? prefix?.[2];
      const rawKind = suffix?.[2] ?? prefix?.[1];
      if (rawPlace !== undefined && rawKind !== undefined) {
        courtKey = `single:${rawKind.toLowerCase()}:${clean(rawPlace).toLowerCase()}`;
      }
    }

    if (courtKey === null) {
      unmappedPosts.push({ postDescription: post, filerName: name });
      // Retain unmapped challenger/incumbent under its normalized post label so it is never silently lost.
      courtKey = `unmapped:${post.toLowerCase()}`;
    }

    const list = byCourt.get(courtKey) ?? [];
    list.push(row);
    byCourt.set(courtKey, list);
  }

  const singletonIncumbents: WiEthicsSeiEvaluation['singletonIncumbents'][number][] = [];
  const doubleIncumbentConflicts: WiEthicsSeiEvaluation['doubleIncumbentConflicts'][number][] = [];
  const challengers: WiEthicsSeiEvaluation['challengers'][number][] = [];

  for (const [courtKey, entries] of byCourt.entries()) {
    const incs = entries.filter((e) => e.status === 'I');
    const chals = entries.filter((e) => e.status === 'C');

    for (const c of chals) {
      challengers.push({
        courtKey,
        filerName: clean(c.filerName),
        seiDate: c.seiDate,
        provesBallotAccess: false,
        seatedAsIncumbent: false,
      });
    }

    if (incs.length === 1 && incs[0] !== undefined) {
      singletonIncumbents.push({
        courtKey,
        filerName: clean(incs[0].filerName),
        seiDate: incs[0].seiDate,
        provesBallotAccess: false,
      });
    } else if (incs.length > 1) {
      doubleIncumbentConflicts.push({
        courtKey,
        incumbents: incs.map((i) => clean(i.filerName)),
        status: 'ambiguous_double_incumbent',
      });
    }
  }

  return {
    singletonIncumbents,
    doubleIncumbentConflicts,
    challengers,
    excludedReserveCount,
    unmappedPosts,
    april2027InferredFromHeadingAlone: false,
  };
}
