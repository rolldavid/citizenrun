import { describe, expect, it } from 'vitest';
import {
  bulkLine23Status,
  composeSelection,
  topicListedCommittees,
  withTopicListed,
} from './commands.ts';
import type { ReadListEntry } from './commands.ts';
import type { TopicDecision } from './topics.ts';
import type { CmRow, CommitteeSummaryRow, CommitteeTxnRow, FilingLogEntry } from './types.ts';

// Hand-made inputs: fixture committees of the C99999xxx range, cycle 2026, the run on 2026-12-04.
const LAGGING = 'C99999501';
const COMPLETE = 'C99999502';
const CONDUIT = 'C99999503';
const QUEUED = 'C99999504';
const TODAY = '2026-12-04';
const CYCLES = [2024, 2026];

const cm = (committeeId: string, cycle = 2026): CmRow => ({
  cycle,
  committeeId,
  name: 'FIXTURE PAC',
  designation: 'U',
  type: 'Q',
  filingFrequency: 'M',
  orgType: null,
  connectedOrgName: null,
  candidateId: null,
});

const summary = (committeeId: string, line23Cents: number, cycle = 2026): CommitteeSummaryRow =>
  ({
    cycle,
    committeeId,
    line23Cents,
    coverageEnd: `${String(cycle)}-09-30`,
  }) as CommitteeSummaryRow;

const coded = (committeeId: string, amountCents: number, cycle = 2026): CommitteeTxnRow =>
  ({
    source: 'oth',
    cycle,
    committeeId,
    reportType: 'M10',
    amendment: 'N',
    electionCode: null,
    transactionType: '24K',
    entityType: 'CCM',
    date: `${String(cycle)}-09-01`,
    amountCents,
    otherId: 'C99999001',
    candidateId: null,
    fileNumber: 9_500_001,
    memo: false,
    earmark: false,
  }) as CommitteeTxnRow;

const listed = (
  committeeId: string,
  status: TopicDecision['status'] = 'listed',
): TopicDecision => ({
  entity: `fec:${committeeId}`,
  status,
  basis: 'name',
  term: 'FIXTURE',
  quote: null,
  quote_url: null,
  read_on: null,
  saved_copy_sha256: null,
  connected_org: null,
  decided_on: '2026-11-20',
});

const CM = new Map(
  [LAGGING, COMPLETE, CONDUIT, QUEUED].flatMap((id) =>
    CYCLES.map((cycle) => [`${String(cycle)}|${id}`, cm(id, cycle)] as const),
  ),
);
const SUMMARIES = new Map(
  [LAGGING, COMPLETE, CONDUIT, QUEUED].flatMap((id) =>
    CYCLES.map((cycle) => [`${String(cycle)}|${id}`, summary(id, 1_000_000, cycle)] as const),
  ),
);
// The lagging committee's coded rows reach half its line 23; every other committee's all of it.
const TXNS = [
  ...CYCLES.map((cycle) => coded(LAGGING, 500_000, cycle)),
  ...[COMPLETE, CONDUIT, QUEUED].flatMap((id) =>
    CYCLES.map((cycle) => coded(id, 1_000_000, cycle)),
  ),
];
const LOG: FilingLogEntry[] = [];

const statusOf = (committeeId: string, cycle: number) =>
  bulkLine23Status({
    committeeId,
    cycle,
    cm: CM.get(`${String(cycle)}|${committeeId}`),
    summary: SUMMARIES.get(`${String(cycle)}|${committeeId}`),
    txns: TXNS,
    log: LOG,
    today: TODAY,
  });

function readList(
  decisions: Map<string, readonly TopicDecision[]>,
  selection: ReadListEntry[] = [],
): ReadListEntry[] {
  return withTopicListed(selection, {
    listed: topicListedCommittees(decisions),
    cycles: CYCLES,
    statusOf,
  });
}

describe("money-raw's read list", () => {
  it('a listed lagging committee joins the read list', () => {
    expect(statusOf(LAGGING, 2026)).toBe('lagging');
    expect(readList(new Map([['defund-israel', [listed(LAGGING)]]]))).toEqual([
      { committeeId: LAGGING, cycle: 2024, basis: [], topicListed: true },
      { committeeId: LAGGING, cycle: 2026, basis: [], topicListed: true },
    ]);
  });

  it('a listed complete committee does not', () => {
    expect(statusOf(COMPLETE, 2026)).toBe('complete');
    expect(readList(new Map([['climate', [listed(COMPLETE)]]]))).toEqual([]);
  });

  it('a conduit that is also listed keeps its basis and gains topicListed', () => {
    expect(statusOf(CONDUIT, 2026)).toBe('complete');
    const lagging = new Map(SUMMARIES);
    lagging.set(`2026|${CONDUIT}`, summary(CONDUIT, 3_000_000));
    const selection = composeSelection({
      quarterly: [],
      weekly: [
        {
          committeeId: CONDUIT,
          cycle: 2026,
          basis: ['line23_gap'],
          recipientSideCents: null,
          read: true,
        },
      ],
      disputes: { version: 1, entries: [] },
      loadedCycles: CYCLES,
    });
    expect(selection).toEqual([
      { committeeId: CONDUIT, cycle: 2026, basis: ['line23_gap'], topicListed: false },
    ]);
    const out = withTopicListed(selection, {
      listed: topicListedCommittees(new Map([['schools', [listed(CONDUIT)]]])),
      cycles: CYCLES,
      statusOf: (id, cycle) =>
        bulkLine23Status({
          committeeId: id,
          cycle,
          cm: CM.get(`${String(cycle)}|${id}`),
          summary: lagging.get(`${String(cycle)}|${id}`),
          txns: TXNS,
          log: LOG,
          today: TODAY,
        }),
    });
    expect(out).toEqual([
      { committeeId: CONDUIT, cycle: 2026, basis: ['line23_gap'], topicListed: true },
    ]);
  });

  it('a queued committee never joins', () => {
    // The lagging committee is only queued (a scan hit, or a rejected or withdrawn decision).
    expect(readList(new Map())).toEqual([]);
    expect(
      readList(
        new Map([['defund-israel', [listed(LAGGING, 'rejected'), listed(QUEUED, 'withdrawn')]]]),
      ),
    ).toEqual([]);
  });
});
