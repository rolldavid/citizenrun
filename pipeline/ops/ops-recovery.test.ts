import {
  BOfficeSchema,
  BUNDLE_LOAD_STATUS_KEY,
  BundleLoadStatusSchema,
  BundlePointerSchema,
  FilingMatchReceiptSchema,
  filingMatchReceiptKey,
} from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { BucketJsonError, BucketMissingError, bucketKeys } from '../lib/bucket.ts';
import { NO_FETCHER, createRunContext, runStage } from '../lib/runner.ts';
import type { StageModule } from '../lib/runner.ts';
import { fixtureContext } from '../owner-saves/__fixtures__/zz-fixtures.ts';
import { DERIVE_STAGE, S10_DERIVE_FILES, SeatStateRowSchema } from '../stages/derive/output.ts';
import { OFFICE_REFS_FILE, OfficeRefRowSchema } from '../stages/shared/office-ref.ts';
import { captureLogger } from '../testing/capture-log.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import { ORDER_KEY, OrderSchema } from './collection/work-order.ts';
import type { publishPriorities } from './office-scan.ts';
import {
  BEFORE_AS_OF,
  BEFORE_VERSION,
  AFTER_AS_OF,
  AFTER_VERSION,
  editionRows,
  writeBundle,
} from './office-coverage/report/__fixtures__/zz-editions.fixtures.ts';
import {
  OPS_ERROR_CODES,
  OpsRecoveryError,
  PRIORITY_MANIFEST_KEY,
  PriorityManifestSchema,
  classifyOpsError,
  evaluateZeroWorkAlarmClearance,
  loadPriorityScanInputs,
  resolveMonitoredEdition,
  runProtectedPriorityPlan,
} from './ops-recovery.ts';

describe('ops recovery bounded error codes and edition fallback', () => {
  it('classifies failures into the five bounded error codes without collapsing causes', () => {
    expect(OPS_ERROR_CODES).toEqual([
      'mismatched_pointer',
      'missing_receipt',
      'malformed_input',
      'timeout',
      'write_failure',
    ]);
    expect(classifyOpsError(new Error('Publication changed while scanning'))).toBe(
      'mismatched_pointer',
    );
    expect(classifyOpsError(new Error('Office scan edition changed'))).toBe('mismatched_pointer');
    expect(classifyOpsError(new BucketMissingError('missing key'))).toBe('missing_receipt');
    expect(classifyOpsError(new Error('Missing office scan input'))).toBe('missing_receipt');
    expect(classifyOpsError(new BucketJsonError('bad json'))).toBe('malformed_input');
    expect(classifyOpsError(new z.ZodError([]))).toBe('malformed_input');
    const timeoutErr = new Error('request timed out');
    timeoutErr.name = 'TimeoutError';
    expect(classifyOpsError(timeoutErr)).toBe('timeout');
    expect(classifyOpsError(new Error('EACCES disk full'))).toBe('write_failure');
    expect(classifyOpsError(new OpsRecoveryError('missing_receipt', 'custom'))).toBe(
      'missing_receipt',
    );
  });

  it('preserves monitoring of the last active edition while waiting on a loading edition', async () => {
    const bucket = createMemoryBucket();
    const activeVersion = BEFORE_VERSION;
    const loadingVersion = AFTER_VERSION;
    const rows = editionRows('before');
    await writeBundle(bucket, {
      version: activeVersion,
      createdAt: BEFORE_AS_OF,
      rows: { ...rows, office_powers: [], results: [] },
    });
    await bucket.putJson(
      bucketKeys.pointer('full'),
      {
        kind: 'full',
        version: loadingVersion,
        manifest: `bundles/${loadingVersion}/manifest.json`,
        published_at: AFTER_AS_OF,
      },
      BundlePointerSchema,
    );
    await bucket.putJson(
      BUNDLE_LOAD_STATUS_KEY,
      {
        checked_at: '2027-05-01T11:00:00.000Z',
        loads: [
          {
            kind: 'full',
            latest: loadingVersion,
            status: 'loading',
            failed_gate: null,
            active: {
              version: activeVersion,
              loaded_at: BEFORE_AS_OF,
              rows: {},
            },
          },
        ],
      },
      BundleLoadStatusSchema,
    );

    const resolved = await resolveMonitoredEdition(bucket, loadingVersion, {
      clock: () => new Date('2027-05-01T12:00:00.000Z'),
    });
    expect(resolved).toEqual({
      mode: 'fallback_active',
      monitoredVersion: activeVersion,
      waitingOnVersion: loadingVersion,
      pointerVersion: loadingVersion,
      activeVersion,
      requeueNeeded: true,
    });

    const ctx = fixtureContext(bucket, { now: new Date('2027-05-01T12:00:00.000Z') });
    const outcome = await runProtectedPriorityPlan(ctx, {
      snapshotCoverageVersion: loadingVersion,
      clock: () => new Date('2027-05-01T12:00:00.000Z'),
    });
    expect(outcome.ok).toBe(true);
    expect(outcome.monitoredMode).toBe('fallback_active');
    expect(outcome.monitoredVersion).toBe(activeVersion);
    expect(outcome.waitingOnVersion).toBe(loadingVersion);
    const committed = await bucket.getJson(PRIORITY_MANIFEST_KEY, PriorityManifestSchema);
    expect(committed?.version).toBe(activeVersion);
    expect(committed?.monitored_mode).toBe('fallback_active');
    expect(committed?.waiting_on_version).toBe(loadingVersion);
  });

  it('requires a fresh matching receipt to clear yesterday alarm on zero-work reports', () => {
    const yesterdayAlarm = {
      active: true,
      day: '2026-12-28',
      version: BEFORE_VERSION,
      reason: 'previous_ops_alarm',
    };

    // Missing receipt -> alarm MUST stay active with bounded missing_receipt code.
    expect(
      evaluateZeroWorkAlarmClearance({
        previousAlarm: yesterdayAlarm,
        currentDay: '2026-12-29',
        currentVersion: AFTER_VERSION,
        pendingCount: 0,
        receipt: null,
      }),
    ).toEqual({
      cleared: false,
      alarmActive: true,
      errorCode: 'missing_receipt',
      reason: 'missing_fresh_receipt',
    });

    // Stale receipt from yesterday -> alarm MUST stay active.
    expect(
      evaluateZeroWorkAlarmClearance({
        previousAlarm: yesterdayAlarm,
        currentDay: '2026-12-29',
        currentVersion: AFTER_VERSION,
        pendingCount: 0,
        receipt: {
          version: AFTER_VERSION,
          checkedAt: '2026-12-28T23:59:59.000Z',
          status: 'ok',
        },
      }),
    ).toMatchObject({
      cleared: false,
      alarmActive: true,
      errorCode: 'missing_receipt',
      reason: 'stale_receipt',
    });

    // Mismatched edition version -> alarm MUST stay active.
    expect(
      evaluateZeroWorkAlarmClearance({
        previousAlarm: yesterdayAlarm,
        currentDay: '2026-12-29',
        currentVersion: AFTER_VERSION,
        pendingCount: 0,
        receipt: {
          version: BEFORE_VERSION,
          checkedAt: '2026-12-29T10:00:00.000Z',
          status: 'ok',
        },
      }),
    ).toMatchObject({
      cleared: false,
      alarmActive: true,
      errorCode: 'missing_receipt',
      reason: 'receipt_version_mismatch',
    });

    // Fresh matching ok receipt on today's edition -> alarm clears cleanly.
    expect(
      evaluateZeroWorkAlarmClearance({
        previousAlarm: yesterdayAlarm,
        currentDay: '2026-12-29',
        currentVersion: AFTER_VERSION,
        pendingCount: 0,
        receipt: {
          version: AFTER_VERSION,
          checkedAt: '2026-12-29T10:00:00.000Z',
          status: 'ok',
        },
      }),
    ).toEqual({
      cleared: true,
      alarmActive: false,
      errorCode: null,
      reason: 'fresh_receipt_confirmed',
    });
  });

  it('never erases pending checks when the priority planner fails and emits bounded error codes', async () => {
    const bucket = createMemoryBucket();
    await bucket.putJson(
      bucketKeys.pointer('full'),
      {
        kind: 'full',
        version: BEFORE_VERSION,
        manifest: `bundles/${BEFORE_VERSION}/manifest.json`,
        published_at: BEFORE_AS_OF,
      },
      BundlePointerSchema,
    );
    const priorOrder = {
      version: BEFORE_VERSION,
      day: '2027-05-01',
      rows: [
        {
          state: 'VT',
          lane: 'local' as const,
          deadlines: ['2027-05-10'],
          loss: 2,
          gap: 12,
          scheduleRank: 0,
        },
      ],
    };
    await bucket.putJson<z.infer<typeof OrderSchema>>(ORDER_KEY, priorOrder, OrderSchema);

    const { log, lines } = captureLogger();
    const ctx = fixtureContext(bucket, { log, now: new Date('2027-05-01T12:00:00.000Z') });
    const failed = await runProtectedPriorityPlan(ctx, {
      snapshotCoverageVersion: BEFORE_VERSION,
      publish: () => Promise.reject(new Error('Publication changed while scanning')),
    });
    expect(failed.ok).toBe(false);
    expect(failed.errorCode).toBe('mismatched_pointer');
    expect(failed.preservedPendingChecks).toBe(true);
    expect(failed.requeueNeeded).toBe(true);

    // Existing pending checks in ORDER_KEY MUST remain completely intact.
    expect(await bucket.getJson(ORDER_KEY, OrderSchema)).toEqual(priorOrder);
    const logged = lines.find((line) => line.parsed.event === 'ops_snapshot.priorities_failed');
    expect(logged?.parsed).toMatchObject({
      errorCode: 'mismatched_pointer',
      preservedPendingChecks: true,
    });
  });

  it('loads applicable dated vacancies and term-start rules offline from local bucket stages and passes them to publishPriorities', async () => {
    const bucket = createMemoryBucket();
    const captured = captureLogger();
    const ctx = createRunContext({
      env: {
        DATA_BUCKET: 'fixture',
        DATA_ENDPOINT: 'http://localhost:8333',
        DATA_REGION: 'us-east-1',
        DATA_ACCESS_KEY_ID: 'fixture',
        DATA_SECRET_ACCESS_KEY: 'fixture',
        S3_FORCE_PATH_STYLE: true,
        LOG_LEVEL: 'error',
        PIPELINE_RUN_ID: 'ops-recovery-test',
        FEC_API_KEY: null,
        PIPELINE_SCRATCH_URL: null,
        ANTHROPIC_API_KEY: null,
        AI_BUDGET_USD: null,
        AI_LABELS_BUDGET_USD: null,
        isCi: false,
      },
      now: new Date('2026-12-29T12:00:00.000Z'),
      bucket,
      fetcher: NO_FETCHER,
      log: captured.log,
    });

    const office = BOfficeSchema.parse({
      source_key: 'vt-sample-mayor',
      slug: 'vt-sample-mayor',
      jurisdiction_key: 'census:500999',
      office_type_id: 'mayor',
      district_key: 'census:500999',
      title: 'Mayor',
      seats: 1,
      body_size: 1,
      seat_count_known: true,
      seats_known: true,
      seats_up_next: 1,
      vacant_seats_up_next: null,
      placeholder: false,
      term_years: 2,
      term_limit_terms: null,
      partisan: false,
      party_selection: null,
      electorate: null,
      pay_kind: 'none',
      pay_amount_cents: 0,
      pay_period: 'year',
      pay_annual_cents: 0,
      pay_change_note: null,
      pay_max_cents: null,
      pay_max_period: null,
      pay_max_annual_cents: null,
      benefits: null,
      hours_per_week: null,
      full_time: null,
      meeting_times: null,
      fits_day_job: null,
      filing_fee_cents: null,
      signatures_required: null,
      where_to_file: null,
      eligibility: null,
      body_page_url: null,
      contact_url: null,
      field_meta: {},
    });
    const ref = OfficeRefRowSchema.parse({
      slug: office.slug,
      identity: `${office.jurisdiction_key}|mayor|${office.district_key}`,
      origin: 's04-expand',
      jurisdiction_key: office.jurisdiction_key,
      jurisdiction_kind: 'city',
      county_geoid: null,
      template_key: 'mayor',
      office_type_id: 'mayor',
      district_key: office.district_key,
      party: null,
      party_selection: null,
      partisan: false,
      schedule: 'municipal_general',
      track_set: 'nonpartisan_filing',
      stagger: [],
      stagger_group: null,
      seats: 1,
      body_size: 1,
      term_years: 2,
      pay_annual_cents: null,
      pay_range: null,
      template_seats: null,
      population: null,
      seat_count_known: true,
      term_start: { month: 1, day: 1, nth_weekday: null, year_offset: 1 },
    });
    const seatState = SeatStateRowSchema.parse({
      office_key: office.slug,
      seat_label: null,
      state: 'empty_since',
      effective_on: '2026-12-10',
      vacant_as_of: '2026-12-10',
      vacant_until: null,
      vacant_seats_count: 1,
      person_key: null,
      person_name: null,
      source: 'minutes',
      basis: 'resignation',
      source_url: 'https://sample-vt.example.invalid/minutes',
      quote: 'Mayor seat declared vacant Dec 10',
      checked_at: '2026-12-20T12:00:00.000Z',
    });

    const s04: StageModule = {
      id: 's04-expand',
      milestone: 4,
      blockingChecks: [],
      states: () => Promise.resolve(['VT']),
      run: async (_c, _s, opts) => ({
        files: [
          await opts.out.writeRows('offices', [office]),
          await opts.out.writeRows(OFFICE_REFS_FILE, [ref]),
        ],
        checks: [],
        datasets: {},
      }),
    };
    const s10: StageModule = {
      id: DERIVE_STAGE,
      milestone: 10,
      blockingChecks: [],
      states: () => Promise.resolve(['VT']),
      run: async (_c, _s, opts) => ({
        files: [await opts.out.writeRows(S10_DERIVE_FILES.seatStates, [seatState])],
        checks: [],
        datasets: {},
      }),
    };
    expect((await runStage(s04, ctx, ['VT'], { dryRun: false })).exitCode).toBe(0);
    expect((await runStage(s10, ctx, ['VT'], { dryRun: false })).exitCode).toBe(0);

    const inputs = await loadPriorityScanInputs(ctx, '2026-12-29');
    expect(inputs.termStarts.get(office.slug)).toEqual({
      month: 1,
      day: 1,
      nth_weekday: null,
      year_offset: 1,
    });
    expect(inputs.vacantOffices.get(office.slug)).toBe('2026-12-10');

    // Also verify fresh receipt clears prior alarm end-to-end inside runProtectedPriorityPlan.
    await bucket.putJson(
      bucketKeys.pointer('full'),
      {
        kind: 'full',
        version: BEFORE_VERSION,
        manifest: `bundles/${BEFORE_VERSION}/manifest.json`,
        published_at: BEFORE_AS_OF,
      },
      BundlePointerSchema,
    );
    await bucket.putJson(
      PRIORITY_MANIFEST_KEY,
      {
        version: BEFORE_VERSION,
        day: '2026-12-28',
        monitored_mode: 'pinned',
        waiting_on_version: null,
        pending_count: 3,
        alarm_active: true,
        committed_at: '2026-12-28T12:00:00.000Z',
      },
      PriorityManifestSchema,
    );
    await bucket.putJson(
      filingMatchReceiptKey(BEFORE_VERSION),
      {
        version: BEFORE_VERSION,
        checked_at: '2026-12-29T10:00:00.000Z',
        status: 'matched',
        outcome: {
          known: 0,
          matched: 0,
          created: 0,
          queued: 0,
          gone: 0,
          results_closed: 0,
        },
        inventory: {
          active: 0,
          pending: 0,
          unresolved_results: 0,
          no_jurisdiction: 0,
          no_office: 0,
          no_election: 0,
          ambiguous_office: 0,
          review: 0,
        },
      },
      FilingMatchReceiptSchema,
    );

    let receivedOpts: Parameters<typeof publishPriorities>[3] | undefined;
    const outcome = await runProtectedPriorityPlan(ctx, {
      snapshotCoverageVersion: BEFORE_VERSION,
      publish: (_ctx, _version, _day, passOpts) => {
        receivedOpts = passOpts;
        return Promise.resolve({
          markdown: '### ok\n',
          missing: [],
          unavailable: [],
          engineHealth: {
            unprovedSeats: { totals: { unprovedSeats: 0 } },
            gapSummary: { totalOverdue: 0 },
          } as Awaited<ReturnType<typeof publishPriorities>>['engineHealth'],
        });
      },
    });
    expect(outcome.ok).toBe(true);
    expect(receivedOpts?.termStarts?.get(office.slug)).toBeDefined();
    expect(receivedOpts?.vacantOffices?.get(office.slug)).toBe('2026-12-10');
    if (outcome.ok) {
      expect(outcome.alarmClearance.cleared).toBe(true);
      expect(outcome.alarmClearance.alarmActive).toBe(false);
    }
  });
});
