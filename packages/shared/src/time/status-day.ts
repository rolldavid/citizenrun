import type { CandidacyStatus } from '../schemas/civic.ts';

// `candidacies.status_history` gives every entry a day, and few of them are stated by a source: where
// a list names no day for a status, the loader writes the day it read the list. These are the one
// place that tells the two apart. Pure, so rows already stored come out right.

/**
 * True when a source states the day of the entry at `index` of a status history. A win and a loss
 * have the day of their election. A first entry of `filed` or `committee_registered` has the day its
 * list states for it, which is `filedOn`. That day is the day of the filing alone: a candidate first
 * seen as qualified or on the ballot did not reach that status on it. Every other day is the day the
 * list was read.
 */
export function statusDayKnown(
  entry: { readonly status: CandidacyStatus; readonly on: string },
  index: number,
  filedOn: string | null,
): boolean {
  if (entry.status === 'won' || entry.status === 'lost') {
    return true;
  }
  return (
    index === 0 &&
    entry.on === filedOn &&
    (entry.status === 'filed' || entry.status === 'committee_registered')
  );
}

/** An entry of a candidacy's `statusHistory`; an answer from before `dayKnown` was sent has none. */
type StatusEntry = {
  readonly status: CandidacyStatus;
  readonly on: string;
  readonly dayKnown?: boolean;
};

/**
 * The day to show with an entry of a candidacy's `statusHistory`, or null where only the status is
 * shown. An answer from before `dayKnown` was sent says nothing of its days: of those, only the
 * election day of a win or a loss is shown.
 */
export function shownStatusDay(entry: StatusEntry): string | null {
  const known = entry.dayKnown ?? (entry.status === 'won' || entry.status === 'lost');
  return known ? entry.on : null;
}

/**
 * The day a candidacy was filed, or null where no list states it. The stored day of a candidacy that is
 * a campaign committee, or began as one, is the day the committee was registered, which is no filing.
 */
export function filingDay(candidacy: {
  readonly status?: CandidacyStatus;
  readonly filedOn: string | null;
  readonly statusHistory: readonly { readonly status: CandidacyStatus }[];
}): string | null {
  return candidacy.status === 'committee_registered' ||
    candidacy.statusHistory[0]?.status === 'committee_registered'
    ? null
    : candidacy.filedOn;
}

/** The lists of campaign-finance agencies: the day each states is the day a campaign registered. */
const REGISTRATION_SOURCES: ReadonlySet<string> = new Set([
  'co-tracer-candidates',
  'tx-finance',
  'wa-finance',
]);

/**
 * The `filedOn` to send for a stored candidacy, whose stored day came from the list that `source`
 * names. A campaign first read as withdrawn from a list of registrations has the day it registered
 * there and nothing in its history that says so: it is sent without a day. One first read as
 * registered keeps its day, which its first status tells from a filing (`filingDay`).
 */
export function statedFiledOn(candidacy: {
  readonly source: string;
  readonly filedOn: string | null;
  readonly statusHistory: readonly { readonly status: CandidacyStatus }[];
}): string | null {
  return candidacy.statusHistory[0]?.status === 'withdrawn' &&
    REGISTRATION_SOURCES.has(candidacy.source)
    ? null
    : candidacy.filedOn;
}

/** What a candidacy's timeline shows: the statuses in their order, and the filing beside them. */
export type CandidacyTimeline = {
  /** The day of the filing where no step shows it; null where one does or no list states it. */
  readonly filed: string | null;
  /** Each status with the day to show, or null. */
  readonly steps: readonly { readonly status: CandidacyStatus; readonly day: string | null }[];
};

/**
 * The days a candidacy's timeline shows. The day of the filing is shown once: with the step of the
 * filing where the history has exactly one, else on its own.
 */
export function candidacyTimeline(candidacy: {
  readonly status?: CandidacyStatus;
  readonly filedOn: string | null;
  readonly statusHistory: readonly StatusEntry[];
}): CandidacyTimeline {
  const filed = filingDay(candidacy);
  const once = candidacy.statusHistory.filter((entry) => entry.status === 'filed').length === 1;
  const steps = candidacy.statusHistory.map((entry) => ({
    status: entry.status,
    day: shownStatusDay(entry) ?? (once && entry.status === 'filed' ? filed : null),
  }));
  const shown = steps.some((step) => step.status === 'filed' && step.day === filed);
  return { filed: shown ? null : filed, steps };
}

/**
 * The day a candidacy came to the status it has: for one that is filed the day it was filed, else the
 * day of the last entry of its history with that status. Null where no source states it.
 */
export function statusDay(candidacy: {
  readonly status: CandidacyStatus;
  readonly filedOn: string | null;
  readonly statusHistory: readonly StatusEntry[];
}): string | null {
  if (candidacy.status === 'filed') {
    return filingDay(candidacy);
  }
  // The history is oldest first, and a day in it can be the day a list was read: only its order tells.
  const last = candidacy.statusHistory.filter((entry) => entry.status === candidacy.status).at(-1);
  return last === undefined ? null : shownStatusDay(last);
}
