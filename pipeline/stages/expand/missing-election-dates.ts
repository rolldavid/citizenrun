// Conservative resolver for offices missing a next election date.
// Strictly separates `date_resolved` from `absence_explained`, requires proof that
// the governing rule and seat class still apply, routes local-choice dates to
// `clerk_calendar_check`, and never fabricates an election date.
import { IsoDateSchema, IsoInstantSchema } from '@citizenrun/shared';
import type { BNoDate } from '@citizenrun/shared';
import { z } from 'zod';

/** Built-in deterministic statutory calendar rules used when a charter fixes an exact day. */
export type StatutoryCalendarRule =
  | { readonly kind: 'november_general' }
  | { readonly kind: 'first_tuesday_march' }
  | { readonly kind: 'third_tuesday_march' }
  | { readonly kind: 'fixed_month_day'; readonly month: number; readonly day: number }
  | { readonly kind: 'custom'; readonly resolveForYear: (year: number) => string | null };

export type RuleApplicabilityProof = {
  readonly verified_on: string;
  readonly citation: string;
  readonly source_url: string;
  readonly quote: string;
};

export type CertifiedPriorContest = {
  readonly contest_key: string;
  readonly election_date: string;
  readonly kind:
    'general' | 'special' | 'retention' | 'primary' | 'primary_runoff' | 'general_runoff';
  readonly certified: boolean;
  readonly elects_outright?: boolean;
  /** True for unexpired, remainder, or short-term contests that cannot anchor a regular cycle. */
  readonly is_partial_term: boolean;
  readonly seats_filled: number;
  readonly stagger_class?: string | null;
  readonly source_url: string;
  readonly checked_at: string;
};

export type VerifiedTermRule = {
  readonly term_years: number;
  readonly verified: boolean;
  readonly citation: string;
  readonly source_url: string;
  readonly quote: string;
  /** Proof date confirming the term rule still applies to the office. */
  readonly still_applies_verified_on: string | null;
};

export type EffectiveCharterRule = {
  readonly date_policy: 'fixed_date_rule' | 'local_choice' | 'statutory_window' | 'unknown';
  readonly effective_from: string;
  readonly effective_to: string | null;
  readonly superseded_by?: string | null;
  readonly calendar_rule?: StatutoryCalendarRule | null;
  readonly window?: { readonly from: string; readonly to: string } | null;
  /** Explicit proof that this charter or statutory rule still governs the office. */
  readonly still_applies_proof: RuleApplicabilityProof | null;
  readonly citation: string;
  readonly source_url: string;
  readonly quote: string;
};

export type StaggerClassConfig = {
  readonly staggered: boolean;
  readonly target_seat_class: string | null;
  readonly total_classes: number | null;
  readonly seat_class_still_applies: boolean;
  /** Explicit proof that this seat class still applies on the current board. */
  readonly seat_class_proof: RuleApplicabilityProof | null;
};

export type ScheduleExceptionKind =
  | 'redistricting_reset'
  | 'charter_amendment'
  | 'court_order'
  | 'statutory_shift'
  | 'office_abolished'
  | 'special_act_override'
  | 'postponement';

export type ScheduleException = {
  readonly kind: ScheduleExceptionKind;
  readonly effective_on: string;
  readonly invalidates_prior_cycle: boolean;
  readonly citation: string;
  readonly source_url: string;
  readonly quote: string;
};

export type MissingElectionDateInput = {
  readonly office_key: string;
  readonly state: string;
  readonly jurisdiction_key: string;
  readonly seats: number;
  /** Reference date `YYYY-MM-DD`; resolved dates must be on or after `as_of`. */
  readonly as_of: string;
  readonly existing_no_date?: BNoDate | null;
  readonly prior_contests: readonly CertifiedPriorContest[];
  readonly term_rule: VerifiedTermRule | null;
  readonly charter_rule: EffectiveCharterRule | null;
  readonly stagger_config: StaggerClassConfig | null;
  readonly exceptions?: readonly ScheduleException[];
};

export const ABSENCE_REASONS = [
  'local_choice',
  'statutory_window',
  'exception_invalidated_cycle',
  'partial_term_only',
  'no_certified_prior_contest',
  'unverified_term_length',
  'charter_rule_not_applicable',
  'part_unknown',
  'seat_class_not_verified',
  'unresolved_calendar_date',
] as const;

export const AbsenceReasonSchema = z.enum(ABSENCE_REASONS);
export type AbsenceReason = z.infer<typeof AbsenceReasonSchema>;

export const MISSING_DATE_NEXT_ACTIONS = [
  'none',
  'clerk_calendar_check',
  'verify_post_exception_schedule',
  'confirm_office_abolition',
  'seek_full_term_anchor',
  'seek_certified_prior_contest',
  'verify_term_length',
  'verify_effective_charter',
  'verify_stagger_schedule',
] as const;

export type MissingDateNextAction = (typeof MISSING_DATE_NEXT_ACTIONS)[number];

export type DateResolvedProof = {
  readonly anchor_contest_key: string;
  readonly anchor_election_date: string;
  readonly term_years: number;
  readonly term_citation: string;
  readonly term_still_applies_verified_on: string;
  readonly charter_citation: string;
  readonly charter_still_applies_verified_on: string;
  readonly stagger_class: string | null;
  readonly seat_class_verified_on: string | null;
  readonly source_urls: readonly string[];
};

export type AbsenceProof = {
  readonly explanation: string;
  readonly citations: readonly string[];
  readonly source_urls: readonly string[];
  readonly checked_on: string;
  readonly exception_kind?: ScheduleExceptionKind;
  readonly window?: { readonly from: string; readonly to: string };
  readonly anchor_contest_key?: string;
};

export type MissingElectionDateResolution =
  | {
      readonly outcome: 'date_resolved';
      readonly office_key: string;
      readonly resolved_date: string;
      readonly next_action: 'none';
      readonly proof: DateResolvedProof;
    }
  | {
      readonly outcome: 'absence_explained';
      readonly office_key: string;
      readonly resolved_date: null;
      readonly reason: AbsenceReason;
      readonly next_action: Exclude<MissingDateNextAction, 'none'>;
      readonly proof: AbsenceProof;
    };

export type MissingDateBatchSummary = {
  readonly total: number;
  readonly dates_resolved: number;
  readonly absences_explained: number;
  readonly routed_to_clerk_calendar_check: number;
  readonly by_absence_reason: Readonly<Record<AbsenceReason, number>>;
  readonly results: readonly MissingElectionDateResolution[];
};

const MAX_CYCLE_STEPS = 25;

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function isValidIsoDay(value: string): boolean {
  if (!IsoDateSchema.safeParse(value).success) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

/** First Tuesday after the first Monday in November (US general election day). */
function novemberGeneralDay(year: number): string {
  const nov1Day = new Date(Date.UTC(year, 10, 1)).getUTCDay(); // 0=Sun..6=Sat
  const firstMonday = nov1Day <= 1 ? 1 + (1 - nov1Day) : 1 + (8 - nov1Day);
  const tuesday = firstMonday + 1;
  return `${String(year)}-11-${pad2(tuesday)}`;
}

/** Nth Tuesday of a 1-indexed month. */
function nthTuesdayOfMonth(year: number, month1: number, nth: number): string {
  const firstDow = new Date(Date.UTC(year, month1 - 1, 1)).getUTCDay();
  const offset = (2 - firstDow + 7) % 7;
  const day = 1 + offset + (nth - 1) * 7;
  return `${String(year)}-${pad2(month1)}-${pad2(day)}`;
}

/** Evaluates a deterministic statutory calendar rule for a given year. */
export function evaluateStatutoryCalendarRule(
  rule: StatutoryCalendarRule,
  year: number,
): string | null {
  let candidate: string | null;
  switch (rule.kind) {
    case 'november_general':
      candidate = novemberGeneralDay(year);
      break;
    case 'first_tuesday_march':
      candidate = nthTuesdayOfMonth(year, 3, 1);
      break;
    case 'third_tuesday_march':
      candidate = nthTuesdayOfMonth(year, 3, 3);
      break;
    case 'fixed_month_day':
      candidate = `${String(year)}-${pad2(rule.month)}-${pad2(rule.day)}`;
      break;
    case 'custom':
      candidate = rule.resolveForYear(year);
      break;
  }
  return candidate !== null && isValidIsoDay(candidate) ? candidate : null;
}

function uniqueSorted(values: readonly (string | null | undefined)[]): string[] {
  const out = new Set<string>();
  for (const value of values) {
    if (value !== undefined && value !== null && value !== '') out.add(value);
  }
  return [...out].sort();
}

function isAnchoringKind(contest: CertifiedPriorContest): boolean {
  if (contest.kind === 'general' || contest.kind === 'retention') return true;
  if (
    (contest.kind === 'primary' ||
      contest.kind === 'primary_runoff' ||
      contest.kind === 'general_runoff') &&
    contest.elects_outright === true
  ) {
    return true;
  }
  return false;
}

function newestFirst(contests: readonly CertifiedPriorContest[]): CertifiedPriorContest[] {
  return [...contests].sort((a, b) =>
    a.election_date !== b.election_date
      ? a.election_date < b.election_date
        ? 1
        : -1
      : a.contest_key < b.contest_key
        ? -1
        : a.contest_key > b.contest_key
          ? 1
          : 0,
  );
}

function absence(
  office_key: string,
  reason: AbsenceReason,
  next_action: Exclude<MissingDateNextAction, 'none'>,
  proof: AbsenceProof,
): MissingElectionDateResolution {
  return {
    outcome: 'absence_explained',
    office_key,
    resolved_date: null,
    reason,
    next_action,
    proof,
  };
}

/**
 * Conservatively resolves the next election date for an office lacking one, or explains
 * why the date cannot be derived with a structured proof and next action.
 * Never fabricates an election date.
 */
export function resolveMissingElectionDate(
  input: MissingElectionDateInput,
): MissingElectionDateResolution {
  const exceptions = [...(input.exceptions ?? [])].sort((a, b) =>
    a.effective_on < b.effective_on ? 1 : a.effective_on > b.effective_on ? -1 : 0,
  );

  // 0. Office abolition always stops date derivation immediately.
  const abolition = exceptions.find((ex) => ex.kind === 'office_abolished');
  if (abolition !== undefined) {
    return absence(input.office_key, 'exception_invalidated_cycle', 'confirm_office_abolition', {
      explanation: `Office abolition exception effective ${abolition.effective_on} prevents projecting a future election date.`,
      citations: [abolition.citation],
      source_urls: uniqueSorted([abolition.source_url]),
      checked_on: input.as_of,
      exception_kind: abolition.kind,
    });
  }

  // 1. Local-choice dates and statutory windows route directly to clerk calendar check rather than guessing.
  if (
    input.charter_rule?.date_policy === 'local_choice' ||
    (input.charter_rule === null && input.existing_no_date?.reason === 'set_locally')
  ) {
    return absence(input.office_key, 'local_choice', 'clerk_calendar_check', {
      explanation:
        'Election day is set locally by the municipality, board, or district; check the clerk calendar instead of inferring a date.',
      citations: uniqueSorted([input.charter_rule?.citation]),
      source_urls: uniqueSorted([input.charter_rule?.source_url]),
      checked_on: input.as_of,
    });
  }

  if (
    input.charter_rule?.date_policy === 'statutory_window' ||
    (input.charter_rule === null && input.existing_no_date?.reason === 'window')
  ) {
    const window =
      input.charter_rule?.window ??
      (input.existing_no_date?.from && input.existing_no_date.to
        ? { from: input.existing_no_date.from, to: input.existing_no_date.to }
        : undefined);
    return absence(input.office_key, 'statutory_window', 'clerk_calendar_check', {
      explanation:
        'Law defines only a statutory window rather than a fixed day; check the local clerk calendar for the exact election date.',
      citations: uniqueSorted([input.charter_rule?.citation]),
      source_urls: uniqueSorted([input.charter_rule?.source_url]),
      checked_on: input.as_of,
      ...(window === undefined ? {} : { window }),
    });
  }

  // 2. Require an effective charter rule with explicit proof that it still applies.
  const charter = input.charter_rule;
  if (
    charter === null ||
    charter.date_policy !== 'fixed_date_rule' ||
    charter.superseded_by != null ||
    charter.still_applies_proof === null ||
    charter.calendar_rule == null ||
    (charter.effective_to !== null && charter.effective_to < input.as_of)
  ) {
    return absence(input.office_key, 'charter_rule_not_applicable', 'verify_effective_charter', {
      explanation:
        'Missing an effective fixed-date charter or statutory rule with current applicability proof.',
      citations: uniqueSorted([charter?.citation]),
      source_urls: uniqueSorted([charter?.source_url, charter?.still_applies_proof?.source_url]),
      checked_on: input.as_of,
    });
  }

  // 3. Require a verified term length with current applicability proof.
  const term = input.term_rule;
  if (
    term === null ||
    !term.verified ||
    !Number.isInteger(term.term_years) ||
    term.term_years < 1 ||
    term.still_applies_verified_on === null
  ) {
    return absence(input.office_key, 'unverified_term_length', 'verify_term_length', {
      explanation:
        'Term length is missing, unverified, or lacks confirmation that the term rule still applies.',
      citations: uniqueSorted([term?.citation, charter.citation]),
      source_urls: uniqueSorted([term?.source_url, charter.source_url]),
      checked_on: input.as_of,
    });
  }

  // 4. Validate stagger class proof when the office has staggered classes or multiple seats.
  const stagger = input.stagger_config;
  if (stagger !== null && stagger.staggered) {
    if (
      stagger.target_seat_class === null ||
      !stagger.seat_class_still_applies ||
      stagger.seat_class_proof === null
    ) {
      return absence(input.office_key, 'seat_class_not_verified', 'verify_stagger_schedule', {
        explanation:
          'Staggered office lacks verified seat class identification or proof that the seat class still applies.',
        citations: uniqueSorted([charter.citation, stagger.seat_class_proof?.citation]),
        source_urls: uniqueSorted([charter.source_url, stagger.seat_class_proof?.source_url]),
        checked_on: input.as_of,
      });
    }
  }

  // 5. Inspect certified prior contests on or before as_of.
  const certified = newestFirst(
    input.prior_contests.filter(
      (c) =>
        c.certified &&
        isValidIsoDay(c.election_date) &&
        IsoInstantSchema.safeParse(c.checked_at).success &&
        c.election_date <= input.as_of,
    ),
  );
  if (certified.length === 0) {
    return absence(input.office_key, 'no_certified_prior_contest', 'seek_certified_prior_contest', {
      explanation: 'No certified prior election contest on file to anchor the cycle.',
      citations: uniqueSorted([charter.citation, term.citation]),
      source_urls: uniqueSorted([charter.source_url, term.source_url]),
      checked_on: input.as_of,
    });
  }

  // Exclude partial-term and non-anchoring contests; report partial_term_only if nothing else exists.
  const fullTermRegular = certified.filter((c) => !c.is_partial_term && isAnchoringKind(c));
  if (fullTermRegular.length === 0) {
    const hasPartialOrSpecial = certified.some((c) => c.is_partial_term || c.kind === 'special');
    return absence(
      input.office_key,
      hasPartialOrSpecial ? 'partial_term_only' : 'no_certified_prior_contest',
      hasPartialOrSpecial ? 'seek_full_term_anchor' : 'seek_certified_prior_contest',
      {
        explanation: hasPartialOrSpecial
          ? 'Only partial-term or special election results exist; remainder contests cannot anchor a regular full-term cycle.'
          : 'No certified regular or outright-electing contest exists to anchor the cycle.',
        citations: uniqueSorted([charter.citation, term.citation]),
        source_urls: uniqueSorted([
          charter.source_url,
          term.source_url,
          ...certified.map((c) => c.source_url),
        ]),
        checked_on: input.as_of,
        ...(certified[0] === undefined ? {} : { anchor_contest_key: certified[0].contest_key }),
      },
    );
  }

  // 6. Match stagger class / multi-seat board coverage before choosing the anchor.
  let anchor: CertifiedPriorContest | undefined;
  if (stagger !== null && stagger.staggered && stagger.target_seat_class !== null) {
    anchor = fullTermRegular.find((c) => c.stagger_class === stagger.target_seat_class);
    if (anchor === undefined) {
      return absence(input.office_key, 'seat_class_not_verified', 'verify_stagger_schedule', {
        explanation: `No certified full-term contest matches stagger class ${stagger.target_seat_class}.`,
        citations: uniqueSorted([charter.citation, stagger.seat_class_proof?.citation]),
        source_urls: uniqueSorted([
          charter.source_url,
          stagger.seat_class_proof?.source_url,
          ...fullTermRegular.map((c) => c.source_url),
        ]),
        checked_on: input.as_of,
      });
    }
  } else {
    anchor = fullTermRegular[0];
    if (anchor !== undefined && input.seats > 1 && anchor.seats_filled < input.seats) {
      return absence(input.office_key, 'part_unknown', 'verify_stagger_schedule', {
        explanation:
          'Prior certified contest filled only part of a multi-seat board without verified stagger-class proof for the remaining seats.',
        citations: uniqueSorted([charter.citation, term.citation]),
        source_urls: uniqueSorted([charter.source_url, term.source_url, anchor.source_url]),
        checked_on: input.as_of,
        anchor_contest_key: anchor.contest_key,
      });
    }
  }

  if (anchor === undefined) {
    return absence(input.office_key, 'no_certified_prior_contest', 'seek_certified_prior_contest', {
      explanation: 'No qualifying certified prior contest available.',
      citations: uniqueSorted([charter.citation, term.citation]),
      source_urls: uniqueSorted([charter.source_url, term.source_url]),
      checked_on: input.as_of,
    });
  }

  // 7. Reject cycle projection if a subsequent exception invalidated the prior cycle.
  const blockingException = exceptions.find(
    (ex) => ex.invalidates_prior_cycle && ex.effective_on >= anchor.election_date,
  );
  if (blockingException !== undefined) {
    return absence(
      input.office_key,
      'exception_invalidated_cycle',
      'verify_post_exception_schedule',
      {
        explanation: `Schedule exception (${blockingException.kind}) effective ${blockingException.effective_on} invalidated projection from prior contest ${anchor.contest_key}.`,
        citations: uniqueSorted([blockingException.citation, charter.citation]),
        source_urls: uniqueSorted([
          blockingException.source_url,
          charter.source_url,
          anchor.source_url,
        ]),
        checked_on: input.as_of,
        exception_kind: blockingException.kind,
        anchor_contest_key: anchor.contest_key,
      },
    );
  }

  // 8. Project the next cycle date conservatively using the charter's deterministic calendar rule.
  const anchorYear = Number(anchor.election_date.slice(0, 4));
  let resolvedDate: string | null = null;
  for (let step = 1; step <= MAX_CYCLE_STEPS; step += 1) {
    const candidateYear = anchorYear + step * term.term_years;
    const candidateDate = evaluateStatutoryCalendarRule(charter.calendar_rule, candidateYear);
    if (candidateDate === null) continue;
    if (candidateDate >= input.as_of) {
      resolvedDate = candidateDate;
      break;
    }
  }

  if (resolvedDate === null) {
    return absence(input.office_key, 'unresolved_calendar_date', 'clerk_calendar_check', {
      explanation: 'Charter calendar rule did not produce a valid future election date.',
      citations: uniqueSorted([charter.citation, term.citation]),
      source_urls: uniqueSorted([charter.source_url, term.source_url, anchor.source_url]),
      checked_on: input.as_of,
      anchor_contest_key: anchor.contest_key,
    });
  }

  // Ensure the effective charter covers the projected date itself.
  if (
    resolvedDate < charter.effective_from ||
    (charter.effective_to !== null && resolvedDate > charter.effective_to)
  ) {
    return absence(input.office_key, 'charter_rule_not_applicable', 'verify_effective_charter', {
      explanation: `Charter rule effective window does not cover projected election date ${resolvedDate}.`,
      citations: uniqueSorted([charter.citation]),
      source_urls: uniqueSorted([charter.source_url, charter.still_applies_proof.source_url]),
      checked_on: input.as_of,
      anchor_contest_key: anchor.contest_key,
    });
  }

  return {
    outcome: 'date_resolved',
    office_key: input.office_key,
    resolved_date: resolvedDate,
    next_action: 'none',
    proof: {
      anchor_contest_key: anchor.contest_key,
      anchor_election_date: anchor.election_date,
      term_years: term.term_years,
      term_citation: term.citation,
      term_still_applies_verified_on: term.still_applies_verified_on,
      charter_citation: charter.citation,
      charter_still_applies_verified_on: charter.still_applies_proof.verified_on,
      stagger_class: stagger?.staggered ? stagger.target_seat_class : null,
      seat_class_verified_on:
        stagger?.staggered && stagger.seat_class_proof !== null
          ? stagger.seat_class_proof.verified_on
          : null,
      source_urls: uniqueSorted([
        anchor.source_url,
        term.source_url,
        charter.source_url,
        charter.still_applies_proof.source_url,
        stagger?.seat_class_proof?.source_url,
      ]),
    },
  };
}

/**
 * Resolves a batch of offices and accounts for `dates_resolved` separately from `absences_explained`.
 */
export function resolveMissingElectionDatesBatch(
  inputs: readonly MissingElectionDateInput[],
): MissingDateBatchSummary {
  const results = inputs.map(resolveMissingElectionDate);
  const byReason = Object.fromEntries(ABSENCE_REASONS.map((reason) => [reason, 0])) as Record<
    AbsenceReason,
    number
  >;

  let datesResolved = 0;
  let absencesExplained = 0;
  let clerkChecks = 0;

  for (const result of results) {
    if (result.outcome === 'date_resolved') {
      datesResolved += 1;
    } else {
      absencesExplained += 1;
      byReason[result.reason] += 1;
      if (result.next_action === 'clerk_calendar_check') clerkChecks += 1;
    }
  }

  return {
    total: results.length,
    dates_resolved: datesResolved,
    absences_explained: absencesExplained,
    routed_to_clerk_calendar_check: clerkChecks,
    by_absence_reason: byReason,
    results,
  };
}
