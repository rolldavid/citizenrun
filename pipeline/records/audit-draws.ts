// The draws of PIPE-records-audit, on preview claims: the go-live label sample and its
// continuation, the rendered lines, the recall sample, the monthly sample and the fairness lines.
// Pure: every draw takes its random source as an argument (`drawRandom` of audit-random.ts), and
// every candidate list is put in byte order before a random number is read, so a draw depends on
// its seed alone and never on the order of a file.
import type {
  BIssueFamily,
  BMeasureLabel,
  BMemberVote,
  BPositionClaim,
  BRollCall,
} from '@citizenrun/shared/kinds';
import { familyLines, renderLine } from '@citizenrun/shared/record';
import type { ClaimCounts } from '@citizenrun/shared/record';

type ClaimRow = BPositionClaim;
type LabelRow = BMeasureLabel;
type FamilyRow = BIssueFamily;
type MemberVoteRow = BMemberVote;
type RollCallRow = BRollCall;
type TFunction = Parameters<typeof renderLine>[1];

export const GOLIVE_FIRST = 65; // PIPE-records-audit draw 1
export const GOLIVE_SECOND = 45; // PIPE-records-audit draw 1
export const SMALL_FAMILY_MAX = 10; // PC12B-42
export const LINES_N = 30; // draw 2
export const RECALL_N = 30; // draw 3
export const MONTHLY_N = 60; // draw 5
export const MONTHLY_EXTEND_TO = 110; // PC12B-43

export type PoolLabel = {
  labelKey: string;
  measureKey: string;
  versionKey: string;
  issueId: string;
  familyId: string;
  yesMeans: 'advances' | 'reverses';
  weight: number;
};

/** Byte order of two strings (UTF-8), the one order every draw sorts by. */
export function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));
}

function byLabelKey(a: PoolLabel, b: PoolLabel): number {
  return byteOrder(a.labelKey, b.labelKey);
}

/** One entry per label with a direction cited by at least one counted evidence entry; weight = the number of such entries. */
export function labelPool(
  previewClaims: readonly ClaimRow[],
  labels: readonly LabelRow[],
): PoolLabel[] {
  const weights = new Map<string, number>();
  for (const claim of previewClaims) {
    if (claim.kind !== 'votes') {
      continue;
    }
    for (const entry of claim.evidence) {
      if (entry.type === 'roll_call' && entry.counted) {
        weights.set(entry.label, (weights.get(entry.label) ?? 0) + 1);
      }
    }
  }
  const pool: PoolLabel[] = [];
  const seen = new Set<string>();
  for (const label of labels) {
    const weight = weights.get(label.source_key);
    if (
      weight === undefined ||
      seen.has(label.source_key) ||
      label.status === 'withdrawn' ||
      label.yes_means === null ||
      label.family_id === null
    ) {
      continue;
    }
    seen.add(label.source_key);
    pool.push({
      labelKey: label.source_key,
      measureKey: label.measure_key,
      versionKey: label.version_key,
      issueId: label.issue_id,
      familyId: label.family_id,
      yesMeans: label.yes_means,
      weight,
    });
  }
  return pool.sort(byLabelKey);
}

/**
 * Weighted sampling without replacement (Efraimidis and Spirakis): the candidates in byte order
 * of `sortKey`, one `rand() ** (1 / weight)` each in that order, the `k` largest kept (ties by
 * `sortKey`), largest first.
 */
function weightedOrder<T>(
  candidates: readonly T[],
  k: number,
  rand: () => number,
  sortKey: (item: T) => string,
  weightOf: (item: T) => number,
): T[] {
  if (k <= 0 || candidates.length === 0) {
    return [];
  }
  const sorted = [...candidates].sort((a, b) => byteOrder(sortKey(a), sortKey(b)));
  const keyed = sorted.map((item) => {
    const weight = weightOf(item);
    if (!Number.isInteger(weight) || weight < 1) {
      throw new RangeError('a draw weight is a positive integer');
    }
    return { item, key: rand() ** (1 / weight), order: sortKey(item) };
  });
  keyed.sort((a, b) => b.key - a.key || byteOrder(a.order, b.order));
  return keyed.slice(0, k).map((entry) => entry.item);
}

/** `k` labels drawn by weight without replacement, the first drawn first. */
export function weightedTake(
  pool: readonly PoolLabel[],
  k: number,
  rand: () => number,
): PoolLabel[] {
  return weightedOrder(
    pool,
    k,
    rand,
    (label) => label.labelKey,
    (label) => label.weight,
  );
}

/** The first `k` items of a partial Fisher-Yates shuffle of `items` (already in byte order). */
function partialShuffle<T>(items: readonly T[], k: number, rand: () => number): T[] {
  const out = [...items];
  const n = Math.min(k, out.length);
  for (let i = 0; i < n; i += 1) {
    const j = i + Math.min(out.length - i - 1, Math.floor(rand() * (out.length - i)));
    const here = out[i];
    const there = out[j];
    if (here === undefined || there === undefined) {
      throw new RangeError('shuffle index out of range');
    }
    out[i] = there;
    out[j] = here;
  }
  return out.slice(0, n);
}

/**
 * Draw 1, the first go-live sheet: (a) every label of an `audit_full` family or of a family with
 * at most SMALL_FAMILY_MAX pool labels, by label key; (b) one weighted label of each other family,
 * by family id; (c) one weighted `advances` and one weighted `reverses` label when none is drawn
 * yet and the pool has one; (d) weighted labels until the sheet holds max(GOLIVE_FIRST, drawn).
 */
export function drawGolive(
  pool: readonly PoolLabel[],
  auditFull: ReadonlySet<string>,
  rand: () => number,
): PoolLabel[] {
  const sorted = [...pool].sort(byLabelKey);
  const perFamily = new Map<string, number>();
  for (const label of sorted) {
    perFamily.set(label.familyId, (perFamily.get(label.familyId) ?? 0) + 1);
  }
  const inFull = (familyId: string): boolean =>
    auditFull.has(familyId) || (perFamily.get(familyId) ?? 0) <= SMALL_FAMILY_MAX;
  const drawn: PoolLabel[] = [];
  const taken = new Set<string>();
  const add = (labels: readonly PoolLabel[]): void => {
    for (const label of labels) {
      if (!taken.has(label.labelKey)) {
        drawn.push(label);
        taken.add(label.labelKey);
      }
    }
  };
  const rest = (): PoolLabel[] => sorted.filter((label) => !taken.has(label.labelKey));

  add(sorted.filter((label) => inFull(label.familyId)));
  const families = [...perFamily.keys()].sort(byteOrder);
  for (const familyId of families) {
    if (!inFull(familyId)) {
      add(
        weightedTake(
          rest().filter((label) => label.familyId === familyId),
          1,
          rand,
        ),
      );
    }
  }
  for (const direction of ['advances', 'reverses'] as const) {
    if (!drawn.some((label) => label.yesMeans === direction)) {
      add(
        weightedTake(
          rest().filter((label) => label.yesMeans === direction),
          1,
          rand,
        ),
      );
    }
  }
  const size = Math.max(GOLIVE_FIRST, drawn.length);
  add(weightedTake(rest(), size - drawn.length, rand));
  return drawn;
}

/** The second go-live sheet, after one error: GOLIVE_SECOND more weighted labels not yet drawn. */
export function drawGoliveContinuation(
  pool: readonly PoolLabel[],
  drawn: ReadonlySet<string>,
  rand: () => number,
): PoolLabel[] {
  return weightedTake(
    pool.filter((label) => !drawn.has(label.labelKey)),
    GOLIVE_SECOND,
    rand,
  );
}

function byClaimKey(a: ClaimRow, b: ClaimRow): number {
  return byteOrder(a.source_key, b.source_key);
}

/** Draw 2: LINES_N of the body's `votes` claims uniformly at random, or all of them. */
export function drawLines(claims: readonly ClaimRow[], rand: () => number): ClaimRow[] {
  const sorted = claims.filter((claim) => claim.kind === 'votes').sort(byClaimKey);
  return partialShuffle(sorted, LINES_N, rand);
}

export type LinesContext = {
  families: ReadonlyMap<string, FamilyRow>;
  countsOf: (claim: ClaimRow) => ClaimCounts; // the claim's counts, made by countClaim
  relatedRows: (claim: ClaimRow) => number;
  bodyName: string;
  t: TFunction;
};

/** The claim's lines through L-record-lines and the string catalog; throws on a template the catalog lacks. */
export function renderClaimLines(
  claim: ClaimRow,
  ctx: LinesContext,
): { template: string; text: string }[] {
  const family = ctx.families.get(claim.family_id);
  if (family === undefined) {
    throw new RangeError('the claim names a family that is not in the rubric');
  }
  const lines = familyLines({
    kind: claim.kind,
    counts: ctx.countsOf(claim),
    notVoting: claim.not_voting,
    relatedRows: ctx.relatedRows(claim),
    phrases: {
      effect: family.effect_phrase,
      reverse: family.reverse_phrase,
      outcome: family.outcome_name,
    },
    bodyName: ctx.bodyName,
    priorOffice: null,
  });
  return lines.map((line) => {
    const text = renderLine(line, ctx.t);
    if (text === null) {
      throw new RangeError('a record template is missing from the string catalog');
    }
    return { template: line.template, text };
  });
}

/** The claim's rendered texts joined with one space. */
export function renderClaimLine(claim: ClaimRow, ctx: LinesContext): string {
  return renderClaimLines(claim, ctx)
    .map((line) => line.text)
    .join(' ');
}

/**
 * `relatedRows` of L-record-lines for the claims of one body: the person's member-vote rows in the
 * body on roll calls of measures that have a label (not withdrawn) in the claim's family.
 */
export function relatedRowsOf(i: {
  bodyKey: string;
  memberVotes: readonly MemberVoteRow[];
  rollCalls: readonly RollCallRow[];
  labels: readonly LabelRow[];
}): (claim: ClaimRow) => number {
  const familiesOf = new Map<string, Set<string>>();
  for (const label of i.labels) {
    if (label.status === 'withdrawn' || label.family_id === null) {
      continue;
    }
    const families = familiesOf.get(label.measure_key) ?? new Set<string>();
    families.add(label.family_id);
    familiesOf.set(label.measure_key, families);
  }
  const measureOf = new Map<string, string>();
  for (const rollCall of i.rollCalls) {
    if (rollCall.body_key === i.bodyKey) {
      measureOf.set(rollCall.source_key, rollCall.measure_key);
    }
  }
  const counts = new Map<string, number>();
  for (const vote of i.memberVotes) {
    const measureKey = measureOf.get(vote.roll_call_key);
    if (measureKey === undefined) {
      continue;
    }
    for (const familyId of familiesOf.get(measureKey) ?? []) {
      const key = `${vote.person_key}\u0000${familyId}`;
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
  }
  return (claim) =>
    claim.body_key === i.bodyKey
      ? (counts.get(`${claim.person_key}\u0000${claim.family_id}`) ?? 0)
      : 0;
}

/** A claim's evidence for a worksheet: `<roll call key>:<vote>:<yes_means>` joined with `;`. */
export function evidenceText(claim: ClaimRow): string {
  const parts: string[] = [];
  for (const entry of claim.evidence) {
    if (entry.type === 'roll_call') {
      parts.push(`${entry.key}:${entry.vote}:${entry.yes_means ?? ''}`);
    }
  }
  return parts.join(';');
}

export type RecallPoolRow = {
  body_key: string;
  measure_key: string;
  identifier: string;
  title: string;
  version_key: string | null;
  reason: 'no_label' | 'screened_out';
  source_url: string;
};

/** Draw 3: RECALL_N contested measures with no label uniformly at random, or all of them. */
export function drawRecall(pool: readonly RecallPoolRow[], rand: () => number): RecallPoolRow[] {
  const sorted = [...pool].sort((a, b) => byteOrder(a.measure_key, b.measure_key));
  return partialShuffle(sorted, RECALL_N, rand);
}

export type MonthlyBatch = { bodyKey: string; batch: readonly PoolLabel[] }; // eligible labels not promoted by an earlier passed batch

type BodyLabel = { bodyKey: string; label: PoolLabel };

function bodyLabelKey(item: BodyLabel): string {
  return `${item.label.labelKey}\u0000${item.bodyKey}`;
}

/**
 * Draw 5: MONTHLY_N labels weighted across the union of every live body's batch, then every
 * batch label in `upheld` not drawn already; grouped by body (bodies in byte order, each body's
 * labels in draw order, the upheld ones last).
 */
export function drawMonthly(
  batches: readonly MonthlyBatch[],
  upheld: ReadonlySet<string>,
  rand: () => number,
): Map<string, PoolLabel[]> {
  const union: BodyLabel[] = batches.flatMap((batch) =>
    batch.batch.map((label) => ({ bodyKey: batch.bodyKey, label })),
  );
  const picked = weightedOrder(union, MONTHLY_N, rand, bodyLabelKey, (item) => item.label.weight);
  const chosen = new Set(picked.map(bodyLabelKey));
  const sortedUnion = [...union].sort((a, b) => byteOrder(bodyLabelKey(a), bodyLabelKey(b)));
  for (const item of sortedUnion) {
    const key = bodyLabelKey(item);
    if (upheld.has(item.label.labelKey) && !chosen.has(key)) {
      picked.push(item);
      chosen.add(key);
    }
  }
  const out = new Map<string, PoolLabel[]>();
  const bodies = [...new Set(picked.map((item) => item.bodyKey))].sort(byteOrder);
  for (const bodyKey of bodies) {
    out.set(
      bodyKey,
      picked.filter((item) => item.bodyKey === bodyKey).map((item) => item.label),
    );
  }
  return out;
}

/** After one monthly error: weighted labels of the body's batch until its sample holds MONTHLY_EXTEND_TO. */
export function drawMonthlyContinuation(
  batch: readonly PoolLabel[],
  drawn: ReadonlySet<string>,
  rand: () => number,
): PoolLabel[] {
  return weightedTake(
    batch.filter((label) => !drawn.has(label.labelKey)),
    MONTHLY_EXTEND_TO - drawn.size,
    rand,
  );
}

export const FAIRNESS_TEMPLATES = [
  'record.direction_line',
  'record.all_for',
  'record.all_against',
  'record.side_line',
  'record.category_for',
  'record.category_against',
] as const;

export type FairnessLine = {
  familyId: string;
  bodyKey: 'us-house' | 'us-senate';
  text: string;
  members: number;
  examplePersonKey: string;
  exampleEvidence: string;
};

const FAIRNESS_TEMPLATE_SET: ReadonlySet<string> = new Set(FAIRNESS_TEMPLATES);

function fairnessBody(bodyKey: string): 'us-house' | 'us-senate' | null {
  return bodyKey === 'us-house' || bodyKey === 'us-senate' ? bodyKey : null;
}

/**
 * Draw 6: for the House and the Senate, each distinct count or category line of the `votes`
 * preview claims in a family of the issues given, with the number of claims printing it and the
 * first such claim by key as the example. Sorted by family, body and text.
 */
export function fairnessLines(i: {
  claims: readonly ClaimRow[];
  families: readonly FamilyRow[];
  fairnessIssueIds: readonly string[];
  render: (claim: ClaimRow) => readonly { template: string; text: string }[];
}): FairnessLine[] {
  const issues = new Set(i.fairnessIssueIds);
  const families = new Set(
    i.families.filter((family) => issues.has(family.issue_id)).map((family) => family.source_key),
  );
  const claims = i.claims
    .filter(
      (claim) =>
        claim.kind === 'votes' &&
        fairnessBody(claim.body_key) !== null &&
        families.has(claim.family_id),
    )
    .sort(byClaimKey);
  const lines = new Map<string, FairnessLine>();
  for (const claim of claims) {
    const bodyKey = fairnessBody(claim.body_key);
    if (bodyKey === null) {
      continue;
    }
    const texts = new Set(
      i
        .render(claim)
        .filter((line) => FAIRNESS_TEMPLATE_SET.has(line.template))
        .map((line) => line.text),
    );
    for (const text of texts) {
      const key = [claim.family_id, bodyKey, text].join('\u0000');
      const found = lines.get(key);
      if (found === undefined) {
        lines.set(key, {
          familyId: claim.family_id,
          bodyKey,
          text,
          members: 1,
          examplePersonKey: claim.person_key,
          exampleEvidence: evidenceText(claim),
        });
      } else {
        found.members += 1;
      }
    }
  }
  return [...lines.values()].sort(
    (a, b) =>
      byteOrder(a.familyId, b.familyId) ||
      byteOrder(a.bodyKey, b.bodyKey) ||
      byteOrder(a.text, b.text),
  );
}
