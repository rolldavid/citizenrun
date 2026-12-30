// The ingest rows of stage 13 as the `records` bundle's rows (12a's B- shapes), and the rows one
// body sends out: roll calls only on labelled measures inside the window, never committee or
// nomination votes, and only the member votes, measures, versions, labels and sponsors they
// reference (T-roll_calls). Pure.
import type {
  BMeasure,
  BMeasureLabel,
  BMeasureSponsor,
  BMeasureVersion,
  BMemberVote,
  BRollCall,
  VoteBasis,
} from '@citizenrun/shared/kinds';
import { measureSlug } from '@citizenrun/shared/record';
import type { RecordsMeasureRow, RecordsRollCallRow } from './rows.ts';
import type { VersionRow } from './types.ts';

export function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));
}

/** A roll call row, or a minutes one with where it was read and its grounded sentence (T-roll_calls). */
export type RollCallSourceRow = RecordsRollCallRow | MinutesRollCallSource;

type MinutesRollCallSource = Omit<RecordsRollCallRow, 'cross_check'> & {
  readonly cross_check: 'minutes';
  readonly read_from: 'minutes';
  readonly source_quote: string;
};

/**
 * A roll call as the bundle carries it; null for one with no measure (never sent out). A roll call
 * read from minutes carries `read_from: 'minutes'` and its `source_quote`; a structured one carries
 * neither, which the loader reads as `structured` with no quote (D-942 O-Q).
 */
export function bundleRollCall(row: RollCallSourceRow): BRollCall | null {
  if (row.measure_key === null || row.held_back === true) {
    return null;
  }
  const minutes =
    'read_from' in row ? { read_from: row.read_from, source_quote: row.source_quote } : {};
  const voteBasis = row.vote_basis === undefined ? {} : { vote_basis: row.vote_basis };
  return {
    source_key: row.source_key,
    body_key: row.body_key,
    measure_key: row.measure_key,
    version_key: row.version_key,
    vote_date: row.vote_date,
    session: row.session,
    roll_number: row.roll_number,
    motion_text: row.motion_text,
    kind: row.kind,
    yes_relation: row.yes_relation,
    fast_track_statute: row.fast_track_statute,
    contest: row.contest,
    yes_count: row.yes_count,
    no_count: row.no_count,
    present_count: row.present_count,
    not_voting_count: row.not_voting_count,
    party_tallies: row.party_tallies === null ? null : row.party_tallies.map((t) => ({ ...t })),
    result: row.result,
    passed: row.passed,
    not_counted_reason: row.not_counted_reason,
    source_url: row.source_url,
    checked_at: row.checked_at,
    ...minutes,
    ...voteBasis,
  };
}

/** A measure as the bundle carries it; null when it has no https source (never sent out). */
export function bundleMeasure(row: RecordsMeasureRow): BMeasure | null {
  if (row.source_url === null) {
    return null;
  }
  return {
    source_key: row.source_key,
    slug: measureSlug(row.scope, row.session, row.identifier, row.source_key),
    scope: row.scope,
    body_key: row.body_key,
    session: row.session,
    identifier: row.identifier,
    measure_type: row.measure_type,
    title: row.title,
    source_url: row.source_url,
    field_meta: {},
  };
}

/**
 * A version as the bundle carries it. A version whose text was never read (no basis, or no hash)
 * is written as `title`, the basis that means no text: it carries no text hash, and no label is
 * made on it, so nothing is counted on it (records_gate_04, records_gate_08).
 */
export function bundleVersion(row: VersionRow): BMeasureVersion {
  const read =
    row.text_basis !== null &&
    row.text_basis !== 'title' &&
    row.text_sha256 !== null &&
    row.text_chars !== null;
  return {
    source_key: row.source_key,
    measure_key: row.measure_key,
    version_code: row.version_code,
    version_date: row.version_date,
    text_basis: read ? (row.text_basis ?? 'title') : 'title',
    text_sha256: read ? row.text_sha256 : null,
    text_chars: read ? row.text_chars : null,
    source_url: row.source_url,
  };
}

/** The kinds of roll call never sent out, whatever their measure (T-roll_calls). */
const NOT_SENT: ReadonlySet<BRollCall['kind']> = new Set(['committee', 'nomination']);

/**
 * A roll call voted within this many days before the run is sent out with its member votes whether
 * or not its measure has a label (D-945); it is in no claim until a label passes the gates.
 */
export const RECENT_VOTE_DAYS = 30;

/** The first day of the recent window: `today` less RECENT_VOTE_DAYS days. */
export function recentFrom(today: string): string {
  const day = Date.parse(`${today}T00:00:00.000Z`) - RECENT_VOTE_DAYS * 86_400_000;
  return new Date(day).toISOString().slice(0, 10);
}

/**
 * A body's output extended with unlabelled roll calls from `i.from` onward (or explicitly
 * retained): each eligible call (no committee or nomination vote) is added with its kept member
 * votes, its measure, its version and the measure's sponsors, when the measure goes out (it has an
 * https source and passes any caller guard) and its version is known. No label, claim or evidence
 * row is added.
 */
export function withRecentRollCalls(
  sent: BodyOutput,
  i: {
    readonly from: string;
    readonly retained?: ReadonlySet<string>;
    readonly rollCalls: readonly BRollCall[];
    readonly memberVotes: readonly BMemberVote[];
    readonly sponsors: readonly BMeasureSponsor[];
    readonly measureSent: (key: string) => boolean;
    readonly versionKnown: (key: string) => boolean;
  },
): BodyOutput {
  const already = new Set(sent.rollCalls.map((row) => row.source_key));
  const recent = i.rollCalls.filter(
    (row) =>
      (row.vote_date >= i.from || i.retained?.has(row.source_key) === true) &&
      !already.has(row.source_key) &&
      !NOT_SENT.has(row.kind) &&
      i.measureSent(row.measure_key) &&
      (row.version_key === null || i.versionKnown(row.version_key)),
  );
  if (recent.length === 0) return sent;
  const keys = new Set(recent.map((row) => row.source_key));
  const measureKeys = new Set(sent.measureKeys);
  const versionKeys = new Set(sent.versionKeys);
  const newMeasures = new Set<string>();
  for (const row of recent) {
    if (!measureKeys.has(row.measure_key)) newMeasures.add(row.measure_key);
    measureKeys.add(row.measure_key);
    if (row.version_key !== null) versionKeys.add(row.version_key);
  }
  return {
    rollCalls: [...sent.rollCalls, ...recent],
    memberVotes: [
      ...sent.memberVotes,
      ...i.memberVotes.filter((vote) => keys.has(vote.roll_call_key)),
    ],
    measureKeys,
    versionKeys,
    labels: sent.labels,
    sponsors: [
      ...sent.sponsors,
      ...i.sponsors.filter((sponsor) => newMeasures.has(sponsor.measure_key)),
    ],
  };
}

/** Effective vote basis for a roll call or member vote (omitted reads as `named`). */
export function voteBasisOf(row: { readonly vote_basis?: VoteBasis | undefined }): VoteBasis {
  return row.vote_basis ?? 'named';
}

/** Strictly separates rows recorded by member name from rows worked out from a tally. */
export function separateByVoteBasis<T extends { readonly vote_basis?: VoteBasis | undefined }>(
  rows: readonly T[],
): { readonly named: T[]; readonly tallyDerived: T[] } {
  const named: T[] = [];
  const tallyDerived: T[] = [];
  for (const row of rows) {
    if (voteBasisOf(row) === 'tally_derived') {
      tallyDerived.push(row);
    } else {
      named.push(row);
    }
  }
  return { named, tallyDerived };
}

export type BodyOutput = {
  readonly rollCalls: BRollCall[];
  readonly memberVotes: BMemberVote[];
  readonly measureKeys: ReadonlySet<string>;
  readonly versionKeys: ReadonlySet<string>;
  readonly labels: BMeasureLabel[];
  readonly sponsors: BMeasureSponsor[];
};

/**
 * What one body sends out: its roll calls in the window on measures with at least one label row,
 * less committee and nomination votes; the kept member votes of those roll calls; the measures
 * they and the labels reference; the versions a kept label or roll call references; the labels of
 * those versions (every label given is one of the body's); the kept sponsors of those measures.
 */
export function bodyOutput(i: {
  readonly rollCalls: readonly BRollCall[];
  readonly memberVotes: readonly BMemberVote[];
  readonly labels: readonly BMeasureLabel[];
  readonly sponsors: readonly BMeasureSponsor[];
}): BodyOutput {
  const labelled = new Set(i.labels.map((label) => label.measure_key));
  const rollCalls = i.rollCalls.filter(
    (rollCall) => labelled.has(rollCall.measure_key) && !NOT_SENT.has(rollCall.kind),
  );
  const sent = new Set(rollCalls.map((rollCall) => rollCall.source_key));
  const memberVotes = i.memberVotes.filter((vote) => sent.has(vote.roll_call_key));
  // Every label of the body is kept, so the versions are the labels' and the roll calls'.
  const labels = [...i.labels];
  const versionKeys = new Set<string>(labels.map((label) => label.version_key));
  for (const rollCall of rollCalls) {
    if (rollCall.version_key !== null) versionKeys.add(rollCall.version_key);
  }
  const measureKeys = new Set<string>([
    ...rollCalls.map((rollCall) => rollCall.measure_key),
    ...labels.map((label) => label.measure_key),
  ]);
  const sponsors = i.sponsors.filter((sponsor) => measureKeys.has(sponsor.measure_key));
  return { rollCalls, memberVotes, measureKeys, versionKeys, labels, sponsors };
}

/** Rows of several bodies as one list, one row per `source_key` (the first kept), in key order. */
export function distinctByKey<T extends { readonly source_key: string }>(
  lists: readonly (readonly T[])[],
): T[] {
  const out = new Map<string, T>();
  for (const list of lists) {
    for (const row of list) {
      if (!out.has(row.source_key)) out.set(row.source_key, row);
    }
  }
  return [...out.values()].sort((a, b) => byteOrder(a.source_key, b.source_key));
}
