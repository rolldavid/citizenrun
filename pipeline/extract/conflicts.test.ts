// Stage 6's conflicts: a page value against the earlier stages' value of the same office field.
import { describe, expect, it } from 'vitest';
import { office, proof } from '../bundle/testing/rows.ts';
import type { Evidence } from '../lib/confidence.ts';
import { readConflicts } from '../lib/conflicts.ts';
import { factKey } from '../lib/facts.ts';
import type { Fact } from '../lib/facts.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import {
  CONFLICT_QUOTE_MAX,
  conflictRows,
  officeSeats,
  referenceEvidence,
  writeExtractConflicts,
} from './conflicts.ts';
import type { OfficeInputs } from './conflicts.ts';
import { fixtureContext } from './queue.fixtures.ts';

const NOW = new Date('2026-11-20T18:00:00.000Z');
const SLUG = 'zz-fixture-city-council';
const PAGE_URL = 'https://fixture.example.gov/zz/council-pay';
const STATUTE_URL = 'https://fixture.example.gov/zz/statutes/pay';

function pageFact(field: string, value: number, quote: string): Fact {
  return {
    table: 'offices',
    key: SLUG,
    field,
    value,
    evidence: {
      kind: 'page_two_pass',
      value,
      source_url: PAGE_URL,
      quote,
      rule_citation: null,
      checked_at: '2026-11-19T12:00:00.000Z',
    },
    origin: 's06-extract',
  };
}

/** The template's pay of the office, a statute value as stage 4 writes it. */
function statuteInputs(cents: number): OfficeInputs {
  return {
    offices: new Map([
      [
        SLUG,
        {
          row: office(SLUG, {
            seats: 5,
            seats_up_next: 3,
            pay_annual_cents: cents,
            field_meta: {
              pay_annual_cents: proof({
                source_url: STATUTE_URL,
                quote: 'Each council member receives $40,000 a year.',
                confidence: 'high',
              }),
            },
          }),
          origin: 's04-expand',
          finishedAt: '2026-11-01T00:00:00.000Z',
        },
      ],
    ]),
    facts: [],
  };
}

describe('conflictRows', () => {
  it('a page value against a statute value', () => {
    const facts = [
      pageFact('pay_annual_cents', 5_294_100, 'Council members are paid $52,941 a year.'),
    ];
    const reference = referenceEvidence(statuteInputs(4_000_000), facts);
    expect(reference.get(factKey(facts[0] as Fact))?.map((e) => [e.kind, e.value])).toEqual([
      ['statute', 4_000_000],
    ]);
    const { rows, refused } = conflictRows(facts, reference, NOW);
    expect(refused).toBe(0);
    expect(rows).toEqual([
      {
        table: 'offices',
        row_key: SLUG,
        field: 'pay_annual_cents',
        chosen: {
          value: '4000000',
          source_url: STATUTE_URL,
          checked_at: '2026-11-01T00:00:00.000Z',
        },
        others: [
          {
            value: '5294100',
            source_url: PAGE_URL,
            quote: 'Council members are paid $52,941 a year.',
            checked_at: '2026-11-19T12:00:00.000Z',
          },
        ],
      },
    ]);
  });

  it('agreement writes none', () => {
    const facts = [pageFact('pay_annual_cents', 4_000_000, 'Council members are paid $40,000.')];
    const reference = referenceEvidence(statuteInputs(4_000_000), facts);
    expect(conflictRows(facts, reference, NOW)).toEqual({ rows: [], refused: 0 });
    // No earlier value: nothing to disagree with.
    expect(conflictRows(facts, new Map(), NOW)).toEqual({ rows: [], refused: 0 });
  });

  it('two pages that disagree are a conflict, and a long quote is cut to 300 characters', () => {
    const long = `Council members are paid $52,941 a year. ${'x'.repeat(400)}`;
    const other: Fact = {
      ...pageFact('pay_annual_cents', 4_800_000, 'Council pay is $48,000.'),
      evidence: {
        ...pageFact('pay_annual_cents', 4_800_000, 'Council pay is $48,000.').evidence,
        source_url: 'https://fixture.example.gov/zz/budget',
        checked_at: '2026-11-10T00:00:00.000Z',
      },
    };
    const { rows } = conflictRows(
      [pageFact('pay_annual_cents', 5_294_100, long), other],
      new Map(),
      NOW,
    );
    expect(rows).toHaveLength(1);
    const quotes = rows[0]?.others.map((o) => o.quote) ?? [];
    expect(quotes.every((q) => q === null || q.length <= CONFLICT_QUOTE_MAX)).toBe(true);
  });

  it('a value the conflicts file cannot hold is counted, not written', () => {
    const benefits = (value: string[], url: string): Fact => ({
      table: 'offices',
      key: SLUG,
      field: 'benefits',
      value,
      evidence: {
        kind: 'page',
        value,
        source_url: url,
        quote: 'Members receive health benefits.',
        rule_citation: null,
        checked_at: '2026-11-19T12:00:00.000Z',
      },
      origin: 's06-extract',
    });
    const reference = new Map<string, readonly Evidence[]>();
    const result = conflictRows(
      [benefits(['health'], PAGE_URL), benefits([], 'https://fixture.example.gov/zz/other')],
      reference,
      NOW,
    );
    expect(result).toEqual({ rows: [], refused: 1 });
  });
});

describe('the office inputs', () => {
  it('seat counts by slug', () => {
    expect(officeSeats(statuteInputs(4_000_000)).get(SLUG)).toMatchObject({
      seats: 5,
      seats_up_next: 3,
    });
  });

  it('writes the conflicts file only when there are rows or an earlier file', async () => {
    const bucket = createMemoryBucket();
    const ctx = fixtureContext(bucket, { runId: 'extract-1' });
    expect(await writeExtractConflicts(ctx, 'ZZ', [])).toBe(false);
    const facts = [pageFact('pay_annual_cents', 5_294_100, 'Paid $52,941 a year.')];
    const { rows } = conflictRows(facts, referenceEvidence(statuteInputs(4_000_000), facts), NOW);
    expect(await writeExtractConflicts(ctx, 'ZZ', rows)).toBe(true);
    expect((await readConflicts(ctx, 'ZZ')).map((row) => row.stage)).toEqual(['s06-extract']);
    // The next run with none replaces the file with an empty one.
    expect(await writeExtractConflicts(ctx, 'ZZ', [])).toBe(true);
    expect(await readConflicts(ctx, 'ZZ')).toEqual([]);
  });
});
