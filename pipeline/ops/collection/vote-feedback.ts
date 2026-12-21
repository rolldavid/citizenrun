// Count evidence at two different points on the same assignment. An upstream
// member line can be ineligible for publication. A brief published sample can
// look complete even when the raw record has thousands of unmatched lines.
import { BodyKeySchema } from '@citizenrun/shared/kinds';
import { z } from 'zod';
import { VoteRoutingSchema, addRouting, emptyRouting } from './vote-routing.ts';

const count = z.int().nonnegative();
const upstream = z
  .strictObject({
    expected: count,
    linked: count,
  })
  .refine((r) => r.linked <= r.expected);

export const BodyEvidenceSchema = z
  .strictObject({
    body: BodyKeySchema,
    // Only compare when the source window begins within this confirmed term.
    window: z.enum(['aligned', 'unknown-start', 'prior-service', 'no-counts']),
    source: upstream.nullable(),
    publicCalls: count,
    linked: count,
    choices: count,
    missingVersion: count,
    missingTopic: count,
    needsReview: count,
    reviewed: count,
    // Earlier assignment ledgers only carry the raw evidence split.
    routing: VoteRoutingSchema.optional(),
  })
  .refine(
    (r) =>
      (r.window === 'aligned') === (r.source !== null) &&
      r.linked <= r.publicCalls &&
      r.choices <= r.linked &&
      (!r.routing ||
        (r.routing.reviewed === r.reviewed &&
          r.routing.needVersion <= r.missingVersion &&
          r.routing.needTopic <= r.missingTopic &&
          r.routing.needAudit + r.routing.needService <= r.needsReview &&
          Object.values(r.routing).reduce((a, b) => a + b, 0) === r.choices)) &&
      r.choices === r.missingVersion + r.missingTopic + r.needsReview + r.reviewed,
  );
export type BodyEvidence = z.infer<typeof BodyEvidenceSchema>;
type Task =
  | 'check-service-dates'
  | 'reconcile-call-window'
  | 'recover-source-list'
  | 'resolve-member-lines'
  | 'review-publication'
  | 'review-motion-rule'
  | 'recover-earlier-text'
  | 'verify-bill-version'
  | 'match-topic'
  | 'review-topic'
  | 'check-independent-count';

// Multiple tasks can be actionable for a single assignment. Counts are not a
// substitute for total source coverage or the number of independent actions.
export function voteWork(row: BodyEvidence): Task[] {
  const tasks: Task[] = [];
  if (!row.source) {
    tasks.push(row.window === 'no-counts' ? 'recover-source-list' : 'check-service-dates');
  } else if (row.source.linked < row.linked || row.source.expected < row.publicCalls) {
    tasks.push('reconcile-call-window');
  } else {
    if (!row.source.expected) tasks.push('recover-source-list');
    if (row.source.expected > row.source.linked) tasks.push('resolve-member-lines');
    if (row.source.linked > row.linked) tasks.push('review-publication');
  }
  if (row.routing?.unknownMotion) tasks.push('review-motion-rule');
  if (row.routing?.changedText) tasks.push('recover-earlier-text');
  if (row.routing?.needService && !tasks.includes('check-service-dates'))
    tasks.push('check-service-dates');
  if (row.routing?.needVersion ?? row.missingVersion) tasks.push('verify-bill-version');
  if (row.routing?.needTopic ?? row.missingTopic) tasks.push('match-topic');
  if (row.routing?.needAudit ?? row.needsReview) tasks.push('review-topic');
  if (!tasks.length) tasks.push('check-independent-count');
  return tasks;
}

type RecordRow = {
  state: string;
  type: string;
  votes?: BodyEvidence[] | undefined;
};
export function voteGroups(rows: readonly RecordRow[]) {
  const group = (state: string, type: string, body: string) => ({
    state,
    type,
    body,
    assignments: 0,
    comparable: 0,
    expected: 0,
    upstream: 0,
    shown: 0,
    missingVersion: 0,
    missingTopic: 0,
    needsReview: 0,
    reviewed: 0,
    routing: emptyRouting(),
    unrouted: 0,
    linked95: 0,
    tasks: {} as Partial<Record<Task, number>>,
  });
  const groups = new Map<string, ReturnType<typeof group>>();
  for (const assignment of rows)
    for (const r of assignment.votes ?? []) {
      const key = [assignment.state, assignment.type, r.body].join('/');
      const g = groups.get(key) ?? group(assignment.state, assignment.type, r.body);
      groups.set(key, g);
      g.assignments++;
      const tasks = voteWork(r);
      for (const t of tasks) g.tasks[t] = (g.tasks[t] ?? 0) + 1;
      if (r.source && !tasks.includes('reconcile-call-window')) {
        g.comparable++;
        g.expected += r.source.expected;
        g.upstream += r.source.linked;
        g.shown += r.linked;
        if (r.source.expected && r.source.linked * 20 >= r.source.expected * 19) g.linked95++;
      }
      g.missingVersion += r.missingVersion;
      g.missingTopic += r.missingTopic;
      g.needsReview += r.needsReview;
      g.reviewed += r.reviewed;
      if (r.routing) addRouting(g.routing, r.routing);
      else g.unrouted += r.choices;
    }
  return [...groups.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([, g]) => g);
}
export function voteSummary(rows: readonly RecordRow[]): string[] {
  const groups = voteGroups(rows);
  if (!groups.length) return [];
  const total = (
    field:
      | 'assignments'
      | 'comparable'
      | 'expected'
      | 'upstream'
      | 'shown'
      | 'missingVersion'
      | 'missingTopic'
      | 'needsReview'
      | 'reviewed',
  ) => groups.reduce((n, g) => n + g[field], 0);
  const number = (n: number) => n.toLocaleString('en-US');
  const route = emptyRouting();
  for (const group of groups) addRouting(route, group.routing);
  const unrouted = groups.reduce((sum, g) => sum + g.unrouted, 0);
  const lines = [
    '',
    '### Vote history by matching service window',
    '',
    number(total('comparable')) +
      ' of ' +
      number(total('assignments')) +
      ' linked memberships have comparable service windows. The imported chamber lists provide ' +
      number(total('expected')) +
      ' possible member entries. ' +
      number(total('upstream')) +
      ' have a member line and ' +
      number(total('shown')) +
      ' have a published link on the same assignment. The source counts exclude known committee and tally-only calls. Unclassified motions, missing chambers and unreported calls require independent reconciliation.',
    '',
    'Across linked memberships, recorded yes or no votes include ' +
      number(total('missingVersion')) +
      ' without a measure version, ' +
      number(total('missingTopic')) +
      ' without a matching issue on that version, ' +
      number(total('needsReview')) +
      ' without a counted, audited issue and ' +
      number(total('reviewed')) +
      ' with one. These counts do not establish a policy position.',
    '',
    'Next steps for individual yes or no votes',
    '',
    '| Motion checks | Other motions | Excluded decisions | Earlier text | Missing version | Topic matching | Service date | Topic review | Reviewed | Older data without detail |',
    '|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|',
    '| ' +
      [
        route.unknownMotion,
        route.otherMotion,
        route.excludedDecision,
        route.changedText,
        route.needVersion,
        route.needTopic,
        route.needService,
        route.needAudit,
        route.reviewed,
        unrouted,
      ]
        .map(number)
        .join(' | ') +
      ' |',
    '',
    'Other motions and excluded decisions stay in the history. No position is inferred from them. A tag needs independent review before it can support a claim.',
    '',
    '| State | Chamber | Office type | Comparable | Unlinked entries | Review publication | At least 95% linked upstream |',
    '|---|---|---|---:|---:|---:|---:|',
  ];
  for (const g of groups
    .sort((a, b) => b.expected - b.shown - (a.expected - a.shown))
    .slice(0, 15)) {
    lines.push(
      '| ' +
        g.state +
        ' | ' +
        g.body +
        ' | ' +
        g.type +
        ' | ' +
        number(g.comparable) +
        ' / ' +
        number(g.assignments) +
        ' | ' +
        number(g.expected - g.upstream) +
        ' | ' +
        number(g.upstream - g.shown) +
        ' | ' +
        number(g.linked95) +
        ' |',
    );
  }
  return lines;
}
