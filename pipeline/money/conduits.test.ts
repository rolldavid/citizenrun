import { describe, expect, it } from 'vitest';
import type { IndivStreamResult } from '../sources/fec/indiv-stream.ts';
import {
  conduitsFromStream,
  excludedFromConduits,
  line23GapPasses,
  platformCandidates,
  readList,
  weeklyConduitTests,
} from './conduits.ts';
import type { CmRow, CommitteeSummaryRow, CommitteeTxnRow } from './types.ts';

// Made-up committee ids of the C99999xxx range; no real committee.
const CYCLE = 2026;
const GIVER = 'C99999001';
const CAMPAIGN = 'C99999101';
const OTHER_CAMPAIGN = 'C99999102';
const NOT_COVERED = 'C99999103';

function stream(parts: Partial<IndivStreamResult>): IndivStreamResult {
  return {
    pairs15e: [],
    pairs24: [],
    orgPairs: [],
    fiveOrMore: [],
    recipientCounts: [],
    counts: { lines: 0, memoSkipped: 0, no15eConduitId: 0 },
    ...parts,
  };
}

function txn(parts: Partial<CommitteeTxnRow>): CommitteeTxnRow {
  return {
    source: 'oth',
    cycle: CYCLE,
    committeeId: GIVER,
    reportType: 'M10',
    amendment: 'N',
    electionCode: 'P2026',
    transactionType: '24K',
    entityType: 'CCM',
    date: '2026-09-01',
    amountCents: 0,
    otherId: CAMPAIGN,
    candidateId: null,
    fileNumber: 1_000_001,
    memo: false,
    earmark: false,
    transactionId: null,
    ...parts,
  };
}

function summary(committeeId: string, line23Cents: number | null): CommitteeSummaryRow {
  return {
    cycle: CYCLE,
    committeeId,
    line23Cents,
    coverageEnd: '2026-09-30',
    totalReceiptsCents: null,
    individualContributionsCents: null,
    otherCommitteeContributionsCents: null,
    partyContributionsCents: null,
    totalDisbursementsCents: null,
  };
}

function cmRow(committeeId: string, type: string): CmRow {
  return {
    cycle: CYCLE,
    committeeId,
    name: 'FIXTURE COMMITTEE',
    designation: 'U',
    type,
    filingFrequency: 'Q',
    orgType: null,
    connectedOrgName: null,
    candidateId: null,
  };
}

function gapRecords(line23Cents: number, codedCents: number) {
  return weeklyConduitTests({
    cycle: CYCLE,
    txns: [txn({ amountCents: codedCents })],
    summaries: new Map([[GIVER, summary(GIVER, line23Cents)]]),
    excluded: new Set(),
  });
}

describe('conduit rule 3: the line 23 gap', () => {
  it('the gap rule passes at exactly $50,000 and half short, and fails at $49,999.99 or at 49% short', () => {
    // $100,000.00 on line 23, $50,000.00 coded: exactly $50,000 and exactly half short.
    expect(line23GapPasses(10_000_000, 5_000_000)).toBe(true);
    expect(gapRecords(10_000_000, 5_000_000)).toEqual([
      {
        committeeId: GIVER,
        cycle: CYCLE,
        basis: ['line23_gap'],
        recipientSideCents: null,
        read: true,
      },
    ]);
    // $49,999.99 short, still half short.
    expect(line23GapPasses(9_999_998, 4_999_999)).toBe(false);
    expect(gapRecords(9_999_998, 4_999_999)).toEqual([]);
    // $98,000.00 short of $200,000.00: 49% short.
    expect(line23GapPasses(20_000_000, 10_200_000)).toBe(false);
    expect(gapRecords(20_000_000, 10_200_000)).toEqual([]);
  });

  it('only the giver own non-memo 24K and 24Z rows in oth count as coded', () => {
    const records = weeklyConduitTests({
      cycle: CYCLE,
      txns: [
        txn({ amountCents: 4_000_000 }),
        txn({ amountCents: 5_000_000, memo: true }),
        txn({ amountCents: 5_000_000, source: 'pas2' }),
        txn({ amountCents: 5_000_000, transactionType: '24E' }),
        txn({ amountCents: 5_000_000, cycle: 2024 }),
      ],
      summaries: new Map([[GIVER, summary(GIVER, 10_000_000)]]),
      excluded: new Set(),
    });
    expect(records.map((record) => record.basis)).toEqual([['line23_gap']]);
  });
});

describe('platforms and the committees that are never conduits', () => {
  const recipients = Array.from({ length: 1000 }, (_, i) => `C9999${String(5000 + i)}`);

  it('a committee forwarding to 1,000 recipient committees is proposed as a platform and is not a conduit', () => {
    const result = stream({
      pairs15e: recipients.map((recipient) => ({
        recipient,
        conduit: GIVER,
        cents: 500_000,
        rows: 1,
      })),
      recipientCounts: [{ conduit: GIVER, recipients: 1000 }],
    });
    const candidates = platformCandidates(result, CYCLE, new Set());
    expect(candidates).toEqual([
      {
        kind: 'platform_candidate',
        personKey: null,
        cycle: CYCLE,
        candidateId: null,
        committeeId: GIVER,
        evidence: { recipients: 1000 },
      },
    ]);
    const excluded = excludedFromConduits([], new Set(), new Set([GIVER]));
    expect(conduitsFromStream(result, CYCLE, excluded, new Set(recipients))).toEqual([]);
    // Already in platforms.yaml: no new candidate.
    expect(platformCandidates(result, CYCLE, new Set([GIVER]))).toEqual([]);
  });

  it('999 recipients is not', () => {
    const result = stream({
      pairs15e: recipients
        .slice(0, 999)
        .map((recipient) => ({ recipient, conduit: GIVER, cents: 500_000, rows: 1 })),
      recipientCounts: [{ conduit: GIVER, recipients: 999 }],
    });
    expect(platformCandidates(result, CYCLE, new Set())).toEqual([]);
    const found = conduitsFromStream(result, CYCLE, new Set(), new Set([recipients[0] ?? '']));
    expect(found.map((record) => [record.committeeId, record.read])).toEqual([[GIVER, true]]);
  });

  it('platforms, party committees and candidate committees are never conduits', () => {
    const types = ['X', 'Y', 'Z', 'H', 'S', 'P'];
    const ids = types.map((_, i) => `C9999920${String(i)}`);
    const pac = 'C99999300';
    const platform = 'C99999400';
    const excluded = excludedFromConduits(
      [...ids.map((id, i) => cmRow(id, types[i] ?? '')), cmRow(pac, 'Q')],
      new Set([platform]),
      new Set(),
    );
    expect([...excluded].sort()).toEqual([...ids, platform].sort());
    const all = [...ids, pac, platform];
    const fromStream = conduitsFromStream(
      stream({
        pairs15e: all.map((conduit) => ({ recipient: CAMPAIGN, conduit, cents: 500_000, rows: 1 })),
        pairs24: all.map((conduit) => ({ conduit, recipient: CAMPAIGN, cents: 500_000, rows: 1 })),
      }),
      CYCLE,
      excluded,
      new Set([CAMPAIGN]),
    );
    expect(fromStream.map((record) => record.committeeId)).toEqual([pac]);
    const weekly = weeklyConduitTests({
      cycle: CYCLE,
      txns: all.map((committeeId) => txn({ committeeId, earmark: true, amountCents: 100 })),
      summaries: new Map(all.map((id) => [id, summary(id, 10_000_000)])),
      excluded,
    });
    expect(weekly.map((record) => record.committeeId)).toEqual([pac]);
  });
});

describe('which conduits are read', () => {
  it('a rule-1 conduit is read at $1,000.00 to a covered committee and not at $999.99', () => {
    const at = (cents: number) =>
      conduitsFromStream(
        stream({
          pairs15e: [
            { recipient: CAMPAIGN, conduit: GIVER, cents, rows: 1 },
            // Money to a committee no covered person owns never counts toward the floor.
            { recipient: NOT_COVERED, conduit: GIVER, cents: 10_000_000, rows: 9 },
          ],
        }),
        CYCLE,
        new Set(),
        new Set([CAMPAIGN, OTHER_CAMPAIGN]),
      );
    expect(at(100_000)).toEqual([
      {
        committeeId: GIVER,
        cycle: CYCLE,
        basis: ['recipient_15e'],
        recipientSideCents: 100_000,
        read: true,
      },
    ]);
    expect(at(99_999)).toEqual([
      {
        committeeId: GIVER,
        cycle: CYCLE,
        basis: ['recipient_15e'],
        recipientSideCents: 99_999,
        read: false,
      },
    ]);
  });

  it('the 24T and 24I side never adds to the recipient side', () => {
    const records = conduitsFromStream(
      stream({
        pairs15e: [{ recipient: CAMPAIGN, conduit: GIVER, cents: 60_000, rows: 1 }],
        pairs24: [{ conduit: GIVER, recipient: CAMPAIGN, cents: 60_000, rows: 1 }],
      }),
      CYCLE,
      new Set(),
      new Set([CAMPAIGN]),
    );
    expect(records).toEqual([
      {
        committeeId: GIVER,
        cycle: CYCLE,
        basis: ['recipient_15e', 'conduit_24t_24i'],
        recipientSideCents: 60_000,
        read: false,
      },
    ]);
  });

  it('rules 2 and 3 are always read', () => {
    const records = weeklyConduitTests({
      cycle: CYCLE,
      txns: [txn({ committeeId: GIVER, transactionType: '24K', earmark: true, amountCents: 100 })],
      summaries: new Map([[OTHER_CAMPAIGN, summary(OTHER_CAMPAIGN, 5_000_000)]]),
      excluded: new Set(),
    });
    expect(records).toEqual([
      {
        committeeId: GIVER,
        cycle: CYCLE,
        basis: ['bulk_earmark_text'],
        recipientSideCents: null,
        read: true,
      },
      {
        committeeId: OTHER_CAMPAIGN,
        cycle: CYCLE,
        basis: ['line23_gap'],
        recipientSideCents: null,
        read: true,
      },
    ]);
  });

  it('readList unions the bases of one committee', () => {
    const quarterly = [
      {
        committeeId: GIVER,
        cycle: CYCLE,
        basis: ['recipient_15e' as const],
        recipientSideCents: 10,
        read: false,
      },
      {
        committeeId: CAMPAIGN,
        cycle: CYCLE,
        basis: ['conduit_24t_24i' as const],
        recipientSideCents: null,
        read: false,
      },
      {
        committeeId: GIVER,
        cycle: 2024,
        basis: ['recipient_15e' as const],
        recipientSideCents: 100_000,
        read: true,
      },
    ];
    const weekly = [
      {
        committeeId: GIVER,
        cycle: CYCLE,
        basis: ['line23_gap' as const, 'bulk_earmark_text' as const],
        recipientSideCents: null,
        read: true,
      },
    ];
    expect(readList(quarterly, weekly)).toEqual([
      { committeeId: GIVER, cycle: 2024, basis: ['recipient_15e'] },
      {
        committeeId: GIVER,
        cycle: CYCLE,
        basis: ['recipient_15e', 'bulk_earmark_text', 'line23_gap'],
      },
    ]);
  });
});
