import { createHash } from 'node:crypto';
import {
  BUNDLE_LOAD_STATUS_KEY,
  BundleLoadStatusSchema,
  BundleManifestSchema,
  BundlePointerSchema,
} from '@citizenrun/shared';
import type { BOffice, BOfficeholder, BundleLoadStatus, BundleManifest } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import type { PipelineEnv } from '../env.ts';
import { bucketKeys } from '../lib/bucket.ts';
import { encodeNdjsonGz } from '../lib/ndjson.ts';
import { NO_FETCHER, StageMetaSchema, createRunContext } from '../lib/runner.ts';
import { captureLogger } from '../testing/capture-log.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import type { MemoryBucket } from '../testing/memory-bucket.ts';
import { emptyRows } from './assemble.ts';
import type { Assembled } from './assemble.ts';
import {
  DIRECTORY_FUNNEL_FILE,
  DIRECTORY_OUT_OF_SCOPE_ALARM_COUNT,
  STATE_HOLDER_DROP_ALARM_PERCENT,
  STATE_HOLDER_DROP_MIN_PERCENT,
  buildNightlyDirectoryLines,
  buildSilentDirectoryHost,
  buildStateDirectoryFunnel,
  detectDirectoryReaderAlarms,
  detectStateHolderDropAlarms,
  detectStateHolderDrops,
  detectUnexplainedHolderDropFallbacks,
  directoryReaderAlarmChecks,
  emitBundleDirectoryFunnelLogs,
  formatDirectoryReaderAlarmLine,
  evaluateTwoNightDirectoryWorkOrders,
  formatNightlyDirectoryLine,
  holderDropFallbackActive,
  isExpectedDirectoryLoss,
  previousStateHolderCounts,
  qualifiesForDirectoryLossAlarm,
  reconcileBundleDirectoryFunnel,
  stateHolderDropAlarmChecks,
  summarizeBundleDirectoryFunnel,
} from './directory-funnel.ts';
import type { DirectoryMergeAttribution } from './directory-funnel.ts';
import { readInputs } from './inputs.ts';
import { applyPrecinctRamp } from './merge.ts';
import { district, holder, jurisdiction, office, officeRef } from './testing/rows.ts';

const ENV: PipelineEnv = Object.freeze({
  DATA_BUCKET: 'unused',
  DATA_ENDPOINT: 'http://localhost:8333',
  DATA_REGION: 'us-east-1',
  DATA_ACCESS_KEY_ID: 'unused',
  DATA_SECRET_ACCESS_KEY: 'unused',
  S3_FORCE_PATH_STYLE: true,
  LOG_LEVEL: 'debug',
  PIPELINE_RUN_ID: 'funnel-test',
  FEC_API_KEY: null,
  PIPELINE_SCRATCH_URL: null,
  ANTHROPIC_API_KEY: null,
  AI_BUDGET_USD: null,
  AI_LABELS_BUDGET_USD: null,
  isCi: false,
});

async function writeBundleEdition(
  bucket: MemoryBucket,
  version: string,
  holderRows: readonly BOfficeholder[],
  extraOffices: readonly ReturnType<typeof office>[] = [],
): Promise<void> {
  const jurRows = [
    jurisdiction('state:TX', { state: 'TX', kind: 'state' }),
    jurisdiction('state:NJ', { state: 'NJ', kind: 'state' }),
  ];
  const offRows = [
    office('tx-gov', { jurisdiction_key: 'state:TX' }),
    office('nj-gov', { jurisdiction_key: 'state:NJ' }),
    ...extraOffices,
  ];
  const filesSpec = [
    { name: 'jurisdictions', rows: jurRows },
    { name: 'offices', rows: offRows },
    { name: 'officeholders', rows: holderRows },
  ] as const;
  const files: BundleManifest['files'] = [];
  for (const spec of filesSpec) {
    const bytes = encodeNdjsonGz(spec.rows);
    const path = `${spec.name}.ndjson.gz`;
    await bucket.putBytes(`bundles/${version}/${path}`, bytes, 'application/gzip');
    files.push({
      name: spec.name,
      state: null,
      path,
      sha256: createHash('sha256').update(bytes).digest('hex'),
      bytes: bytes.byteLength,
      rows: spec.rows.length,
    });
  }
  const manifest: BundleManifest = {
    format: 'citizenrun-bundle',
    kind: 'full',
    version,
    schema_version: 1,
    schema_revision: 24,
    created_at: '2026-12-23T02:00:00.000Z',
    git_sha: 'a'.repeat(40),
    geometry_version: null,
    tiger_vintage: null,
    states: ['NJ', 'TX'],
    files,
    assets: [],
    datasets: {},
    checks: [],
    filing_sources: [],
    two_source_fields: 0,
    coverage_path: null,
    attribution_path: null,
  };
  await bucket.putJson(`bundles/${version}/manifest.json`, manifest, BundleManifestSchema);
}

describe('directory funnel accounting', () => {
  it('reports 4,687 matched NJ party rows and 0 seated/landed when rejected for over_seats', () => {
    const njDirs = [
      { key: 'nj-bergen-democratic-committee', count: 500 },
      { key: 'nj-bergen-republican-committee', count: 487 },
      { key: 'nj-essex-democratic-committee', count: 450 },
      { key: 'nj-essex-republican-committee', count: 420 },
      { key: 'nj-hudson-democratic-committee', count: 430 },
      { key: 'nj-middlesex-democratic-committee', count: 420 },
      { key: 'nj-middlesex-republican-committee', count: 410 },
      { key: 'nj-monmouth-democratic-committee', count: 400 },
      { key: 'nj-monmouth-republican-committee', count: 390 },
      { key: 'nj-morris-democratic-committee', count: 390 },
      { key: 'nj-morris-republican-committee', count: 390 },
    ] as const;

    const freshRawRows = new Map<string, number>();
    const freshOutcomes = new Map<string, string>();
    const outcomes: Record<string, string> = {};
    const matchedHoldingsByDirectory = new Map<string, number>();
    const storedRowsByDirectory = new Map<string, number>();
    const mergeAttribution: Record<string, DirectoryMergeAttribution> = {};
    const offices: BOffice[] = [];

    for (const [dirIdx, dir] of njDirs.entries()) {
      const standInSlug = `nj-county-${String(dirIdx)}-party-committee`;
      offices.push(office(standInSlug, { seats: 1, placeholder: true }));
      outcomes[dir.key] = 'ok';
      freshOutcomes.set(dir.key, 'ok');
      freshRawRows.set(dir.key, dir.count);
      storedRowsByDirectory.set(dir.key, dir.count);
      matchedHoldingsByDirectory.set(dir.key, dir.count);
      mergeAttribution[dir.key] = {
        peopleSeated: 0,
        soleSource: 0,
        confirmedSource: 0,
        lossReasons: { roster_over_seats: dir.count },
        seatedByOffice: {},
      };
    }

    const stageFunnel = buildStateDirectoryFunnel({
      state: 'NJ',
      registeredDirectories: njDirs.map((d) => d.key),
      outcomes,
      freshRawRows,
      freshOutcomes,
      storedRowsByDirectory,
      matchedHoldingsByDirectory,
      mergeAttribution,
    });

    expect(stageFunnel).toHaveLength(11);
    expect(stageFunnel.reduce((sum, r) => sum + r.rows_matched, 0)).toBe(4687);
    expect(stageFunnel.reduce((sum, r) => sum + r.people_seated, 0)).toBe(0);
    expect(stageFunnel.reduce((sum, r) => sum + (r.loss_reasons.roster_over_seats ?? 0), 0)).toBe(
      4687,
    );

    const postBundle = reconcileBundleDirectoryFunnel({
      rows: stageFunnel,
      finalOffices: offices,
      finalOfficeholders: [],
    });
    expect(postBundle.reduce((sum, r) => sum + r.rows_matched, 0)).toBe(4687);
    expect(postBundle.reduce((sum, r) => sum + r.people_seated, 0)).toBe(0);
    expect(postBundle.reduce((sum, r) => sum + r.people_landed, 0)).toBe(0);
    for (const row of postBundle) {
      expect(row.loss_reasons.roster_over_seats).toBe(row.rows_matched);
      expect(row.people_landed).toBe(0);
    }
  });

  it('tracks holders seated on county stand-in offices that are later dropped by applyPrecinctRamp', () => {
    const countyStandIn = office('nj-bergen-county-party-standin', {
      office_type_id: 'party-precinct-committee',
      jurisdiction_key: 'party:NJ:003:dem',
      district_key: 'county_approx:34003',
    });
    const precinctSeat = office('nj-bergen-precinct-01', {
      office_type_id: 'party-precinct-committee',
      jurisdiction_key: 'party:NJ:003:dem',
      district_key: 'tiger:vtd:340030001',
    });
    const seatedHolder = holder('nj-bergen-county-party-standin', 'roster:nj-standin:1');
    const assembled: Assembled = {
      states: [
        {
          state: 'NJ',
          rows: {
            ...emptyRows(),
            jurisdictions: [jurisdiction('party:NJ:003:dem', { state: 'NJ', kind: 'party' })],
            districts: [district('county_approx:34003'), district('tiger:vtd:340030001')],
            offices: [countyStandIn, precinctSeat],
            officeholders: [seatedHolder],
          },
          facts: [],
          origins: new Map(),
          counts: {},
        },
      ],
      geometry: new Map(),
      assets: [],
      officeRefs: new Map([
        [countyStandIn.slug, officeRef(countyStandIn.slug, { ramp: 'county' })],
        [precinctSeat.slug, officeRef(precinctSeat.slug, { ramp: 'precinct' })],
      ]),
      zipCentroids: [],
      givenNameAliases: [],
      electorContests: [],
      nationPeople: new Map(),
      powerPhrases: [],
      searchSynonyms: [],
    };

    const ramped = applyPrecinctRamp(assembled, ['NJ'], { offices: 0, states: new Set() });
    expect(ramped.ramp.admitted).toEqual(['NJ']);
    expect(ramped.droppedOffices.has(countyStandIn.source_key)).toBe(true);
    const njState = ramped.assembled.states[0];
    expect(njState?.rows.officeholders).toHaveLength(0);

    const stageFunnel = buildStateDirectoryFunnel({
      state: 'NJ',
      registeredDirectories: ['nj-bergen-party'],
      outcomes: { 'nj-bergen-party': 'ok' },
      freshRawRows: new Map([['nj-bergen-party', 12]]),
      freshOutcomes: new Map([['nj-bergen-party', 'ok']]),
      storedRowsByDirectory: new Map([['nj-bergen-party', 12]]),
      matchedHoldingsByDirectory: new Map([['nj-bergen-party', 12]]),
      mergeAttribution: {
        'nj-bergen-party': {
          peopleSeated: 12,
          soleSource: 12,
          confirmedSource: 0,
          lossReasons: {},
          seatedByOffice: { [countyStandIn.source_key]: 12 },
        },
      },
    });

    const summary = summarizeBundleDirectoryFunnel({
      states: [
        {
          state: 'NJ',
          offices: njState?.rows.offices ?? [],
          officeholders: njState?.rows.officeholders ?? [],
          directoryFunnel: stageFunnel,
        },
      ],
      rampDroppedOffices: ramped.droppedOffices,
    });

    expect(summary.directories).toHaveLength(1);
    expect(summary.directories[0]).toMatchObject({
      directory: 'nj-bergen-party',
      rows_read: 12,
      rows_matched: 12,
      people_seated: 12,
      people_landed: 0,
      dropped_in_bundle: { precinct_ramp_dropped: 12 },
    });
    expect(summary.totals.dropped_in_bundle).toBe(12);
  });

  it('includes silent zero-row, failed, skipped, cached, and not_due directories in funnel output', () => {
    const funnel = buildStateDirectoryFunnel({
      state: 'AR',
      registeredDirectories: [
        'ar-ok-zero-rows',
        'ar-failed-fetch',
        'ar-skipped-unrun',
        'ar-not-due-gated',
        'ar-cached-rows',
        'ar-schema-rejected',
      ],
      outcomes: {
        'ar-ok-zero-rows': 'ok',
        'ar-failed-fetch': 'refused',
        'ar-cached-rows': 'ok',
        'ar-schema-rejected': 'ok',
      },
      freshRawRows: new Map([
        ['ar-ok-zero-rows', 0],
        ['ar-failed-fetch', 0],
        ['ar-schema-rejected', 25],
      ]),
      freshOutcomes: new Map([
        ['ar-ok-zero-rows', 'ok'],
        ['ar-failed-fetch', 'refused'],
        ['ar-schema-rejected', 'ok'],
      ]),
      schemaUnkept: new Map([['ar-schema-rejected', 25]]),
      storedRowsByDirectory: new Map([['ar-cached-rows', 18]]),
      notDueDirectories: new Set(['ar-not-due-gated']),
      matchedHoldingsByDirectory: new Map([['ar-cached-rows', 18]]),
      mergeAttribution: {
        'ar-cached-rows': {
          peopleSeated: 18,
          soleSource: 15,
          confirmedSource: 3,
          lossReasons: {},
          seatedByOffice: { 'ar-pulaski-quorum-court': 18 },
        },
      },
    });

    const byKey = new Map(funnel.map((row) => [row.directory, row]));
    expect(byKey.size).toBe(6);
    expect(byKey.get('ar-ok-zero-rows')).toMatchObject({ status: 'empty', rows_read: 0 });
    expect(byKey.get('ar-failed-fetch')).toMatchObject({
      status: 'failed',
      raw_outcome: 'refused',
    });
    expect(byKey.get('ar-skipped-unrun')).toMatchObject({ status: 'skipped', rows_read: 0 });
    expect(byKey.get('ar-not-due-gated')).toMatchObject({ status: 'not_due', rows_read: 0 });
    expect(byKey.get('ar-cached-rows')).toMatchObject({
      status: 'cached',
      rows_read: 18,
      people_seated: 18,
      sole_source: 15,
      confirmed_source: 3,
    });
    expect(byKey.get('ar-schema-rejected')).toMatchObject({
      status: 'ok',
      rows_read: 25,
      people_seated: 0,
      loss_reasons: { schema_unkept: 25 },
    });
  });

  it('warns on a state losing >1% and >=10 holders even when national total grows', () => {
    expect(STATE_HOLDER_DROP_MIN_PERCENT).toBe(1);
    const drops = detectStateHolderDrops({
      previousByState: { TX: 7400, CA: 4000, WY: 200, OH: 1000 },
      // TX drops 133 (~1.8% -> warned at 1% threshold), CA grows +600 (national total rises +467),
      // WY drops 5 (2.5% but <10 people -> ignored), OH drops 10 (exact 1.0% -> ignored)
      currentByState: { TX: 7267, CA: 4600, WY: 195, OH: 990 },
    });

    expect(drops).toEqual([
      {
        state: 'TX',
        previous: 7400,
        current: 7267,
        dropped: 133,
        drop_percent: 1.8,
      },
    ]);

    expect(
      detectStateHolderDrops({
        previousByState: { TX: 7400 },
        currentByState: { TX: 7267 },
        expectedTurnoverStates: new Set(['TX']),
      }),
    ).toEqual([]);
  });

  it('raises a structured non-blocking alarm when any state drops more than 5% of seated holders', () => {
    expect(STATE_HOLDER_DROP_ALARM_PERCENT).toBe(5);
    const previousByState = {
      NC: 1095,
      AK: 243,
      TX: 7400,
      OH: 1000,
      WY: 100,
      CA: 4000,
    };
    const currentByState = {
      NC: 638, // -457 (41.74% > 5%, >= 10) -> ALARM
      AK: 155, // -88 (36.21% > 5%, >= 10) -> ALARM
      TX: 7200, // -200 (2.7% > 1% warning, <= 5% -> NOT alarm)
      OH: 950, // -50 (exact 5.0% -> NOT alarm, strictly > 5%)
      WY: 92, // -8 (8.0% but < 10 people -> ignored)
      CA: 5500, // +1500 national growth must not mask NC/AK alarms
    };

    const alarms = detectStateHolderDropAlarms({ previousByState, currentByState });
    expect(alarms).toEqual([
      {
        state: 'NC',
        previous: 1095,
        current: 638,
        dropped: 457,
        drop_percent: 41.74,
      },
      {
        state: 'AK',
        previous: 243,
        current: 155,
        dropped: 88,
        drop_percent: 36.21,
      },
    ]);

    expect(
      detectStateHolderDropAlarms({
        previousByState,
        currentByState,
        expectedTurnoverStates: new Set(['NC']),
      }).map((d) => d.state),
    ).toEqual(['AK']);

    const makeHolders = (state: string, count: number) =>
      Array.from({ length: count }, (_, i) =>
        holder(
          `${state.toLowerCase()}-seat-${String(i + 1)}`,
          `person:${state.toLowerCase()}:${String(i + 1)}`,
        ),
      );
    const summary = summarizeBundleDirectoryFunnel({
      states: [
        { state: 'NC', offices: [], officeholders: makeHolders('NC', 638) },
        { state: 'TX', offices: [], officeholders: makeHolders('TX', 7200) },
      ],
      previousHolders: {
        status: 'ok',
        version: '20261225T020000Z-full',
        counts: new Map([
          ['NC', 1095],
          ['TX', 7400],
        ]),
      },
    });
    expect(summary.stateDrops.map((d) => d.state)).toEqual(['NC', 'TX']);
    expect(summary.stateDropAlarms.map((d) => d.state)).toEqual(['NC']);

    expect(stateHolderDropAlarmChecks(summary)).toEqual([
      {
        name: 'state_holder_drop_alarm:NC',
        passed: true,
        detail:
          'warning previous=1095 current=638 dropped=457 drop_percent=41.74 baseline_version=20261225T020000Z-full',
      },
    ]);

    const logged: Array<{
      level: string;
      event: string;
      fields: Readonly<Record<string, unknown>> | undefined;
    }> = [];
    emitBundleDirectoryFunnelLogs(
      {
        info: (event, fields) => logged.push({ level: 'info', event, fields }),
        warn: (event, fields) => logged.push({ level: 'warn', event, fields }),
      },
      summary,
    );
    expect(logged).toContainEqual({
      level: 'warn',
      event: 'bundle.state_holder_drop_alarm',
      fields: {
        state: 'NC',
        previous: 1095,
        current: 638,
        dropped: 457,
        drop_percent: 41.74,
        threshold_percent: 5,
        baseline_version: '20261225T020000Z-full',
      },
    });
    expect(
      logged.some(
        (entry) =>
          entry.event === 'bundle.state_holder_drop_alarm' && entry.fields?.['state'] === 'TX',
      ),
    ).toBe(false);
  });

  it('compares against the accepted edition from currentLoads rather than an unaccepted latest pointer', async () => {
    const bucket = createMemoryBucket();
    const acceptedVersion = '20261223T020000Z-full';
    const unacceptedLatest = '20261224T020000Z-full';

    await writeBundleEdition(bucket, acceptedVersion, [
      holder('tx-gov', 'person:tx:1'),
      holder('tx-gov', 'person:tx:2'),
      holder('tx-gov', 'person:tx:former', { until: '2025-01-01' }),
      holder('nj-gov', 'person:nj:1'),
    ]);
    await writeBundleEdition(bucket, unacceptedLatest, [holder('tx-gov', 'person:tx:only-one')]);

    // Latest pointer points to the newer unaccepted edition, while load status reports acceptedVersion.
    await bucket.putJson(
      bucketKeys.pointer('full'),
      {
        kind: 'full',
        version: unacceptedLatest,
        manifest: `bundles/${unacceptedLatest}/manifest.json`,
        published_at: '2026-12-24T02:10:00.000Z',
      },
      BundlePointerSchema,
    );
    const loadStatus: BundleLoadStatus = {
      checked_at: '2026-12-24T02:30:00.000Z',
      loads: [
        {
          kind: 'full',
          latest: unacceptedLatest,
          status: 'rejected',
          failed_gate: 'shrink:officeholders',
          active: {
            version: acceptedVersion,
            loaded_at: '2026-12-23T02:20:00.000Z',
            rows: { officeholders: 3 },
          },
        },
      ],
    };
    await bucket.putJson(BUNDLE_LOAD_STATUS_KEY, loadStatus, BundleLoadStatusSchema);

    const result = await previousStateHolderCounts(
      { bucket },
      { clock: () => new Date('2026-12-24T02:45:00.000Z') },
    );
    expect(result).toEqual({
      status: 'ok',
      version: acceptedVersion,
      counts: new Map([
        ['TX', 2],
        ['NJ', 1],
      ]),
    });

    const logged: Array<{
      level: string;
      event: string;
      fields: Readonly<Record<string, unknown>> | undefined;
    }> = [];
    const summary = summarizeBundleDirectoryFunnel({
      states: [
        {
          state: 'TX',
          offices: [office('tx-gov')],
          officeholders: [holder('tx-gov', 'person:tx:1'), holder('tx-gov', 'person:tx:2')],
        },
      ],
      previousHolders: result,
    });
    emitBundleDirectoryFunnelLogs(
      {
        info: (event, fields) => logged.push({ level: 'info', event, fields }),
        warn: (event, fields) => logged.push({ level: 'warn', event, fields }),
      },
      summary,
    );
    expect(logged).toContainEqual({
      level: 'info',
      event: 'bundle.state_holder_comparison',
      fields: {
        baseline_version: acceptedVersion,
        states_compared: 1,
        drops: 0,
      },
    });
  });

  it('logs a clear warning whenever no accepted baseline comparison is possible', async () => {
    const bucket = createMemoryBucket();
    const missing = await previousStateHolderCounts({ bucket });
    expect(missing).toEqual({ status: 'unavailable', reason: 'missing' });

    const logged: Array<{
      level: string;
      event: string;
      fields: Readonly<Record<string, unknown>> | undefined;
    }> = [];
    const summary = summarizeBundleDirectoryFunnel({
      states: [{ state: 'TX', offices: [office('tx-gov')], officeholders: [] }],
      previousHolders: missing,
    });
    emitBundleDirectoryFunnelLogs(
      {
        info: (event, fields) => logged.push({ level: 'info', event, fields }),
        warn: (event, fields) => logged.push({ level: 'warn', event, fields }),
      },
      summary,
    );
    expect(logged).toContainEqual({
      level: 'warn',
      event: 'bundle.state_holder_comparison_unavailable',
      fields: { reason: 'missing' },
    });

    // Stale load status also reports and logs clearly instead of failing silently.
    const staleStatus: BundleLoadStatus = {
      checked_at: '2026-12-23T00:00:00.000Z',
      loads: [
        {
          kind: 'full',
          latest: '20261223T020000Z-full',
          status: 'loaded',
          failed_gate: null,
          active: {
            version: '20261223T020000Z-full',
            loaded_at: '2026-12-22T23:50:00.000Z',
            rows: {},
          },
        },
      ],
    };
    await bucket.putJson(BUNDLE_LOAD_STATUS_KEY, staleStatus, BundleLoadStatusSchema);
    const stale = await previousStateHolderCounts(
      { bucket },
      { clock: () => new Date('2026-12-24T12:00:00.000Z') },
    );
    expect(stale).toEqual({ status: 'unavailable', reason: 'stale' });
  });

  it('guards readInputs against an unreadable directory_funnel file without stopping the bundle', async () => {
    const bucket = createMemoryBucket();
    const putStageFile = async (
      stage: 's01-base' | 's09-local',
      state: string,
      files: readonly { name: string; rows: readonly Record<string, unknown>[] }[],
    ) => {
      const metaFiles = [];
      for (const file of files) {
        const bytes = encodeNdjsonGz(file.rows);
        await bucket.putBytes(
          bucketKeys.stageOut(stage, state, `${file.name}.ndjson.gz`),
          bytes,
          'application/gzip',
        );
        metaFiles.push({
          name: file.name,
          rows: file.rows.length,
          sha256: createHash('sha256').update(bytes).digest('hex'),
        });
      }
      await bucket.putJson(
        bucketKeys.stageMeta(stage, state),
        {
          stage,
          state,
          run_id: 'test-run',
          started_at: '2026-12-24T00:00:00.000Z',
          finished_at: '2026-12-24T00:01:00.000Z',
          git_sha: '0'.repeat(40),
          datasets: {},
          files: metaFiles,
          checks: [],
        },
        StageMetaSchema,
      );
    };

    await putStageFile('s01-base', 'ZZ', [
      { name: 'jurisdictions', rows: [jurisdiction('state:ZZ', { state: 'ZZ', kind: 'state' })] },
      { name: 'districts', rows: [district('tiger:state:99', { jurisdiction_key: 'state:ZZ' })] },
      { name: 'district_fallbacks', rows: [] },
      { name: 'geometry', rows: [] },
      { name: 'coverage', rows: [] },
    ]);
    await putStageFile('s09-local', 'ZZ', [
      { name: 'people', rows: [] },
      { name: 'person_aliases', rows: [] },
      { name: 'officeholders', rows: [] },
      { name: 'facts', rows: [] },
      { name: 'assets', rows: [] },
      {
        name: DIRECTORY_FUNNEL_FILE,
        rows: [
          {
            directory: 'zz-broken-dir',
            state: 'ZZ',
            status: 'ok',
            rows_read: 1,
            rows_matched: 0,
            people_seated: 0,
            sole_source: 0,
            confirmed_source: 0,
            // Unknown future loss reason must never crash the whole national bundle.
            loss_reasons: { future_unrecognized_reason: 1 },
          },
        ],
      },
    ]);

    const { log, lines } = captureLogger();
    const ctx = createRunContext({
      env: ENV,
      now: new Date('2026-12-24T02:00:00.000Z'),
      bucket,
      fetcher: NO_FETCHER,
      log,
    });
    const inputs = await readInputs(ctx, ['ZZ']);
    expect(inputs.states).toHaveLength(1);
    expect(inputs.states[0]?.local?.directory_funnel).toEqual([]);
    expect(
      lines.some(
        (line) =>
          line.parsed.event === 'bundle.directory_funnel_unreadable' && line.parsed.state === 'ZZ',
      ),
    ).toBe(true);
  });

  it('emits one structured alarm line per zero-row or zero-placement reader while sparing gated and dormant readers', () => {
    expect(DIRECTORY_OUT_OF_SCOPE_ALARM_COUNT).toBe(100);

    const stageFunnel = buildStateDirectoryFunnel({
      state: 'SC',
      registeredDirectories: [
        'sc-empty-ok',
        'sc-refused-zero',
        'sc-named-unplaced',
        'sc-masc-partial-oos',
        'sc-masc-boundary-oos',
        'sc-healthy',
        'sc-evidence-only',
        'sc-not-due-gated',
        'sc-skipped-unrun',
        'sc-dormant-listed',
      ],
      outcomes: {
        'sc-empty-ok': 'ok',
        'sc-refused-zero': 'refused',
        'sc-named-unplaced': 'ok',
        'sc-masc-partial-oos': 'ok',
        'sc-masc-boundary-oos': 'ok',
        'sc-healthy': 'ok',
        'sc-evidence-only': 'ok',
        'sc-dormant-listed': 'ok',
      },
      freshRawRows: new Map([
        ['sc-empty-ok', 0],
        ['sc-refused-zero', 0],
        ['sc-named-unplaced', 667],
        ['sc-masc-partial-oos', 180],
        ['sc-masc-boundary-oos', 120],
        ['sc-healthy', 25],
        ['sc-evidence-only', 8],
        ['sc-dormant-listed', 0],
      ]),
      freshOutcomes: new Map([
        ['sc-empty-ok', 'ok'],
        ['sc-refused-zero', 'refused'],
        ['sc-named-unplaced', 'ok'],
        ['sc-masc-partial-oos', 'ok'],
        ['sc-masc-boundary-oos', 'ok'],
        ['sc-healthy', 'ok'],
        ['sc-evidence-only', 'ok'],
        ['sc-dormant-listed', 'ok'],
      ]),
      storedRowsByDirectory: new Map(),
      holdersReadByDirectory: new Map([
        ['sc-evidence-only', 0],
        ['sc-named-unplaced', 667],
      ]),
      lastGoodReadOnByDirectory: new Map([
        ['sc-refused-zero', '2026-12-20'],
        ['sc-named-unplaced', '2026-12-26'],
      ]),
      notDueDirectories: new Set(['sc-not-due-gated']),
      placementTelemetry: [
        {
          directory: 'sc-named-unplaced',
          rows: 667,
          holders: 667,
          placed: 0,
          dropReasons: { no_office: 667 },
        },
        {
          directory: 'sc-masc-partial-oos',
          rows: 180,
          holders: 180,
          placed: 20,
          dropReasons: { directory_out_of_scope: 160 },
        },
        {
          directory: 'sc-masc-boundary-oos',
          rows: 120,
          holders: 120,
          placed: 20,
          dropReasons: { directory_out_of_scope: 100 },
        },
      ],
      matchedHoldingsByDirectory: new Map([
        ['sc-masc-partial-oos', 20],
        ['sc-masc-boundary-oos', 20],
        ['sc-healthy', 25],
      ]),
      mergeAttribution: {
        'sc-masc-partial-oos': {
          peopleSeated: 20,
          soleSource: 20,
          confirmedSource: 0,
          lossReasons: {},
          seatedByOffice: { 'sc-mayor-a': 20 },
        },
        'sc-masc-boundary-oos': {
          peopleSeated: 20,
          soleSource: 20,
          confirmedSource: 0,
          lossReasons: {},
          seatedByOffice: { 'sc-mayor-b': 20 },
        },
        'sc-healthy': {
          peopleSeated: 25,
          soleSource: 25,
          confirmedSource: 0,
          lossReasons: {},
          seatedByOffice: { 'sc-mayor-c': 25 },
        },
      },
    });

    const makeHolders = (slug: string, count: number) =>
      Array.from({ length: count }, (_, i) => holder(slug, `person:${slug}:${String(i + 1)}`));

    const summary = summarizeBundleDirectoryFunnel({
      states: [
        {
          state: 'SC',
          offices: [office('sc-mayor-a'), office('sc-mayor-b'), office('sc-mayor-c')],
          officeholders: [
            ...makeHolders('sc-mayor-a', 20),
            ...makeHolders('sc-mayor-b', 20),
            ...makeHolders('sc-mayor-c', 25),
          ],
          directoryFunnel: stageFunnel,
        },
      ],
      dormantDirectories: new Set(['sc-dormant-listed']),
      previousHolders: {
        status: 'ok',
        version: '20261226T020000Z-full',
        counts: new Map([['SC', 65]]),
      },
    });

    expect(summary.totals.zero_placement_directories).toBe(1);
    expect(summary.totals.alarmed_directories).toBe(4);
    expect(summary.readerAlarms).toEqual([
      {
        directory: 'sc-empty-ok',
        state: 'SC',
        kind: 'zero_rows',
        status: 'empty',
        outcome: 'ok',
        rows_read: 0,
        names_read: 0,
        rows_matched: 0,
        people_seated: 0,
        people_landed: 0,
        main_reason: 'zero_rows',
        last_good_read_on: null,
      },
      {
        directory: 'sc-masc-partial-oos',
        state: 'SC',
        kind: 'high_out_of_scope',
        status: 'ok',
        outcome: 'ok',
        rows_read: 180,
        names_read: 180,
        rows_matched: 20,
        people_seated: 20,
        people_landed: 20,
        main_reason: 'directory_out_of_scope',
        last_good_read_on: null,
      },
      {
        directory: 'sc-named-unplaced',
        state: 'SC',
        kind: 'zero_placement',
        status: 'ok',
        outcome: 'ok',
        rows_read: 667,
        names_read: 667,
        rows_matched: 0,
        people_seated: 0,
        people_landed: 0,
        main_reason: 'office_unmatched',
        last_good_read_on: '2026-12-26',
      },
      {
        directory: 'sc-refused-zero',
        state: 'SC',
        kind: 'zero_rows',
        status: 'failed',
        outcome: 'refused',
        rows_read: 0,
        names_read: 0,
        rows_matched: 0,
        people_seated: 0,
        people_landed: 0,
        main_reason: 'refused',
        last_good_read_on: '2026-12-20',
      },
    ]);

    const logged: Array<{
      level: string;
      event: string;
      fields: Readonly<Record<string, unknown>> | undefined;
    }> = [];
    emitBundleDirectoryFunnelLogs(
      {
        info: (event, fields) => logged.push({ level: 'info', event, fields }),
        warn: (event, fields) => logged.push({ level: 'warn', event, fields }),
      },
      summary,
    );

    const readerAlarmLogs = logged.filter(
      (entry) => entry.event === 'bundle.directory_reader_alarm',
    );
    expect(readerAlarmLogs).toHaveLength(4);
    expect(readerAlarmLogs.map((entry) => entry.fields?.['reader'])).toEqual([
      'sc-empty-ok',
      'sc-masc-partial-oos',
      'sc-named-unplaced',
      'sc-refused-zero',
    ]);
    expect(readerAlarmLogs[2]).toEqual({
      level: 'warn',
      event: 'bundle.directory_reader_alarm',
      fields: {
        reader: 'sc-named-unplaced',
        state: 'SC',
        kind: 'zero_placement',
        status: 'ok',
        outcome: 'ok',
        rows_read: 667,
        names_read: 667,
        rows_matched: 0,
        people_seated: 0,
        people_landed: 0,
        main_reason: 'office_unmatched',
        last_good_read_on: '2026-12-26',
        summary:
          'SC sc-named-unplaced zero_placement outcome=ok rows=667 names=667 placed=0 reason=office_unmatched last_good=2026-12-26',
        baseline_version: '20261226T020000Z-full',
      },
    });
    const refusedAlarm = summary.readerAlarms[3];
    expect(refusedAlarm).toBeDefined();
    expect(refusedAlarm ? formatDirectoryReaderAlarmLine(refusedAlarm) : '').toBe(
      'SC sc-refused-zero zero_rows outcome=refused rows=0 names=0 placed=0 reason=refused last_good=2026-12-20',
    );

    const checks = directoryReaderAlarmChecks(summary);
    expect(checks).toHaveLength(1);
    expect(checks[0]).toMatchObject({
      name: 'directory_reader_alarms',
      passed: true,
    });
    expect(checks[0]?.detail).toContain('total=4 zero_rows=2 zero_placement=1 high_out_of_scope=1');
    expect(checks[0]?.detail).toContain('SC:sc-named-unplaced(zero_placement)');
    expect(checks[0]?.detail).not.toContain('sc-not-due-gated');
    expect(checks[0]?.detail).not.toContain('sc-skipped-unrun');
    expect(checks[0]?.detail).not.toContain('sc-dormant-listed');
    expect(checks[0]?.detail).not.toContain('sc-evidence-only');
    expect(checks[0]?.detail).not.toContain('sc-healthy');
    expect(checks[0]?.detail).not.toContain('sc-masc-boundary-oos');
  });

  it('alarms on readers whose seated holders are all dropped during bundle reconciliation and stays silent when healthy', () => {
    const stageFunnel = buildStateDirectoryFunnel({
      state: 'NJ',
      registeredDirectories: ['nj-ramped-to-zero'],
      outcomes: { 'nj-ramped-to-zero': 'ok' },
      freshRawRows: new Map([['nj-ramped-to-zero', 12]]),
      freshOutcomes: new Map([['nj-ramped-to-zero', 'ok']]),
      storedRowsByDirectory: new Map([['nj-ramped-to-zero', 12]]),
      matchedHoldingsByDirectory: new Map([['nj-ramped-to-zero', 12]]),
      mergeAttribution: {
        'nj-ramped-to-zero': {
          peopleSeated: 12,
          soleSource: 12,
          confirmedSource: 0,
          lossReasons: {},
          seatedByOffice: { 'nj-standin-office': 12 },
        },
      },
    });

    const reconciled = reconcileBundleDirectoryFunnel({
      rows: stageFunnel,
      finalOffices: [],
      finalOfficeholders: [],
      rampDroppedOffices: new Set(['nj-standin-office']),
    });
    const alarms = detectDirectoryReaderAlarms(reconciled);
    expect(alarms).toEqual([
      {
        directory: 'nj-ramped-to-zero',
        state: 'NJ',
        kind: 'zero_placement',
        status: 'ok',
        outcome: 'ok',
        rows_read: 12,
        names_read: 12,
        rows_matched: 12,
        people_seated: 12,
        people_landed: 0,
        main_reason: 'precinct_ramp_dropped',
        last_good_read_on: null,
      },
    ]);

    const healthySummary = summarizeBundleDirectoryFunnel({
      states: [
        {
          state: 'NJ',
          offices: [office('nj-live-office')],
          officeholders: [holder('nj-live-office', 'person:nj:1')],
          directoryFunnel: buildStateDirectoryFunnel({
            state: 'NJ',
            registeredDirectories: ['nj-live-reader', 'nj-gated-reader'],
            outcomes: { 'nj-live-reader': 'ok' },
            freshRawRows: new Map([['nj-live-reader', 1]]),
            freshOutcomes: new Map([['nj-live-reader', 'ok']]),
            storedRowsByDirectory: new Map([['nj-live-reader', 1]]),
            notDueDirectories: new Set(['nj-gated-reader']),
            matchedHoldingsByDirectory: new Map([['nj-live-reader', 1]]),
            mergeAttribution: {
              'nj-live-reader': {
                peopleSeated: 1,
                soleSource: 1,
                confirmedSource: 0,
                lossReasons: {},
                seatedByOffice: { 'nj-live-office': 1 },
              },
            },
          }),
        },
      ],
    });
    expect(healthySummary.readerAlarms).toEqual([]);
    expect(directoryReaderAlarmChecks(healthySummary)).toEqual([]);
  });

  it('filters expected directory losses, triggers work orders only after 2 consecutive qualifying nights, and flags silent hosts approaching 21-day expiry', () => {
    const expected = [
      {
        list: 'ca-roster',
        title: 'City Manager',
        reason: 'office_not_body',
        reviewed_on: '2026-12-29',
        notes: 'Appointed executive staff.',
      },
      {
        list: 'sc-sic-school-councils',
        title: '*',
        reason: '*',
        reviewed_on: '2026-12-29',
        notes: 'Not a public office.',
      },
    ];

    expect(isExpectedDirectoryLoss('ca-roster', 'City Manager', 'office_not_body', expected)).toBe(
      true,
    );
    expect(isExpectedDirectoryLoss('ca-roster', 'City Council', 'seat_unknown', expected)).toBe(
      false,
    );
    expect(
      isExpectedDirectoryLoss(
        'sc-sic-school-councils',
        'Parent Member',
        'unit_unmatched',
        expected,
      ),
    ).toBe(true);

    const nightlyLines = buildNightlyDirectoryLines(
      [
        {
          directory: 'ca-roster',
          state: 'CA',
          names: 100,
          placed: 40,
          held: 5,
          waiting_for_first_day: 0,
          losses_by_reason_title: [
            { reason: 'office_not_body', title: 'City Manager', count: 40 },
            { reason: 'seat_unknown', title: 'City Council', count: 15 },
          ],
        },
        {
          directory: 'ar-ade-school-boards',
          state: 'AR',
          names: 60,
          placed: 20,
          held: 0,
          waiting_for_first_day: 4,
          losses_by_reason_title: [
            { reason: 'unit_unmatched', title: 'School Board Member', count: 30 },
          ],
        },
        {
          directory: 'ks-small-list',
          state: 'KS',
          names: 24,
          placed: 12,
          held: 0,
          waiting_for_first_day: 0,
          // 10 unexpected lost >= 10 AND 10/24 >= 1/3 -> qualifies!
          losses_by_reason_title: [{ reason: 'unit_unmatched', title: 'County Clerk', count: 10 }],
        },
      ],
      expected,
    );

    const caLine = nightlyLines.find((l) => l.directory === 'ca-roster');
    const arLine = nightlyLines.find((l) => l.directory === 'ar-ade-school-boards');
    const ksLine = nightlyLines.find((l) => l.directory === 'ks-small-list');
    // ca-roster: 40 City Managers are expected; 15/100 unexpected (< 25 and < 1/3) -> does NOT qualify.
    expect(caLine?.expected_lost).toBe(40);
    expect(caLine?.unexpected_lost).toBe(15);
    expect(caLine?.qualifies_for_alarm).toBe(false);
    // ar-ade-school-boards: 30 unexpected >= 25 -> qualifies.
    expect(arLine?.qualifies_for_alarm).toBe(true);
    expect(arLine?.waiting_for_first_day).toBe(4);
    // ks-small-list: 10 unexpected >= 10 and >= 1/3 of 24 -> qualifies.
    expect(ksLine?.qualifies_for_alarm).toBe(true);
    expect(qualifiesForDirectoryLossAlarm({ names: 31, unexpected_lost: 10 })).toBe(false);
    expect(arLine).toBeDefined();
    if (!arLine) return;
    expect(formatNightlyDirectoryLine(arLine)).toContain('waiting_for_first_day=4');

    // Night 1 (no prior qualifying lists) -> 0 work orders yet, 2 lists tracked for streak 1.
    const night1 = evaluateTwoNightDirectoryWorkOrders(nightlyLines, new Set());
    expect(night1.qualifyingTonight.map((l) => l.directory)).toEqual([
      'ar-ade-school-boards',
      'ks-small-list',
    ]);
    expect(night1.workOrders).toEqual([]);

    // Night 2 (ar-ade-school-boards qualified last night too) -> triggers work order ONLY for ar-ade-school-boards.
    const night2 = evaluateTwoNightDirectoryWorkOrders(
      nightlyLines,
      new Set(['ar-ade-school-boards']),
    );
    expect(night2.workOrders).toHaveLength(1);
    expect(night2.workOrders[0]).toMatchObject({
      directory: 'ar-ade-school-boards',
      state: 'AR',
      consecutive_nights: 2,
      unexpected_lost: 30,
    });

    // Silent host approaching 21-day expiry.
    const expiringHost = buildSilentDirectoryHost({
      directory: 'oh-ccao',
      state: 'OH',
      host: 'ccao.org',
      lastReadOn: '2026-12-12',
      cachedRows: 970,
      today: '2026-12-29',
    });
    expect(expiringHost).toEqual({
      directory: 'oh-ccao',
      state: 'OH',
      host: 'ccao.org',
      last_read_on: '2026-12-12',
      cached_rows: 970,
      age_days: 17,
      days_until_expiry: 4,
      expiring_soon: true,
    });
  });
});

describe('per-state unexplained holder-drop fallback', () => {
  it('stays warn-only through January and switches on February 1', () => {
    expect(holderDropFallbackActive('2026-12-29')).toBe(false);
    expect(holderDropFallbackActive('2027-01-01')).toBe(false);
    expect(holderDropFallbackActive('2027-01-31')).toBe(false);
    expect(holderDropFallbackActive('2027-02-01')).toBe(true);
    expect(holderDropFallbackActive('2027-11-15')).toBe(true);
    expect(holderDropFallbackActive('2028-01-15')).toBe(false);
    expect(holderDropFallbackActive('2028-02-01')).toBe(true);
  });

  it('separates ended-term turnover from unexplained losses and triggers fallback only on >5% and >10 unexplained', () => {
    const endedKeys = new Set(
      Array.from({ length: 15 }, (_, i) => `de-seat-${String(i)}|p-ended-${String(i)}`),
    );
    const previousHolders = {
      status: 'ok' as const,
      version: '20270204T080000Z-full',
      counts: new Map([
        ['DE', 30], // 15 ended terms leave -> 0 unexplained (no fallback)
        ['MD', 30], // 15 continuing terms vanish -> 15 unexplained >5% and >10 (fallback)
        ['VT', 30], // 15 continuing terms vanish, but on planned-changes list (no fallback)
        ['WY', 100], // 10 continuing terms vanish -> not strictly >10 (no fallback)
      ]),
      termEndedKeysByState: new Map([['DE', endedKeys]]),
    };

    const makeHolders = (state: string, count: number) =>
      Array.from({ length: count }, (_, i) => ({
        office_key: `${state.toLowerCase()}-keep-${String(i)}`,
        person_key: `p-keep-${String(i)}`,
        until: null,
      }));

    const febPlan = detectUnexplainedHolderDropFallbacks({
      states: [
        { state: 'DE', officeholders: makeHolders('DE', 15) },
        { state: 'MD', officeholders: makeHolders('MD', 15) },
        { state: 'VT', officeholders: makeHolders('VT', 15) },
        { state: 'WY', officeholders: makeHolders('WY', 90) },
      ],
      previousHolders,
      today: '2027-02-05',
      expectedTurnoverStates: new Set(['VT']),
    });
    expect(febPlan.active).toBe(true);
    expect([...febPlan.fallbackStates.keys()]).toEqual(['MD']);
    expect(febPlan.fallbackStates.get('MD')).toEqual(['holder_drop:MD']);
    expect(febPlan.termEndedDroppedByState.get('DE')).toBe(15);
    expect(febPlan.drops).toHaveLength(1);
    expect(febPlan.drops[0]).toMatchObject({
      state: 'MD',
      previous: 30,
      current: 15,
      dropped: 15,
      term_ended_dropped: 0,
      unexplained_dropped: 15,
    });

    // In January, the same unexplained drop only warns and triggers no fallback.
    const janPlan = detectUnexplainedHolderDropFallbacks({
      states: [
        { state: 'DE', officeholders: makeHolders('DE', 15) },
        { state: 'MD', officeholders: makeHolders('MD', 15) },
        { state: 'VT', officeholders: makeHolders('VT', 15) },
        { state: 'WY', officeholders: makeHolders('WY', 90) },
      ],
      previousHolders,
      today: '2027-01-20',
      expectedTurnoverStates: new Set(['VT']),
    });
    expect(janPlan.active).toBe(false);
    expect(janPlan.fallbackStates.size).toBe(0);
    expect(janPlan.drops).toHaveLength(1);
  });

  it('stateHolderDropAlarmChecks marks failed when failUnresolved is enabled', () => {
    const checks = stateHolderDropAlarmChecks(
      {
        stateDropAlarms: [
          {
            state: 'DE',
            previous: 100,
            current: 50,
            dropped: 50,
            drop_percent: 50,
            term_ended_dropped: 10,
            unexplained_dropped: 40,
            unexplained_drop_percent: 40,
          },
        ],
        baselineVersion: '20270204T080000Z-full',
      },
      { failUnresolved: true },
    );
    expect(checks).toEqual([
      {
        name: 'state_holder_drop_alarm:DE',
        passed: false,
        detail:
          'failed previous=100 current=50 dropped=50 drop_percent=50 term_ended_dropped=10 unexplained_dropped=40 baseline_version=20270204T080000Z-full',
      },
    ]);
  });

  it('excludes fallen-back states from stateHolderDrops so restored states do not trigger 100% drop alarms', () => {
    const summary = summarizeBundleDirectoryFunnel({
      states: [
        {
          state: 'MD',
          offices: [{ source_key: 'md-office-1' }],
          officeholders: Array.from({ length: 80 }, (_, i) => ({
            office_key: `md-office-${String(i)}`,
            person_key: `p-md-${String(i)}`,
            until: null,
          })),
        },
      ],
      previousHolders: {
        status: 'ok',
        version: '20261231T023627Z-full',
        counts: new Map([
          ['IL', 20769],
          ['NJ', 6967],
          ['ID', 2107],
          ['MD', 100],
        ]),
      },
      excludedStates: new Set(['IL', 'NJ', 'ID']),
    });
    expect(summary.stateDrops.map((d) => d.state)).toEqual(['MD']);
    expect(summary.stateDropAlarms.map((d) => d.state)).toEqual(['MD']);
  });

  it('captures active 1-seat local mayor keys from the accepted edition when includeLocalMayorKeys is true', async () => {
    const bucket = createMemoryBucket();
    const acceptedVersion = '20261223T020000Z-full';

    await writeBundleEdition(
      bucket,
      acceptedVersion,
      [
        holder('nj-sample-mayor', 'result:nj-sample-mayor:avery brook'),
        holder('nj-sample-mayor', 'roster:nj-sample-mayor:former mayor', { until: '2025-12-31' }),
        holder('tx-sample-mayor', 'roster:tx-sample-mayor:jordan lee'),
        holder('tx-os-mayor', 'openstates:tx-mayor-1'),
        holder('tx-council', 'roster:tx-council:morgan vance'),
      ],
      [
        office('nj-sample-mayor', {
          jurisdiction_key: 'state:NJ',
          office_type_id: 'mayor',
          seats: 1,
          placeholder: false,
        }),
        office('tx-sample-mayor', {
          jurisdiction_key: 'state:TX',
          office_type_id: 'mayor',
          seats: 1,
          placeholder: false,
        }),
        office('tx-os-mayor', {
          jurisdiction_key: 'state:TX',
          office_type_id: 'mayor',
          seats: 1,
          placeholder: false,
        }),
        office('tx-council', {
          jurisdiction_key: 'state:TX',
          office_type_id: 'city-council',
          seats: 5,
          placeholder: false,
        }),
      ],
    );
    await bucket.putJson(
      BUNDLE_LOAD_STATUS_KEY,
      {
        checked_at: '2026-12-24T02:30:00.000Z',
        loads: [
          {
            kind: 'full',
            latest: acceptedVersion,
            status: 'loaded',
            failed_gate: null,
            active: {
              version: acceptedVersion,
              loaded_at: '2026-12-23T02:20:00.000Z',
              rows: { officeholders: 5 },
            },
          },
        ],
      },
      BundleLoadStatusSchema,
    );

    const res = await previousStateHolderCounts(
      { bucket },
      {
        clock: () => new Date('2026-12-24T02:45:00.000Z'),
        includeLocalMayorKeys: true,
      },
    );
    expect(res.status).toBe('ok');
    if (res.status === 'ok') {
      expect(res.activeLocalMayorKeys).toEqual(
        new Set([
          'nj-sample-mayor|result:nj-sample-mayor:avery brook',
          'tx-sample-mayor|roster:tx-sample-mayor:jordan lee',
        ]),
      );
    }
  });
});
