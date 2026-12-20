import type { MeasureDetail, RecordVoteRow, RecordVoteRowPage } from '@citizenrun/shared';
import { getGetMeasureQueryKey, getGetPersonRecordQueryKey } from '@citizenrun/shared/api';
import type { ReportTarget } from '@citizenrun/shared/api';
import { parseLocalMemberVoteKey, parseMemberVoteKey } from '@citizenrun/shared/record';
import type { InfiniteData, QueryClient } from '@tanstack/react-query';

import { holdQuery } from './hold-query';

/** Reconcile one server response across all offices, groups, topics and measure pages. */
export function holdRecordVotes(
  client: QueryClient,
  personId: string | null | undefined,
  targets: readonly ReportTarget[],
  source: 'report' | 'read',
): void {
  if (targets.length === 0) return;
  const votes = new Set<string>();
  const measures = new Set<string>();
  const rollCalls = new Set<string>();
  for (const { targetType, targetKey } of targets) {
    if (targetType === 'measure_label') measures.add(targetKey);
    if (targetType === 'member_vote') {
      votes.add(targetKey);
      const vote = parseMemberVoteKey(targetKey) ?? parseLocalMemberVoteKey(targetKey);
      if (vote) rollCalls.add(vote.rollCallKey);
    }
  }

  const summaries = new Set<string>();
  const invalidateSummary = (id: string) => {
    if (summaries.has(id)) return;
    summaries.add(id);
    const summary = { queryKey: getGetPersonRecordQueryKey(id), exact: true };
    // Only the reporting person's own refresh is known to start after the hold.
    // Cancel explicitly because cancelRefetch alone reuses a pending first read.
    if (source === 'read' || id !== personId) void client.cancelQueries(summary);
    void client.invalidateQueries(summary, { cancelRefetch: false });
  };
  if (personId && source === 'report') invalidateSummary(personId);
  const [prefix] = getGetMeasureQueryKey('');
  for (const query of client.getQueryCache().getAll()) {
    const [kind, path] = query.queryKey;
    if (typeof kind === 'string' && kind.startsWith(prefix) && !kind.includes('/', prefix.length)) {
      holdQuery<MeasureDetail>(client, query, (measure) => {
        if (measures.has(measure.key)) {
          return {
            ...measure,
            labels: measure.labels.map((label) => ({
              ...label,
              underReview: true,
              familyId: null,
              country: null,
              cleanQuote: null,
              quote: null,
              quoteSource: null,
              effect: null,
            })),
            rollCalls: measure.rollCalls.map((roll) => ({
              ...roll,
              counted: null,
              notCountedReason: null,
              sourceQuote: null,
            })),
          };
        }
        // The minutes can name the disputed vote even on the public measure page.
        if (
          !measure.rollCalls.some((roll) => rollCalls.has(roll.key) && roll.sourceQuote !== null)
        ) {
          return measure;
        }
        return {
          ...measure,
          rollCalls: measure.rollCalls.map((roll) =>
            rollCalls.has(roll.key) ? { ...roll, sourceQuote: null } : roll,
          ),
        };
      });
      continue;
    }

    // E-REC-02 puts the person and issue in the path. The office and group are optional.
    if (kind !== 'infinite' || typeof path !== 'string') continue;
    const owner = /^\/v1\/people\/([^/]+)\/record\/[^/]+\/votes$/u.exec(path)?.[1];
    if (!owner || (owner !== personId && measures.size === 0)) continue;
    const redact = (row: RecordVoteRow): RecordVoteRow => {
      const memberHeld =
        owner === personId &&
        row.reportTargets.some(
          (item) => item.targetType === 'member_vote' && votes.has(item.targetKey),
        );
      // A row without a visible label omits its report target but can still carry minutes.
      if (!memberHeld && !measures.has(row.measure.key)) return row;
      if (
        row.underReview &&
        (!memberHeld || row.option === null) &&
        row.label === null &&
        row.counted === null &&
        row.notCountedReason === null &&
        row.sourceQuote === null &&
        row.reportTargets.every((item) => item.targetType === 'member_vote')
      ) {
        return row;
      }
      return {
        ...row,
        underReview: true,
        option: memberHeld ? null : row.option,
        label: null,
        counted: null,
        notCountedReason: null,
        sourceQuote: null,
        reportTargets: row.reportTargets.filter((item) => item.targetType === 'member_vote'),
      };
    };
    holdQuery<InfiniteData<RecordVoteRowPage>>(client, query, (data) => {
      const pages = data.pages.map((page) => {
        const items = page.items.map(redact);
        if (items.every((item, index) => item === page.items[index])) return page;
        return { ...page, items };
      });
      if (pages.every((page, index) => page === data.pages[index])) return data;
      invalidateSummary(owner);
      return { ...data, pages };
    });
  }
}
