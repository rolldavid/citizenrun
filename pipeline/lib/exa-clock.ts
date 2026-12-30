/**
 * Seat-Flip & Data-Lane Time-Bound Exa Lifecycle Clock.
 *
 * Enforces the core operational rule:
 *   "Free/public sources ALWAYS run first; Exa fires ONLY inside the exact
 *    flip/deadline window when free sources missed."
 *
 * Covers 7 time-bound lanes:
 *   1. filing_window      — filing_open + 3d .. filing_close + 2d
 *   2. off_ballot_cancel  — filing_close + 7d .. election_day - 14d (Class A states)
 *   3. post_certification — certification_deadline + 5d .. + 30d
 *   4. seat_flip_handover — Phase A (+7d..+20d county auto) & Phase B (+21d..+45d unit lite)
 *   5. mid_term_vacancy   — weekly / monitor lead trigger (startPublishedDate: today - 14d, mutatesHolders: false)
 *   6. dead_domain        — exact day site-health records >= 3 consecutive host failures
 *   7. annual_structural  — Q1 (months 1-3) GIS boundary audit & semi-annual (months 1, 7) portal sweep
 */
import type { ExaSearchType } from '@citizenrun/ai';
import { z } from 'zod';

export const EXA_CLOCK_LANES = [
  'filing_window',
  'off_ballot_cancel',
  'post_certification',
  'seat_flip_handover',
  'mid_term_vacancy',
  'dead_domain',
  'annual_structural',
] as const;
export type ExaClockLane = (typeof EXA_CLOCK_LANES)[number];

/** Class A statutory states where unopposed races can be cancelled / appointed in lieu of election. */
export const EXA_CLASS_A_CANCEL_STATES: readonly string[] = Object.freeze([
  'CA',
  'CO',
  'AZ',
  'TX',
  'MT',
  'UT',
  'NV',
  'ID',
]);

const CLASS_A_SET: ReadonlySet<string> = new Set(EXA_CLASS_A_CANCEL_STATES);

/** Minimum population required for unit-level Exa lite searches (skips tiny rural townships). */
export const EXA_CLOCK_MIN_UNIT_POPULATION = 2_500;
/** Maximum days until election day for filing_window Exa queries. */
export const EXA_CLOCK_MAX_FILING_ELECTION_DAYS = 180;
/** Freshness lookback window (days) for mid_term_vacancy Exa queries. */
export const EXA_CLOCK_VACANCY_LOOKBACK_DAYS = 14;
/** Weekly cadence (days) between routine mid_term_vacancy sweeps. */
export const EXA_CLOCK_VACANCY_CADENCE_DAYS = 7;
/** Consecutive site-health host failures required to trigger dead_domain discovery. */
export const EXA_CLOCK_DEAD_DOMAIN_FAILURES = 3;
/** Estimated per-query cost in micro-USD for Exa `auto` mode ($0.007). */
export const EXA_CLOCK_AUTO_COST_MICRO_USD = 7_000;
/** Estimated per-query cost in micro-USD for Exa `lite` mode ($0.004). */
export const EXA_CLOCK_LITE_COST_MICRO_USD = 4_000;

export const EXA_GOV_US_DOMAINS: readonly string[] = Object.freeze(['.gov', '.us']);
export const EXA_GIS_DOMAINS: readonly string[] = Object.freeze(['.gov', '.us', 'arcgis.com']);
export const EXA_PORTAL_DOMAINS: readonly string[] = Object.freeze([
  'portal.civicclerk.com',
  'primegov.com',
  'escribemeetings.com',
]);

const DAY_MS = 86_400_000;
const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

export type ExaClockScope = 'county' | 'unit' | 'state' | 'registry';

export type ExaClockSkipReason =
  | 'free_already_updated'
  | 'held_address_unread'
  | 'invalid_date'
  | 'outside_window'
  | 'election_too_far'
  | 'election_passed'
  | 'free_source_sufficient'
  | 'not_class_a_state'
  | 'contested_race'
  | 'cancellation_already_recorded'
  | 'certified_result_present'
  | 'holder_already_current'
  | 'below_population_threshold'
  | 'cadence_not_due'
  | 'insufficient_host_failures'
  | 'already_completed_cycle';

export type ExaSeatClockBase = {
  /** Current UTC date in YYYY-MM-DD format. */
  readonly today: string;
  /** True when free/public sources already updated this target; unconditionally skips Exa. */
  readonly freeAlreadyUpdated?: boolean;
  /** Free/discovered addresses already held for this body/unit (from data/discovered/ or caller). */
  readonly heldUrls?: readonly string[];
  /** Held addresses that have already been read/attempted for free. */
  readonly readUrls?: ReadonlySet<string> | readonly string[];
  /** Optional unitKey or 5-digit county GEOID used with `heldAddressLookup`. */
  readonly unitKey?: string;
  readonly geoid?: string;
  /** Optional lookup into committed `data/discovered/exa-*.json` registries. */
  readonly heldAddressLookup?: (key: string) => readonly string[];
};

/** Normalizes a held URL for read-tracking comparison (https, lowercase host, no fragment or trailing slash). */
export function normalizeHeldUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (trimmed === '') return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'http:') parsed.protocol = 'https:';
    if (parsed.protocol !== 'https:') return null;
    parsed.hash = '';
    if (parsed.pathname.length > 1 && parsed.pathname.endsWith('/')) {
      parsed.pathname = parsed.pathname.replace(/\/+$/u, '');
    }
    return parsed.href;
  } catch {
    return null;
  }
}

/**
 * Returns every normalized held URL that has not yet been read.
 * Used by the held-address-first Exa gate to refuse paid searches until all free/held addresses are read.
 */
export function unreadHeldUrls(
  heldUrls: readonly string[] | undefined,
  readUrls: ReadonlySet<string> | readonly string[] | undefined,
): readonly string[] {
  if (heldUrls === undefined || heldUrls.length === 0) return [];
  const readSet = new Set<string>();
  if (readUrls !== undefined) {
    for (const raw of readUrls) {
      const norm = normalizeHeldUrl(raw);
      if (norm !== null) readSet.add(norm);
    }
  }
  const unread: string[] = [];
  const seen = new Set<string>();
  for (const raw of heldUrls) {
    const norm = normalizeHeldUrl(raw);
    if (norm === null || seen.has(norm)) continue;
    seen.add(norm);
    if (!readSet.has(norm)) unread.push(norm);
  }
  return unread;
}

export type FilingWindowClockInput = ExaSeatClockBase & {
  readonly lane: 'filing_window';
  readonly filingOpen: string;
  readonly filingClose: string;
  /** Days until the next election; computed from electionDay if omitted. */
  readonly nextElectionDays?: number;
  readonly electionDay?: string;
  readonly candidateCount: number;
  readonly adapterBroken?: boolean;
};

export type OffBallotCancelClockInput = ExaSeatClockBase & {
  readonly lane: 'off_ballot_cancel';
  readonly state: string;
  readonly filingClose: string;
  readonly electionDay: string;
  readonly unopposedOrLowCandidates: boolean;
  readonly hasCancellationRecord: boolean;
};

export type PostCertificationClockInput = ExaSeatClockBase & {
  readonly lane: 'post_certification';
  readonly certificationDeadline: string;
  readonly hasCertifiedResult: boolean;
};

export type SeatFlipHandoverClockInput = ExaSeatClockBase & {
  readonly lane: 'seat_flip_handover';
  readonly termStart: string;
  readonly holderMissingOrExpired: boolean;
  /** Required for Phase B unit-level fallback (must be >= 2,500). Not required for Phase A county check. */
  readonly population?: number | null;
};

export type MidTermVacancyClockInput = ExaSeatClockBase & {
  readonly lane: 'mid_term_vacancy';
  /** Set true when an external monitor or event explicitly triggered a lead check. */
  readonly monitorTriggered?: boolean;
  /** Optional explicit flag to gate scheduled weekly runs (defaults to true when omitted). */
  readonly isScheduledSweepDay?: boolean;
  /** Optional last sweep ISO date (YYYY-MM-DD); skips if < 7 days ago and not monitorTriggered. */
  readonly lastCheckedOn?: string | null;
};

export type DeadDomainClockInput = ExaSeatClockBase & {
  readonly lane: 'dead_domain';
  readonly consecutiveHostFailures: number;
  /** Exact ISO date (YYYY-MM-DD) site-health recorded the failure threshold; defaults to today. */
  readonly recordedOn?: string;
  readonly population?: number | null;
  readonly isRegistryHost?: boolean;
};

export type AnnualStructuralClockInput = ExaSeatClockBase & {
  readonly lane: 'annual_structural';
  readonly sweepKind: 'gis_boundaries' | 'meeting_portals';
  /** Optional idempotency marker: year this sweep kind last completed. */
  readonly lastCompletedYear?: number | null;
  /** Optional idempotency marker: month (1-12) this sweep kind last completed. */
  readonly lastCompletedMonth?: number | null;
};

export type ExaSeatClockInput =
  | FilingWindowClockInput
  | OffBallotCancelClockInput
  | PostCertificationClockInput
  | SeatFlipHandoverClockInput
  | MidTermVacancyClockInput
  | DeadDomainClockInput
  | AnnualStructuralClockInput;

export type ExaSeatClockFireDecision = {
  readonly fire: true;
  readonly lane: ExaClockLane;
  readonly phase?: 'phase_a_county_directory' | 'phase_b_unit_fallback';
  readonly scope: ExaClockScope;
  readonly clockReason: string;
  readonly searchType: ExaSearchType;
  readonly estimatedCostMicroUsd: number;
  readonly includeDomains: readonly string[] | undefined;
  readonly startPublishedDate: string | undefined;
  /** Invariant: Exa clock triggers discovery/verification leads only, never direct holder writes. */
  readonly mutatesHolders: false;
  readonly freeFirstEnforced: true;
  readonly windowStart?: string;
  readonly windowEnd?: string;
};

export type ExaSeatClockSkipDecision = {
  readonly fire: false;
  readonly lane: ExaClockLane;
  readonly phase?: 'phase_a_county_directory' | 'phase_b_unit_fallback';
  readonly clockReason: string;
  readonly skipReason: ExaClockSkipReason;
  readonly freeFirstEnforced: true;
  readonly windowStart?: string;
  readonly windowEnd?: string;
};

export type ExaSeatClockDecision = ExaSeatClockFireDecision | ExaSeatClockSkipDecision;

export const ExaClockReasonSchema = z.string().min(1).max(80);

/** Parses a strict YYYY-MM-DD UTC date into epoch milliseconds, or null if invalid. */
export function parseIsoDateUtcMs(iso: string): number | null {
  const m = ISO_DATE_RE.exec(iso);
  if (m === null) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const ms = Date.UTC(year, month - 1, day);
  const check = new Date(ms);
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day
  ) {
    return null;
  }
  return ms;
}

/** Adds an integer number of days to a YYYY-MM-DD UTC date string. */
export function addIsoDays(iso: string, deltaDays: number): string | null {
  const ms = parseIsoDateUtcMs(iso);
  if (ms === null) return null;
  return new Date(ms + deltaDays * DAY_MS).toISOString().slice(0, 10);
}

/** Signed day difference `toIso - fromIso` in whole UTC days. */
export function diffIsoDays(fromIso: string, toIso: string): number | null {
  const fromMs = parseIsoDateUtcMs(fromIso);
  const toMs = parseIsoDateUtcMs(toIso);
  if (fromMs === null || toMs === null) return null;
  return Math.round((toMs - fromMs) / DAY_MS);
}

function skipDecision(
  lane: ExaClockLane,
  skipReason: ExaClockSkipReason,
  extra?: {
    readonly phase?: 'phase_a_county_directory' | 'phase_b_unit_fallback';
    readonly windowStart?: string;
    readonly windowEnd?: string;
  },
): ExaSeatClockSkipDecision {
  return {
    fire: false,
    lane,
    clockReason: `${lane}:skip:${skipReason}`,
    skipReason,
    freeFirstEnforced: true,
    ...(extra?.phase !== undefined ? { phase: extra.phase } : {}),
    ...(extra?.windowStart !== undefined ? { windowStart: extra.windowStart } : {}),
    ...(extra?.windowEnd !== undefined ? { windowEnd: extra.windowEnd } : {}),
  };
}

/**
 * Evaluates whether Exa is permitted to fire for a given seat/data lane on `input.today`.
 *
 * Free/public sources always run first: if `input.freeAlreadyUpdated === true`, Exa is
 * unconditionally skipped regardless of window or lane.
 */
export function evaluateExaSeatClock(input: ExaSeatClockInput): ExaSeatClockDecision {
  if (input.freeAlreadyUpdated === true) {
    return skipDecision(input.lane, 'free_already_updated');
  }

  // Held-address-first hard gate: refuse paid Exa search until every free/held address has been read.
  const combinedHeld: string[] = [];
  if (input.heldUrls !== undefined) combinedHeld.push(...input.heldUrls);
  if (input.heldAddressLookup !== undefined) {
    if (input.unitKey !== undefined && input.unitKey !== '') {
      combinedHeld.push(...input.heldAddressLookup(input.unitKey));
    }
    if (input.geoid !== undefined && input.geoid !== '') {
      combinedHeld.push(...input.heldAddressLookup(input.geoid));
    }
  }
  if (unreadHeldUrls(combinedHeld, input.readUrls).length > 0) {
    return skipDecision(input.lane, 'held_address_unread');
  }

  const todayMs = parseIsoDateUtcMs(input.today);
  if (todayMs === null) {
    return skipDecision(input.lane, 'invalid_date');
  }

  switch (input.lane) {
    case 'filing_window': {
      const windowStart = addIsoDays(input.filingOpen, 3);
      const windowEnd = addIsoDays(input.filingClose, 2);
      if (windowStart === null || windowEnd === null) {
        return skipDecision(input.lane, 'invalid_date');
      }
      if (input.today < windowStart || input.today > windowEnd) {
        return skipDecision(input.lane, 'outside_window', { windowStart, windowEnd });
      }
      const nextElectionDays =
        input.nextElectionDays !== undefined
          ? input.nextElectionDays
          : input.electionDay !== undefined
            ? diffIsoDays(input.today, input.electionDay)
            : null;
      if (nextElectionDays === null) {
        return skipDecision(input.lane, 'invalid_date', { windowStart, windowEnd });
      }
      if (nextElectionDays < 0) {
        return skipDecision(input.lane, 'election_passed', { windowStart, windowEnd });
      }
      if (nextElectionDays > EXA_CLOCK_MAX_FILING_ELECTION_DAYS) {
        return skipDecision(input.lane, 'election_too_far', { windowStart, windowEnd });
      }
      const adapterBroken = input.adapterBroken === true;
      if (input.candidateCount > 0 && !adapterBroken) {
        return skipDecision(input.lane, 'free_source_sufficient', { windowStart, windowEnd });
      }
      return {
        fire: true,
        lane: 'filing_window',
        scope: 'county',
        clockReason:
          input.candidateCount === 0
            ? 'filing_window:zero_candidates'
            : 'filing_window:adapter_broken',
        searchType: 'auto',
        estimatedCostMicroUsd: EXA_CLOCK_AUTO_COST_MICRO_USD,
        includeDomains: EXA_GOV_US_DOMAINS,
        startPublishedDate: undefined,
        mutatesHolders: false,
        freeFirstEnforced: true,
        windowStart,
        windowEnd,
      };
    }

    case 'off_ballot_cancel': {
      const stateCode = input.state.toUpperCase();
      if (!CLASS_A_SET.has(stateCode)) {
        return skipDecision(input.lane, 'not_class_a_state');
      }
      const windowStart = addIsoDays(input.filingClose, 7);
      const windowEnd = addIsoDays(input.electionDay, -14);
      if (windowStart === null || windowEnd === null) {
        return skipDecision(input.lane, 'invalid_date');
      }
      if (windowStart > windowEnd || input.today < windowStart || input.today > windowEnd) {
        return skipDecision(input.lane, 'outside_window', { windowStart, windowEnd });
      }
      if (input.hasCancellationRecord) {
        return skipDecision(input.lane, 'cancellation_already_recorded', {
          windowStart,
          windowEnd,
        });
      }
      if (!input.unopposedOrLowCandidates) {
        return skipDecision(input.lane, 'contested_race', { windowStart, windowEnd });
      }
      return {
        fire: true,
        lane: 'off_ballot_cancel',
        scope: 'county',
        clockReason: 'off_ballot_cancel:class_a_unopposed',
        searchType: 'auto',
        estimatedCostMicroUsd: EXA_CLOCK_AUTO_COST_MICRO_USD,
        includeDomains: EXA_GOV_US_DOMAINS,
        startPublishedDate: undefined,
        mutatesHolders: false,
        freeFirstEnforced: true,
        windowStart,
        windowEnd,
      };
    }

    case 'post_certification': {
      const windowStart = addIsoDays(input.certificationDeadline, 5);
      const windowEnd = addIsoDays(input.certificationDeadline, 30);
      if (windowStart === null || windowEnd === null) {
        return skipDecision(input.lane, 'invalid_date');
      }
      if (input.hasCertifiedResult) {
        return skipDecision(input.lane, 'certified_result_present', { windowStart, windowEnd });
      }
      if (input.today < windowStart || input.today > windowEnd) {
        return skipDecision(input.lane, 'outside_window', { windowStart, windowEnd });
      }
      return {
        fire: true,
        lane: 'post_certification',
        scope: 'county',
        clockReason: 'post_certification:missing_certified_result',
        searchType: 'auto',
        estimatedCostMicroUsd: EXA_CLOCK_AUTO_COST_MICRO_USD,
        includeDomains: EXA_GOV_US_DOMAINS,
        startPublishedDate: undefined,
        mutatesHolders: false,
        freeFirstEnforced: true,
        windowStart,
        windowEnd,
      };
    }

    case 'seat_flip_handover': {
      const phaseAStart = addIsoDays(input.termStart, 7);
      const phaseAEnd = addIsoDays(input.termStart, 20);
      const phaseBStart = addIsoDays(input.termStart, 21);
      const phaseBEnd = addIsoDays(input.termStart, 45);
      if (
        phaseAStart === null ||
        phaseAEnd === null ||
        phaseBStart === null ||
        phaseBEnd === null
      ) {
        return skipDecision(input.lane, 'invalid_date');
      }
      if (!input.holderMissingOrExpired) {
        return skipDecision(input.lane, 'holder_already_current', {
          windowStart: phaseAStart,
          windowEnd: phaseBEnd,
        });
      }
      if (input.today >= phaseAStart && input.today <= phaseAEnd) {
        return {
          fire: true,
          lane: 'seat_flip_handover',
          phase: 'phase_a_county_directory',
          scope: 'county',
          clockReason: 'seat_flip_handover:phase_a_county_directory',
          searchType: 'auto',
          estimatedCostMicroUsd: EXA_CLOCK_AUTO_COST_MICRO_USD,
          includeDomains: EXA_GOV_US_DOMAINS,
          startPublishedDate: undefined,
          mutatesHolders: false,
          freeFirstEnforced: true,
          windowStart: phaseAStart,
          windowEnd: phaseAEnd,
        };
      }
      if (input.today >= phaseBStart && input.today <= phaseBEnd) {
        if (
          input.population === undefined ||
          input.population === null ||
          input.population < EXA_CLOCK_MIN_UNIT_POPULATION
        ) {
          return skipDecision(input.lane, 'below_population_threshold', {
            phase: 'phase_b_unit_fallback',
            windowStart: phaseBStart,
            windowEnd: phaseBEnd,
          });
        }
        return {
          fire: true,
          lane: 'seat_flip_handover',
          phase: 'phase_b_unit_fallback',
          scope: 'unit',
          clockReason: 'seat_flip_handover:phase_b_unit_fallback',
          searchType: 'lite',
          estimatedCostMicroUsd: EXA_CLOCK_LITE_COST_MICRO_USD,
          includeDomains: undefined,
          startPublishedDate: undefined,
          mutatesHolders: false,
          freeFirstEnforced: true,
          windowStart: phaseBStart,
          windowEnd: phaseBEnd,
        };
      }
      return skipDecision(input.lane, 'outside_window', {
        windowStart: phaseAStart,
        windowEnd: phaseBEnd,
      });
    }

    case 'mid_term_vacancy': {
      const monitorTriggered = input.monitorTriggered === true;
      if (!monitorTriggered) {
        if (input.isScheduledSweepDay === false) {
          return skipDecision(input.lane, 'cadence_not_due');
        }
        if (input.lastCheckedOn !== undefined && input.lastCheckedOn !== null) {
          const daysSince = diffIsoDays(input.lastCheckedOn, input.today);
          if (daysSince === null) {
            return skipDecision(input.lane, 'invalid_date');
          }
          if (daysSince < EXA_CLOCK_VACANCY_CADENCE_DAYS) {
            return skipDecision(input.lane, 'cadence_not_due');
          }
        }
      }
      const startPublishedDate = addIsoDays(input.today, -EXA_CLOCK_VACANCY_LOOKBACK_DAYS);
      if (startPublishedDate === null) {
        return skipDecision(input.lane, 'invalid_date');
      }
      return {
        fire: true,
        lane: 'mid_term_vacancy',
        scope: 'state',
        clockReason: monitorTriggered
          ? 'mid_term_vacancy:monitor_lead'
          : 'mid_term_vacancy:weekly_sweep',
        searchType: 'auto',
        estimatedCostMicroUsd: EXA_CLOCK_AUTO_COST_MICRO_USD,
        includeDomains: EXA_GOV_US_DOMAINS,
        startPublishedDate,
        mutatesHolders: false,
        freeFirstEnforced: true,
        windowStart: startPublishedDate,
        windowEnd: input.today,
      };
    }

    case 'dead_domain': {
      const recordedOn = input.recordedOn ?? input.today;
      if (parseIsoDateUtcMs(recordedOn) === null) {
        return skipDecision(input.lane, 'invalid_date');
      }
      if (recordedOn !== input.today) {
        return skipDecision(input.lane, 'outside_window', {
          windowStart: recordedOn,
          windowEnd: recordedOn,
        });
      }
      if (input.consecutiveHostFailures < EXA_CLOCK_DEAD_DOMAIN_FAILURES) {
        return skipDecision(input.lane, 'insufficient_host_failures', {
          windowStart: recordedOn,
          windowEnd: recordedOn,
        });
      }
      const isRegistry = input.isRegistryHost === true;
      const meetsPop =
        input.population !== undefined &&
        input.population !== null &&
        input.population >= EXA_CLOCK_MIN_UNIT_POPULATION;
      if (!isRegistry && !meetsPop) {
        return skipDecision(input.lane, 'below_population_threshold', {
          windowStart: recordedOn,
          windowEnd: recordedOn,
        });
      }
      return {
        fire: true,
        lane: 'dead_domain',
        scope: isRegistry ? 'registry' : 'unit',
        clockReason: isRegistry ? 'dead_domain:registry_host_down' : 'dead_domain:unit_host_down',
        searchType: 'lite',
        estimatedCostMicroUsd: EXA_CLOCK_LITE_COST_MICRO_USD,
        includeDomains: undefined,
        startPublishedDate: undefined,
        mutatesHolders: false,
        freeFirstEnforced: true,
        windowStart: recordedOn,
        windowEnd: recordedOn,
      };
    }

    case 'annual_structural': {
      const date = new Date(todayMs);
      const year = date.getUTCFullYear();
      const month = date.getUTCMonth() + 1;

      if (input.sweepKind === 'gis_boundaries') {
        if (month < 1 || month > 3) {
          return skipDecision(input.lane, 'outside_window', {
            windowStart: `${String(year)}-01-01`,
            windowEnd: `${String(year)}-03-31`,
          });
        }
        if (input.lastCompletedYear === year) {
          return skipDecision(input.lane, 'already_completed_cycle', {
            windowStart: `${String(year)}-01-01`,
            windowEnd: `${String(year)}-03-31`,
          });
        }
        return {
          fire: true,
          lane: 'annual_structural',
          scope: 'state',
          clockReason: 'annual_structural:q1_gis_audit',
          searchType: 'auto',
          estimatedCostMicroUsd: EXA_CLOCK_AUTO_COST_MICRO_USD,
          includeDomains: EXA_GIS_DOMAINS,
          startPublishedDate: undefined,
          mutatesHolders: false,
          freeFirstEnforced: true,
          windowStart: `${String(year)}-01-01`,
          windowEnd: `${String(year)}-03-31`,
        };
      }

      // meeting_portals: semi-annual sweep in January (1) and July (7).
      if (month !== 1 && month !== 7) {
        return skipDecision(input.lane, 'outside_window', {
          windowStart: month < 7 ? `${String(year)}-07-01` : `${String(year + 1)}-01-01`,
          windowEnd: month < 7 ? `${String(year)}-07-31` : `${String(year + 1)}-01-31`,
        });
      }
      if (input.lastCompletedYear === year && input.lastCompletedMonth === month) {
        return skipDecision(input.lane, 'already_completed_cycle', {
          windowStart: `${String(year)}-${String(month).padStart(2, '0')}-01`,
          windowEnd: `${String(year)}-${String(month).padStart(2, '0')}-31`,
        });
      }
      return {
        fire: true,
        lane: 'annual_structural',
        scope: 'state',
        clockReason: 'annual_structural:semiannual_portal_sweep',
        searchType: 'auto',
        estimatedCostMicroUsd: EXA_CLOCK_AUTO_COST_MICRO_USD,
        includeDomains: EXA_PORTAL_DOMAINS,
        startPublishedDate: undefined,
        mutatesHolders: false,
        freeFirstEnforced: true,
        windowStart: `${String(year)}-${String(month).padStart(2, '0')}-01`,
        windowEnd: `${String(year)}-${String(month).padStart(2, '0')}-31`,
      };
    }
  }
}
