// DN-27: Unified seat vote-outcome & current-holder status resolver for every elected office.
//
// Tracks two separate facts per seat:
//   1. `voteOutcome`: 'contested' | 'one_candidate' | 'elected_without_vote' | 'won_by_write_in'
//                   | 'nobody_ran' | 'result_not_known'
//   2. `holderStatus`: 'elected' | 'appointed' | 'holdover' | 'vacant' | 'not_known'
//
// Strict rules:
// - Write `nobody_ran` ONLY when a complete official paper proves it (certified candidate list or
//   certified result prints the contest with no name, OR the office is on the official list of
//   seats up and missing from the complete filing list AFTER the last closing day including
//   write-in and late filing days). NEVER infer `nobody_ran` from a missing result!
// - Resolve current holder in strict precedence order:
//   (a) Write-in winner in certified result -> `won_by_write_in` + `elected`
//   (b) Cancelled election where one candidate filed -> `elected_without_vote` + `elected`
//   (c) Appointment in official minutes or body page -> `appointed` (with date & source)
//   (d) Statutory holdover law (`data/statutory-holdover-rules.yaml`) -> `holdover` (with statute citation)
//   (e) Explicit vacancy source -> `vacant` (NEVER write `vacant` without an explicit vacancy source)
//   (f) Otherwise -> `not_known`
// - Pure, deterministic, zero PII.
import { IsoDateSchema, SafeUrlSchema, SourceKeySchema, text } from '@citizenrun/shared';
import type { BElection, BOffice, BOfficeholder, BResult } from '@citizenrun/shared';
import { z } from 'zod';
import { statutoryHoldoverPolicy } from '../shared/turnover.ts';
import type { StatutoryHoldoverPolicy } from '../shared/turnover.ts';
import { byteOrder } from './output.ts';

export const SEAT_VOTE_OUTCOMES = [
  'contested',
  'one_candidate',
  'elected_without_vote',
  'won_by_write_in',
  'nobody_ran',
  'result_not_known',
] as const;
export const SeatVoteOutcomeSchema = z.enum(SEAT_VOTE_OUTCOMES);
export type SeatVoteOutcome = z.infer<typeof SeatVoteOutcomeSchema>;

export const SEAT_HOLDER_STATUSES = [
  'elected',
  'appointed',
  'holdover',
  'vacant',
  'not_known',
] as const;
export const SeatHolderStatusSchema = z.enum(SEAT_HOLDER_STATUSES);
export type SeatHolderStatus = z.infer<typeof SeatHolderStatusSchema>;

export const BSeatOutcomeSchema = z
  .strictObject({
    seat_label: text(100).nullable(),
    vote_outcome: SeatVoteOutcomeSchema,
    holder_status: SeatHolderStatusSchema,
    holder_person_key: SourceKeySchema.nullable().optional(),
    vote_date: IsoDateSchema.nullable(),
    proving_source_url: SafeUrlSchema.nullable(),
    proving_quote: text(2000).nullable(),
    appointed_on: IsoDateSchema.nullable().optional(),
    holdover_citation: text(300).nullable().optional(),
    next_vote_date: IsoDateSchema.nullable(),
    next_vote_kind: z.enum(['regular', 'special']).nullable(),
  })
  .refine(
    (s) => s.vote_outcome !== 'nobody_ran' || s.proving_source_url !== null,
    'nobody_ran requires a complete official paper URL proving no candidate ran',
  )
  .refine(
    (s) => s.holder_status !== 'vacant' || s.proving_source_url !== null,
    'vacant requires an explicit official vacancy source URL',
  )
  .refine(
    (s) =>
      s.holder_status !== 'holdover' ||
      (s.holdover_citation !== undefined && s.holdover_citation !== null),
    'holdover requires a statutory citation',
  );
export type BSeatOutcome = z.infer<typeof BSeatOutcomeSchema>;

/**
 * Official paper proving nobody ran for a seat. Never synthesized from missing results.
 */
export type NobodyRanProof =
  | {
      readonly kind: 'printed_contest_no_name';
      readonly voteDate: string;
      readonly sourceUrl: string;
      readonly quote: string;
    }
  | {
      readonly kind: 'absent_from_complete_filing_list';
      readonly voteDate: string;
      /** Last closing day including write-in and late filing days (`YYYY-MM-DD`). */
      readonly lastClosingDay: string;
      readonly onOfficialSeatsUpList: boolean;
      readonly missingFromCompleteFilingList: boolean;
      readonly sourceUrl: string;
      readonly quote: string;
    };

/** Official minutes or body page confirming an appointment to a seat. */
export type SeatAppointmentEvidence = {
  readonly personKey: string | null;
  readonly appointedOn: string;
  readonly sourceUrl: string;
  readonly quote: string;
};

/** Official source explicitly stating a seat is vacant. */
export type ExplicitVacancyEvidence = {
  readonly sourceUrl: string;
  readonly quote: string;
  readonly since?: string | null;
};

export type SeatResolutionInput = {
  readonly state: string;
  readonly officeKey: string;
  readonly officeTypeId: string;
  readonly seatLabel?: string | null;
  readonly today: string;
  /** Most recent certified result for this seat on or before `today`, if any. */
  readonly certifiedResult?: BResult | null;
  /** True when the certified result's winning candidate won via write-in. */
  readonly certifiedWriteInWinner?: boolean;
  /** True when a certified cancellation / off-ballot notice elected the sole candidate without a vote. */
  readonly cancelledSingleFiler?: {
    readonly voteDate: string;
    readonly sourceUrl: string;
    readonly quote: string;
    readonly personKey?: string | null;
  } | null;
  /** Complete official paper proving nobody ran (NEVER from missing results). */
  readonly nobodyRanProof?: NobodyRanProof | null;
  /** Official appointment record from minutes or body page. */
  readonly appointment?: SeatAppointmentEvidence | null;
  /** Prior sitting holder eligible for statutory holdover if no successor won. */
  readonly priorHolder?: {
    readonly personKey: string;
    readonly sourceUrl: string | null;
  } | null;
  /** Current elected holder personKey (derived or sourced) when confirmed elected. */
  readonly currentElectedPersonKey?: string | null;
  /** Optional explicit override of statutory holdover policy (defaults to `statutoryHoldoverPolicy`). */
  readonly holdoverPolicy?: StatutoryHoldoverPolicy;
  /** Explicit official vacancy source (required to ever emit `vacant`). */
  readonly explicitVacancy?: ExplicitVacancyEvidence | null;
  /** Next upcoming vote date (`YYYY-MM-DD`) and kind (`regular` | `special`) for this seat. */
  readonly nextVote?: {
    readonly date: string;
    readonly kind: 'regular' | 'special';
  } | null;
};

export type ElectedSeatStatus = {
  readonly state: string;
  readonly officeKey: string;
  readonly officeTypeId: string;
  readonly outcome: BSeatOutcome;
};

export type SeatStatusBucketCounts = {
  readonly total: number;
  readonly vote_outcome: Record<SeatVoteOutcome, number>;
  readonly holder_status: Record<SeatHolderStatus, number>;
};

export type SeatOutcomeReportSummary = {
  readonly totals: SeatStatusBucketCounts;
  readonly byState: Readonly<Record<string, SeatStatusBucketCounts>>;
  readonly byOfficeKind: Readonly<Record<string, SeatStatusBucketCounts>>;
};

function emptyBucket(): SeatStatusBucketCounts {
  return {
    total: 0,
    vote_outcome: {
      contested: 0,
      one_candidate: 0,
      elected_without_vote: 0,
      won_by_write_in: 0,
      nobody_ran: 0,
      result_not_known: 0,
    },
    holder_status: {
      elected: 0,
      appointed: 0,
      holdover: 0,
      vacant: 0,
      not_known: 0,
    },
  };
}

function isValidNobodyRanProof(proof: NobodyRanProof | null | undefined, today: string): boolean {
  if (proof === null || proof === undefined) return false;
  if (proof.sourceUrl.trim() === '') return false;
  if (proof.kind === 'printed_contest_no_name') {
    return true;
  }
  return (
    proof.onOfficialSeatsUpList &&
    proof.missingFromCompleteFilingList &&
    today > proof.lastClosingDay
  );
}

function isResultElectedWithoutVote(result: BResult): boolean {
  if (result.no_vote !== undefined && result.no_vote !== null) return true;
  const candidates = result.candidates ?? [];
  const winners = candidates.filter((c) => c.winner);
  return (
    result.contested === false &&
    winners.length >= 1 &&
    winners.length === candidates.length &&
    (result.total_votes === null || result.total_votes === 0) &&
    candidates.every((c) => c.votes === 0)
  );
}

function isResultWriteInWinner(result: BResult, explicitFlag: boolean | undefined): boolean {
  if (explicitFlag === true) return true;
  const winners = (result.candidates ?? []).filter((c) => c.winner);
  return winners.some((w) => /\bwrite[\s-]?in\b/iu.test(w.name));
}

function isResultPrintedNoCandidate(result: BResult): boolean {
  if (!result.certified || result.source_url === null) return false;
  return result.candidates !== null && result.candidates.length === 0;
}

/**
 * Resolves the two separate DN-27 facts (`vote_outcome` and `holder_status`) for one elected seat
 * in strict statutory precedence order `(a) -> (b) -> (c) -> (d) -> (e) -> (f)`.
 */
export function resolveSeatVoteAndHolderStatus(input: SeatResolutionInput): BSeatOutcome {
  const result = input.certifiedResult ?? null;
  const nextVoteDate = input.nextVote?.date ?? null;
  const nextVoteKind = input.nextVote?.kind ?? null;
  const seatLabel = input.seatLabel ?? null;

  const base = {
    seat_label: seatLabel,
    next_vote_date: nextVoteDate,
    next_vote_kind: nextVoteKind,
  };

  // Determine vote_outcome first (strictly separated from holder_status).
  const certifiedWinners =
    result !== null && result.certified
      ? (result.candidates ?? []).filter((candidate) => candidate.winner)
      : [];

  // (a) Certified write-in winner -> `won_by_write_in` + `elected`.
  if (
    result !== null &&
    result.certified &&
    certifiedWinners.length > 0 &&
    isResultWriteInWinner(result, input.certifiedWriteInWinner)
  ) {
    return {
      ...base,
      vote_outcome: 'won_by_write_in',
      holder_status: 'elected',
      holder_person_key: input.currentElectedPersonKey ?? certifiedWinners[0]?.person_key ?? null,
      vote_date: result.election_date,
      proving_source_url: result.source_url,
      proving_quote: `Certified write-in winner (${result.election_date})`,
      appointed_on: null,
      holdover_citation: null,
    };
  }

  // (b) Cancelled election where one candidate filed (Berne IN, Temple/Madison/Elberton GA,
  // off-ballot statutory declarations) -> `elected_without_vote` + `elected`.
  if (input.cancelledSingleFiler !== undefined && input.cancelledSingleFiler !== null) {
    return {
      ...base,
      vote_outcome: 'elected_without_vote',
      holder_status: 'elected',
      holder_person_key:
        input.cancelledSingleFiler.personKey ?? input.currentElectedPersonKey ?? null,
      vote_date: input.cancelledSingleFiler.voteDate,
      proving_source_url: input.cancelledSingleFiler.sourceUrl,
      proving_quote: input.cancelledSingleFiler.quote,
      appointed_on: null,
      holdover_citation: null,
    };
  }
  if (
    result !== null &&
    result.certified &&
    certifiedWinners.length > 0 &&
    isResultElectedWithoutVote(result)
  ) {
    return {
      ...base,
      vote_outcome: 'elected_without_vote',
      holder_status: 'elected',
      holder_person_key: input.currentElectedPersonKey ?? certifiedWinners[0]?.person_key ?? null,
      vote_date: result.election_date,
      proving_source_url: result.source_url,
      proving_quote:
        result.no_vote !== undefined && result.no_vote !== null
          ? `Elected without vote under ${result.no_vote.law}`
          : `Unopposed candidate elected without vote (${result.election_date})`,
      appointed_on: null,
      holdover_citation: null,
    };
  }

  // Standard certified ballot winner (contested vs one_candidate).
  if (result !== null && result.certified && certifiedWinners.length > 0) {
    const namedCandidates = result.candidates ?? [];
    const voteOutcome: SeatVoteOutcome =
      result.contested === false || namedCandidates.length === 1 ? 'one_candidate' : 'contested';
    return {
      ...base,
      vote_outcome: voteOutcome,
      holder_status: 'elected',
      holder_person_key: input.currentElectedPersonKey ?? certifiedWinners[0]?.person_key ?? null,
      vote_date: result.election_date,
      proving_source_url: result.source_url,
      proving_quote:
        voteOutcome === 'one_candidate'
          ? `One candidate on ballot (${result.election_date})`
          : `Contested election result (${result.election_date})`,
      appointed_on: null,
      holdover_citation: null,
    };
  }

  // No certified winner for this term: establish `vote_outcome` without ever guessing `nobody_ran`.
  let voteOutcome: SeatVoteOutcome = 'result_not_known';
  let voteDate: string | null = result?.election_date ?? null;
  let provingSourceUrl: string | null = result?.source_url ?? null;
  let provingQuote: string | null = null;

  if (isValidNobodyRanProof(input.nobodyRanProof, input.today) && input.nobodyRanProof != null) {
    voteOutcome = 'nobody_ran';
    voteDate = input.nobodyRanProof.voteDate;
    provingSourceUrl = input.nobodyRanProof.sourceUrl;
    provingQuote = input.nobodyRanProof.quote;
  } else if (result !== null && isResultPrintedNoCandidate(result)) {
    voteOutcome = 'nobody_ran';
    voteDate = result.election_date;
    provingSourceUrl = result.source_url;
    provingQuote = `Certified result printed contest with no candidate (${result.election_date})`;
  }

  // Now resolve `holder_status` in strict precedence: (c) appointed -> (d) holdover -> (e) vacant -> (f) not_known.

  // (c) Appointment in official minutes or body page.
  if (input.appointment !== undefined && input.appointment !== null) {
    return {
      ...base,
      vote_outcome: voteOutcome,
      holder_status: 'appointed',
      holder_person_key: input.appointment.personKey,
      vote_date: voteDate,
      proving_source_url: input.appointment.sourceUrl,
      proving_quote: input.appointment.quote,
      appointed_on: input.appointment.appointedOn,
      holdover_citation: null,
    };
  }

  // (d) Statutory holdover law of the state (keeping last holder with statute citation),
  // ONLY when no replacement won (proved nobody_ran or certified result had no winner).
  const policy = input.holdoverPolicy ?? statutoryHoldoverPolicy(input.state, input.officeTypeId);
  const noSuccessorProved =
    voteOutcome === 'nobody_ran' ||
    (result !== null && result.certified && certifiedWinners.length === 0);
  if (
    policy.mode === 'hold_until_successor' &&
    noSuccessorProved &&
    input.priorHolder !== undefined &&
    input.priorHolder !== null
  ) {
    return {
      ...base,
      vote_outcome: voteOutcome,
      holder_status: 'holdover',
      holder_person_key: input.priorHolder.personKey,
      vote_date: voteDate,
      proving_source_url: provingSourceUrl ?? input.priorHolder.sourceUrl,
      proving_quote: provingQuote ?? `Statutory holdover under ${policy.citation}`,
      appointed_on: null,
      holdover_citation: policy.citation,
    };
  }

  // (e) Explicit vacancy source (NEVER write `vacant` without a source explicitly saying so!).
  if (
    input.explicitVacancy !== undefined &&
    input.explicitVacancy !== null &&
    input.explicitVacancy.sourceUrl.trim() !== ''
  ) {
    return {
      ...base,
      vote_outcome: voteOutcome,
      holder_status: 'vacant',
      holder_person_key: null,
      vote_date: voteDate,
      proving_source_url: input.explicitVacancy.sourceUrl,
      proving_quote: input.explicitVacancy.quote,
      appointed_on: null,
      holdover_citation: null,
    };
  }

  // If a current elected holder still sits in an unexpired term (no result yet for the next vote),
  // reflect them as `elected` with `result_not_known` for the unloaded/future vote.
  if (
    voteOutcome === 'result_not_known' &&
    input.currentElectedPersonKey !== undefined &&
    input.currentElectedPersonKey !== null
  ) {
    return {
      ...base,
      vote_outcome: 'result_not_known',
      holder_status: 'elected',
      holder_person_key: input.currentElectedPersonKey,
      vote_date: voteDate,
      proving_source_url: provingSourceUrl,
      proving_quote: provingQuote,
      appointed_on: null,
      holdover_citation: null,
    };
  }

  // (f) Otherwise -> `not_known`.
  return {
    ...base,
    vote_outcome: voteOutcome,
    holder_status: 'not_known',
    holder_person_key: null,
    vote_date: voteDate,
    proving_source_url: provingSourceUrl,
    proving_quote: provingQuote,
    appointed_on: null,
    holdover_citation: null,
  };
}

/** Aggregates per-state and per-office-kind counts for the derive run report. */
export function summarizeSeatOutcomes(
  entries: readonly ElectedSeatStatus[],
): SeatOutcomeReportSummary {
  const totals = emptyBucket();
  const byState: Record<string, SeatStatusBucketCounts> = {};
  const byOfficeKind: Record<string, SeatStatusBucketCounts> = {};

  const record = (bucket: SeatStatusBucketCounts, outcome: BSeatOutcome): void => {
    (bucket as { total: number }).total += 1;
    bucket.vote_outcome[outcome.vote_outcome] += 1;
    bucket.holder_status[outcome.holder_status] += 1;
  };

  for (const entry of entries) {
    record(totals, entry.outcome);
    const st = entry.state.toUpperCase();
    const stateBucket = byState[st] ?? (byState[st] = emptyBucket());
    record(stateBucket, entry.outcome);
    const kindBucket =
      byOfficeKind[entry.officeTypeId] ?? (byOfficeKind[entry.officeTypeId] = emptyBucket());
    record(kindBucket, entry.outcome);
  }

  return { totals, byState, byOfficeKind };
}

function nextUpcomingVote(
  elections: readonly BElection[],
  today: string,
): { readonly date: string; readonly kind: 'regular' | 'special' } | null {
  const future = elections
    .filter(
      (e) =>
        e.election_date >= today &&
        (e.kind === 'general' ||
          e.kind === 'special' ||
          e.kind === 'general_runoff' ||
          e.elects_outright === true),
    )
    .sort((a, b) => byteOrder(a.election_date, b.election_date));
  const first = future[0];
  if (first === undefined) return null;
  return {
    date: first.election_date,
    kind: first.kind === 'special' ? 'special' : 'regular',
  };
}

function latestCertifiedDecidingResult(results: readonly BResult[], today: string): BResult | null {
  const eligible = results
    .filter(
      (r) =>
        r.certified &&
        r.election_date <= today &&
        (r.kind === 'general' ||
          r.kind === 'general_runoff' ||
          r.kind === 'special' ||
          r.kind === 'retention'),
    )
    .sort((a, b) => byteOrder(b.election_date, a.election_date));
  return eligible[0] ?? null;
}

/**
 * Evaluates DN-27 vote outcome and current holder status across every non-placeholder elected
 * office in a derive run, returning per-office outcomes and per-state/per-office-kind counts.
 */
export function evaluateElectedSeatsStatus(input: {
  readonly state?: string;
  readonly today: string;
  readonly offices: readonly BOffice[];
  readonly resultsByOffice: ReadonlyMap<string, readonly BResult[]>;
  readonly electionsByOffice: ReadonlyMap<string, readonly BElection[]>;
  readonly currentHoldersByOffice: ReadonlyMap<string, readonly BOfficeholder[]>;
  readonly noCandidateProofByOffice?: ReadonlyMap<string, NobodyRanProof>;
  readonly appointmentsByOffice?: ReadonlyMap<string, SeatAppointmentEvidence>;
  readonly vacancySourcesByOffice?: ReadonlyMap<string, ExplicitVacancyEvidence>;
}): {
  readonly seatOutcomes: readonly ElectedSeatStatus[];
  readonly summary: SeatOutcomeReportSummary;
} {
  const seatOutcomes: ElectedSeatStatus[] = [];

  for (const office of input.offices) {
    if (office.placeholder) continue;
    const officeState = (input.state ?? office.slug.slice(0, 2)).toUpperCase();
    const results = input.resultsByOffice.get(office.slug) ?? [];
    const elections = input.electionsByOffice.get(office.slug) ?? [];
    const holders = input.currentHoldersByOffice.get(office.slug) ?? [];

    const latestResult = latestCertifiedDecidingResult(results, input.today);
    const nextVote = nextUpcomingVote(elections, input.today);
    const firstHolder = holders[0] ?? null;

    // Detect appointment evidence either from explicit map or from holder person proof quote.
    let appointment = input.appointmentsByOffice?.get(office.slug) ?? null;
    if (appointment === null && firstHolder !== null) {
      const personMeta = firstHolder.field_meta['person'];
      const quote = personMeta?.quote ?? '';
      if (
        personMeta?.source_url != null &&
        /\b(?:appointed|appointment)\b/iu.test(quote) &&
        !/\belected\b/iu.test(quote)
      ) {
        appointment = {
          personKey: firstHolder.person_key,
          appointedOn: firstHolder.since ?? personMeta.checked_at.slice(0, 10),
          sourceUrl: personMeta.source_url,
          quote,
        };
      }
    }

    const outcome = resolveSeatVoteAndHolderStatus({
      state: officeState,
      officeKey: office.slug,
      officeTypeId: office.office_type_id,
      today: input.today,
      certifiedResult: latestResult,
      nobodyRanProof: input.noCandidateProofByOffice?.get(office.slug) ?? null,
      appointment,
      priorHolder:
        firstHolder !== null
          ? {
              personKey: firstHolder.person_key,
              sourceUrl: firstHolder.field_meta['person']?.source_url ?? null,
            }
          : null,
      currentElectedPersonKey:
        appointment === null && firstHolder !== null ? firstHolder.person_key : null,
      explicitVacancy: input.vacancySourcesByOffice?.get(office.slug) ?? null,
      nextVote,
    });

    seatOutcomes.push({
      state: officeState,
      officeKey: office.slug,
      officeTypeId: office.office_type_id,
      outcome,
    });
  }

  seatOutcomes.sort((a, b) => byteOrder(a.officeKey, b.officeKey));
  return {
    seatOutcomes,
    summary: summarizeSeatOutcomes(seatOutcomes),
  };
}
