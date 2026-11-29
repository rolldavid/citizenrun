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
};

/** The order of kinds when deadlines and dates tie. */
const KIND_ORDER: Readonly<Record<ElectionKind, number>> = {
  primary: 0,
  general: 1,
  special: 2,
  primary_runoff: 3,
  general_runoff: 4,
}; // L-target-election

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

/** The next fileable election and the election the office is scored on, counted in `zone` (the fallback zone when null); both null when no election is fileable or coming. */
export function targetElection(
  elections: readonly ScoringElection[],
  decidedIn: 'primary' | 'general',
  dominantParty: 'democratic' | 'republican' | null,
  zone: string | null,
  now: Date,
): TargetElection {
  const today = localDateTimeIn(zone, now).date;
  // A runoff is never fileable: no candidate files for one and it has no filing track.
  const fileable = elections.filter((e) => {
    if (e.kind === 'primary_runoff' || e.kind === 'general_runoff') {
      return false;
    }
    return e.filingDeadline !== null
      ? daysUntil(e.filingDeadline, zone, now) >= 0
      : e.electionDate > today;
  });
  const nextFileable = [...fileable].sort(compareFileable)[0] ?? null;
  const filingClosed = fileable.length === 0;
  const pool = (filingClosed ? elections.filter((e) => e.electionDate >= today) : fileable)
    .slice()
    .sort(compareByDate);
  if (pool.length === 0) {
    return { nextFileable, target: null, filingClosed };
  }
  let target: ScoringElection | null = null;
  if (decidedIn === 'primary') {
    target = firstOf(pool, 'primary', dominantParty) ?? firstOf(pool, 'primary', null);
  }
  target ??= firstOf(pool, 'general') ?? firstOf(pool, 'special') ?? pool[0] ?? null;
  return { nextFileable, target, filingClosed };
}
