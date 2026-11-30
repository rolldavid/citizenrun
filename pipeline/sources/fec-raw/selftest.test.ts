import { describe, expect, it } from 'vitest';
import type { F3XSummary, FecRow } from './reader.ts';
import { selfTest } from './selftest.ts';

const summary: F3XSummary = {
  line23Cents: 3_000,
  line24Cents: 500,
  line11aiCents: 0,
  line16Cents: 1_000,
};

const sb23 = (cents: number, memo = false): FecRow => ({
  type: 'SB23',
  memo,
  cents,
  date: null,
  recipientCommitteeId: null,
  recipientCandidateId: null,
  electionCode: null,
  earmarkText: false,
  transactionId: null,
  backReferenceId: null,
});
const se = (cents: number): FecRow => ({
  type: 'SE',
  memo: false,
  cents,
  date: null,
  disseminationDate: null,
  candidateId: null,
  supportOppose: 'S',
  electionCode: null,
  transactionId: null,
});
const sa16 = (cents: number): FecRow => ({
  type: 'SA16',
  memo: false,
  cents,
  date: null,
  refundingCommitteeId: null,
});

describe('selfTest', () => {
  it('sums the non-memo rows of each line against its summary line', () => {
    const rows = [sb23(1_000), sb23(2_000), sb23(9_999, true), se(400), sa16(1_000)];
    expect(selfTest(summary, rows, ['SB23', 'SE', 'SA11AI', 'SA16'])).toEqual({
      checks: [
        { line: '23', summaryCents: 3_000, rowsCents: 3_000, differenceCents: 0 },
        { line: '24', summaryCents: 500, rowsCents: 400, differenceCents: -100 },
        { line: '11ai', summaryCents: 0, rowsCents: 0, differenceCents: 0 },
        { line: '16', summaryCents: 1_000, rowsCents: 1_000, differenceCents: 0 },
      ],
      noRows: null,
    });
  });

  it('checks only the lines asked for', () => {
    expect(selfTest(summary, [sb23(3_000)], ['SB23']).checks).toHaveLength(1);
    expect(selfTest(summary, [], []).checks).toEqual([]);
  });

  it('a non-zero summary with no rows of its type gives noRows', () => {
    const result = selfTest(summary, [se(500)], ['SE', 'SB23', 'SA16']);
    expect(result.noRows).toEqual({
      line: '23',
      summaryCents: 3_000,
      rowsCents: 0,
      differenceCents: -3_000,
    });
  });

  it('a zero summary with no rows gives a check with difference 0', () => {
    const result = selfTest(summary, [], ['SA11AI']);
    expect(result).toEqual({
      checks: [{ line: '11ai', summaryCents: 0, rowsCents: 0, differenceCents: 0 }],
      noRows: null,
    });
  });

  it('a memo row alone still counts as a row of its type', () => {
    const result = selfTest(summary, [sb23(3_000, true)], ['SB23']);
    expect(result.noRows).toBeNull();
    expect(result.checks[0]?.differenceCents).toBe(-3_000);
  });
});
