// PIPE-records-bundle steps 1 and 2 after the dispute loop: the scopes' rows merged into one set,
// the claims of every body a correction touched recomputed with the claim builders (the one
// counting path, INV-71), quotes unlinked from a history when one is removed (D-585), and the stage
// dates kept from the last bundle. Pure: no clock, bucket or network.
import type {
  BIssueFamily,
  BMeasure,
  BMeasureLabel,
  BMeasureSponsor,
  BMeasureVersion,
  BMemberVote,
  BPersonQuote,
  BPositionClaim,
  BRecordBody,
  BRecordBodyMember,
  BRollCall,
  RecordsFileName,
} from '@citizenrun/shared/kinds';
import type {
  LabelChangeRow,
  OverrideResolutionRow,
  ReportResolutionRow,
} from '../disputes/records-types.ts';
import { buildVoteClaims } from './claims.ts';
import type { ClaimRows } from './claims.ts';
import { isRecordedCast } from './claims-members.ts';
import { buildSponsorshipClaims } from './sponsors.ts';
import type { ScopeRows } from './bundle-rows.ts';
import { appendAll } from '../lib/arrays.ts';

type BodyRow = BRecordBody;
type MemberVoteRow = BMemberVote;
type MemberRow = BRecordBodyMember;
type ClaimRow = BPositionClaim;
type QuoteRow = BPersonQuote;

type RowOf = {
  record_bodies: BodyRow;
  issue_families: BIssueFamily;
  measures: BMeasure;
  measure_versions: BMeasureVersion;
  measure_labels: BMeasureLabel;
  measure_sponsors: BMeasureSponsor;
  roll_calls: BRollCall;
  member_votes: MemberVoteRow;
  record_body_members: MemberRow;
  position_claims: ClaimRow;
  person_quotes: QuoteRow;
  label_changes: LabelChangeRow;
  override_resolutions: OverrideResolutionRow;
  record_report_resolutions: ReportResolutionRow;
};

/** Every row of one records bundle, by file. */
export type FinalRows = { [F in RecordsFileName]: RowOf[F][] };

/** The rows the scopes carry, merged. */
export type MergedRows = Pick<
  FinalRows,
  | 'record_bodies'
  | 'measures'
  | 'measure_versions'
  | 'measure_labels'
  | 'measure_sponsors'
  | 'roll_calls'
  | 'member_votes'
  | 'record_body_members'
  | 'position_claims'
  | 'person_quotes'
>;

export type Merged = {
  rows: MergedRows;
  /** Measure key to the scope whose output carried it: the part of a measure-part row whose measure is absent. */
  measureOrigin: ReadonlyMap<string, string>;
  /** The first `source_key` found in two outputs, or null. */
  duplicate: string | null;
};

export function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));
}

export function bySourceKey(a: { source_key: string }, b: { source_key: string }): number {
  return byteOrder(a.source_key, b.source_key);
}

const SCOPE_FILES = [
  'record_bodies',
  'measures',
  'measure_versions',
  'measure_labels',
  'measure_sponsors',
  'roll_calls',
  'member_votes',
  'record_body_members',
  'position_claims',
] as const;

/**
 * The scope outputs and the own-words rows as one row set, each file sorted by `source_key`. A key
 * found in two outputs is a pipeline fault, never data: `duplicate` names the first.
 */
export function mergeScopes(
  scopes: readonly { scope: string; rows: ScopeRows }[],
  quotes: readonly { scope: string; rows: readonly QuoteRow[] }[],
): Merged {
  const out: Record<string, unknown[]> = {};
  const measureOrigin = new Map<string, string>();
  let duplicate: string | null = null;
  const seen = new Map<string, Set<string>>();
  const add = (file: string, row: { source_key: string }) => {
    const keys = seen.get(file) ?? new Set<string>();
    seen.set(file, keys);
    if (keys.has(row.source_key)) {
      duplicate ??= `${file} ${row.source_key}`;
      return;
    }
    keys.add(row.source_key);
    (out[file] ??= []).push(row);
  };
  for (const { scope, rows } of scopes) {
    for (const file of SCOPE_FILES) {
      for (const row of rows[file]) {
        add(file, row);
      }
    }
    for (const file of [
      'measures',
      'measure_versions',
      'measure_labels',
      'measure_sponsors',
    ] as const) {
      for (const row of rows[file]) {
        const measureKey = 'measure_key' in row ? row.measure_key : row.source_key;
        if (!measureOrigin.has(measureKey)) {
          measureOrigin.set(measureKey, scope);
        }
      }
    }
  }
  for (const { rows } of quotes) {
    for (const row of rows) {
      add('person_quotes', row);
    }
  }
  const sorted = <T extends { source_key: string }>(file: string): T[] =>
    ((out[file] ?? []) as T[]).sort(bySourceKey);
  return {
    rows: {
      record_bodies: sorted('record_bodies'),
      measures: sorted('measures'),
      measure_versions: sorted('measure_versions'),
      measure_labels: sorted('measure_labels'),
      measure_sponsors: sorted('measure_sponsors'),
      roll_calls: sorted('roll_calls'),
      member_votes: sorted('member_votes'),
      record_body_members: sorted('record_body_members'),
      position_claims: sorted('position_claims'),
      person_quotes: sorted('person_quotes'),
    },
    measureOrigin,
    duplicate,
  };
}

/**
 * Each member row of a touched body adjusted by the corrections of its member votes: a removed
 * row lowers `roll_calls_linked`, `votes_cast` follows whether the old and new votes are recorded
 * votes cast, and `complete` is recomputed against the unchanged `roll_calls_in_service` (the claim builders' count).
 */
export function adjustMembers(
  members: readonly MemberRow[],
  rollCalls: readonly BRollCall[],
  before: readonly MemberVoteRow[],
  after: readonly MemberVoteRow[],
  touched: ReadonlySet<string>,
): MemberRow[] {
  const rollCallOf = new Map(rollCalls.map((rollCall) => [rollCall.source_key, rollCall]));
  const castOf = (vote: MemberVoteRow): number =>
    isRecordedCast(vote.option, vote.vote_basis, rollCallOf.get(vote.roll_call_key)?.vote_basis)
      ? 1
      : 0;
  const finalVotes = new Map(after.map((vote) => [vote.source_key, vote]));
  const delta = new Map<string, { linked: number; cast: number }>();
  for (const vote of before) {
    const body = rollCallOf.get(vote.roll_call_key)?.body_key;
    if (body === undefined || !touched.has(body)) {
      continue;
    }
    const next = finalVotes.get(vote.source_key);
    if (next !== undefined && next.option === vote.option && castOf(next) === castOf(vote)) {
      continue;
    }
    // The body member key; written out because the shared builder takes chamber keys only and a
    // local body's members are `legistar:<client>|<person>`.
    const key = `${body}|${vote.person_key}`;
    const change = delta.get(key) ?? { linked: 0, cast: 0 };
    if (next === undefined) {
      change.linked -= 1;
      change.cast -= castOf(vote);
    } else {
      change.cast += castOf(next) - castOf(vote);
    }
    delta.set(key, change);
  }
  return members.map((member) => {
    const change = delta.get(member.source_key);
    if (change === undefined) {
      return member;
    }
    const linked = Math.max(0, member.roll_calls_linked + change.linked);
    const cast = Math.min(linked, Math.max(0, member.votes_cast + change.cast));
    return {
      ...member,
      roll_calls_linked: linked,
      votes_cast: cast,
      complete: linked * 20 >= member.roll_calls_in_service * 19,
    };
  });
}

export type OmittedUnknownPeople = {
  readonly memberVotes: MemberVoteRow[];
  readonly members: MemberRow[];
  readonly votesOmitted: number;
  readonly membersOmitted: number;
  readonly byBody: Record<string, number>;
  readonly membersByBody: Record<string, number>;
  readonly votesByBody: Record<string, number>;
};

/**
 * Filters `member_votes` and `record_body_members` against `knownPeople` (the people of the full
 * edition), omitting any row whose `person_key` is absent and recording per-body omission counts
 * so missing people in one body never block publication of the records edition.
 */
export function omitUnknownPeopleRows(
  input: {
    readonly rollCalls: readonly BRollCall[];
    readonly memberVotes: readonly MemberVoteRow[];
    readonly members: readonly MemberRow[];
  },
  knownPeople: ReadonlySet<string>,
): OmittedUnknownPeople {
  const bodyOfRollCall = new Map(input.rollCalls.map((rc) => [rc.source_key, rc.body_key]));
  const byBody: Record<string, number> = {};
  const membersByBody: Record<string, number> = {};
  const votesByBody: Record<string, number> = {};
  const bump = (counts: Record<string, number>, key: string) => {
    counts[key] = (counts[key] ?? 0) + 1;
  };

  const members: MemberRow[] = [];
  let membersOmitted = 0;
  for (const member of input.members) {
    if (knownPeople.has(member.person_key)) {
      members.push(member);
    } else {
      membersOmitted += 1;
      bump(membersByBody, member.body_key);
      bump(byBody, member.body_key);
    }
  }

  const memberVotes: MemberVoteRow[] = [];
  let votesOmitted = 0;
  for (const vote of input.memberVotes) {
    if (knownPeople.has(vote.person_key)) {
      memberVotes.push(vote);
    } else {
      votesOmitted += 1;
      const bodyKey = bodyOfRollCall.get(vote.roll_call_key) ?? 'unknown';
      bump(votesByBody, bodyKey);
      bump(byBody, bodyKey);
    }
  }

  return {
    memberVotes,
    members,
    votesOmitted,
    membersOmitted,
    byBody,
    membersByBody,
    votesByBody,
  };
}

/**
 * The claims of each touched body replaced by the claim builders' output over the corrected rows;
 * every other body's claims are kept as they are, so their parts keep their bytes.
 */
export function recomputeClaims(i: {
  bodies: readonly BodyRow[];
  claims: readonly ClaimRow[];
  rows: ClaimRows;
  touched: ReadonlySet<string>;
  fairnessSigned: boolean;
}): ClaimRow[] {
  const kept = i.claims.filter((claim) => !i.touched.has(claim.body_key));
  for (const body of i.bodies) {
    if (!i.touched.has(body.source_key)) {
      continue;
    }
    appendAll(
      kept,
      buildVoteClaims(body, i.rows, { mode: 'publish', fairnessSigned: i.fairnessSigned }).claims,
    );
    appendAll(kept, buildSponsorshipClaims(body, i.rows, { mode: 'publish' }));
  }
  return kept.sort(bySourceKey);
}

/**
 * The quotes left after the corrections with each removed quote unlinked from its history: the
 * quote it replaced takes its `replaced_by_key`, so the next older one becomes current when the
 * current one goes (D-585).
 */
export function relinkQuotes(
  original: readonly QuoteRow[],
  kept: readonly QuoteRow[],
  removed: ReadonlySet<string>,
): QuoteRow[] {
  const next = new Map(original.map((quote) => [quote.source_key, quote.replaced_by_key]));
  const resolve = (key: string | null): string | null => {
    let current = key;
    const visited = new Set<string>();
    while (current !== null && removed.has(current) && !visited.has(current)) {
      visited.add(current);
      current = next.get(current) ?? null;
    }
    return current;
  };
  return kept
    .map((quote) => {
      const target = resolve(quote.replaced_by_key);
      return target === quote.replaced_by_key ? quote : { ...quote, replaced_by_key: target };
    })
    .sort(bySourceKey);
}

const SHOWN: ReadonlySet<BodyRow['stage']> = new Set(['listed', 'directed']);

/**
 * `listed_on` is the last bundle's when the body was already listed or directed there, else today
 * when it is listed or directed now; `directed_on` likewise for `directed`.
 */
export function stageDates(
  bodies: readonly BodyRow[],
  previous: readonly BodyRow[],
  today: string,
): BodyRow[] {
  const before = new Map(previous.map((body) => [body.source_key, body]));
  return bodies.map((body) => {
    const last = before.get(body.source_key);
    const listedOn = SHOWN.has(body.stage)
      ? last !== undefined && SHOWN.has(last.stage) && last.listed_on !== null
        ? last.listed_on
        : today
      : null;
    const directedOn =
      body.stage === 'directed'
        ? last !== undefined && last.stage === 'directed' && last.directed_on !== null
          ? last.directed_on
          : today
        : null;
    return { ...body, listed_on: listedOn, directed_on: directedOn };
  });
}
