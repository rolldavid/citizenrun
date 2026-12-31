import { cpSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, onTestFinished } from 'vitest';
import { dataDir } from '../../lib/paths.ts';
import {
  ENGINE_SPINE_DATA_LANES,
  ENGINE_SPINE_TO_OFFICE_WATCH_FIELD,
  FAILOVER_FAILURE_THRESHOLD,
  OfficeFieldRouteSchema,
  OfficeSpineWatchSchema,
  TurnoverWindowsFileSchema,
  evaluateFieldChangeGuards,
  evaluateGapLatch,
  findActiveTurnoverWindows,
  loadRequiredTurnoverWindows,
  loadTurnoverWindowsSync,
  missingTurnoverJurisdictions,
  planDailyEngineDispatch,
  postTurnoverCheckDates,
  type OfficeFieldRoute,
  type OfficeSpineWatch,
  type TurnoverWindowsFile,
} from './engine-spine.ts';
import {
  buildGapLedger,
  evaluateFieldChangeGuards as gapLedgerEvaluateFieldChangeGuards,
  planDailyEngineDispatch as gapLedgerPlanDailyEngineDispatch,
} from './gap-ledger.ts';
import { planWeeklySweepEngineDispatch } from './weekly-sweep.ts';
import { buildDailyPlan } from '../daily-plan.ts';
import type { SiteHealthSnapshot } from './site-health.ts';

function makeRoute(
  field: OfficeFieldRoute['field'],
  overrides: Partial<OfficeFieldRoute> = {},
): OfficeFieldRoute {
  return OfficeFieldRouteSchema.parse({
    field,
    primary_route: {
      source_id: `primary-${field}`,
      publisher: 'Municipal Clerk Portal',
      url: 'https://sample-city.example.invalid/council',
      cadence_days: 7,
      health: 'healthy',
      consecutive_failures: 0,
      last_checked_at: '2026-12-25T00:00:00.000Z',
      last_succeeded_at: '2026-12-25T00:00:00.000Z',
    },
    fallback_route: {
      source_id: `fallback-${field}`,
      publisher: 'County Election Registry',
      url: 'https://sample-county.example.invalid/rosters',
      cadence_days: 7,
      health: 'healthy',
      consecutive_failures: 0,
      last_checked_at: '2026-12-25T00:00:00.000Z',
      last_succeeded_at: '2026-12-25T00:00:00.000Z',
    },
    active_route: 'primary',
    gap_latch: {
      latched: false,
      latched_at: null,
      latched_source: null,
      latched_value_digest: null,
      latched_summary: null,
      reopened_alarm_active: false,
      last_alarm_at: null,
    },
    ...overrides,
  });
}

function makeWatch(overrides: Partial<OfficeSpineWatch> = {}): OfficeSpineWatch {
  return OfficeSpineWatchSchema.parse({
    office_key: 'tx:census-480001:city-council',
    office_slug: 'tx-sample-city-council',
    state: 'TX',
    unit_key: 'census:480001',
    office_kind: 'municipal_board',
    term_start: null,
    field_routes: [makeRoute('holder_name'), makeRoute('body_page_contact')],
    ...overrides,
  });
}

describe('all-season statutory turnover calendar (data/turnover-windows.yaml)', () => {
  it('loads and validates all 51 jurisdictions (50 states + DC) across all four handover seasons', async () => {
    const file = await loadRequiredTurnoverWindows();
    expect(TurnoverWindowsFileSchema.safeParse(file).success).toBe(true);
    expect(missingTurnoverJurisdictions(file)).toEqual([]);
    expect(file.verification_offsets_days).toEqual([3, 10, 21]);

    // Sync loader agrees with async loader.
    const syncFile = loadTurnoverWindowsSync();
    expect(syncFile?.windows.length).toBe(file.windows.length);

    // Every season is represented.
    const seasons = new Set(file.windows.map((w) => w.season));
    expect([...seasons].sort()).toEqual(['january', 'mid_year', 'post_election', 'spring']);

    // Key seasonal windows across the calendar year resolve cleanly.
    expect(
      findActiveTurnoverWindows(file, 'NH', 'township_board', '2027-03-15').map((w) => w.id),
    ).toContain('nh-mar-town-meetings');
    expect(
      findActiveTurnoverWindows(file, 'VT', 'school_board', '2027-03-10').map((w) => w.id),
    ).toContain('vt-mar-town-meetings');
    expect(
      findActiveTurnoverWindows(file, 'WI', 'municipal_board', '2027-04-21').map((w) => w.id),
    ).toContain('wi-apr-municipal-school-judicial');
    expect(
      findActiveTurnoverWindows(file, 'IL', 'township_board', '2027-05-05').map((w) => w.id),
    ).toContain('il-apr-consolidated-local');
    expect(
      findActiveTurnoverWindows(file, 'MO', 'school_board', '2027-04-15').map((w) => w.id),
    ).toContain('mo-apr-municipal-school');
    expect(
      findActiveTurnoverWindows(file, 'TX', 'special_district_board', '2027-05-20').map(
        (w) => w.id,
      ),
    ).toContain('tx-may-local-boards');
    expect(
      findActiveTurnoverWindows(file, 'MT', 'school_board', '2027-05-20').map((w) => w.id),
    ).toContain('mt-may-school-special-precinct');
    expect(
      findActiveTurnoverWindows(file, 'ME', 'municipal_board', '2027-06-15').map((w) => w.id),
    ).toContain('me-jun-town-meetings');
    expect(
      findActiveTurnoverWindows(file, 'NY', 'school_board', '2027-07-01').map((w) => w.id),
    ).toContain('ny-jul-school-boards');
    expect(
      findActiveTurnoverWindows(file, 'VA', 'school_board', '2027-07-01').map((w) => w.id),
    ).toContain('va-jul-school-municipal');
    expect(
      findActiveTurnoverWindows(file, 'CA', 'school_board', '2026-12-04').map((w) => w.id),
    ).toContain('ca-dec-local-boards');
    expect(
      findActiveTurnoverWindows(file, 'FL', 'municipal_board', '2026-11-20').map((w) => w.id),
    ).toContain('fl-nov-county-school-municipal');
  });
});

describe('18-field OfficeFieldRouteSchema & monotonic gap_latch guard', () => {
  it('defines all 18 data lanes and maps every lane to office-watch', () => {
    expect(ENGINE_SPINE_DATA_LANES).toHaveLength(18);
    expect(new Set(ENGINE_SPINE_DATA_LANES).size).toBe(18);
    for (const lane of ENGINE_SPINE_DATA_LANES) {
      expect(ENGINE_SPINE_TO_OFFICE_WATCH_FIELD[lane]).toBeDefined();
      const route = makeRoute(lane);
      expect(route.field).toBe(lane);
    }
  });

  it('rejects a fallback_route sharing the same publisher as primary_route', () => {
    const parsed = OfficeFieldRouteSchema.safeParse({
      field: 'holder_name',
      primary_route: {
        source_id: 'city-roster-a',
        publisher: 'Sample City Clerk',
        url: 'https://sample-city.example.invalid/a',
        cadence_days: 7,
        health: 'healthy',
        consecutive_failures: 0,
        last_checked_at: null,
        last_succeeded_at: null,
      },
      fallback_route: {
        source_id: 'city-roster-b',
        publisher: 'sample city clerk',
        url: 'https://sample-city.example.invalid/b',
        cadence_days: 7,
        health: 'healthy',
        consecutive_failures: 0,
        last_checked_at: null,
        last_succeeded_at: null,
      },
      active_route: 'primary',
      gap_latch: {
        latched: false,
        latched_at: null,
        latched_source: null,
        latched_value_digest: null,
        latched_summary: null,
        reopened_alarm_active: false,
        last_alarm_at: null,
      },
    });
    expect(parsed.success).toBe(false);
  });

  it('latches verified values and emits gap_reopened_regression on unverified drops while retaining prior state', () => {
    const initial = makeRoute('holder_name');
    const latched = evaluateGapLatch({
      office_key: 'oh:census-390001:mayor',
      route: initial,
      observed_value: 'Alex Mercer',
      observed_at: '2026-12-10T12:00:00.000Z',
      observed_source: 'primary-holder_name',
      observed_summary: '1/1 filled',
    });
    expect(latched.status).toBe('latched');
    expect(latched.next_route.gap_latch.latched).toBe(true);
    expect(latched.next_route.gap_latch.latched_source).toBe('primary-holder_name');
    expect(latched.alarm).toBeNull();

    // Unverified null drop -> high-priority regression alarm + retain prior verified state + trigger fallback!
    const regression = evaluateGapLatch({
      office_key: 'oh:census-390001:mayor',
      route: latched.next_route,
      observed_value: null,
      observed_at: '2026-12-20T12:00:00.000Z',
      observed_source: 'primary-holder_name',
    });
    expect(regression.status).toBe('retained_on_regression');
    expect(regression.retained_prior_state).toBe(true);
    expect(regression.trigger_fallback).toBe(true);
    expect(regression.trigger_discovery_clock).toBe(false);
    expect(regression.alarm?.code).toBe('gap_reopened_regression');
    expect(regression.alarm?.severity).toBe('high');
    expect(regression.next_route.active_route).toBe('fallback');
    expect(regression.next_route.gap_latch.latched).toBe(true);
    expect(regression.next_route.gap_latch.reopened_alarm_active).toBe(true);
    expect(regression.next_route.gap_latch.latched_value_digest).toBe(
      latched.next_route.gap_latch.latched_value_digest,
    );

    // Without a fallback route, an unverified drop triggers the discovery clock instead.
    const noFallbackRoute: OfficeFieldRoute = { ...latched.next_route, fallback_route: null };
    const noFallbackReg = evaluateGapLatch({
      office_key: 'oh:census-390001:mayor',
      route: noFallbackRoute,
      observed_value: '',
      observed_at: '2026-12-21T12:00:00.000Z',
      observed_source: 'primary-holder_name',
    });
    expect(noFallbackReg.trigger_fallback).toBe(false);
    expect(noFallbackReg.trigger_discovery_clock).toBe(true);

    // A verified vacancy/term-end/redistricting event cleanly clears the latch without alarm.
    const cleared = evaluateGapLatch({
      office_key: 'oh:census-390001:mayor',
      route: latched.next_route,
      observed_value: null,
      observed_at: '2026-12-22T12:00:00.000Z',
      observed_source: 'clerk-resignation-notice',
      clearance_event: {
        kind: 'verified_vacancy',
        effective_on: '2026-12-21',
        citation_or_url: 'https://sample-city.example.invalid/resolutions/2026-99',
      },
    });
    expect(cleared.status).toBe('cleared_by_verified_event');
    expect(cleared.alarm).toBeNull();
    expect(cleared.next_route.gap_latch.latched).toBe(false);
  });

  it('combines domain guard violations with gap_latch regression alarms in evaluateFieldChangeGuards', () => {
    const latchedHolder = evaluateGapLatch({
      office_key: 'wi:census-550001:mayor',
      route: makeRoute('holder_name'),
      observed_value: 'Jordan Vance',
      observed_at: '2026-12-01T00:00:00.000Z',
      observed_source: 'wi-clerk',
    }).next_route;

    const evalResult = evaluateFieldChangeGuards({
      office_key: 'wi:census-550001:mayor',
      change_event: {
        event_kind: 'holder_start_or_leave',
        office_key: 'wi:census-550001:mayor',
        observed_at: '2026-12-29T10:00:00.000Z',
        source_url: 'https://sample-city.example.invalid/mayor',
        payload: {
          kind: 'holder_start_or_leave',
          data: { copies_predecessor_photo: true },
        },
      },
      field_observations: [
        {
          route: latchedHolder,
          observed_value: null,
          observed_at: '2026-12-29T10:00:00.000Z',
          observed_source: 'wi-clerk',
        },
      ],
    });

    expect(evalResult.accepted).toBe(false);
    expect(evalResult.domain_violations.map((v) => v.code)).toEqual(['copy_predecessor_photo']);
    expect(evalResult.gap_latch_alarms).toHaveLength(1);
    expect(evalResult.retained_fields).toEqual(['holder_name']);
    expect(evalResult.fallback_triggers).toEqual(['holder_name']);
    expect(gapLedgerEvaluateFieldChangeGuards).toBe(evaluateFieldChangeGuards);
  });
});

describe('planDailyEngineDispatch', () => {
  it('promotes independent fallback on >=3 failures or dead/sold site-health without dropping coverage', async () => {
    const turnoverWindows = await loadRequiredTurnoverWindows();

    const failingRoute = makeRoute('holder_name', {
      primary_route: {
        source_id: 'city-web-roster',
        publisher: 'Sample City',
        url: 'https://healthy-but-failing.example.invalid/roster',
        cadence_days: 7,
        health: 'degraded',
        consecutive_failures: FAILOVER_FAILURE_THRESHOLD,
        last_checked_at: '2026-12-29T00:00:00.000Z',
        last_succeeded_at: '2026-12-10T00:00:00.000Z',
      },
    });
    const deadHostRoute = makeRoute('pay', {
      primary_route: {
        source_id: 'city-pay-page',
        publisher: 'Sample City',
        url: 'https://dead-city.example.invalid/salaries',
        cadence_days: 30,
        health: 'healthy',
        consecutive_failures: 0,
        last_checked_at: '2026-12-29T00:00:00.000Z',
        last_succeeded_at: '2026-12-29T00:00:00.000Z',
      },
      fallback_route: {
        source_id: 'state-auditor-pay',
        publisher: 'State Auditor Open Data',
        url: 'https://auditor.example.invalid/pay',
        cadence_days: 30,
        health: 'healthy',
        consecutive_failures: 0,
        last_checked_at: '2026-12-20T00:00:00.000Z',
        last_succeeded_at: '2026-12-20T00:00:00.000Z',
      },
    });
    const soldNoFallbackRoute = makeRoute('body_page_contact', {
      primary_route: {
        source_id: 'sold-town-site',
        publisher: 'Sold Town',
        url: 'https://sold-town.example.invalid/contact',
        cadence_days: 30,
        health: 'healthy',
        consecutive_failures: 0,
        last_checked_at: '2026-12-29T00:00:00.000Z',
        last_succeeded_at: '2026-12-29T00:00:00.000Z',
      },
      fallback_route: null,
    });

    const siteHealth: SiteHealthSnapshot = {
      version: 1,
      runDate: '2026-12-30',
      generatedAt: '2026-12-30T03:00:00.000Z',
      entries: [
        {
          host: 'dead-city.example.invalid',
          unitKeys: ['census:390001'],
          status: 'dead',
          action: 'queue_address_search',
          suppressLink: true,
          stopReadingNames: true,
          dnsStatusPrimary: 'nxdomain',
          dnsStatusSecondary: 'nxdomain',
          checkedAlternate: true,
          alternateHost: 'www.dead-city.example.invalid',
          ips: [],
          cnames: [],
          nameservers: [],
          nsProvider: null,
          sellerReason: null,
          silentNights: 2,
          checkedAt: '2026-12-30T03:00:00.000Z',
          nsCheckedAt: null,
        },
        {
          host: 'sold-town.example.invalid',
          unitKeys: ['census:390001'],
          status: 'sold',
          action: 'drop_link_and_stop_reading',
          suppressLink: true,
          stopReadingNames: true,
          dnsStatusPrimary: 'ok',
          dnsStatusSecondary: 'ok',
          checkedAlternate: false,
          alternateHost: null,
          ips: ['192.0.2.99'],
          cnames: [],
          nameservers: [],
          nsProvider: null,
          sellerReason: 'parked_ip:example',
          silentNights: 0,
          checkedAt: '2026-12-30T03:00:00.000Z',
          nsCheckedAt: null,
        },
      ],
    };

    const watch = makeWatch({
      office_key: 'oh:census-390001:city-council',
      office_slug: 'oh-sample-city-council',
      state: 'OH',
      unit_key: 'census:390001',
      office_kind: 'municipal_board',
      field_routes: [failingRoute, deadHostRoute, soldNoFallbackRoute],
    });

    const plan = planDailyEngineDispatch([watch], siteHealth, turnoverWindows, '2026-08-15');
    expect(plan.promoted_fallbacks).toHaveLength(2);
    expect(plan.promoted_fallbacks.map((p) => p.field).sort()).toEqual(['holder_name', 'pay']);
    expect(plan.promoted_fallbacks.find((p) => p.field === 'holder_name')?.reason).toBe(
      'consecutive_failures',
    );
    expect(plan.promoted_fallbacks.find((p) => p.field === 'pay')?.reason).toBe(
      'site_health_dead_or_sold',
    );
    expect(plan.site_health_recovery_queue).toHaveLength(3);
    expect(plan.dispatches.find((d) => d.field === 'body_page_contact')?.action).toBe(
      'site_health_recovery',
    );
    expect(gapLedgerPlanDailyEngineDispatch).toBe(planDailyEngineDispatch);
  });

  it('schedules automatic post-turnover verification checks (+7d, +21d, +45d default) across all seasons', async () => {
    const turnoverWindows: TurnoverWindowsFile = await loadRequiredTurnoverWindows();

    // Verify exact default +7d, +21d, +45d offsets helper.
    expect(postTurnoverCheckDates('2027-07-01')).toEqual([
      { offset_days: 7, date: '2027-07-08' },
      { offset_days: 21, date: '2027-07-22' },
      { offset_days: 45, date: '2027-08-15' },
    ]);

    // NY school board hits term_start + 3d on 2027-07-04!
    const nySchool = makeWatch({
      office_key: 'ny:census-360001:school-board',
      office_slug: 'ny-sample-school-board',
      state: 'NY',
      unit_key: 'census:360001',
      office_kind: 'school_board',
      term_start: '2027-07-01',
    });

    const julyPlan = planDailyEngineDispatch([nySchool], null, turnoverWindows, '2027-07-04');
    expect(julyPlan.post_turnover_verifications).toHaveLength(3);
    expect(julyPlan.post_turnover_verifications.map((v) => v.scheduled_for)).toEqual([
      '2027-07-04',
      '2027-07-11',
      '2027-07-22',
    ]);
    expect(julyPlan.summary.post_turnover_checks_due_today).toBe(1);
    expect(
      julyPlan.dispatches.some(
        (d) => d.office_key === nySchool.office_key && d.action === 'post_turnover_verification',
      ),
    ).toBe(true);

    // CA school board entering December handover window (first Friday of Dec per Cal. Ed. Code § 5017)
    const caSchool = makeWatch({
      office_key: 'ca:census-060001:school-board',
      office_slug: 'ca-sample-school-board',
      state: 'CA',
      unit_key: 'census:060001',
      office_kind: 'school_board',
      term_start: '2026-12-04',
    });
    const decPlan = planDailyEngineDispatch([caSchool], null, turnoverWindows, '2026-12-14');
    expect(decPlan.post_turnover_verifications.map((v) => v.scheduled_for)).toEqual([
      '2026-12-07',
      '2026-12-14',
      '2026-12-25',
    ]);
    expect(decPlan.summary.post_turnover_checks_due_today).toBe(1);
  });

  it('integrates all-season turnover deferral cleanly into buildGapLedger without breaking defaults', async () => {
    const turnoverWindows = await loadRequiredTurnoverWindows();
    const ledger = buildGapLedger({
      day: '2027-05-18',
      turnoverWindows,
      offices: [
        {
          officeSlug: 'tx-sample-mud-board',
          unitKey: 'census:480099',
          unitName: 'Sample MUD',
          state: 'TX',
          unitKind: 'special_district',
          officeFamily: 'special_district_board',
          seats: 5,
          lastEditionHolders: 0,
          hasListedSite: false,
          firstAddress: null,
        },
      ],
      addresses: [
        {
          url: 'https://sample-mud.example.invalid/board',
          addressClass: 'own',
          unitKey: 'census:480099',
          state: 'TX',
        },
      ],
    });
    expect(ledger.deferredTurnoverOffices).toBe(1);
    expect(ledger.rows[0]?.nextAction).toBe('deferred_turnover');
    expect(ledger.rows[0]?.deferredUntil).toBe('2027-05-25');
  });

  it('wires planDailyEngineDispatch into weekly-sweep and daily-plan callers', async () => {
    const watch = makeWatch({
      office_key: 'oh:census-390001:city-council',
      office_slug: 'oh-sample-city-council',
      state: 'OH',
      unit_key: 'census:390001',
      office_kind: 'municipal_board',
      field_routes: [
        makeRoute('holder_name', {
          primary_route: {
            source_id: 'oh-city-site',
            publisher: 'Sample City',
            url: 'https://sample-city.example.gov/council',
            health: 'healthy',
            consecutive_failures: 3,
            last_checked_at: '2026-08-14T00:00:00.000Z',
            last_succeeded_at: '2026-08-10T00:00:00.000Z',
            cadence_days: 7,
          },
          fallback_route: {
            source_id: 'oh-auditor-hinkle',
            publisher: 'Ohio Auditor of State',
            url: 'https://ohioauditor.gov/financialreporting/hinkle.html',
            health: 'healthy',
            consecutive_failures: 0,
            last_checked_at: '2026-08-01T00:00:00.000Z',
            last_succeeded_at: '2026-08-01T00:00:00.000Z',
            cadence_days: 30,
          },
        }),
      ],
    });

    const sweepPlan = planWeeklySweepEngineDispatch({
      watches: [watch],
      today: '2026-08-15',
    });
    expect(sweepPlan.summary.promoted_fallbacks).toBe(1);
    expect(sweepPlan.promoted_fallbacks[0]?.fallback_source_id).toBe('oh-auditor-hinkle');

    // The dispatch reads the turnover windows alone; daily-plan.test.ts audits the whole folder.
    const root = mkdtempSync(join(tmpdir(), 'engine-spine-'));
    onTestFinished(() => {
      rmSync(root, { recursive: true, force: true });
    });
    cpSync(join(dataDir(), 'turnover-windows.yaml'), join(root, 'data', 'turnover-windows.yaml'));
    const dailyPlan = await buildDailyPlan({
      repoRoot: root,
      maxWorkItems: 5,
      engineWatches: [watch],
      today: '2026-08-15',
    });
    expect(dailyPlan.engineDispatch?.summary.promoted_fallbacks).toBe(1);
    expect(dailyPlan.engineDispatch?.dispatches[0]?.action).toBe('promote_fallback_and_refresh');
  }, 30_000);
});
