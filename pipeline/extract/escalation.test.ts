import {
  AI_MODEL,
  ESCALATION_DAILY_BUDGET_USD,
  ESCALATION_MAX_TOKENS,
  ESCALATION_MODEL,
  ESCALATION_MONTHLY_BUDGET_USD,
  costMicroUsd,
  dayState,
  monthState,
  reservationMicroUsd,
  shareMicroUsd,
} from '@citizenrun/ai';
import { describe, expect, it } from 'vitest';
import { fixturePdf } from '../__fixtures__/s06/zz-pdf.ts';
import { cacheRaw } from '../crawlers/discover.fixtures.ts';
import { storeText } from '../crawlers/text-store.ts';
import { bucketKeys } from '../lib/bucket.ts';
import { FakeAi } from '../testing/fakes/ai.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import { readPageManifest } from './batch-files.ts';
import { runCollect } from './collect.ts';
import {
  DENSE_LAYOUT_MIN_REFS,
  DENSE_LAYOUT_MIN_TABLE_ROWS,
  escalationBudgetStatus,
  escalationReasonAfterHaiku,
  escalationReasonForEntry,
  firstOfNextMonthUtc,
  isDenseTableText,
  isLikelyRosterPage,
  nextUtcDay,
} from './escalation.ts';
import { readFindings } from './findings-file.ts';
import { forecastQueue, forecastReport, runForecast } from './forecast.ts';
import { readLedgerObjects, readStopped } from './ledger.ts';
import { customIdFor } from './prompts.ts';
import { FIXTURE_NOW, fixtureContext, fixtureEntry, storedEntry } from './queue.fixtures.ts';
import { readQueue, writeQueue } from './queue.ts';
import type { QueueEntry, QueueRef } from './queue.ts';
import { runSubmit } from './submit.ts';

const MONTH = '2026-11';
const COLLECT_NOW = new Date('2026-11-20T18:00:00.000Z');
const ROSTER_QUOTE = 'Council Member: Jane Sample, District 1';
const ROSTER_TEXT = `Fixture City Council Roster\n${ROSTER_QUOTE}\nTerm ends 2028-12-31.`;

function denseRefs(count: number): QueueRef[] {
  return Array.from({ length: count }, (_, i) => ({
    ref: `o${String(i + 1)}`,
    kind: 'office' as const,
    key: `fixture-office-${String(i + 1)}`,
    label: `Office ${String(i + 1)}, Fixture County, 1 seat`,
  }));
}

function denseTableText(rows: number): string {
  return Array.from(
    { length: rows },
    (_, i) => `District ${String(i + 1)}\tMember ${String(i + 1)}\t2028-12-31`,
  ).join('\n');
}

describe('hard-page escalation criteria', () => {
  it('routes scanned PDFs, dense multi-office entries, dense tables, and flagged entries to Opus', () => {
    const clean = fixtureEntry();
    expect(escalationReasonForEntry(clean)).toBeNull();
    expect(escalationReasonForEntry({ ...clean, content: 'pdf' })).toBe('pdf_scan');
    expect(escalationReasonForEntry({ ...clean, refs: denseRefs(DENSE_LAYOUT_MIN_REFS) })).toBe(
      'dense_layout',
    );
    expect(
      escalationReasonForEntry(clean, { text: denseTableText(DENSE_LAYOUT_MIN_TABLE_ROWS) }),
    ).toBe('dense_layout');
    expect(isDenseTableText(denseTableText(DENSE_LAYOUT_MIN_TABLE_ROWS - 1))).toBe(false);
    expect(escalationReasonForEntry({ ...clean, escalate: 'empty_roster' })).toBe('empty_roster');
    // Calibration and disabled escalation stay on the default model.
    expect(
      escalationReasonForEntry({ ...clean, content: 'pdf' }, { purpose: 'calibration' }),
    ).toBeNull();
    expect(
      escalationReasonForEntry({ ...clean, content: 'pdf' }, { escalationOn: false }),
    ).toBeNull();
  });

  it('triggers post-Haiku escalation on truncation, grounding failures, and empty likely rosters, never re-escalating Opus', () => {
    const rosterEntry = fixtureEntry({
      page_kind: 'roster',
      fields: ['holder_name', 'holder_seat'],
    });
    expect(isLikelyRosterPage(rosterEntry, ROSTER_TEXT)).toBe(true);
    expect(
      escalationReasonAfterHaiku({
        model: AI_MODEL,
        pass: 'A',
        entry: rosterEntry,
        outcomeKind: 'max_tokens',
        keptFindings: [],
        dropped: {},
        text: ROSTER_TEXT,
      }),
    ).toBe('truncated');
    expect(
      escalationReasonAfterHaiku({
        model: AI_MODEL,
        pass: 'A',
        entry: rosterEntry,
        outcomeKind: 'end_turn',
        keptFindings: [],
        dropped: { not_grounded: 2 },
        text: ROSTER_TEXT,
      }),
    ).toBe('grounding_failed');
    expect(
      escalationReasonAfterHaiku({
        model: AI_MODEL,
        pass: 'A',
        entry: rosterEntry,
        outcomeKind: 'end_turn',
        keptFindings: [],
        dropped: {},
        text: ROSTER_TEXT,
      }),
    ).toBe('empty_roster');
    // Healthy Haiku extraction with a verified holder does not escalate.
    expect(
      escalationReasonAfterHaiku({
        model: AI_MODEL,
        pass: 'A',
        entry: rosterEntry,
        outcomeKind: 'end_turn',
        keptFindings: [
          {
            ref: 'o1',
            field: 'holder_name',
            value: 'Jane Sample',
            quote: ROSTER_QUOTE,
            scanned: false,
          },
        ],
        dropped: {},
        text: ROSTER_TEXT,
      }),
    ).toBeNull();
    // Already-escalated Opus runs never re-escalate.
    expect(
      escalationReasonAfterHaiku({
        model: ESCALATION_MODEL,
        pass: 'A',
        entry: rosterEntry,
        outcomeKind: 'max_tokens',
        keptFindings: [],
        dropped: {},
        text: ROSTER_TEXT,
      }),
    ).toBeNull();
  });

  it('computes UTC deferral dates for next day and next month', () => {
    expect(nextUtcDay(new Date('2026-11-20T23:59:59.000Z'))).toBe('2026-11-21');
    expect(nextUtcDay(new Date('2026-11-30T12:00:00.000Z'))).toBe('2026-12-01');
    expect(firstOfNextMonthUtc(new Date('2026-12-24T12:00:00.000Z'))).toBe('2027-01-01');
  });
});

describe('Opus escalation submit, caps, collect, and forecast', () => {
  it('routes scanned PDFs to Opus 5.6 at 4096 max_tokens while keeping clean pages on Haiku 5.5', async () => {
    const bucket = createMemoryBucket();
    const clean = await storedEntry(bucket, 'Council members are paid $52,941 per year.', {
      urgency_days: 1,
    });
    const pdfSha = await cacheRaw(bucket, fixturePdf(['']), 'pdf');
    const scan: QueueEntry = fixtureEntry({
      text_sha256: pdfSha,
      content: 'pdf',
      urgency_days: 2,
      fields: ['holder_name'],
    });
    await writeQueue(bucket, [clean, scan]);
    const ai = new FakeAi({ now: () => FIXTURE_NOW });
    ai.script(customIdFor(clean), {
      kind: 'findings',
      findings: [
        {
          field: 'o1.pay_amount',
          value: '52941',
          quote: 'Council members are paid $52,941 per year.',
        },
      ],
      usage: { inputTokens: 2000, outputTokens: 200 },
    });
    ai.script(customIdFor(scan), {
      kind: 'findings',
      findings: [{ field: 'o1.holder_name', value: 'Jane Sample', quote: ROSTER_QUOTE }],
      usage: { inputTokens: 6000, outputTokens: 500 },
    });

    const submitReport = await runSubmit(fixtureContext(bucket), {
      ai,
      budgetUsd: 500,
      purpose: 'extract',
    });
    expect(submitReport).toEqual({
      reserved: 2,
      batches: ['msgbatch_fake_1', 'msgbatch_fake_2'],
      droppedTooLarge: 0,
      stopped: null,
      exitCode: 0,
    });

    const m1 = await readPageManifest(bucket, bucketKeys.aiBatchManifest('msgbatch_fake_1'));
    const m2 = await readPageManifest(bucket, bucketKeys.aiBatchManifest('msgbatch_fake_2'));
    expect(m1?.model).toBe(AI_MODEL);
    expect(m2?.model).toBe(ESCALATION_MODEL);

    const opusReq = ai.requests.find((r) => r.key === customIdFor(scan));
    const haikuReq = ai.requests.find((r) => r.key === customIdFor(clean));
    expect((haikuReq?.params as { model: string; max_tokens: number }).model).toBe(AI_MODEL);
    expect((haikuReq?.params as { model: string; max_tokens: number }).max_tokens).toBe(2500);
    expect((opusReq?.params as { model: string; max_tokens: number }).model).toBe(ESCALATION_MODEL);
    expect((opusReq?.params as { model: string; max_tokens: number }).max_tokens).toBe(
      ESCALATION_MAX_TOKENS,
    );

    ai.endAllBatches();
    const collectReport = await runCollect(
      fixtureContext(bucket, { now: COLLECT_NOW, runId: 'collect-1' }),
      {
        ai,
        budgetUsd: 500,
        rebuildStates: () => Promise.resolve(),
      },
    );
    expect(collectReport.exitCode).toBe(0);
    expect(collectReport.ended).toBe(2);

    const cleanFindings = await readFindings(bucket, clean.text_sha256, 'A');
    const scanFindings = await readFindings(bucket, scan.text_sha256, 'A');
    expect(cleanFindings?.model).toBe(AI_MODEL);
    expect(scanFindings?.model).toBe(ESCALATION_MODEL);
    expect(scanFindings?.findings).toEqual([
      { ref: 'o1', field: 'holder_name', value: 'Jane Sample', quote: ROSTER_QUOTE, scanned: true },
    ]);

    const objects = await readLedgerObjects(bucket, MONTH);
    const settles = objects.flatMap((o) => o.entries.filter((e) => e.kind === 'settle'));
    const expectedHaikuCost = costMicroUsd(AI_MODEL, 'batch', {
      inputTokens: 2000,
      outputTokens: 200,
      cacheWrite5mTokens: 0,
      cacheWrite1hTokens: 0,
      cacheReadTokens: 0,
    });
    const expectedOpusCost = costMicroUsd(ESCALATION_MODEL, 'batch', {
      inputTokens: 6000,
      outputTokens: 500,
      cacheWrite5mTokens: 0,
      cacheWrite1hTokens: 0,
      cacheReadTokens: 0,
    });
    expect(settles).toContainEqual(
      expect.objectContaining({
        line: 'pages',
        model: AI_MODEL,
        micro_usd: expectedHaikuCost,
      }),
    );
    expect(settles).toContainEqual(
      expect.objectContaining({
        line: 'escalation',
        model: ESCALATION_MODEL,
        micro_usd: expectedOpusCost,
      }),
    );
    expect(monthState(objects, 'escalation')).toEqual({
      settledMicroUsd: expectedOpusCost,
      reservedMicroUsd: 0,
    });
    expect(dayState(objects, '2026-11-20', 'escalation')).toEqual({
      settledMicroUsd: expectedOpusCost,
      reservedMicroUsd: 0,
    });
  });

  it('enforces the daily Opus ceiling without stopping Haiku pages and defers overflow to tomorrow', async () => {
    const bucket = createMemoryBucket();
    const haikuEntry = await storedEntry(bucket, 'Clean Haiku council salary page.', {
      urgency_days: 3,
    });
    const opus1 = await storedEntry(bucket, 'Hard roster page one.', {
      urgency_days: 1,
      escalate: 'empty_roster',
    });
    const opus2 = await storedEntry(bucket, 'Hard roster page two.', {
      urgency_days: 2,
      escalate: 'grounding_failed',
    });
    await writeQueue(bucket, [opus1, opus2, haikuEntry]);

    // Each Opus entry reserves ~42,000 micro-USD ($0.042). Set daily cap to $0.06 so opus1 fits
    // and opus2 defers cleanly to tomorrow while haikuEntry still submits.
    const ai = new FakeAi({ now: () => FIXTURE_NOW });
    ai.script(customIdFor(opus1), { kind: 'findings', findings: [] });
    ai.script(customIdFor(haikuEntry), { kind: 'findings', findings: [] });

    const report = await runSubmit(fixtureContext(bucket), {
      ai,
      budgetUsd: 500,
      purpose: 'extract',
      escalationDailyBudgetUsd: 0.06,
      escalationMonthlyBudgetUsd: 150,
    });
    expect(report.reserved).toBe(2);
    expect(report.stopped).toBeNull();
    expect(await readStopped(bucket, MONTH)).toBeNull();

    // opus2 stayed in the queue deferred to the next UTC day.
    const remaining = await readQueue(bucket);
    expect(remaining).toHaveLength(1);
    expect(remaining[0]).toMatchObject({
      text_sha256: opus2.text_sha256,
      escalate: 'grounding_failed',
      not_before: '2026-11-21',
    });

    // Ledger confirms zero daily overspend.
    const objects = await readLedgerObjects(bucket, MONTH);
    const dayEsc = dayState(objects, '2026-11-20', 'escalation');
    expect(dayEsc.reservedMicroUsd).toBeLessThanOrEqual(shareMicroUsd(0.06));
  });

  it('enforces the monthly $150 Opus ceiling and defers overflow to the next month without overspend', async () => {
    const bucket = createMemoryBucket();
    const opusEntry = await storedEntry(bucket, 'Hard page when monthly cap is exhausted.', {
      urgency_days: 1,
      escalate: 'truncated',
    });
    const haikuEntry = await storedEntry(bucket, 'Clean page still submits.', {
      urgency_days: 2,
    });
    await writeQueue(bucket, [opusEntry, haikuEntry]);

    const ai = new FakeAi({ now: () => FIXTURE_NOW });
    ai.script(customIdFor(haikuEntry), { kind: 'findings', findings: [] });

    const report = await runSubmit(fixtureContext(bucket), {
      ai,
      budgetUsd: 500,
      purpose: 'extract',
      escalationMonthlyBudgetUsd: 0.01,
      escalationDailyBudgetUsd: 5,
    });
    expect(report.reserved).toBe(1);
    expect(report.stopped).toBeNull();
    expect(ai.requests.map((r) => r.key)).toEqual([customIdFor(haikuEntry)]);

    const remaining = await readQueue(bucket);
    expect(remaining).toHaveLength(1);
    expect(remaining[0]).toMatchObject({
      text_sha256: opusEntry.text_sha256,
      escalate: 'truncated',
      not_before: '2026-12-01',
    });
  });

  it('defers an escalated page that exceeds the total budget cap without stopping Haiku pages', async () => {
    const bucket = createMemoryBucket();
    const opusEntry = await storedEntry(bucket, 'Costly escalated page that exceeds total cap.', {
      urgency_days: 1,
      escalate: 'empty_roster',
    });
    const haikuEntry = await storedEntry(bucket, 'Small Haiku page that fits.', {
      urgency_days: 2,
    });
    await writeQueue(bucket, [opusEntry, haikuEntry]);

    const ai = new FakeAi({ now: () => FIXTURE_NOW });
    ai.script(customIdFor(haikuEntry), { kind: 'findings', findings: [] });

    // Total budget $0.01 fits the Haiku page (~$0.001) but not the Opus page (~$0.042).
    const report = await runSubmit(fixtureContext(bucket), {
      ai,
      budgetUsd: 0.01,
      purpose: 'extract',
      escalationMonthlyBudgetUsd: 150,
      escalationDailyBudgetUsd: 5,
    });
    expect(report.reserved).toBe(1);
    expect(report.stopped).toBeNull();
    expect(await readStopped(bucket, MONTH)).toBeNull();
    expect(ai.requests.map((r) => r.key)).toEqual([customIdFor(haikuEntry)]);

    const remaining = await readQueue(bucket);
    expect(remaining).toHaveLength(1);
    expect(remaining[0]).toMatchObject({
      text_sha256: opusEntry.text_sha256,
      escalate: 'empty_roster',
      not_before: '2026-12-01',
    });
  });

  it('escalates Haiku empty roster and truncation failures to Opus on collect, then stores Opus findings', async () => {
    const bucket = createMemoryBucket();
    const emptyRoster = await storedEntry(bucket, ROSTER_TEXT, {
      page_kind: 'roster',
      fields: ['holder_name'],
      urgency_days: 1,
    });
    const truncated = await storedEntry(bucket, 'Long dense board page.\nSecond line.', {
      fields: ['holder_name'],
      urgency_days: 2,
    });
    await writeQueue(bucket, [emptyRoster, truncated]);

    const ai = new FakeAi({ now: () => FIXTURE_NOW });
    ai.script(customIdFor(emptyRoster), { kind: 'findings', findings: [] });
    ai.script(customIdFor(truncated), { kind: 'max_tokens' });

    await runSubmit(fixtureContext(bucket, { runId: 'sub-haiku' }), {
      ai,
      budgetUsd: 500,
      purpose: 'extract',
    });
    ai.endAllBatches();
    const firstCollect = await runCollect(
      fixtureContext(bucket, { now: COLLECT_NOW, runId: 'col-haiku' }),
      {
        ai,
        budgetUsd: 500,
        rebuildStates: () => Promise.resolve(),
      },
    );
    expect(firstCollect.requeued).toBe(2);
    const requeued = await readQueue(bucket);
    expect(requeued.map((e) => [e.text_sha256, e.escalate, e.resubmit])).toEqual([
      [emptyRoster.text_sha256, 'empty_roster', true],
      [truncated.text_sha256, 'truncated', true],
    ]);

    // Second pass runs both on Opus 5.6 at 4096 max_tokens.
    ai.script(customIdFor(emptyRoster), {
      kind: 'findings',
      findings: [{ field: 'o1.holder_name', value: 'Jane Sample', quote: ROSTER_QUOTE }],
    });
    ai.script(customIdFor(truncated), {
      kind: 'findings',
      findings: [],
    });
    const secondSubmit = await runSubmit(
      fixtureContext(bucket, { now: COLLECT_NOW, runId: 'sub-opus' }),
      {
        ai,
        budgetUsd: 500,
        purpose: 'extract',
      },
    );
    expect(secondSubmit.reserved).toBe(2);
    const opusManifest = await readPageManifest(
      bucket,
      bucketKeys.aiBatchManifest(secondSubmit.batches[0] ?? ''),
    );
    expect(opusManifest?.model).toBe(ESCALATION_MODEL);

    ai.endAllBatches();
    const secondCollect = await runCollect(
      fixtureContext(bucket, {
        now: new Date('2026-11-20T19:00:00.000Z'),
        runId: 'col-opus',
      }),
      {
        ai,
        budgetUsd: 500,
        rebuildStates: () => Promise.resolve(),
      },
    );
    // Opus does not re-escalate even when returning empty.
    expect(secondCollect.requeued).toBe(0);
    expect(await readQueue(bucket)).toEqual([]);
    const finalFindings = await readFindings(bucket, emptyRoster.text_sha256, 'A');
    expect(finalFindings?.model).toBe(ESCALATION_MODEL);
    expect(finalFindings?.findings).toHaveLength(1);
  });

  it('forecasts escalated entries on Opus batch pricing and reports daily/monthly caps', async () => {
    const bucket = createMemoryBucket();
    const clean = fixtureEntry({ est_input_tokens: 10_000 });
    const hard = fixtureEntry({
      text_sha256: await storeText(bucket, 'Hard PDF page'),
      content: 'pdf',
      est_input_tokens: 5_500,
    });
    const forecast = forecastQueue(
      [clean, hard],
      { settledMicroUsd: 0, reservedMicroUsd: 0 },
      shareMicroUsd(500),
      { inputTokensP95: null, outputTokensP95: null },
    );
    const expectedHard = reservationMicroUsd(
      ESCALATION_MODEL,
      'batch',
      5_500,
      ESCALATION_MAX_TOKENS,
    );
    expect(forecast.escalation).toEqual({
      entries: 1,
      worstCaseMicroUsd: expectedHard,
      monthSpentMicroUsd: 0,
      daySpentMicroUsd: 0,
      monthlyBudgetMicroUsd: shareMicroUsd(ESCALATION_MONTHLY_BUDGET_USD),
      dailyBudgetMicroUsd: shareMicroUsd(ESCALATION_DAILY_BUDGET_USD),
      cappedMonthly: false,
      cappedDaily: false,
    });
    const report = forecastReport(forecast);
    expect(report.escalation).toMatchObject({
      monthlyBudgetUsd: '150.00',
      dailyBudgetUsd: '5.00',
    });

    await writeQueue(bucket, [hard]);
    const live = await runForecast(fixtureContext(bucket, { now: FIXTURE_NOW }));
    expect(live.escalation.entries).toBe(1);
    expect(live.escalation.worstCaseMicroUsd).toBe(expectedHard);
    const status = escalationBudgetStatus([], FIXTURE_NOW);
    expect(status.monthlyRemainingMicroUsd).toBe(shareMicroUsd(150));
    expect(status.dailyRemainingMicroUsd).toBe(shareMicroUsd(5));
  });
});
