import { daysUntil, localDateTimeIn } from '../time/days-until.ts';
import type { ElectionKind, TurnoutClass } from './turnout-class.ts';

/** One election of an office as scoring reads it (elections). */
export type ScoringElection = {
  id: string;
  electionDate: string;
  kind: ElectionKind;
  party: string | null;
  filingOpens: string | null;
  filingDeadline: string | null;
  filingDeadlineTime: string | null;
  /** Two sources give two closing days: the day still orders the elections and is never stored as next. */
  closingDisputed?: boolean;
  turnoutClass: TurnoutClass;
};

/** The next fileable election and the election the office is scored on (L-target-election). */
export type TargetElection = {
  /** offices.next_election_id */
  nextFileable: ScoringElection | null;
  /** The election the scores use. */
  target: ScoringElection | null;
  /** True when no election of the office is fileable. */
  filingClosed: boolean;
  /** True when the office's only coming elections are retention elections: it has no target (rule 1a). */
  retentionOnly: boolean;
};

/** The order of kinds when deadlines and dates tie. */
const KIND_ORDER: Readonly<Record<ElectionKind, number>> = {
  primary: 0,
  general: 1,
  special: 2,
  primary_runoff: 3,
  general_runoff: 4,
  retention: 5,
}; // L-target-election

/** Kinds nobody files for: a runoff has no filing track, and a retention election asks only whether a sitting judge stays. */
const NEVER_FILEABLE: ReadonlySet<ElectionKind> = new Set([
  'primary_runoff',
  'general_runoff',
  'retention',
]);

function compareText(a: string, b: string): number {
  if (a === b) {
    return 0;
  }
  return a < b ? -1 : 1;
}

function compareFileable(a: ScoringElection, b: ScoringElection): number {
  return (
    compareText(a.filingDeadline ?? a.electionDate, b.filingDeadline ?? b.electionDate) ||
    compareText(a.electionDate, b.electionDate) ||
    KIND_ORDER[a.kind] - KIND_ORDER[b.kind] ||
    compareText(a.party ?? '', b.party ?? '') ||
    compareText(a.id, b.id)
  );
}

function compareByDate(a: ScoringElection, b: ScoringElection): number {
  return compareText(a.electionDate, b.electionDate) || compareText(a.id, b.id);
}

/** The first election of `kind` in a pool already in date order, optionally of one party; null when none. */
function firstOf(
  pool: readonly ScoringElection[],
  kind: ElectionKind,
  party?: string | null,
): ScoringElection | null {
  return pool.find((e) => e.kind === kind && (party === undefined || e.party === party)) ?? null;
}

/** The next fileable election and the election the office is scored on, counted in `zone` (the fallback zone when null); both null when no election is fileable or coming, with `retentionOnly` true when the only coming ones are retention elections. */
export function targetElection(
  elections: readonly ScoringElection[],
  decidedIn: 'primary' | 'general',
  dominantParty: 'democratic' | 'republican' | null,
  zone: string | null,
  now: Date,
): TargetElection {
  const today = localDateTimeIn(zone, now).date;
  // A runoff or a retention election is never fileable: no candidate files for one.
  const fileable = elections.filter((e) => {
    if (NEVER_FILEABLE.has(e.kind)) {
      return false;
    }
    return e.filingDeadline !== null
      ? daysUntil(e.filingDeadline, zone, now) >= 0
      : e.electionDate > today;
  });
  const nextFileable = [...fileable].sort(compareFileable)[0] ?? null;
  const filingClosed = fileable.length === 0;
  // A retention election is never the target.
  const pool = (
    filingClosed
      ? elections.filter((e) => e.kind !== 'retention' && e.electionDate >= today)
      : fileable
  )
    .slice()
    .sort(compareByDate);
  if (pool.length === 0) {
    // Rule 1a: only the incumbent stands in a retention election, so an office whose coming
    // elections are all retention elections has nothing to file for.
    const retentionOnly = elections.some((e) => e.kind === 'retention' && e.electionDate >= today);
    return { nextFileable, target: null, filingClosed, retentionOnly };
  }
  let target: ScoringElection | null = null;
  if (decidedIn === 'primary') {
    target = firstOf(pool, 'primary', dominantParty) ?? firstOf(pool, 'primary', null);
  }
  target ??= firstOf(pool, 'general') ?? firstOf(pool, 'special') ?? pool[0] ?? null;
  return { nextFileable, target, filingClosed, retentionOnly: false };
}
