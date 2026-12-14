// PIPE-records-reports: the checks that need no human team. Pure functions over rows. Only the
// composition numbers (less the sponsor split, PC12B-46) and the asymmetry numbers are published,
// in `record_bodies`; every other report is the owner's and stays in the bucket. No report holds a
// person's key or a member's vote: the coalition check works on vote patterns and names labels.
import { roundDiv } from '@citizenrun/shared';
import type {
  BMeasureLabel,
  BMeasureSponsor,
  BMemberVote,
  BPositionClaim,
  BRecordBody,
  BRollCall,
} from '@citizenrun/shared/kinds';
import { byteOrder } from './audit-draws.ts';
import type { RecallPoolRow } from './audit-draws.ts';

type BodyRow = BRecordBody;
type ClaimRow = BPositionClaim;
type LabelRow = BMeasureLabel;
type MemberVoteRow = BMemberVote;
type RollCallRow = BRollCall;
type SponsorRow = BMeasureSponsor;

// The two party keys the composition and asymmetry numbers read from a roll call's party
// tallies (02 A12's keys). No rule here treats either party differently.
const DEMOCRATIC = 'democratic';
const REPUBLICAN = 'republican';
const UNKNOWN_PARTY = 'unknown';
const PROCEDURAL_KINDS: ReadonlySet<RollCallRow['kind']> = new Set(['procedure', 'killing']);
const PASSAGE_KINDS: ReadonlySet<RollCallRow['kind']> = new Set(['passage', 'fast_track']);
const BP = 10_000;
/** The coalition check's mirror threshold: a Jaccard overlap of 0.9 (PC12B-47). */
const MIRROR_NUMERATOR = 9;
const MIRROR_DENOMINATOR = 10;

export type PublishedComposition = NonNullable<BodyRow['composition']>;
export type CompositionReport = PublishedComposition & { procedural_split: Record<string, number> };
export type PublishedAsymmetry = NonNullable<BodyRow['asymmetry']>;

export type UnlabelledReport = {
  bodies: {
    body_key: string;
    measures: number;
    by_party: { party: string; measures: number; measure_keys: string[] }[];
  }[];
};
export type CoalitionPair = {
  body_key: string;
  family_id: string;
  label_a: string;
  label_b: string;
  overlap_bp: number;
};
export type MotionClassReport = {
  body_key: string;
  roll_calls: number;
  by_kind: { kind: RollCallRow['kind']; roll_calls: number }[];
  unknown_bp: number | null;
};
export type RecallPoolReport = {
  bodies: { body_key: string; no_label: number; screened_out: number; total: number }[];
};
export type DisputeRateReport = {
  issues: {
    issue_id: string;
    labels: number;
    upheld: number;
    per_100_hundredths: number | null;
  }[];
};

/** True when the party's majority voted yes on the roll call (its yes count above its no count). */
function partyFor(rollCall: RollCallRow, party: string): boolean {
  const tally = rollCall.party_tallies?.find((entry) => entry.party === party);
  return tally !== undefined && tally.yes > tally.no;
}

/** True when the party's majority voted no on the roll call. */
function partyAgainst(rollCall: RollCallRow, party: string): boolean {
  const tally = rollCall.party_tallies?.find((entry) => entry.party === party);
  return tally !== undefined && tally.no > tally.yes;
}

/** The later of two roll calls: by date, then by key. */
function later(a: RollCallRow, b: RollCallRow): RollCallRow {
  if (a.vote_date !== b.vote_date) {
    return a.vote_date > b.vote_date ? a : b;
  }
  return byteOrder(a.source_key, b.source_key) >= 0 ? a : b;
}

function latest(rollCalls: readonly RollCallRow[]): RollCallRow | null {
  let found: RollCallRow | null = null;
  for (const rollCall of rollCalls) {
    found = found === null ? rollCall : later(found, rollCall);
  }
  return found;
}

/** The party of a measure's primary sponsor (the first by person key), or `unknown`. */
function sponsorParties(
  sponsors: readonly SponsorRow[],
  partyOf: (personKey: string) => string | null,
): (measureKey: string) => string {
  const primary = new Map<string, string>();
  for (const sponsor of sponsors) {
    if (sponsor.role !== 'primary') {
      continue;
    }
    const before = primary.get(sponsor.measure_key);
    if (before === undefined || byteOrder(sponsor.person_key, before) < 0) {
      primary.set(sponsor.measure_key, sponsor.person_key);
    }
  }
  return (measureKey) => {
    const person = primary.get(measureKey);
    return (person === undefined ? null : partyOf(person)) ?? UNKNOWN_PARTY;
  };
}

function sortedRecord(counts: ReadonlyMap<string, number>): Record<string, number> {
  const out: Record<string, number> = {};
  for (const key of [...counts.keys()].sort(byteOrder)) {
    out[key] = counts.get(key) ?? 0;
  }
  return out;
}

/**
 * The composition report (PC12B-46): of the measures counted in the body's `votes` claims, those
 * backed by most Republicans and opposed by most Democrats, the reverse, and those with majorities
 * of both, from the counted roll call's party tallies; and the labelled measures decided only on
 * procedural votes, with their split by the primary sponsor's party for the report alone.
 */
export function compositionNumbers(i: {
  body: BodyRow;
  claims: readonly ClaimRow[];
  rollCalls: readonly RollCallRow[];
  labels: readonly LabelRow[];
  signedOn: string | null;
  sponsors: readonly SponsorRow[];
  partyOf: (personKey: string) => string | null;
}): CompositionReport {
  const { body } = i;
  if (body.window_from === null) {
    throw new RangeError('a body with no window has no composition');
  }
  const bodyRollCalls = i.rollCalls.filter((rollCall) => rollCall.body_key === body.source_key);
  const rollCallByKey = new Map(bodyRollCalls.map((rollCall) => [rollCall.source_key, rollCall]));
  const labelByKey = new Map(i.labels.map((label) => [label.source_key, label]));

  // Counted measures, each with the counted roll call in the body that decided it.
  const counted = new Map<string, RollCallRow | null>();
  for (const claim of i.claims) {
    if (claim.body_key !== body.source_key || claim.kind !== 'votes') {
      continue;
    }
    for (const entry of claim.evidence) {
      if (entry.type !== 'roll_call' || !entry.counted) {
        continue;
      }
      const rollCall = rollCallByKey.get(entry.key) ?? null;
      const measureKey = rollCall?.measure_key ?? labelByKey.get(entry.label)?.measure_key;
      if (measureKey === undefined) {
        throw new RangeError('a counted evidence entry names neither a roll call nor a label');
      }
      const before = counted.get(measureKey) ?? null;
      counted.set(
        measureKey,
        before === null ? rollCall : rollCall === null ? before : later(before, rollCall),
      );
    }
  }
  let rForDAgainst = 0;
  let dForRAgainst = 0;
  let both = 0;
  for (const rollCall of counted.values()) {
    if (rollCall === null || rollCall.party_tallies === null) {
      continue;
    }
    const rFor = partyFor(rollCall, REPUBLICAN);
    const dFor = partyFor(rollCall, DEMOCRATIC);
    if (rFor && dFor) {
      both += 1;
    } else if (rFor && partyAgainst(rollCall, DEMOCRATIC)) {
      rForDAgainst += 1;
    } else if (dFor && partyAgainst(rollCall, REPUBLICAN)) {
      dForRAgainst += 1;
    }
  }

  // Labelled measures every one of whose roll calls in the body is procedural or killing.
  const kindsByMeasure = new Map<string, RollCallRow['kind'][]>();
  for (const rollCall of bodyRollCalls) {
    const kinds = kindsByMeasure.get(rollCall.measure_key) ?? [];
    kinds.push(rollCall.kind);
    kindsByMeasure.set(rollCall.measure_key, kinds);
  }
  const labelled = new Set(
    i.labels.filter((label) => label.status !== 'withdrawn').map((label) => label.measure_key),
  );
  const partyOfMeasure = sponsorParties(i.sponsors, i.partyOf);
  const split = new Map<string, number>();
  let proceduralOnly = 0;
  for (const measureKey of [...labelled].sort(byteOrder)) {
    const kinds = kindsByMeasure.get(measureKey) ?? [];
    if (kinds.length > 0 && kinds.every((kind) => PROCEDURAL_KINDS.has(kind))) {
      proceduralOnly += 1;
      const party = partyOfMeasure(measureKey);
      split.set(party, (split.get(party) ?? 0) + 1);
    }
  }
  return {
    since_year: Number(body.window_from.slice(0, 4)),
    measures_counted: counted.size,
    r_for_d_against: rForDAgainst,
    d_for_r_against: dForRAgainst,
    both_majorities: both,
    procedural_only: proceduralOnly,
    signed_on: i.signedOn,
    procedural_split: sortedRecord(split),
  };
}

/** The published composition: exactly the seven keys of `record_bodies.composition`. */
export function publishedComposition(report: CompositionReport): PublishedComposition {
  return {
    since_year: report.since_year,
    measures_counted: report.measures_counted,
    r_for_d_against: report.r_for_d_against,
    d_for_r_against: report.d_for_r_against,
    both_majorities: report.both_majorities,
    procedural_only: report.procedural_only,
    signed_on: report.signed_on,
  };
}

type Majority = PublishedAsymmetry['by_yes_majority'][number]['majority'];
const MAJORITIES: readonly Majority[] = ['democratic', 'republican', 'both', 'neither'];

function yesMajority(rollCall: RollCallRow): Majority {
  const d = partyFor(rollCall, DEMOCRATIC);
  const r = partyFor(rollCall, REPUBLICAN);
  if (d && r) return 'both';
  if (d) return 'democratic';
  if (r) return 'republican';
  return 'neither';
}

/**
 * The asymmetry report: each label of the body not withdrawn, by which party's majority voted yes
 * on its version's latest passage or fast-track roll call in the body with party tallies, with the
 * labels that drew an audit error and the disputes upheld. It never changes a label.
 */
export function asymmetryNumbers(i: {
  body: BodyRow;
  labels: readonly LabelRow[];
  rollCalls: readonly RollCallRow[];
  auditErrors: ReadonlySet<string>;
  upheld: ReadonlySet<string>;
  asOf: string;
}): PublishedAsymmetry {
  const byVersion = new Map<string, RollCallRow[]>();
  for (const rollCall of i.rollCalls) {
    if (
      rollCall.body_key !== i.body.source_key ||
      rollCall.version_key === null ||
      rollCall.party_tallies === null ||
      !PASSAGE_KINDS.has(rollCall.kind)
    ) {
      continue;
    }
    const list = byVersion.get(rollCall.version_key) ?? [];
    list.push(rollCall);
    byVersion.set(rollCall.version_key, list);
  }
  const rows = new Map<
    Majority,
    { labels: number; audit_errors: number; disputes_upheld: number }
  >();
  const seen = new Set<string>();
  for (const label of i.labels) {
    if (label.status === 'withdrawn' || seen.has(label.source_key)) {
      continue;
    }
    const rollCall = latest(byVersion.get(label.version_key) ?? []);
    if (rollCall === null) {
      continue;
    }
    seen.add(label.source_key);
    const majority = yesMajority(rollCall);
    const row = rows.get(majority) ?? { labels: 0, audit_errors: 0, disputes_upheld: 0 };
    row.labels += 1;
    if (i.auditErrors.has(label.source_key)) row.audit_errors += 1;
    if (i.upheld.has(label.source_key)) row.disputes_upheld += 1;
    rows.set(majority, row);
  }
  return {
    as_of: i.asOf,
    by_yes_majority: MAJORITIES.flatMap((majority) => {
      const row = rows.get(majority);
      return row === undefined ? [] : [{ majority, ...row }];
    }),
  };
}

/** Contested measures with no label, per body, split by the primary sponsor's party (not published). */
export function unlabelledReport(i: {
  pool: readonly RecallPoolRow[];
  sponsors: readonly SponsorRow[];
  partyOf: (personKey: string) => string | null;
}): UnlabelledReport {
  const partyOfMeasure = sponsorParties(i.sponsors, i.partyOf);
  const byBody = new Map<string, Set<string>>();
  for (const row of i.pool) {
    const measures = byBody.get(row.body_key) ?? new Set<string>();
    measures.add(row.measure_key);
    byBody.set(row.body_key, measures);
  }
  return {
    bodies: [...byBody.keys()].sort(byteOrder).map((bodyKey) => {
      const byParty = new Map<string, string[]>();
      for (const measureKey of [...(byBody.get(bodyKey) ?? [])].sort(byteOrder)) {
        const party = partyOfMeasure(measureKey);
        const list = byParty.get(party) ?? [];
        list.push(measureKey);
        byParty.set(party, list);
      }
      return {
        body_key: bodyKey,
        measures: byBody.get(bodyKey)?.size ?? 0,
        by_party: [...byParty.keys()].sort(byteOrder).map((party) => {
          const keys = byParty.get(party) ?? [];
          return { party, measures: keys.length, measure_keys: keys };
        }),
      };
    }),
  };
}

/** |a ∩ b| and |a ∪ b|. */
function overlap(a: ReadonlySet<string>, b: ReadonlySet<string>): { inter: number; union: number } {
  let inter = 0;
  for (const value of a) {
    if (b.has(value)) inter += 1;
  }
  return { inter, union: a.size + b.size - inter };
}

function mirrorBp(yes: ReadonlySet<string>, no: ReadonlySet<string>): number | null {
  const { inter, union } = overlap(yes, no);
  return union > 0 && inter * MIRROR_DENOMINATOR >= MIRROR_NUMERATOR * union
    ? roundDiv(inter * BP, union)
    : null;
}

/**
 * The coalition check (PC12B-47; it only queues): within one body and family, every pair of
 * `advances` labels on different measures whose latest countable roll calls in the body have
 * near-mirror voters: one's yes voters and the other's no voters overlap at 0.9 or more (Jaccard).
 */
export function coalitionCheck(i: {
  bodyKey: string;
  labels: readonly LabelRow[];
  rollCalls: readonly RollCallRow[];
  memberVotes: readonly MemberVoteRow[];
}): CoalitionPair[] {
  const countable = new Map<string, RollCallRow[]>();
  for (const rollCall of i.rollCalls) {
    if (
      rollCall.body_key !== i.bodyKey ||
      rollCall.not_counted_reason !== null ||
      rollCall.version_key === null
    ) {
      continue;
    }
    const list = countable.get(rollCall.version_key) ?? [];
    list.push(rollCall);
    countable.set(rollCall.version_key, list);
  }
  const voters = new Map<string, { yes: Set<string>; no: Set<string> }>();
  for (const vote of i.memberVotes) {
    if (vote.option !== 'yes' && vote.option !== 'no') {
      continue;
    }
    const sides = voters.get(vote.roll_call_key) ?? { yes: new Set(), no: new Set() };
    sides[vote.option].add(vote.person_key);
    voters.set(vote.roll_call_key, sides);
  }
  const empty = { yes: new Set<string>(), no: new Set<string>() };
  const byFamily = new Map<string, { label: LabelRow; sides: typeof empty }[]>();
  const seen = new Set<string>();
  for (const label of [...i.labels].sort((a, b) => byteOrder(a.source_key, b.source_key))) {
    if (
      label.status === 'withdrawn' ||
      label.yes_means !== 'advances' ||
      label.family_id === null ||
      seen.has(label.source_key)
    ) {
      continue;
    }
    const rollCall = latest(countable.get(label.version_key) ?? []);
    if (rollCall === null) {
      continue;
    }
    seen.add(label.source_key);
    const list = byFamily.get(label.family_id) ?? [];
    list.push({ label, sides: voters.get(rollCall.source_key) ?? empty });
    byFamily.set(label.family_id, list);
  }
  const pairs: CoalitionPair[] = [];
  for (const familyId of [...byFamily.keys()].sort(byteOrder)) {
    const list = byFamily.get(familyId) ?? [];
    for (let a = 0; a < list.length; a += 1) {
      for (let b = a + 1; b < list.length; b += 1) {
        const first = list[a];
        const second = list[b];
        if (
          first === undefined ||
          second === undefined ||
          first.label.measure_key === second.label.measure_key
        ) {
          continue;
        }
        const one = mirrorBp(first.sides.yes, second.sides.no);
        const two = mirrorBp(second.sides.yes, first.sides.no);
        if (one === null && two === null) {
          continue;
        }
        pairs.push({
          body_key: i.bodyKey,
          family_id: familyId,
          label_a: first.label.source_key,
          label_b: second.label.source_key,
          overlap_bp: Math.max(one ?? 0, two ?? 0),
        });
      }
    }
  }
  return pairs;
}

/** Roll calls per kind and the share `unknown` in basis points, rounded half away from zero. */
export function motionClasses(i: {
  bodyKey: string;
  kinds: readonly RollCallRow['kind'][];
}): MotionClassReport {
  const counts = new Map<RollCallRow['kind'], number>();
  for (const kind of i.kinds) {
    counts.set(kind, (counts.get(kind) ?? 0) + 1);
  }
  const total = i.kinds.length;
  return {
    body_key: i.bodyKey,
    roll_calls: total,
    by_kind: [...counts.keys()]
      .sort(byteOrder)
      .map((kind) => ({ kind, roll_calls: counts.get(kind) ?? 0 })),
    unknown_bp: total === 0 ? null : roundDiv((counts.get('unknown') ?? 0) * BP, total),
  };
}

/** Per body, the recall pool's size by reason. */
export function recallPoolReport(pool: readonly RecallPoolRow[]): RecallPoolReport {
  const byBody = new Map<string, { no_label: Set<string>; screened_out: Set<string> }>();
  for (const row of pool) {
    const sets = byBody.get(row.body_key) ?? { no_label: new Set(), screened_out: new Set() };
    sets[row.reason].add(row.measure_key);
    byBody.set(row.body_key, sets);
  }
  return {
    bodies: [...byBody.keys()].sort(byteOrder).map((bodyKey) => {
      const sets = byBody.get(bodyKey);
      const noLabel = sets?.no_label.size ?? 0;
      const screenedOut = sets?.screened_out.size ?? 0;
      return {
        body_key: bodyKey,
        no_label: noLabel,
        screened_out: screenedOut,
        total: noLabel + screenedOut,
      };
    }),
  };
}

/** The owner's dispute rate: per issue, published labels, upheld disputes, and upheld per 100 labels in hundredths. */
export function disputeRate(i: {
  labels: readonly LabelRow[];
  upheldByIssue: ReadonlyMap<string, number>;
}): DisputeRateReport {
  const labels = new Map<string, Set<string>>();
  for (const label of i.labels) {
    if (label.status === 'withdrawn') {
      continue;
    }
    const keys = labels.get(label.issue_id) ?? new Set<string>();
    keys.add(label.source_key);
    labels.set(label.issue_id, keys);
  }
  const issues = new Set([...labels.keys(), ...i.upheldByIssue.keys()]);
  return {
    issues: [...issues].sort(byteOrder).map((issueId) => {
      const count = labels.get(issueId)?.size ?? 0;
      const upheld = i.upheldByIssue.get(issueId) ?? 0;
      return {
        issue_id: issueId,
        labels: count,
        upheld,
        per_100_hundredths: count === 0 ? null : roundDiv(upheld * BP, count),
      };
    }),
  };
}
