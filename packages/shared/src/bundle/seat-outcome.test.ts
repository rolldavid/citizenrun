import { describe, expect, it } from 'vitest';
import { BSeatOutcomeSchema, SEAT_HOLDER_STATUSES, SEAT_VOTE_OUTCOMES } from './seat-outcome.ts';

describe('BSeatOutcomeSchema', () => {
  it('defines all DN-27 vote outcomes and holder statuses and enforces provenance refinements', () => {
    expect(SEAT_VOTE_OUTCOMES).toEqual([
      'contested',
      'one_candidate',
      'elected_without_vote',
      'won_by_write_in',
      'nobody_ran',
      'result_not_known',
    ]);
    expect(SEAT_HOLDER_STATUSES).toEqual([
      'elected',
      'appointed',
      'holdover',
      'vacant',
      'not_known',
    ]);

    expect(
      BSeatOutcomeSchema.safeParse({
        seat_label: null,
        vote_outcome: 'nobody_ran',
        holder_status: 'holdover',
        vote_date: '2026-11-03',
        proving_source_url: 'https://example.gov/certified-filing-list',
        proving_quote: 'No candidate filed after close of write-in period',
        holdover_citation: 'ORC 3.01',
        next_vote_date: '2027-11-02',
        next_vote_kind: 'regular',
      }).success,
    ).toBe(true);

    expect(
      BSeatOutcomeSchema.safeParse({
        seat_label: null,
        vote_outcome: 'nobody_ran',
        holder_status: 'not_known',
        vote_date: '2026-11-03',
        proving_source_url: null,
        proving_quote: null,
        next_vote_date: null,
        next_vote_kind: null,
      }).success,
    ).toBe(false);

    expect(
      BSeatOutcomeSchema.safeParse({
        seat_label: null,
        vote_outcome: 'result_not_known',
        holder_status: 'vacant',
        vote_date: null,
        proving_source_url: null,
        proving_quote: null,
        next_vote_date: null,
        next_vote_kind: null,
      }).success,
    ).toBe(false);
  });
});
