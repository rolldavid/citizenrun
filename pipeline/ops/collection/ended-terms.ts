// Nightly check for single-seat offices whose term ended (or ends within 14 days) without a new
// holder. Uses the printed list date (never checked_at), compares results strictly against the
// newest vote, and resolves first days with the same term-start function stage 10a uses.
// Outputs contain office keys, dates, causes, and aggregate counts only — never personal names.
import { IsoDateSchema } from '@citizenrun/shared';
import { z } from 'zod';
import type { TermStartRule } from '../../templates/schema.ts';
import { termStartDate } from '../../templates/term-start.ts';

export const ENDED_TERMS_KEY = 'reports/collection/v2/ended-terms.json';
export const SOON_DAYS = 14;
export const SEATED_KINDS: ReadonlySet<string> = new Set([
  'general',
  'general_runoff',
  'special',
  'retention',
]);

export const ENDED_TERM_CAUSES = [
  'vote_not_read',
  'second_vote_not_read',
  'result_not_final',
  'winner_not_seated',
  'old_holder_kept',
  'no_vote_known',
] as const;
export type EndedTermCause = (typeof ENDED_TERM_CAUSES)[number];

export const ENDED_TERM_SEAT_STATES = ['empty', 'old_name', 'soon'] as const;
export type EndedTermSeatState = (typeof ENDED_TERM_SEAT_STATES)[number];

export type EndedTermInput = {
  readonly officeKey: string;
  readonly state: string;
  readonly officeType: string;
  readonly population: number;
  readonly seats: number;
  /** Newest regular or special vote on or before today, from elections and results. */
  readonly lastVote: string | null;
  /** First day of the term that follows `lastVote` (resolved with stage 10a's rule); null when unknown. */
  readonly firstDay: string | null;
  /** Newest term_end or until across all holder rows (including rows that are no longer current). */
  readonly lastTermEnd: string | null;
  /** Current holder shown today. `listDay` is the printed list date (`stated_on`), never `checked_at`. */
  readonly holder: { readonly since: string | null; readonly listDay: string | null } | null;
  /** Result of `lastVote` (or of its completed second vote); null when no row for that vote exists. */
  readonly result: {
    readonly certified: boolean;
    readonly kind: string;
    readonly winners: number;
    readonly majority: boolean | null;
  } | null;
  /** A second vote (runoff) due after `lastVote`. */
  readonly secondVote: string | null;
  /** Effective date of a stated vacancy (stage 10 `vacantOffices`), or null. */
  readonly vacantSince: string | null;
};

export const EndedTermRowSchema = z.strictObject({
  officeKey: z.string().min(1),
  state: z.string().regex(/^[A-Z]{2}$/u),
  officeType: z.string().min(1),
  population: z.int().nonnegative(),
  state_of_seat: z.enum(ENDED_TERM_SEAT_STATES),
  cause: z.enum(ENDED_TERM_CAUSES),
  since: IsoDateSchema,
  lastVote: IsoDateSchema.nullable(),
});
export type EndedTermRow = z.infer<typeof EndedTermRowSchema>;

const CauseCountsSchema = z.strictObject({
  vote_not_read: z.int().nonnegative(),
  second_vote_not_read: z.int().nonnegative(),
  result_not_final: z.int().nonnegative(),
  winner_not_seated: z.int().nonnegative(),
  old_holder_kept: z.int().nonnegative(),
  no_vote_known: z.int().nonnegative(),
});
export type EndedTermCauseCounts = z.infer<typeof CauseCountsSchema>;

export const EndedTermsStateSummarySchema = z.strictObject({
  state: z.string().regex(/^[A-Z]{2}$/u),
  total: z.int().nonnegative(),
  empty: z.int().nonnegative(),
  old_name: z.int().nonnegative(),
  soon: z.int().nonnegative(),
  byCause: CauseCountsSchema,
});
export type EndedTermsStateSummary = z.infer<typeof EndedTermsStateSummarySchema>;

export const VerifyStartActionSchema = z.strictObject({
  action: z.literal('verify_start'),
  officeKey: z.string().min(1),
  state: z.string().regex(/^[A-Z]{2}$/u),
  officeType: z.string().min(1),
  population: z.int().nonnegative(),
  lastTermEnd: IsoDateSchema,
  lastVote: IsoDateSchema.nullable(),
  holderSince: IsoDateSchema.nullable(),
  holderListDay: z.string().min(4).max(10).nullable(),
  /** Explicitly never evicts a still-present holder by inference. */
  evict: z.literal(false),
});
export type VerifyStartAction = z.infer<typeof VerifyStartActionSchema>;

export const EndedTermsReportSchema = z.strictObject({
  day: IsoDateSchema,
  version: z.string().min(1).optional(),
  totals: z.strictObject({
    total: z.int().nonnegative(),
    empty: z.int().nonnegative(),
    old_name: z.int().nonnegative(),
    soon: z.int().nonnegative(),
    verify_start: z.int().nonnegative().optional(),
    byCause: CauseCountsSchema,
  }),
  byState: z.array(EndedTermsStateSummarySchema),
  rows: z.array(EndedTermRowSchema),
  verifyStartActions: z.array(VerifyStartActionSchema).optional(),
});
export type EndedTermsReport = z.infer<typeof EndedTermsReportSchema>;

const PART_DAY = /^(\d{4})(?:-(\d{2})(?:-(\d{2}))?)?$/u;

/**
 * Earliest calendar day a partial or full `stated_on` date can represent (`YYYY` -> `YYYY-01-01`,
 * `YYYY-MM` -> `YYYY-MM-01`, `YYYY-MM-DD` -> `YYYY-MM-DD`). Prevents an imprecise year or month
 * from falsely qualifying as post-turnover proof.
 */
export function partDayStart(partDay: string | null | undefined): string | null {
  if (partDay === null || partDay === undefined) return null;
  const match = PART_DAY.exec(partDay);
  if (match === null) return null;
  const [, year = '', month = '01', day = '01'] = match;
  return `${year}-${month}-${day}`;
}

/**
 * Resolves the first day of the term following `lastVote` using stage 10a's `termStartDate`
 * function. Falls back to a result's stage-10a `takes_office_on` date when no rule is supplied.
 */
export function resolveEndedTermStart(
  rule: TermStartRule | null,
  lastVote: string | null,
  options: {
    readonly seatLabel?: string | null;
    readonly fallbackTakesOfficeOn?: string | null;
  } = {},
): string | null {
  if (rule !== null && lastVote !== null) {
    const year = Number(lastVote.slice(0, 4));
    if (Number.isInteger(year)) {
      try {
        return termStartDate(rule, year, {
          electionDate: lastVote,
          ...(options.seatLabel !== undefined ? { seatLabel: options.seatLabel } : {}),
        });
      } catch (error) {
        if (!(error instanceof RangeError)) throw error;
      }
    }
  }
  return options.fallbackTakesOfficeOn ?? null;
}

function addDaysIso(day: string, n: number): string {
  return new Date(Date.parse(`${day}T00:00:00.000Z`) + n * 86_400_000).toISOString().slice(0, 10);
}

function emptyCauseCounts(): {
  vote_not_read: number;
  second_vote_not_read: number;
  result_not_final: number;
  winner_not_seated: number;
  old_holder_kept: number;
  no_vote_known: number;
} {
  return {
    vote_not_read: 0,
    second_vote_not_read: 0,
    result_not_final: 0,
    winner_not_seated: 0,
    old_holder_kept: 0,
    no_vote_known: 0,
  };
}

/**
 * Evaluates a single-seat office on `today`. Returns a row when its term has ended or ends within
 * `SOON_DAYS` without a confirmed new holder; returns null for multi-seat boards, stated vacancies,
 * offices with fresh post-start proof, or upcoming terms with a certified seatable winner.
 */
export function endedTerm(o: EndedTermInput, today: string): EndedTermRow | null {
  if (o.seats !== 1 || o.vacantSince !== null) return null;
  const turn = o.firstDay ?? o.lastTermEnd;
  if (turn === null || turn > addDaysIso(today, SOON_DAYS)) return null;

  // A holder counts as new only when its term began on or after the turn, or the list itself
  // prints a date on or after the turn (`stated_on`, never `checked_at`).
  const listDayStart = partDayStart(o.holder?.listDay);
  const fresh =
    o.holder !== null &&
    o.firstDay !== null &&
    ((o.holder.since !== null && o.holder.since >= o.firstDay) ||
      (listDayStart !== null && listDayStart >= o.firstDay));
  if (o.holder !== null && (fresh || o.firstDay === null)) return null;

  const r = o.result;
  const seatable =
    r !== null &&
    r.certified &&
    r.winners === 1 &&
    (SEATED_KINDS.has(r.kind) || r.majority === true);
  const soon = turn > today;
  if (soon && seatable) return null; // Certified winner waits for the first day.

  const cause: EndedTermCause =
    o.lastVote === null ||
    (o.lastTermEnd !== null && o.firstDay === null && o.lastVote < addDaysIso(o.lastTermEnd, -400))
      ? 'no_vote_known'
      : o.secondVote !== null && o.secondVote <= today && !seatable
        ? 'second_vote_not_read'
        : r === null
          ? 'vote_not_read'
          : !r.certified
            ? 'result_not_final'
            : seatable && o.holder !== null
              ? 'old_holder_kept'
              : 'winner_not_seated';

  return {
    officeKey: o.officeKey,
    state: o.state,
    officeType: o.officeType,
    population: o.population,
    state_of_seat: soon ? 'soon' : o.holder === null ? 'empty' : 'old_name',
    cause,
    since: turn,
    lastVote: o.lastVote,
  };
}

/**
 * Evaluates all offices and sorts empty seats first, then old names, then upcoming turnovers;
 * inside each group, largest population first and office key ascending as deterministic tiebreaker.
 */
export function endedTerms(
  offices: Iterable<EndedTermInput>,
  today: string,
): readonly EndedTermRow[] {
  IsoDateSchema.parse(today);
  const rank: Readonly<Record<EndedTermSeatState, number>> = {
    empty: 0,
    old_name: 1,
    soon: 2,
  };
  const out: EndedTermRow[] = [];
  for (const o of offices) {
    const row = endedTerm(o, today);
    if (row !== null) out.push(row);
  }
  return out.sort(
    (a, b) =>
      rank[a.state_of_seat] - rank[b.state_of_seat] ||
      b.population - a.population ||
      (a.officeKey < b.officeKey ? -1 : a.officeKey > b.officeKey ? 1 : 0),
  );
}

/**
 * Produces a separate `verify_start` action for a single-seat office whose term has ended (or ends
 * within `SOON_DAYS`) while a holder is still present and the new term's first day is unknown.
 * Never evicts that holder by inference (`endedTerm` still returns null for this case).
 */
export function verifyStartAction(o: EndedTermInput, today: string): VerifyStartAction | null {
  if (o.seats !== 1 || o.vacantSince !== null) return null;
  if (o.holder === null || o.firstDay !== null || o.lastTermEnd === null) return null;
  if (o.lastTermEnd > addDaysIso(today, SOON_DAYS)) return null;
  return {
    action: 'verify_start',
    officeKey: o.officeKey,
    state: o.state,
    officeType: o.officeType,
    population: o.population,
    lastTermEnd: o.lastTermEnd,
    lastVote: o.lastVote,
    holderSince: o.holder.since,
    holderListDay: o.holder.listDay,
    evict: false,
  };
}

/** Collects deterministic `verify_start` actions sorted by population desc, then officeKey asc. */
export function verifyStartActions(
  offices: Iterable<EndedTermInput>,
  today: string,
): readonly VerifyStartAction[] {
  IsoDateSchema.parse(today);
  const out: VerifyStartAction[] = [];
  for (const o of offices) {
    const action = verifyStartAction(o, today);
    if (action !== null) out.push(action);
  }
  return out.sort(
    (a, b) =>
      b.population - a.population ||
      (a.officeKey < b.officeKey ? -1 : a.officeKey > b.officeKey ? 1 : 0),
  );
}

/** Builds a schema-validated aggregate report by state and cause (office keys and counts only). */
export function summarizeEndedTerms(
  rows: readonly EndedTermRow[],
  today: string,
  version?: string,
  verifyStart: readonly VerifyStartAction[] = [],
): EndedTermsReport {
  IsoDateSchema.parse(today);
  const totals = {
    total: 0,
    empty: 0,
    old_name: 0,
    soon: 0,
    byCause: emptyCauseCounts(),
  };
  const states = new Map<
    string,
    {
      total: number;
      empty: number;
      old_name: number;
      soon: number;
      byCause: ReturnType<typeof emptyCauseCounts>;
    }
  >();

  for (const row of rows) {
    totals.total++;
    totals[row.state_of_seat]++;
    totals.byCause[row.cause]++;
    const entry = states.get(row.state) ?? {
      total: 0,
      empty: 0,
      old_name: 0,
      soon: 0,
      byCause: emptyCauseCounts(),
    };
    entry.total++;
    entry[row.state_of_seat]++;
    entry.byCause[row.cause]++;
    states.set(row.state, entry);
  }

  const byState: EndedTermsStateSummary[] = [...states.entries()]
    .map(([state, counts]) => ({ state, ...counts }))
    .sort(
      (a, b) =>
        b.empty - a.empty ||
        b.old_name - a.old_name ||
        b.total - a.total ||
        (a.state < b.state ? -1 : 1),
    );

  return EndedTermsReportSchema.parse({
    day: today,
    ...(version !== undefined ? { version } : {}),
    totals: {
      ...totals,
      ...(verifyStart.length > 0 ? { verify_start: verifyStart.length } : {}),
    },
    byState,
    rows: [...rows],
    ...(verifyStart.length > 0 ? { verifyStartActions: [...verifyStart] } : {}),
  });
}

/** Formats ended-term counts by state and cause for the nightly operations report. Never prints names. */
export function endedTermsMarkdown(report: EndedTermsReport, maxStates = 15): string[] {
  const { totals } = report;
  const verifyStartCount = totals.verify_start ?? report.verifyStartActions?.length ?? 0;
  if (totals.total === 0 && verifyStartCount === 0) return [];
  const fmt = (n: number) => n.toLocaleString('en-US');
  const lines = [
    '',
    `### Ended terms without a new holder (as of ${report.day})`,
    '',
    `Flagged single-seat offices: **${fmt(totals.total)}** (empty: ${fmt(totals.empty)}, old name: ${fmt(totals.old_name)}, within ${String(SOON_DAYS)} days: ${fmt(totals.soon)}). ` +
      `Causes: vote not read ${fmt(totals.byCause.vote_not_read)}, second vote not read ${fmt(totals.byCause.second_vote_not_read)}, result not final ${fmt(totals.byCause.result_not_final)}, winner not seated ${fmt(totals.byCause.winner_not_seated)}, old holder kept ${fmt(totals.byCause.old_holder_kept)}, no vote known ${fmt(totals.byCause.no_vote_known)}.` +
      (verifyStartCount > 0
        ? ` Separate verify-start checks (still-present holders with unknown first day; never evicted by inference): ${fmt(verifyStartCount)}.`
        : ''),
  ];
  const top = report.byState.slice(0, maxStates);
  if (top.length > 0) {
    lines.push(
      '',
      '| State | Flagged | Empty | Old name | Soon | Vote not read | Second vote | Result not final | Winner not seated | Old kept | No vote |',
      '|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|',
      ...top.map(
        (s) =>
          `| ${s.state} | ${fmt(s.total)} | ${fmt(s.empty)} | ${fmt(s.old_name)} | ${fmt(s.soon)} | ${fmt(s.byCause.vote_not_read)} | ${fmt(s.byCause.second_vote_not_read)} | ${fmt(s.byCause.result_not_final)} | ${fmt(s.byCause.winner_not_seated)} | ${fmt(s.byCause.old_holder_kept)} | ${fmt(s.byCause.no_vote_known)} |`,
      ),
    );
  }
  return lines;
}
