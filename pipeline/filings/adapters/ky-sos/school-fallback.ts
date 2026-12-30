// Kentucky statewide school-board eMeeting fallback router, crosswalk validator, and turnover
// guard (CR-39). Covers all 171 Part 7 Kentucky school units (69 original wave5 agencies + 102
// statewide extension agencies = 651 office keys), routing weak or empty first-page grids to
// official district board sites and county clerk filing records first while preserving
// independent-vs-county filing isolation and strict turnover proof rules.

export const KY_EMEETING_BASE_URL = 'https://members.ksba.org/eMeeting/Public';
export const KY_EMEETING_GRID_PATH = '/eMeeting/Public/PublicMeetingsGrid_Read';

/** Paths on `members.ksba.org` that must never be crawled or fetched (host load/access rules). */
export const KY_EMEETING_FORBIDDEN_PATHS: readonly string[] = Object.freeze([
  '/eMeeting/Reports',
  '/eMeeting/PublicMinutes',
  '/eMeeting/AgendaItemAttachment',
  '/eMeeting/Account',
]);

/** Raceland-Worthington review key held until county crosswalk & OS-SE-03 resolution. */
export const KY_HELD_CROSSWALK_UNIT_KEYS: ReadonlySet<string> = new Set(['census:179660']);

export type KyAgencyFirstPageSignal =
  | 'recent_regular_or_special'
  | 'empty_public_grid'
  | 'older_regular_or_special_only'
  | 'populated_no_eligible_meeting';

export type KyFallbackRoute = 'emeeting_primary' | 'district_site_and_county_clerk';

export type KyAgencyGridRow = {
  readonly meetingId: string;
  readonly meetingDate: string;
  readonly meetingType: string;
  readonly status: string;
};

export type KyAgencyFirstPageClassification = {
  readonly agencyId: number;
  readonly unitKey: string;
  readonly signal: KyAgencyFirstPageSignal;
  readonly route: KyFallbackRoute;
  /** An empty or stale public portal grid NEVER certifies a vacancy. */
  readonly certifiesVacancy: false;
  /** True when the grid returned rows but none matched an eligible regular/special meeting. */
  readonly zeroProgressFallback: boolean;
  /** HTTP 200 on an agency grid never renews the holder-name freshness clock. */
  readonly renewsHolderClock: false;
  readonly latestEligibleDate: string | null;
};

const ELIGIBLE_GRID_TYPE_RE = /\b(?:regular|special|called|organizational)\b/iu;
const EXCLUDED_GRID_TYPE_RE =
  /\b(?:finance\s+corporation|committee|subcommittee|hearing|work\s+session|working\s+session|training|retreat|template)\b/iu;

/**
 * Checks whether a KSBA eMeeting URL stays strictly within allowed public list / meeting paths
 * and avoids the forbidden report, attachment, minutes, and account paths.
 */
export function isAllowedKyEmeetingUrl(rawUrl: string): boolean {
  let u: URL;
  try {
    u = new URL(rawUrl);
  } catch {
    return false;
  }
  if (u.protocol !== 'https:' || u.hostname !== 'members.ksba.org') return false;
  const lowerPath = u.pathname.toLowerCase();
  if (KY_EMEETING_FORBIDDEN_PATHS.some((p) => lowerPath.startsWith(p.toLowerCase()))) {
    return false;
  }
  return (
    lowerPath === '/emeeting/public' ||
    lowerPath === '/emeeting/public/meeting' ||
    lowerPath === '/emeeting/public/publicmeetingsgrid_read'
  );
}

/**
 * Builds the bounded page-1 KSBA public grid request URL (`page=1`, `pageSize=10`, descending
 * meeting date, `isCommittee=False`). Rejects non-positive / non-integer IDs.
 */
export function buildKyAgencyGridUrl(agencyId: number): string {
  if (!Number.isInteger(agencyId) || agencyId <= 0) {
    throw new RangeError(`Invalid Kentucky eMeeting agencyId: ${String(agencyId)}`);
  }
  const params = new URLSearchParams({
    agencyId: String(agencyId),
    isCommittee: 'False',
    page: '1',
    pageSize: '10',
    sort: 'MeetingDate-desc',
  });
  return `${KY_EMEETING_BASE_URL}/PublicMeetingsGrid_Read?${params.toString()}`;
}

/**
 * Classifies one agency's bounded page-1 eMeeting grid response and routes all weak, stale, or
 * empty portals to official district board websites and county clerk filing sources first.
 */
export function classifyKyAgencyFirstPage(input: {
  readonly agencyId: number;
  readonly unitKey: string;
  readonly rows: readonly KyAgencyGridRow[];
  readonly windowStart: string;
  readonly windowEnd: string;
}): KyAgencyFirstPageClassification {
  const publishedRows = input.rows.filter((r) => r.status.trim().toLowerCase() === 'published');
  if (input.rows.length === 0) {
    return {
      agencyId: input.agencyId,
      unitKey: input.unitKey,
      signal: 'empty_public_grid',
      route: 'district_site_and_county_clerk',
      certifiesVacancy: false,
      zeroProgressFallback: false,
      renewsHolderClock: false,
      latestEligibleDate: null,
    };
  }

  const eligibleDates = publishedRows
    .filter(
      (r) =>
        ELIGIBLE_GRID_TYPE_RE.test(r.meetingType) && !EXCLUDED_GRID_TYPE_RE.test(r.meetingType),
    )
    .map((r) => r.meetingDate.slice(0, 10))
    .filter((d) => /^\d{4}-\d{2}-\d{2}$/u.test(d))
    .sort()
    .reverse();

  const latest = eligibleDates[0] ?? null;
  if (latest === null) {
    return {
      agencyId: input.agencyId,
      unitKey: input.unitKey,
      signal: 'populated_no_eligible_meeting',
      route: 'district_site_and_county_clerk',
      certifiesVacancy: false,
      zeroProgressFallback: true,
      renewsHolderClock: false,
      latestEligibleDate: null,
    };
  }

  if (latest >= input.windowStart && latest <= input.windowEnd) {
    return {
      agencyId: input.agencyId,
      unitKey: input.unitKey,
      signal: 'recent_regular_or_special',
      route: 'emeeting_primary',
      certifiesVacancy: false,
      zeroProgressFallback: false,
      renewsHolderClock: false,
      latestEligibleDate: latest,
    };
  }

  return {
    agencyId: input.agencyId,
    unitKey: input.unitKey,
    signal: 'older_regular_or_special_only',
    route: 'district_site_and_county_clerk',
    certifiesVacancy: false,
    zeroProgressFallback: false,
    renewsHolderClock: false,
    latestEligibleDate: latest,
  };
}

export type KyCrosswalkRow = {
  readonly unitKey: string;
  readonly agencyId: number;
  readonly directoryTitle: string;
  readonly publicTitle: string;
  readonly officeKeys: readonly string[];
};

export type KyCrosswalkValidation = {
  readonly valid: boolean;
  readonly unitCount: number;
  readonly officeKeyCount: number;
  readonly duplicateUnitKeys: readonly string[];
  readonly duplicateAgencyIds: readonly number[];
  readonly duplicatePublicTitles: readonly string[];
  readonly titleMismatches: readonly string[];
  readonly heldCrosswalkUnits: readonly string[];
};

function normalizeTitleKey(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, ' ')
    .trim();
}

/**
 * Validates a 1-to-1 Kentucky statewide school agency crosswalk (all 171 units), alerting on
 * duplicate unit keys, duplicate agency IDs, duplicate public titles, or directory/public title
 * mismatches, and keeping held aliases (e.g. Raceland-Worthington) explicitly flagged.
 */
export function validateKyAgencyCrosswalk(rows: readonly KyCrosswalkRow[]): KyCrosswalkValidation {
  const seenUnits = new Set<string>();
  const dupUnits = new Set<string>();
  const seenAgencies = new Set<number>();
  const dupAgencies = new Set<number>();
  const seenTitles = new Set<string>();
  const dupTitles = new Set<string>();
  const titleMismatches: string[] = [];
  const heldCrosswalkUnits: string[] = [];
  const officeKeys = new Set<string>();

  for (const row of rows) {
    if (seenUnits.has(row.unitKey)) dupUnits.add(row.unitKey);
    seenUnits.add(row.unitKey);

    if (seenAgencies.has(row.agencyId)) dupAgencies.add(row.agencyId);
    seenAgencies.add(row.agencyId);

    const normPub = normalizeTitleKey(row.publicTitle);
    if (seenTitles.has(normPub)) dupTitles.add(row.publicTitle);
    seenTitles.add(normPub);

    if (normalizeTitleKey(row.directoryTitle) !== normPub) {
      titleMismatches.push(row.unitKey);
    }
    if (KY_HELD_CROSSWALK_UNIT_KEYS.has(row.unitKey)) {
      heldCrosswalkUnits.push(row.unitKey);
    }
    for (const key of row.officeKeys) {
      officeKeys.add(key);
    }
  }

  return {
    valid:
      dupUnits.size === 0 &&
      dupAgencies.size === 0 &&
      dupTitles.size === 0 &&
      titleMismatches.length === 0,
    unitCount: seenUnits.size,
    officeKeyCount: officeKeys.size,
    duplicateUnitKeys: [...dupUnits],
    duplicateAgencyIds: [...dupAgencies],
    duplicatePublicTitles: [...dupTitles],
    titleMismatches,
    heldCrosswalkUnits,
  };
}

export type KyWatchOfficeEntry = {
  readonly officeKey: string;
  readonly unitKey: string;
  readonly directHolderCount: number;
  /** Unit-level counts repeat on every division row and must be grouped by `unitKey` before summing. */
  readonly unitMemberVoteCount: number;
  readonly unitMotionActorCount: number;
  readonly panel: 'wave5_initial_69' | 'statewide_extension_102';
};

export type KyWatchCoverageSummary = {
  readonly totalOfficeKeys: number;
  readonly initialPanelOfficeKeys: number;
  readonly extensionOfficeKeys: number;
  readonly distinctUnits: number;
  readonly directHolderObservations: number;
  readonly unitGroupedMemberVotes: number;
  readonly unitGroupedMotionActors: number;
};

/**
 * Aggregates Kentucky watch rows while strictly separating per-office direct holder counts from
 * unit-level Member Votes and motion actor counts (which repeat across every county division).
 */
export function aggregateKyWatchCoverage(
  entries: readonly KyWatchOfficeEntry[],
): KyWatchCoverageSummary {
  const seenOffices = new Set<string>();
  const initialOffices = new Set<string>();
  const extensionOffices = new Set<string>();
  const unitVotes = new Map<string, number>();
  const unitActors = new Map<string, number>();
  let directHolderObservations = 0;

  for (const e of entries) {
    if (seenOffices.has(e.officeKey)) continue;
    seenOffices.add(e.officeKey);
    if (e.panel === 'wave5_initial_69') initialOffices.add(e.officeKey);
    else extensionOffices.add(e.officeKey);
    directHolderObservations += e.directHolderCount;
    unitVotes.set(e.unitKey, Math.max(unitVotes.get(e.unitKey) ?? 0, e.unitMemberVoteCount));
    unitActors.set(e.unitKey, Math.max(unitActors.get(e.unitKey) ?? 0, e.unitMotionActorCount));
  }

  let unitGroupedMemberVotes = 0;
  for (const n of unitVotes.values()) unitGroupedMemberVotes += n;
  let unitGroupedMotionActors = 0;
  for (const n of unitActors.values()) unitGroupedMotionActors += n;

  return {
    totalOfficeKeys: seenOffices.size,
    initialPanelOfficeKeys: initialOffices.size,
    extensionOfficeKeys: extensionOffices.size,
    distinctUnits: unitVotes.size,
    directHolderObservations,
    unitGroupedMemberVotes,
    unitGroupedMotionActors,
  };
}

export type KyTurnoverInput = {
  readonly officeKey: string;
  readonly unitKey: string;
  readonly divisionLabel: string | null;
  readonly asOf: string;
  readonly districtPageBlankLabel?: boolean;
  readonly passedResignationVacancy?: {
    readonly meetingDate: string;
    readonly outgoingName: string | null;
    readonly termEnd: string;
  } | null;
  readonly vacancyUpdateHeadingOnlyDate?: string | null;
  readonly scheduledOathAgenda?: {
    readonly scheduledDate: string;
    readonly incomingName: string | null;
    readonly certifiedElectionResultConfirmed?: boolean;
    readonly completedOathOrServiceConfirmed?: boolean;
  } | null;
};

export type KyTurnoverStatus =
  | 'dated_vacancy_active'
  | 'dated_vacancy_expired_recheck_new_term'
  | 'investigative_blank_label_not_vacancy'
  | 'provisional_oath_pending_completion_proof'
  | 'seated_confirmed'
  | 'no_change';

export type KyTurnoverVerdict = {
  readonly officeKey: string;
  readonly unitKey: string;
  readonly divisionLabel: string | null;
  readonly status: KyTurnoverStatus;
  readonly outgoingName: string | null;
  readonly incomingName: string | null;
  readonly effectiveThrough: string | null;
  readonly requiresDailyTurnoverCheck: boolean;
};

/**
 * Evaluates Kentucky dated vacancies and scheduled January turnover oaths:
 * - A blank district label on a board page is investigative only (never certifies a vacancy).
 * - A passed resignation/vacancy motion (e.g. Henderson County Div 2 on 2026-11-16 through
 *   2026-12-31) is active only through `termEnd` and NEVER extends into the next term (`2027+`).
 * - A vacancy update agenda heading alone proves no successor.
 * - A scheduled oath-of-office agenda entry (e.g. Jefferson Div 1-5 on 2027-01-05, Estill 3 & 5)
 *   remains strictly provisional until BOTH certified result AND completed oath/effective service
 *   are independently confirmed.
 */
export function evaluateKyTurnoverCheck(input: KyTurnoverInput): KyTurnoverVerdict {
  const base = {
    officeKey: input.officeKey,
    unitKey: input.unitKey,
    divisionLabel: input.divisionLabel,
  };

  if (input.scheduledOathAgenda !== undefined && input.scheduledOathAgenda !== null) {
    const oath = input.scheduledOathAgenda;
    const confirmed =
      oath.certifiedElectionResultConfirmed === true &&
      oath.completedOathOrServiceConfirmed === true &&
      input.asOf >= oath.scheduledDate;
    return {
      ...base,
      status: confirmed ? 'seated_confirmed' : 'provisional_oath_pending_completion_proof',
      outgoingName: null,
      incomingName: oath.incomingName,
      effectiveThrough: null,
      requiresDailyTurnoverCheck: !confirmed,
    };
  }

  if (input.passedResignationVacancy !== undefined && input.passedResignationVacancy !== null) {
    const vac = input.passedResignationVacancy;
    const stillInOldTerm = input.asOf <= vac.termEnd;
    return {
      ...base,
      status: stillInOldTerm ? 'dated_vacancy_active' : 'dated_vacancy_expired_recheck_new_term',
      outgoingName: vac.outgoingName,
      incomingName: null,
      effectiveThrough: vac.termEnd,
      requiresDailyTurnoverCheck: !stillInOldTerm || input.vacancyUpdateHeadingOnlyDate !== null,
    };
  }

  if (input.districtPageBlankLabel === true) {
    return {
      ...base,
      status: 'investigative_blank_label_not_vacancy',
      outgoingName: null,
      incomingName: null,
      effectiveThrough: null,
      requiresDailyTurnoverCheck: true,
    };
  }

  return {
    ...base,
    status: 'no_change',
    outgoingName: null,
    incomingName: null,
    effectiveThrough: null,
    requiresDailyTurnoverCheck: false,
  };
}

/**
 * Classifies Kentucky Secretary of State sample-ballot unavailability (`web.sos.ky.gov/electionballots/`):
 * unavailable county ballots convey zero evidence of an empty race or missing filings.
 */
export function classifyKySampleBallotStatus(input: {
  readonly county: string;
  readonly available: boolean;
}): {
  readonly county: string;
  readonly status: 'available' | 'unavailable_no_inference';
  readonly impliesEmptyRace: false;
} {
  return {
    county: input.county,
    status: input.available ? 'available' : 'unavailable_no_inference',
    impliesEmptyRace: false,
  };
}
