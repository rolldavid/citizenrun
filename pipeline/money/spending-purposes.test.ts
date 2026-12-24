import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import {
  SpendingPurposesSchema,
  loadSpendingPurposes,
  normalisePurposeText,
  spendingPurposeMap,
} from '../lib/data-files-spending.ts';
import { dataDir, repoRoot } from '../lib/paths.ts';
import type { RunContext } from '../lib/runner.ts';
import { captureLogger } from '../testing/capture-log.ts';
import { runSpendingPurposesDraft } from './spending-purposes-draft.ts';
import {
  DRAFT_FILE,
  DRAFT_MIN_COMMITTEES,
  DRAFT_SUMMARY_FILE,
  PurposeDraftTally,
  purposeOf,
  writePurposeDraft,
} from './spending-purposes.ts';

const MAP = spendingPurposeMap([
  { text: 'FIXTURE DIGITAL ADS', purpose: 'advertising', decided_on: '2026-12-20' },
]);

function committee(n: number): string {
  return `C99${String(n).padStart(6, '0')}`;
}

describe('purposeOf', () => {
  it('a filed code gives its purpose; a reviewed text gives the map; anything else is not_categorised', () => {
    expect(purposeOf('004', 'anything', MAP)).toEqual({
      purpose: 'advertising',
      basis: 'filed_code',
    });
    expect(purposeOf(' 001 ', null, MAP)).toEqual({
      purpose: 'administrative',
      basis: 'filed_code',
    });
    expect(purposeOf('012', null, MAP)).toEqual({ purpose: 'donations', basis: 'filed_code' });
    expect(purposeOf(null, 'Fixture digital-ads', MAP)).toEqual({
      purpose: 'advertising',
      basis: 'purpose_map',
    });
    expect(purposeOf('101', 'FIXTURE DIGITAL ADS', MAP)).toEqual({
      purpose: 'advertising',
      basis: 'purpose_map',
    });
    expect(purposeOf(null, 'FIXTURE OTHER', MAP)).toEqual({
      purpose: 'not_categorised',
      basis: 'none',
    });
    expect(purposeOf('2', null, MAP)).toEqual({ purpose: 'not_categorised', basis: 'none' });
    expect(purposeOf('013', null, new Map())).toEqual({
      purpose: 'not_categorised',
      basis: 'none',
    });
  });

  it('normalises NFKD, upper case, punctuation as spaces, runs of spaces as one', () => {
    expect(normalisePurposeText('  Café / catering—fees ')).toBe('CAFE CATERING FEES');
    expect(normalisePurposeText('Yard-signs,  (printed)')).toBe('YARD SIGNS PRINTED');
  });
});

describe('the purpose map data file', () => {
  it('loads the reviewed map, one purpose per text', () => {
    const map = loadSpendingPurposes(dataDir());
    expect(map.size).toBeGreaterThan(0);
    for (const purpose of map.values()) expect(purpose).not.toBe('not_categorised');
    expect(map.get('MEDIA ADVERTISING')).toBe('advertising');
    expect(map.get('DIRECT MAIL')).toBe('advertising');
    expect(map.get('MEDIA PLACEMENT')).toBe('advertising');
    expect(map.get('MEDIA CONSULTING')).toBe('advertising');
    expect(map.get('DIRECT MAIL PRODUCTION')).toBe('advertising');
    expect(map.get('PHONE BANKS')).toBe('advertising');
    expect(map.get('ONLINE FUNDRAISING')).toBe('fundraising');
    expect(map.get('DIGITAL FUNDRAISING')).toBe('fundraising');
    expect(map.get('CANVASSING SERVICES')).toBe('administrative');
    expect(map.get('PRINTING POSTAGE')).toBe('administrative');
    expect(map.get('EVENT CATERING')).toBe('events');
    expect(map.get('LOAN REPAYMENT')).toBe('loan_repayments');
    expect(map.get('CONTRIBUTION REFUND')).toBe('refunds');
  });

  it('refuses a text that is not normalised, holds personal data or repeats, and not_categorised', () => {
    const ok = { text: 'FIXTURE DIGITAL ADS', purpose: 'advertising', decided_on: '2026-12-20' };
    expect(SpendingPurposesSchema.safeParse([ok]).success).toBe(true);
    expect(SpendingPurposesSchema.safeParse([{ ...ok, text: 'Fixture digital ads' }]).success).toBe(
      false,
    );
    expect(SpendingPurposesSchema.safeParse([{ ...ok, text: 'CALL 555 555 0100' }]).success).toBe(
      false,
    );
    expect(SpendingPurposesSchema.safeParse([ok, ok]).success).toBe(false);
    expect(SpendingPurposesSchema.safeParse([{ ...ok, purpose: 'not_categorised' }]).success).toBe(
      false,
    );
    expect(SpendingPurposesSchema.safeParse([{ ...ok, extra: 1 }]).success).toBe(false);
  });
});

describe('the draft of the purpose map', () => {
  it('the draft lists only texts of 20 or more committees that pass looksPersonal', async () => {
    const tally = new PurposeDraftTally(MAP);
    for (let n = 1; n <= DRAFT_MIN_COMMITTEES; n += 1) {
      tally.add(committee(n), null, 'Fixture yard signs', 10_000);
      tally.add(committee(n), null, 'CALL 555-555-0100', 10_000);
      tally.add(committee(n), null, 'FIXTURE DIGITAL ADS', 10_000);
    }
    for (let n = 1; n < DRAFT_MIN_COMMITTEES; n += 1) {
      tally.add(committee(n), null, 'FIXTURE FEW COMMITTEES', 1_000_000);
    }
    // Coded payments with the same text are the proposal's evidence, and are not uncoded dollars.
    tally.add(committee(1), '006', 'FIXTURE YARD SIGNS', 500);
    tally.add(committee(2), '006', 'FIXTURE YARD SIGNS', 500);
    tally.add(committee(3), '004', 'FIXTURE YARD SIGNS', 500);
    expect(tally.entries()).toEqual([
      {
        text: 'FIXTURE YARD SIGNS',
        proposed_purpose: 'materials',
        coded_payments: 3,
        uncoded_cents: 200_000,
        uncoded_payments: 20,
        committees: 20,
      },
    ]);
    const out = await mkdtemp(join(tmpdir(), 'spending-purposes-'));
    try {
      expect(
        await writePurposeDraft(out, tally, {
          generatedAt: '2026-12-20T00:00:00.000Z',
          cycles: [2026],
        }),
      ).toEqual([DRAFT_FILE, DRAFT_SUMMARY_FILE]);
      const draft = parse(await readFile(join(out, DRAFT_FILE), 'utf8')) as unknown[];
      expect(draft).toHaveLength(1);
      const summary = JSON.parse(await readFile(join(out, DRAFT_SUMMARY_FILE), 'utf8')) as {
        uncoded_cents: number;
        entries: number;
      };
      expect(summary.entries).toBe(1);
      expect(summary.uncoded_cents).toBe(20 * 30_000 + 19 * 1_000_000);
    } finally {
      await rm(out, { recursive: true, force: true });
    }
  });

  it('an out folder git does not ignore is refused', async () => {
    const { log, lines } = captureLogger();
    const ctx = { log } as unknown as RunContext;
    const out = join(repoRoot(), 'pipeline', 'money');
    expect(await runSpendingPurposesDraft(ctx, out)).toBe(2);
    expect(lines.map((line) => line.parsed.event)).toContain('draft.out_not_ignored');
  });
});
