import {
  AI_MODEL,
  ESCALATION_DAILY_BUDGET_USD,
  ESCALATION_MAX_TOKENS,
  ESCALATION_MODEL,
  ESCALATION_MONTHLY_BUDGET_USD,
  LedgerObjectSchema,
  ProviderError,
  costMicroUsd,
  createAiPool,
  dayState,
  monthState,
  reservationMicroUsd,
  shareMicroUsd,
} from '@citizenrun/ai';
import type { AiBatchItem, LedgerObject } from '@citizenrun/ai';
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
  hasOfficerNames,
  isDenseTableText,
  isLikelyRosterPage,
  nextUtcDay,
} from './escalation.ts';
import { readFindings } from './findings-file.ts';
import { forecastQueue, forecastReport, runForecast } from './forecast.ts';
import { readLedgerObjects, readStopped, writeLedgerObject, writeStopped } from './ledger.ts';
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

  it('enforces the daily Opus ceiling without stopping Haiku pages and keeps open-cap overflow ready for the next hourly run', async () => {
    const bucket = createMemoryBucket();
    const haikuEntry = await storedEntry(bucket, 'Clean Haiku council salary page.', {
      urgency_days: 3,
    });
    const opus1 = await storedEntry(bucket, 'Mayor: Jane Sample\nDistrict 1', {
      urgency_days: 1,
      escalate: 'empty_roster',
    });
    const opus2 = await storedEntry(bucket, 'Council Member: Robert Chen, District 2', {
      urgency_days: 2,
      escalate: 'grounding_failed',
    });
    await writeQueue(bucket, [opus1, opus2, haikuEntry]);

    // Each Opus entry reserves ~42,000 micro-USD ($0.042). Set daily cap to $0.06 so opus1 fits
    // and opus2 stays ready (no next-day deferral) for the next hourly run after opus1 settles.
    const ai = new FakeAi({ now: () => FIXTURE_NOW });
    ai.script(customIdFor(opus1), {
      kind: 'findings',
      findings: [],
      usage: { inputTokens: 1000, outputTokens: 100 },
    });
    ai.script(customIdFor(opus2), {
      kind: 'findings',
      findings: [],
      usage: { inputTokens: 1000, outputTokens: 100 },
    });
    ai.script(customIdFor(haikuEntry), { kind: 'findings', findings: [] });

    const report = await runSubmit(fixtureContext(bucket), {
      ai,
      budgetUsd: 500,
      purpose: 'extract',
      escalationDailyBudgetUsd: 0.06,
      escalationMonthlyBudgetUsd: 60,
    });
    expect(report.reserved).toBe(2);
    expect(report.stopped).toBeNull();
    expect(await readStopped(bucket, MONTH)).toBeNull();

    // opus2 stayed in the queue without a next-day not_before so hourly submit picks it up once
    // open reservations settle at real cost.
    const remaining = await readQueue(bucket);
    expect(remaining).toHaveLength(1);
    expect(remaining[0]).toMatchObject({
      text_sha256: opus2.text_sha256,
      escalate: 'grounding_failed',
      has_names: true,
    });
    expect(remaining[0]?.not_before).toBeUndefined();

    // Ledger confirms zero daily overspend.
    const objects = await readLedgerObjects(bucket, MONTH);
    const dayEsc = dayState(objects, '2026-11-20', 'escalation');
    expect(dayEsc.reservedMicroUsd).toBeLessThanOrEqual(shareMicroUsd(0.06));

    // Once collect settles opus1 at actual cost (~$0.003), the next hourly run on the SAME UTC
    // day submits opus2 without waiting until tomorrow.
    ai.endAllBatches();
    await runCollect(fixtureContext(bucket, { now: COLLECT_NOW, runId: 'col-day-1' }), {
      ai,
      budgetUsd: 500,
      rebuildStates: () => Promise.resolve(),
    });
    const hourlyReport = await runSubmit(
      fixtureContext(bucket, {
        now: new Date('2026-11-20T18:47:00.000Z'),
        runId: 'hourly-day-1',
      }),
      {
        ai,
        budgetUsd: 500,
        purpose: 'extract',
        hourly: true,
        escalationDailyBudgetUsd: 0.06,
        escalationMonthlyBudgetUsd: 60,
      },
    );
    expect(hourlyReport.reserved).toBe(1);
    expect(await readQueue(bucket)).toEqual([]);
  });

  it('enforces the monthly $60 Opus ceiling and defers overflow to the next month without overspend', async () => {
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
      escalationMonthlyBudgetUsd: 60,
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
      monthlyBudgetUsd: '60.00',
      dailyBudgetUsd: '5.00',
    });

    await writeQueue(bucket, [hard]);
    const live = await runForecast(fixtureContext(bucket, { now: FIXTURE_NOW }));
    expect(live.escalation.entries).toBe(1);
    expect(live.escalation.worstCaseMicroUsd).toBe(expectedHard);
    const status = escalationBudgetStatus([], FIXTURE_NOW);
    expect(status.monthlyRemainingMicroUsd).toBe(shareMicroUsd(60));
    expect(status.dailyRemainingMicroUsd).toBe(shareMicroUsd(5));
  });
});

describe('budget safety, crash recovery, and name-bearing prioritization', () => {
  it('detects pages containing officer or person names while rejecting empty navigation/boilerplate pages', () => {
    expect(hasOfficerNames('Council Member: Jane Sample, District 1\nTerm ends 2028-12-31.')).toBe(
      true,
    );
    expect(hasOfficerNames('Robert Chen, President\nMaria Garcia, Vice President')).toBe(true);
    expect(hasOfficerNames('District 1\tAlice Rivera\t2028-12-31')).toBe(true);
    expect(
      hasOfficerNames(
        'City Council\nMeetings are held on the first Monday at City Hall.\nContact Us | Agendas and Minutes | Public Notice',
      ),
    ).toBe(false);
    expect(hasOfficerNames('Board of Supervisors\nVacancy - District 1\nNo members listed.')).toBe(
      false,
    );
  });

  it('sorts pages with detected names strictly ahead of empty pages during submit before reserving budget', async () => {
    const bucket = createMemoryBucket();
    const emptyPage = await storedEntry(
      bucket,
      'City Council\nMeetings are held every first Monday at City Hall.\nContact Us | Public Notice',
      { urgency_days: 1, population: 500_000, escalate: 'empty_roster' },
    );
    const namedPage = await storedEntry(
      bucket,
      'City Council Roster\nMayor: Jane Sample\nCouncilmember: Robert Chen, District 2',
      { urgency_days: 10, population: 5_000, escalate: 'empty_roster' },
    );
    // Neither entry has precomputed has_names; submit detects names from page text and puts the
    // named page first under a cap that only fits one escalated page.
    await writeQueue(bucket, [emptyPage, namedPage]);
    const ai = new FakeAi({ now: () => FIXTURE_NOW });
    ai.script(customIdFor(namedPage), { kind: 'findings', findings: [] });
    ai.script(customIdFor(emptyPage), { kind: 'findings', findings: [] });

    const report = await runSubmit(fixtureContext(bucket), {
      ai,
      budgetUsd: 500,
      purpose: 'extract',
      escalationDailyBudgetUsd: 0.06,
      escalationMonthlyBudgetUsd: 60,
    });
    expect(report.reserved).toBe(1);
    expect(ai.requests.map((r) => r.key)).toEqual([customIdFor(namedPage)]);
    const remaining = await readQueue(bucket);
    expect(remaining).toHaveLength(1);
    expect(remaining[0]).toMatchObject({
      text_sha256: emptyPage.text_sha256,
      has_names: false,
    });
  });

  it('refuses the next page when settled + open batch cost reaches $5/day or $60/month', async () => {
    const bucket = createMemoryBucket();
    const nextOpus = await storedEntry(bucket, 'Mayor: Jane Sample, City of Fixture', {
      urgency_days: 1,
      escalate: 'empty_roster',
    });
    await writeQueue(bucket, [nextOpus]);

    // Seed $2.00 settled + $2.98 open = $4.98 on today's escalation line (settled alone is only $2).
    const dailySeed: LedgerObject = LedgerObjectSchema.parse({
      run_id: 'day-seed-1',
      workflow: 'ai-submit',
      created_at: '2026-11-20T08:00:00.000Z',
      entries: [
        {
          kind: 'reserve',
          reservation_id: '01900000-0000-7000-8000-000000000101',
          custom_id: '0000000000000000000000000000000000000101A',
          batch_id: 'msgbatch_settled_1',
          micro_usd: shareMicroUsd(2.0),
          line: 'escalation',
          model: ESCALATION_MODEL,
        },
        {
          kind: 'settle',
          reservation_id: '01900000-0000-7000-8000-000000000101',
          micro_usd: shareMicroUsd(2.0),
          input_tokens: 100,
          output_tokens: 10,
          cache_read_tokens: 0,
          cache_write_tokens: 0,
          line: 'escalation',
          model: ESCALATION_MODEL,
        },
        {
          kind: 'reserve',
          reservation_id: '01900000-0000-7000-8000-000000000102',
          custom_id: '0000000000000000000000000000000000000102A',
          batch_id: 'msgbatch_open_1',
          micro_usd: shareMicroUsd(2.98),
          line: 'escalation',
          model: ESCALATION_MODEL,
        },
      ],
    });
    await writeLedgerObject(bucket, MONTH, dailySeed);

    const ai = new FakeAi({ now: () => FIXTURE_NOW });
    ai.script(customIdFor(nextOpus), { kind: 'findings', findings: [] });
    const dayReport = await runSubmit(fixtureContext(bucket, { runId: 'day-cap-check' }), {
      ai,
      budgetUsd: 400,
      purpose: 'extract',
    });
    expect(dayReport.reserved).toBe(0);
    expect(ai.batches).toEqual([]);
    // Still ready for the next run of the same day because open reservations pushed it over $5.
    const afterDay = await readQueue(bucket);
    expect(afterDay[0]?.not_before).toBeUndefined();

    // Now test $60/mo limit with settled ($40) + open ($19.98) = $59.98 on an earlier UTC day
    // (so daily spend on 2026-11-20 is $0, isolating the monthly $60 settled + open check).
    const monthBucket = createMemoryBucket();
    const monthOpus = await storedEntry(monthBucket, 'Mayor: Jane Sample, City of Fixture', {
      urgency_days: 1,
      escalate: 'empty_roster',
    });
    await writeQueue(monthBucket, [monthOpus]);
    const monthSeed: LedgerObject = LedgerObjectSchema.parse({
      run_id: 'month-seed-1',
      workflow: 'ai-submit',
      created_at: '2026-11-10T08:00:00.000Z',
      entries: [
        {
          kind: 'reserve',
          reservation_id: '01900000-0000-7000-8000-000000000201',
          custom_id: '0000000000000000000000000000000000000201A',
          batch_id: 'msgbatch_month_settled',
          micro_usd: shareMicroUsd(40.0),
          line: 'escalation',
          model: ESCALATION_MODEL,
        },
        {
          kind: 'settle',
          reservation_id: '01900000-0000-7000-8000-000000000201',
          micro_usd: shareMicroUsd(40.0),
          input_tokens: 100,
          output_tokens: 10,
          cache_read_tokens: 0,
          cache_write_tokens: 0,
          line: 'escalation',
          model: ESCALATION_MODEL,
        },
        {
          kind: 'reserve',
          reservation_id: '01900000-0000-7000-8000-000000000202',
          custom_id: '0000000000000000000000000000000000000202A',
          batch_id: 'msgbatch_month_open',
          micro_usd: shareMicroUsd(19.98),
          line: 'escalation',
          model: ESCALATION_MODEL,
        },
      ],
    });
    await writeLedgerObject(monthBucket, MONTH, monthSeed);

    const monthAi = new FakeAi({ now: () => FIXTURE_NOW });
    monthAi.script(customIdFor(monthOpus), { kind: 'findings', findings: [] });
    const monthReport = await runSubmit(fixtureContext(monthBucket, { runId: 'month-cap-check' }), {
      ai: monthAi,
      budgetUsd: 400,
      purpose: 'extract',
    });
    expect(monthReport.reserved).toBe(0);
    expect(monthAi.batches).toEqual([]);
  });

  it('holds worst-case ledger reservation on crash right after createBatch and prevents double-paying on the next run', async () => {
    const bucket = createMemoryBucket();
    const entry = await storedEntry(bucket, 'Mayor: Jane Sample, City of Fixture', {
      urgency_days: 1,
      escalate: 'empty_roster',
    });
    await writeQueue(bucket, [entry]);

    let createCalls = 0;
    let listCalls = 0;
    let sawPreBookingBeforeSend = false;
    class CrashAfterCreateAi extends FakeAi {
      override async createBatch(items: readonly AiBatchItem[]) {
        createCalls += 1;
        const preObjects = await readLedgerObjects(bucket, MONTH);
        sawPreBookingBeforeSend = monthState(preObjects, 'escalation').reservedMicroUsd > 0;
        const created = await super.createBatch(items);
        if (createCalls === 1) {
          // Simulate a crash/timeout right after the provider created the batch.
          throw new ProviderError(null, true, null);
        }
        return created;
      }

      override listBatches(opts: { readonly limit: number }) {
        listCalls += 1;
        if (listCalls === 1) return Promise.resolve([]);
        return super.listBatches(opts);
      }
    }
    const innerAi = new CrashAfterCreateAi({ now: () => FIXTURE_NOW });
    innerAi.script(customIdFor(entry), {
      kind: 'findings',
      findings: [{ field: 'o1.holder_name', value: 'Jane Sample', quote: 'Mayor: Jane Sample' }],
      usage: { inputTokens: 1000, outputTokens: 100 },
    });
    const pool = createAiPool({
      slots: [{ slot: 1, client: innerAi }],
      now: () => FIXTURE_NOW,
    });

    const first = await runSubmit(fixtureContext(bucket, { runId: 'crash-1' }), {
      ai: pool,
      budgetUsd: 400,
      purpose: 'extract',
    });
    expect(sawPreBookingBeforeSend).toBe(true);
    expect(first.exitCode).toBe(1);
    expect(createCalls).toBe(1);

    // Ledger ALREADY holds the worst-case reservation on the escalation line after the crash.
    const afterCrash = await readLedgerObjects(bucket, MONTH);
    const reservedAfterCrash = monthState(afterCrash, 'escalation').reservedMicroUsd;
    expect(reservedAfterCrash).toBeGreaterThan(0);

    // Next submit run sees the pending manifest in flight and does NOT submit or pay twice.
    const second = await runSubmit(fixtureContext(bucket, { runId: 'resume-1' }), {
      ai: pool,
      budgetUsd: 400,
      purpose: 'extract',
    });
    expect(second).toMatchObject({ reserved: 0, batches: [], exitCode: 0 });
    expect(createCalls).toBe(1);

    // Collect adopts the orphan batch, settles the pre-booking at actual cost, and clears the queue.
    innerAi.endAllBatches();
    const collected = await runCollect(
      fixtureContext(bucket, { now: COLLECT_NOW, runId: 'collect-crash' }),
      {
        ai: pool,
        budgetUsd: 400,
        rebuildStates: () => Promise.resolve(),
      },
    );
    expect(collected).toMatchObject({ adopted: 1, ended: 1, exitCode: 0 });
    const afterCollect = await readLedgerObjects(bucket, MONTH);
    expect(monthState(afterCollect, 'escalation').reservedMicroUsd).toBe(0);
    expect(monthState(afterCollect, 'escalation').settledMicroUsd).toBeGreaterThan(0);
    expect(await readQueue(bucket)).toEqual([]);

    // A third submit sends nothing.
    const third = await runSubmit(fixtureContext(bucket, { runId: 'resume-2' }), {
      ai: pool,
      budgetUsd: 400,
      purpose: 'extract',
    });
    expect(third).toMatchObject({ reserved: 0, batches: [], exitCode: 0 });
    expect(createCalls).toBe(1);
  });

  it('clears a stale share_exhausted stop file when the monthly budget limit is raised', async () => {
    const bucket = createMemoryBucket();
    const entry = await storedEntry(bucket, 'Council members are paid $52,941 per year.', {
      urgency_days: 1,
    });
    await writeQueue(bucket, [entry]);
    await writeStopped(bucket, MONTH, 'share_exhausted', FIXTURE_NOW);

    const ai = new FakeAi({ now: () => FIXTURE_NOW });
    ai.script(customIdFor(entry), { kind: 'findings', findings: [] });

    const report = await runSubmit(fixtureContext(bucket, { runId: 'raised-limit' }), {
      ai,
      budgetUsd: 350,
      purpose: 'extract',
    });
    expect(report).toMatchObject({ reserved: 1, stopped: null, exitCode: 0 });
    expect(await readStopped(bucket, MONTH)).toBeNull();
  });
});
