import type {
  MeasureDetail,
  PersonVoteRow,
  RecordVoteRow,
  RecordVoteRowPage,
} from '@citizenrun/shared';
import { getGetMeasureQueryKey, getGetPersonRecordQueryKey } from '@citizenrun/shared/api';
import type { ReportTarget } from '@citizenrun/shared/api';
import { parseLocalMemberVoteKey, parseMemberVoteKey } from '@citizenrun/shared/record';
import type { InfiniteData, Query, QueryClient } from '@tanstack/react-query';

import { holdQuery } from './hold-query';

// A held vote leaves its member's counts and a held measure leaves every member's
// counts at once (L-record-recompute, L-record-hold). Only the server can count, so
// each hold seen for the first time raises a mark: every summary it touches is read
// again, and a summary read that started under an older mark repeats itself.
type Ledger = { mark: number; all: number; people: Map<string, number>; seen: Set<string> };
const ledgers = new WeakMap<QueryClient, Ledger>();

function ledgerOf(client: QueryClient): Ledger {
  let ledger = ledgers.get(client);
  if (!ledger) {
    ledger = { mark: 0, all: 0, people: new Map(), seen: new Set() };
    ledgers.set(client, ledger);
  }
  return ledger;
}

function holdKey({ targetType, targetKey }: ReportTarget): string {
  return `${targetType}|${targetKey}`;
}

/** The mark of the last hold that changes this person's counts (E-REC-01). */
export function recordHoldMark(client: QueryClient, personId: string): number {
  const ledger = ledgerOf(client);
  return Math.max(ledger.all, ledger.people.get(personId) ?? 0);
}

/** Targets a page shows without a hold: a later hold on them counts as new again. */
export function forgetRecordHolds(client: QueryClient, targets: readonly ReportTarget[]): void {
  const { seen } = ledgerOf(client);
  for (const target of targets) seen.delete(holdKey(target));
}

function isSummary({ queryKey: [path] }: Query): boolean {
  return typeof path === 'string' && /^\/v1\/people\/[^/]+\/record$/u.test(path);
}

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

  // A report always confirms a new hold. A read counts only the holds it is first to see.
  const ledger = ledgerOf(client);
  let everyone = false;
  const people = new Set<string>();
  for (const target of targets) {
    const key = holdKey(target);
    if (source === 'read' && ledger.seen.has(key)) continue;
    ledger.seen.add(key);
    if (target.targetType === 'measure_label') everyone = true;
    else if (target.targetType === 'member_vote' && personId) people.add(personId);
  }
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
    // E-REC-16 puts the person alone, and its rows name their topic.
    if (kind !== 'infinite' || typeof path !== 'string') continue;
    const owner = /^\/v1\/people\/([^/]+)\/record\/(?:[^/]+\/)?votes$/u.exec(path)?.[1];
    if (!owner || (owner !== personId && measures.size === 0)) continue;
    const redact = (row: RecordVoteRow | PersonVoteRow): RecordVoteRow | PersonVoteRow => {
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
        ...('topic' in row ? { topic: null } : {}),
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
      people.add(owner);
      return { ...data, pages };
    });
  }

  if (!everyone && people.size === 0) return;
  ledger.mark += 1;
  if (everyone) ledger.all = ledger.mark;
  for (const id of people) ledger.people.set(id, ledger.mark);
  // Active summaries are read again. One already in flight keeps its request and
  // repeats it on arrival (person-record.ts), so no refresh is cancelled or doubled.
  const paths = new Set<unknown>([...people].map((id) => getGetPersonRecordQueryKey(id)[0]));
  void client.invalidateQueries(
    {
      predicate: (query) => (everyone ? isSummary(query) : paths.has(query.queryKey[0])),
    },
    { cancelRefetch: false },
  );
  if (source !== 'report') return;
  // A confirmed hold also reads again the affected person's summary that no view shows now,
  // while the reader is still online, so a later offline visit never counts the held row.
  const confirmed = new Set<unknown>(paths);
  if (personId) confirmed.add(getGetPersonRecordQueryKey(personId)[0]);
  void client.refetchQueries(
    { type: 'inactive', predicate: (query) => confirmed.has(query.queryKey[0]) },
    { cancelRefetch: false },
  );
}
