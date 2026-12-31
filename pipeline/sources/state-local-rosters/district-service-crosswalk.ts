// Cross-state special-district crosswalk, ex-officio control-body classification, county
// disambiguation, document-edition freshness guards, resignation event tracking, and election-stage
// evidence classification (CR-22).
//
// Shared helper module imported by special-district roster readers (WI lake districts, Rural Water
// Impact boards). Pure functions; emits no rows directly and holds no personal contact data.
import { isIsoDate, parseMonthDayYear, parseSlashDate, words } from './types.ts';

export type ExOfficioClassification =
  | {
      readonly kind: 'ex_officio_municipal';
      readonly separateElectedSeats: 0;
      readonly createSeparateElection: false;
      readonly governingMunicipalRole: string | null;
      readonly reason: string;
    }
  | {
      readonly kind: 'separate_elected_board';
      readonly separateElectedSeats: number | null;
      readonly createSeparateElection: true;
      readonly governingMunicipalRole: null;
      readonly reason: string;
    }
  | {
      readonly kind: 'method_unknown';
      readonly separateElectedSeats: null;
      readonly createSeparateElection: false;
      readonly governingMunicipalRole: null;
      readonly reason: string;
    };

const EX_OFFICIO_PATTERNS: readonly { readonly pattern: RegExp; readonly role: string }[] = [
  {
    pattern:
      /\b(?:alder(?:persons?|men|women)|common\s+council|city\s+council)\b[^.\n]{0,90}\b(?:serve(?:s|d)?|act(?:s|ing)?|sit(?:s)?|designated|identified)\s+as\s+(?:the\s+)?(?:board\s+of\s+)?(?:lake\s+)?commissioners?\b/iu,
    role: 'Alderperson / City Council',
  },
  {
    pattern:
      /\b(?:board\s+of\s+)?(?:lake\s+)?commissioners?\b[^.\n]{0,80}\b(?:consist(?:s|ing)?\s+of|are|composed\s+of)\s+(?:the\s+)?(?:city\s+)?(?:alder(?:persons?|men|women)|common\s+council|city\s+council|town\s+board|village\s+board)\b/iu,
    role: 'Municipal Governing Body',
  },
  {
    pattern:
      /\b(?:ex[- ]officio\s+(?:commissioners?|board|municipal\s+board)|duties\s+attached\s+to\s+(?:an?\s+)?elected\s+(?:city|municipal|town|village)\s+role|town\s+board\s+serves\s+as\s+(?:the\s+)?(?:district\s+)?board)\b/iu,
    role: 'Ex-Officio Municipal Role',
  },
];

const SEPARATE_ELECTED_RE =
  /\b(?:elected\s+(?:commissioners?|directors?|trustees?|board\s+members?)|electors?\s+at\s+(?:the\s+)?annual\s+meeting|separate\s+elected\s+board|directly\s+elected\s+board)\b/iu;

/**
 * Classifies whether a special district's controlling body is an ex-officio municipal body (such as
 * City of Antigo alderpersons serving as D0201 lake district commissioners) vs a separate elected
 * board. Ex-officio municipal control bodies yield ZERO separate elected seats and never create a
 * duplicate election.
 */
export function classifyExOfficioControlBody(input: {
  readonly text: string;
  readonly explicitElectedSeats?: number | null;
}): ExOfficioClassification {
  const cleaned = words(input.text);
  if (cleaned === '') {
    return {
      kind: 'method_unknown',
      separateElectedSeats: null,
      createSeparateElection: false,
      governingMunicipalRole: null,
      reason: 'no governance text supplied',
    };
  }

  for (const entry of EX_OFFICIO_PATTERNS) {
    if (entry.pattern.test(cleaned)) {
      return {
        kind: 'ex_officio_municipal',
        separateElectedSeats: 0,
        createSeparateElection: false,
        governingMunicipalRole: entry.role,
        reason: `ex-officio municipal governing body (${entry.role}); no separate elected seats`,
      };
    }
  }

  if (SEPARATE_ELECTED_RE.test(cleaned)) {
    const seats =
      input.explicitElectedSeats !== undefined &&
      input.explicitElectedSeats !== null &&
      Number.isInteger(input.explicitElectedSeats) &&
      input.explicitElectedSeats > 0
        ? input.explicitElectedSeats
        : null;
    return {
      kind: 'separate_elected_board',
      separateElectedSeats: seats,
      createSeparateElection: true,
      governingMunicipalRole: null,
      reason: 'source establishes separate directly elected district board',
    };
  }

  return {
    kind: 'method_unknown',
    separateElectedSeats: null,
    createSeparateElection: false,
    governingMunicipalRole: null,
    reason: 'governance method unconfirmed; cannot infer separate elected seats from tax status',
  };
}

export type DistrictGeographyCandidate = {
  readonly id: string;
  readonly taxCode?: string | null;
  readonly name: string;
  readonly state: string;
  readonly counties: readonly string[];
  readonly municipalities?: readonly string[];
};

export type DistrictDisambiguationQuery = {
  readonly name: string;
  readonly state: string;
  readonly counties: readonly string[];
  readonly municipalities?: readonly string[];
  readonly taxCode?: string | null;
};

export type DistrictDisambiguationResult<T extends DistrictGeographyCandidate> =
  | {
      readonly kind: 'matched';
      readonly candidate: T;
      readonly matchedCounties: readonly string[];
      readonly matchedMunicipalities: readonly string[];
    }
  | {
      readonly kind: 'county_conflict';
      readonly candidates: readonly T[];
      readonly reason: string;
    }
  | {
      readonly kind: 'ambiguous';
      readonly candidates: readonly T[];
      readonly reason: string;
    }
  | {
      readonly kind: 'not_found';
      readonly reason: string;
    };

function normalizeGeoToken(raw: string): string {
  return words(raw)
    .toLowerCase()
    .replace(/\b(?:county|co\.?|town\s+of|city\s+of|village\s+of|township|twp\.?)\b/gu, ' ')
    .replace(/[^a-z0-9\s]/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
}

function normalizeDistrictStem(raw: string): string {
  return words(raw)
    .toLowerCase()
    .replaceAll('&', ' and ')
    .replace(
      /\b(?:public\s+inland\s+)?lake\s+(?:protection\s+(?:and\s+)?rehabilitation|rehabilitation|management|improvement|sanitary|community)?\s*district\b/gu,
      'lake',
    )
    .replace(
      /\b(?:special|utility|water|sewer|sanitary|protection|rehabilitation|district|p&r|prd)\b/gu,
      ' ',
    )
    .replace(/[^a-z0-9\s]/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
}

/**
 * Disambiguates same-name districts by county set and municipality list (for example Deer Lake WI
 * D0632 in Lincoln County / Town of Bradley vs D0477 in Waushara County, or Beaver Dam Dodge vs
 * Barron). Never resolves across a conflicting county.
 */
export function disambiguateDistrictByCounty<T extends DistrictGeographyCandidate>(
  query: DistrictDisambiguationQuery,
  candidates: readonly T[],
): DistrictDisambiguationResult<T> {
  const targetState = query.state.trim().toUpperCase();
  const targetStem = normalizeDistrictStem(query.name);
  const targetCounties = new Set(query.counties.map(normalizeGeoToken).filter(Boolean));
  const targetMunis = new Set((query.municipalities ?? []).map(normalizeGeoToken).filter(Boolean));
  const targetTaxCode = query.taxCode ? query.taxCode.trim().toUpperCase() : null;

  const sameState = candidates.filter((c) => c.state.trim().toUpperCase() === targetState);
  const nameMatches = sameState.filter((c) => {
    if (targetTaxCode !== null && c.taxCode && c.taxCode.trim().toUpperCase() === targetTaxCode) {
      return true;
    }
    return normalizeDistrictStem(c.name) === targetStem && targetStem !== '';
  });

  if (nameMatches.length === 0) {
    return { kind: 'not_found', reason: `no ${targetState} candidate matching "${query.name}"` };
  }

  // If explicit counties were provided, require at least one overlapping county.
  if (targetCounties.size > 0) {
    const scored: {
      readonly candidate: T;
      readonly matchedCounties: string[];
      readonly matchedMunicipalities: string[];
    }[] = [];

    for (const candidate of nameMatches) {
      const candCounties = candidate.counties.map(normalizeGeoToken).filter(Boolean);
      const matchedCounties = candCounties.filter((c) => targetCounties.has(c));
      if (matchedCounties.length === 0) continue;

      const candMunis = (candidate.municipalities ?? []).map(normalizeGeoToken).filter(Boolean);
      const matchedMunicipalities = candMunis.filter((m) => targetMunis.has(m));
      scored.push({ candidate, matchedCounties, matchedMunicipalities });
    }

    if (scored.length === 0) {
      return {
        kind: 'county_conflict',
        candidates: nameMatches,
        reason: `county mismatch for "${query.name}": expected [${[...targetCounties].join(', ')}]`,
      };
    }

    if (scored.length === 1) {
      const winner = scored[0];
      if (winner === undefined) {
        return { kind: 'not_found', reason: 'unexpected empty match list' };
      }
      return {
        kind: 'matched',
        candidate: winner.candidate,
        matchedCounties: winner.matchedCounties,
        matchedMunicipalities: winner.matchedMunicipalities,
      };
    }

    // Break ties by municipality overlap or explicit tax code match.
    if (targetTaxCode !== null) {
      const byTax = scored.filter(
        (s) => s.candidate.taxCode?.trim().toUpperCase() === targetTaxCode,
      );
      if (byTax.length === 1 && byTax[0] !== undefined) {
        return {
          kind: 'matched',
          candidate: byTax[0].candidate,
          matchedCounties: byTax[0].matchedCounties,
          matchedMunicipalities: byTax[0].matchedMunicipalities,
        };
      }
    }

    const withMuni = scored.filter((s) => s.matchedMunicipalities.length > 0);
    if (withMuni.length === 1 && withMuni[0] !== undefined) {
      return {
        kind: 'matched',
        candidate: withMuni[0].candidate,
        matchedCounties: withMuni[0].matchedCounties,
        matchedMunicipalities: withMuni[0].matchedMunicipalities,
      };
    }

    return {
      kind: 'ambiguous',
      candidates: scored.map((s) => s.candidate),
      reason: `multiple ${targetState} candidates match "${query.name}" in the same county set`,
    };
  }

  if (nameMatches.length === 1 && nameMatches[0] !== undefined) {
    return {
      kind: 'matched',
      candidate: nameMatches[0],
      matchedCounties: [],
      matchedMunicipalities: [],
    };
  }

  return {
    kind: 'ambiguous',
    candidates: nameMatches,
    reason: `multiple ${targetState} candidates match "${query.name}" without county filter`,
  };
}

export type DocumentEditionFreshnessInput = {
  readonly url: string;
  readonly contentText: string;
  /** Explicit printed edition date (`YYYY-MM-DD`, `YYYY-MM`, or `YYYY`) when already extracted. */
  readonly contentEditionDate?: string | null;
  /** Date of an already-accepted edition (`YYYY-MM-DD`, `YYYY-MM`, or `YYYY`). */
  readonly existingEditionDate?: string | null;
  readonly readOn: string;
};

export type DocumentEditionFreshnessResult =
  | {
      readonly accepted: true;
      readonly editionDate: string | null;
      readonly pathYear: number | null;
      readonly contentYear: number | null;
    }
  | {
      readonly accepted: false;
      readonly reason:
        'path_content_date_mismatch' | 'older_than_existing_edition' | 'invalid_read_date';
      readonly editionDate: string | null;
      readonly pathYear: number | null;
      readonly contentYear: number | null;
      readonly detail: string;
    };

function extractUrlPathYear(url: string): number | null {
  try {
    const pathname = new URL(url).pathname;
    const uploadMatch =
      /\/(?:uploads|sites\/\d+|files|media)\/(?:sites\/\d+\/)?(20\d{2})(?:\/(0[1-9]|1[0-2]))?\//iu.exec(
        pathname,
      );
    if (uploadMatch?.[1]) return Number(uploadMatch[1]);
    const pathDate = /\/(20\d{2})\/(0[1-9]|1[0-2])\//u.exec(pathname);
    if (pathDate?.[1]) return Number(pathDate[1]);
    return null;
  } catch {
    return null;
  }
}

function extractFilenameEditionYear(url: string): number | null {
  try {
    const filename = new URL(url).pathname.split('/').pop() ?? '';
    const match =
      /\b(20\d{2})(?:[-_\s]+(?:guide|report|directory|roster|officers|annual|handbook|edition))\b/iu.exec(
        filename,
      );
    return match?.[1] ? Number(match[1]) : null;
  } catch {
    return null;
  }
}

function extractPrintedEditionDate(text: string): string | null {
  const cleaned = words(text);
  const iso = /\b(20\d{2}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01]))\b/u.exec(cleaned);
  if (iso?.[1] && isIsoDate(iso[1])) return iso[1];

  const mdy =
    /\b((?:January|February|March|April|May|June|July|August|September|October|November|December)\s+\d{1,2},\s*20\d{2})\b/iu.exec(
      cleaned,
    );
  if (mdy?.[1]) {
    const parsed = parseMonthDayYear(mdy[1]);
    if (parsed !== null) return parsed;
  }

  const slash = /\b(\d{1,2}\/\d{1,2}\/20\d{2})\b/u.exec(cleaned);
  if (slash?.[1]) {
    const parsed = parseSlashDate(slash[1]);
    if (parsed !== null) return parsed;
  }

  const reportYear =
    /\b(20\d{2})\s+(?:guide\s+report|annual\s+report|directory|officers?|handbook|edition|roster)\b/iu.exec(
      cleaned,
    );
  if (reportYear?.[1]) return reportYear[1];

  return null;
}

function compareEditionDates(a: string, b: string): number {
  const len = Math.min(a.length, b.length);
  const sa = a.slice(0, len);
  const sb = b.slice(0, len);
  if (sa < sb) return -1;
  if (sa > sb) return 1;
  return a.length - b.length;
}

/**
 * Guards against two recurring document-edition traps:
 * 1. Upload-path year mismatches (e.g. Adair `2022 Guide Report` hosted at `/2026/02/2022-Guide-Report.pdf`).
 * 2. Older editions overwriting newer editions (e.g. March 10, 2026 Knox directory vs July 9, 2026).
 */
export function guardDocumentEditionFreshness(
  input: DocumentEditionFreshnessInput,
): DocumentEditionFreshnessResult {
  if (!isIsoDate(input.readOn)) {
    return {
      accepted: false,
      reason: 'invalid_read_date',
      editionDate: null,
      pathYear: null,
      contentYear: null,
      detail: `invalid readOn date: ${input.readOn}`,
    };
  }

  const pathYear = extractUrlPathYear(input.url);
  const filenameYear = extractFilenameEditionYear(input.url);
  const editionDate =
    input.contentEditionDate ??
    extractPrintedEditionDate(input.contentText) ??
    (filenameYear !== null ? String(filenameYear) : null);
  const contentYear = editionDate !== null ? Number(editionDate.slice(0, 4)) : filenameYear;

  if (pathYear !== null && contentYear !== null && pathYear - contentYear >= 2) {
    return {
      accepted: false,
      reason: 'path_content_date_mismatch',
      editionDate,
      pathYear,
      contentYear,
      detail: `URL path year ${String(pathYear)} contradicts printed content edition year ${String(contentYear)}`,
    };
  }

  if (
    input.existingEditionDate !== undefined &&
    input.existingEditionDate !== null &&
    editionDate !== null &&
    compareEditionDates(editionDate, input.existingEditionDate) < 0
  ) {
    return {
      accepted: false,
      reason: 'older_than_existing_edition',
      editionDate,
      pathYear,
      contentYear,
      detail: `edition ${editionDate} is older than existing edition ${input.existingEditionDate}`,
    };
  }

  return {
    accepted: true,
    editionDate,
    pathYear,
    contentYear,
  };
}

export type BoardResignationEventInput = {
  readonly unitKey: string;
  readonly boardName: string;
  readonly minutesDate: string;
  readonly letterReceivedDate: string | null;
  readonly effectiveDate: string | null;
  readonly resignedCount: number;
  readonly temporaryCountyManagement: boolean;
};

export type BoardResignationEventClassification = {
  readonly separateEventKey: string;
  readonly unitKey: string;
  readonly boardName: string;
  readonly minutesDate: string;
  readonly letterReceivedDate: string | null;
  /** Strictly null unless the record states an explicit effective date (never copied from receipt date). */
  readonly effectiveDate: string | null;
  readonly resignedCount: number;
  readonly officesTerminated: false;
  readonly requiresAppointmentRecheck: true;
  readonly vacancyStatus:
    'pending_effective_date_and_appointment_check' | 'confirmed_effective_pending_recheck';
  readonly reason: string;
};

/**
 * Classifies whole-board or multi-member township resignation events (e.g. Thurston County NE
 * Anderson Township `census:186445` and Blackbird Township `census:169964`). Keeps each unit as a
 * separate event, never treats letter receipt date as the effective resignation date, and never
 * marks offices terminated merely because the county temporarily manages obligations.
 */
export function classifyBoardResignationEvent(
  input: BoardResignationEventInput,
): BoardResignationEventClassification {
  const effective =
    input.effectiveDate !== null && isIsoDate(input.effectiveDate) ? input.effectiveDate : null;
  const vacancyStatus =
    effective === null
      ? 'pending_effective_date_and_appointment_check'
      : 'confirmed_effective_pending_recheck';
  const countyNote = input.temporaryCountyManagement
    ? 'temporary county management of obligations does not terminate offices; '
    : '';
  const effectiveNote =
    effective === null
      ? 'letter receipt date is not an effective date; recheck appointments before asserting present vacancies'
      : `effective ${effective}; recheck subsequent appointments before asserting present vacancies`;

  return {
    separateEventKey: `${input.unitKey}|resignation|${input.minutesDate}`,
    unitKey: input.unitKey,
    boardName: words(input.boardName),
    minutesDate: input.minutesDate,
    letterReceivedDate: input.letterReceivedDate,
    effectiveDate: effective,
    resignedCount: input.resignedCount,
    officesTerminated: false,
    requiresAppointmentRecheck: true,
    vacancyStatus,
    reason: `${countyNote}${effectiveNote}`,
  };
}

export type ElectionStageKind =
  | 'sample_ballot'
  | 'primary_canvass'
  | 'draft_minutes'
  | 'election_notice'
  | 'approved_minutes_or_canvass';

export type ElectionStageEvidenceInput = {
  readonly title: string;
  readonly bodyText: string;
  readonly isApproved?: boolean;
};

export type ElectionStageEvidenceClassification = {
  readonly stage: ElectionStageKind;
  readonly infersWinners: boolean;
  readonly promotesHolders: boolean;
  readonly separateFromGeneral: boolean;
  readonly requiresApprovalOrRoll: boolean;
  readonly hasMediatedStagger: boolean;
  readonly reason: string;
};

/**
 * Classifies election-stage documents so sample ballots (e.g. Butler NE Alexis Township), primary
 * canvasses (Lyon KS), draft annual minutes (Round Lake WI), and election notices never promote
 * unconfirmed winners or overwrite approved organizational rolls.
 */
export function classifyElectionStageEvidence(
  input: ElectionStageEvidenceInput,
): ElectionStageEvidenceClassification {
  const combined = words(`${input.title} ${input.bodyText}`);
  const hasMediatedStagger =
    /\b(?:mediated\s+(?:initial\s+)?stagger|tie[- ]?break(?:er)?|equal\s+votes?|25\s+votes?\s+each)\b/iu.test(
      combined,
    );

  if (/\bsample\s+ballot\b/iu.test(combined)) {
    return {
      stage: 'sample_ballot',
      infersWinners: false,
      promotesHolders: false,
      separateFromGeneral: false,
      requiresApprovalOrRoll: true,
      hasMediatedStagger,
      reason:
        'sample ballot names candidates only; track canvass, qualification, and org meeting separately',
    };
  }

  if (/\bprimary\s+(?:election\s+)?(?:canvass|results?|abstract)\b/iu.test(combined)) {
    return {
      stage: 'primary_canvass',
      infersWinners: false,
      promotesHolders: false,
      separateFromGeneral: true,
      requiresApprovalOrRoll: true,
      hasMediatedStagger,
      reason: 'primary canvass must remain separate from general election results',
    };
  }

  if (
    input.isApproved === false ||
    /\b(?:draft\s+minutes|unapproved\s+minutes|q[1-4]\s+draft)\b/iu.test(combined)
  ) {
    return {
      stage: 'draft_minutes',
      infersWinners: false,
      promotesHolders: false,
      separateFromGeneral: false,
      requiresApprovalOrRoll: true,
      hasMediatedStagger,
      reason:
        'draft minutes cannot promote holders alone; wait for approved minutes or confirmed board roll',
    };
  }

  if (
    /\b(?:meeting\s+notice|election\s+notice|notice\s+of\s+(?:annual\s+)?(?:meeting|election)|calls?\s+(?:a|an)\s+[\w\s]{0,20}\s+election)\b/iu.test(
      combined,
    ) &&
    !/\b(?:approved\s+minutes|certified\s+(?:general\s+)?canvass|official\s+canvass)\b/iu.test(
      combined,
    )
  ) {
    return {
      stage: 'election_notice',
      infersWinners: false,
      promotesHolders: false,
      separateFromGeneral: false,
      requiresApprovalOrRoll: true,
      hasMediatedStagger,
      reason: 'election notice keeps result unresolved until a later approved record',
    };
  }

  return {
    stage: 'approved_minutes_or_canvass',
    infersWinners: true,
    promotesHolders: true,
    separateFromGeneral: false,
    requiresApprovalOrRoll: false,
    hasMediatedStagger,
    reason: 'approved minutes or certified general canvass can confirm elected holders',
  };
}

const EXCLUDED_SPECIAL_DISTRICT_ROLE_RE =
  /\b(?:non[- ]?voting\s+staff|non[- ]?voting\s+(?:member|treasurer|secretary|advisor)|municipal\s+representative|town\s+(?:board\s+)?(?:representative|appointee|delegate)|county\s+(?:board\s+)?(?:representative|appointee|delegate)|village\s+(?:representative|appointee|delegate)|lake\s+manager|administrative\s+assistant|bookkeeper|recording\s+secretary|district\s+staff)\b/iu;

/**
 * True when a role/notes entry represents an excluded municipal representative or explicitly
 * nonvoting staff member (e.g., Silver Lake WI municipal representative repeated as secretary, or
 * Buckatabon nonvoting staff). When `municipalRepresentativeNames` is supplied, any person listed
 * as a municipal representative is excluded from ALL elected assignments on that board even when
 * repeated under an officer title like Secretary.
 */
export function isExcludedSpecialDistrictRole(
  roleText: string,
  personName?: string | null,
  municipalRepresentativeNames?: ReadonlySet<string>,
): boolean {
  if (EXCLUDED_SPECIAL_DISTRICT_ROLE_RE.test(words(roleText))) return true;
  if (personName && municipalRepresentativeNames && municipalRepresentativeNames.size > 0) {
    const key = words(personName).toLowerCase();
    if (municipalRepresentativeNames.has(key)) return true;
  }
  return false;
}

const SUBDISTRICT_SEAT_RE =
  /\b(sub-?district|division|ward|zone|precinct|district|area|seat|position)\s*(?:#|no\.?\s*)?(\d+[A-Z]?)\b/iu;

/**
 * Extracts a normalized subdistrict/division/ward/zone seat label from a board Position column
 * (e.g., `"Director - Subdistrict 2"` -> `"Subdistrict 2"`, `"Sub-District #4"` -> `"Subdistrict 4"`).
 * Returns `null` when no explicit subdistrict/seat number is printed.
 */
export function extractSubdistrictSeat(rawPosition: string): string | null {
  const cleaned = words(rawPosition);
  const match = SUBDISTRICT_SEAT_RE.exec(cleaned);
  if (!match?.[1] || !match[2]) return null;
  const rawKind = match[1].toLowerCase().replace('-', '');
  const labelKind =
    rawKind === 'subdistrict' ? 'Subdistrict' : rawKind.charAt(0).toUpperCase() + rawKind.slice(1);
  return `${labelKind} ${match[2].toUpperCase()}`;
}
