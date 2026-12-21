// PIPE-money-topics step 8b: the state match report. A state's topic lists are matched when every
// reviewed donor was scanned for every issue whose money block is approved, every issue's block
// is approved and no state queue is open. Counts only: no name, spelling or quote. The report
// never sets `topics_matched_on` or `topic_lines_live`; the owner does, from the report's date.
import { ISSUE_IDS, IsoInstantSchema } from '@citizenrun/shared';
import { z } from 'zod';
import type { BEntityTopicLink } from '../topics.ts';
import type { StateTopicQueueFile, StateTopicRubric } from './topics.ts';

const Count = z.int().min(0);
const ByIssue = z.record(z.string().min(1).max(60), Count);

/** `topic-match-<ST>.json` once copied under `reports/funding/<version>/`. */
export const StateTopicMatchReportSchema = z.strictObject({
  // A state code, or a local money scope `<ST>-<LOCAL>` (D-942).
  state: z.string().regex(/^[A-Z]{2}(-[A-Z0-9]{2,8})?$/),
  donors: Count,
  scanned: Count,
  issues_with_approved_block: Count,
  queued_by_issue: ByIssue,
  listed_by_issue: ByIssue,
  matched: z.boolean(),
  checked_at: IsoInstantSchema,
});
export type StateTopicMatchReport = z.infer<typeof StateTopicMatchReportSchema>;

/** Where the bundle copies a state's topic queues and match report under `reports/funding/<version>/`. */
export function stateTopicReportPaths(state: string): {
  queue: (issueId: string) => string;
  match: string;
} {
  return {
    queue: (issueId) => `queues/topics/${issueId}-${state}.json`,
    match: `topic-match-${state}.json`,
  };
}

/**
 * The match report of one state (step 8b). `donors` is every donor of the reviewed table with
 * whether the scan read it; `listed` the state's topic link rows (only `listed` ones count).
 */
export function matchReport(
  scope: string,
  donors: readonly { readonly entityKey: string; readonly scanned: boolean }[],
  rubric: StateTopicRubric,
  queues: readonly StateTopicQueueFile[],
  listed: readonly BEntityTopicLink[],
  now: string,
): StateTopicMatchReport {
  const approved = new Set(
    rubric.blocks.filter((block) => block.approvedOn !== null).map((block) => block.issueId),
  );
  const queuedOf = new Map(queues.map((queue) => [queue.issue_id, queue.counts.queued]));
  const queuedByIssue: Record<string, number> = {};
  const listedByIssue: Record<string, number> = {};
  for (const issueId of rubric.issueIds) {
    queuedByIssue[issueId] = queuedOf.get(issueId) ?? 0;
    listedByIssue[issueId] = 0;
  }
  for (const row of listed) {
    if (row.status === 'listed' && row.issue_id in listedByIssue) {
      listedByIssue[row.issue_id] = (listedByIssue[row.issue_id] ?? 0) + 1;
    }
  }
  const scanned = donors.filter((donor) => donor.scanned).length;
  const everyBlockApproved = ISSUE_IDS.every((issueId) => approved.has(issueId));
  const noQueueOpen = queues.every((queue) => queue.counts.queued === 0);
  return StateTopicMatchReportSchema.parse({
    state: scope,
    donors: donors.length,
    scanned,
    issues_with_approved_block: rubric.issueIds.filter((issueId) => approved.has(issueId)).length,
    queued_by_issue: queuedByIssue,
    listed_by_issue: listedByIssue,
    matched: scanned === donors.length && everyBlockApproved && noQueueOpen,
    checked_at: now,
  });
}
