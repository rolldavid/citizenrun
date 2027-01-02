import { gunzipSync } from 'node:zlib';
import {
  BFilingSchema,
  BundleManifestSchema,
  LOADER_SCHEMA_REVISION,
  LoaderInfoSchema,
  filingsReadOf,
} from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { readStateFilings } from '../bundle/filings-inputs.ts';
import { bucketKeys } from '../lib/bucket.ts';
import type { DataBucket } from '../lib/bucket.ts';
import { loadSources } from '../lib/data-files.ts';
import { ForbiddenHostError } from '../lib/fetch/errors.ts';
import { StageMetaSchema } from '../lib/runner.ts';
import { FINANCE_ADAPTERS } from '../sources/finance-adapters.ts';
import { captureLogger } from '../testing/capture-log.ts';
import {
  FIXTURE_LIST_URL,
  fakeAdapter,
  filingsRunContext,
  fixtureParsedFiling,
  memoryBucket,
  writeStageOutput,
} from '../testing/filings.ts';
import { readFileSync } from 'node:fs';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { SnapshotSource } from '../lib/data-files.ts';
import type { StageId } from '../lib/runner.ts';
import { FILING_ADAPTERS } from './adapters/index.ts';
import {
  NATIONAL_ROW_STATES,
  OPEN_WINDOW_STALE_HOURS,
  RunStateRecordSchema,
  buildFilingRows,
  dueReason,
  dueSourceKey,
  isNoticeAdapter,
  isOpenWindowStaleFailure,
  openWindowsByState,
  overdueEligibleSources,
  planAndPersistFilings,
  planFilings,
  readDailyDuePlan,
  readIndividualAttempt,
  readRunRecord,
  reconcileDailyDuePlan,
  retireDueSource,
  runFilings,
  runStateKey,
  sanitizeErrorMessage,
  shouldFailFilingsRunForSource,
  snapshotStatus,
  sourceHasOpenWindow,
} from './run.ts';
import { publishRun } from './publish.ts';
import { filingKey } from './filing-key.ts';
import { firstSeenKey, readFirstSeen } from './first-seen.ts';
import { openWindows } from './windows.ts';
import type { OpenWindows } from './windows.ts';
import { FilingSidecarSchema, putRawSnapshot } from './raw-snapshot.ts';
import {
  LastReadSchema,
  SourceFailureSchema,
  SourceSnapshotSchema,
  lastReadOf,
  mergeParts,
  metaFileName,
  readAttempts,
  readPublished,
  readSourceSnapshot,
  rowsSha256,
  sourceFileKey,
  writeLastRead,
  writePublished,
  filingHash,
} from './state-files.ts';
import type { SourceSnapshot } from './state-files.ts';
import { FilingFetchError, FilingFormatError } from './types.ts';
import type { AdapterClass, FilingAdapter, ParseResult } from './types.ts';

// 2027-05-03 is a Monday; the fixture window runs 2027-05-03 to 2027-05-07.
const OFFICE = 'zz-fixture-office';
const ELECTION = `${OFFICE}|2027-11-02|general|`;
const IN_WINDOW = '2027-05-04';
const NOW = `${IN_WINDOW}T09:29:00.000Z`;

/** A body of one name per line; a line `ERROR` is a row the parser could not read. */
function body(names: readonly string[]): Uint8Array {
  return Buffer.from(names.join('\n'));
}

function names(prefix: string, count: number): string[] {
  return Array.from({ length: count }, (_, i) => `${prefix} ${String(i).padStart(3, '0')}`);
}

function parseNames(raw: Uint8Array, status: 'filed' | 'withdrawn' = 'filed'): ParseResult {
  const lines = Buffer.from(raw)
    .toString('utf8')
    .split('\n')
    .filter((line) => line !== '');
  return {
    rows: lines
      .filter((line) => line !== 'ERROR')
      .map((name) => fixtureParsedFiling({ name, status })),
    errors: lines.filter((line) => line === 'ERROR').length,
    partyLabels: [],
    statusLabels: [],
  };
}

function adapter(
  id: string,
  bodies: readonly Uint8Array[],
  opts: {
    class?: AdapterClass;
    conditional?: boolean;
    rows?: (raw: Uint8Array) => ParseResult;
  } = {},
) {
  return fakeAdapter({
    id,
    state: 'ZZ',
    class: opts.class ?? 'single_file',
    conditional: opts.conditional ?? true,
    bodies,
    rows: opts.rows ?? ((raw) => parseNames(raw)),
  });
}

/** A parser that finds another page than the list. */
function refuse(): ParseResult {
  throw new FilingFormatError('fixture');
}

const blocked: FilingAdapter['fetch'] = () => Promise.reject(new FilingFetchError('challenge'));

const RUN = { sources: null, states: null, fromArchive: false, dryRun: false } as const;

/** A memory bucket with the fixture window in its stage 5 output, for a statewide office of ZZ. */
async function windowBucket(): Promise<ReturnType<typeof memoryBucket>> {
  const bucket = memoryBucket();
  await writeStageOutput(bucket, 's04-expand', 'ZZ', {
    offices: [
      {
        slug: OFFICE,
        title: 'Fixture Office',
        jurisdiction_key: 'state:ZZ',
        district_key: 'tiger:state:99',
        office_type_id: 'state-senate',
        seats: 1,
        placeholder: false,
      },
    ],
    elections: [
      {
        source_key: ELECTION,
        office_key: OFFICE,
        election_date: '2027-11-02',
        kind: 'general',
        party: null,
      },
    ],
  });
  await writeStageOutput(bucket, 's05-deadlines', 'ZZ', {
    filing_tracks: [{ election_key: ELECTION, opens_on: '2027-05-03', closes_on: '2027-05-07' }],
  });
  return bucket;
}

/** A bucket that records the key of every write, in order. */
function recording(bucket: DataBucket): { bucket: DataBucket; writes: string[] } {
  const writes: string[] = [];
  return {
    writes,
    bucket: {
      ...bucket,
      putBytes(key, bytes, type) {
        writes.push(key);
        return bucket.putBytes(key, bytes, type);
      },
      putJson(key, value, schema) {
        writes.push(key);
        return bucket.putJson(key, value, schema);
      },
    },
  };
}

async function rowsOf(bucket: DataBucket, source: string) {
  const bytes = await bucket.getBytes(sourceFileKey('ZZ', source, 'rows'));
  return gunzipSync(bytes ?? new Uint8Array())
    .toString('utf8')
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => BFilingSchema.parse(JSON.parse(line)));
}

const NO_WINDOW: OpenWindows = { states: new Set(), jurisdictions: new Set() };
const ZZ_OPEN: OpenWindows = { states: new Set(['ZZ']), jurisdictions: new Set() };

describe('due rules', () => {
  const due = (
    a: Pick<FilingAdapter, 'id' | 'state'>,
    now: string,
    open: OpenWindows,
    opts: { forced?: boolean; planned?: ReadonlySet<string>; jurisdiction?: string } = {},
  ) =>
    dueReason({
      adapter: a,
      jurisdictionKey: opts.jurisdiction ?? null,
      open,
      now: new Date(now),
      forced: opts.forced ?? false,
      planned: opts.planned ?? null,
    });
  const conditional = adapter('zz-alpha', []);
  const form = adapter('zz-beta', [], { class: 'form_driven', conditional: false });

  it('runs every adapter of a state with an open window on every hourly run', () => {
    for (const a of [conditional, form]) {
      for (const hour of ['03', '04', '14', '23']) {
        expect(due(a, `${IN_WINDOW}T${hour}:29:00.000Z`, ZZ_OPEN)).toBe('window');
      }
    }
  });

  it('runs every adapter once a day at 09:29 UTC with no window, and not on another hour', () => {
    for (const a of [conditional, form]) {
      expect(due(a, '2027-06-08T09:29:00.000Z', NO_WINDOW)).toBe('daily');
      expect(due(a, '2027-06-08T08:29:00.000Z', NO_WINDOW)).toBeNull();
      expect(due(a, '2027-06-08T10:29:00.000Z', NO_WINDOW)).toBeNull();
    }
  });

  it('a county or city adapter follows its own jurisdiction, not its state', () => {
    const county = { id: 'zz-county', state: 'ZZ' };
    const countyOpen: OpenWindows = { states: new Set(), jurisdictions: new Set(['census:1']) };
    expect(due(county, '2027-06-08T14:29:00.000Z', countyOpen, { jurisdiction: 'census:1' })).toBe(
      'window',
    );
    expect(
      due(county, '2027-06-08T14:29:00.000Z', ZZ_OPEN, { jurisdiction: 'census:1' }),
    ).toBeNull();
  });

  it('notice adapters run hourly in a window and daily outside', async () => {
    const notices = { id: 'zz-notices', state: 'ZZ' };
    const countyOnly: OpenWindows = {
      states: new Set(),
      jurisdictions: new Set(['census:990001']),
    };
    const zzLocal = new Set(['ZZ']);
    for (const hour of ['03', '14', '23']) {
      const at = `${IN_WINDOW}T${hour}:29:00.000Z`;
      // A county's or city's window of the state counts, not only a statewide one.
      expect(due(notices, at, countyOnly)).toBeNull();
      expect(
        dueReason({
          adapter: notices,
          jurisdictionKey: null,
          open: countyOnly,
          openStates: zzLocal,
          now: new Date(at),
          forced: false,
          planned: null,
        }),
      ).toBe('window');
      expect(due(notices, at, ZZ_OPEN)).toBe('window');
      expect(due(notices, at, NO_WINDOW)).toBeNull();
    }
    // Another state's window does not make it hourly.
    expect(
      dueReason({
        adapter: notices,
        jurisdictionKey: null,
        open: NO_WINDOW,
        openStates: new Set(['YY']),
        now: new Date(`${IN_WINDOW}T14:29:00.000Z`),
        forced: false,
        planned: null,
      }),
    ).toBeNull();
    expect(due(notices, '2027-06-08T09:29:00.000Z', NO_WINDOW)).toBe('daily');
    expect(isNoticeAdapter('ca-notices')).toBe(true);
    expect(isNoticeAdapter('ca-sos')).toBe(false);

    // A county window in stage 5's output opens the state for its notice adapter, and only that.
    const bucket = memoryBucket();
    const county = 'zz-fixture-county-office';
    const countyElection = `${county}|2027-11-02|general|`;
    await writeStageOutput(bucket, 's04-expand', 'ZZ', {
      offices: [
        {
          slug: county,
          title: 'Fixture County Office',
          jurisdiction_key: 'census:990001',
          district_key: 'census:990001',
          office_type_id: 'county-commission',
          seats: 1,
          placeholder: false,
        },
      ],
      elections: [
        {
          source_key: countyElection,
          office_key: county,
          election_date: '2027-11-02',
          kind: 'general',
          party: null,
        },
      ],
    });
    await writeStageOutput(bucket, 's05-deadlines', 'ZZ', {
      filing_tracks: [
        { election_key: countyElection, opens_on: '2027-05-03', closes_on: '2027-05-07' },
      ],
    });
    const now = new Date(`${IN_WINDOW}T14:29:00.000Z`);
    const read = await openWindowsByState(filingsRunContext({ bucket, now }), now, {
      zoneOf: () => 'America/New_York',
    });
    expect([...read.open.states]).toEqual([]);
    expect([...read.open.jurisdictions]).toEqual(['census:990001']);
    expect([...read.openStates]).toEqual(['ZZ']);
    const run = await runFilings(filingsRunContext({ bucket, now }), {
      ...RUN,
      adapters: [adapter('zz-notices', [body(['A'])]), adapter('zz-alpha', [body(['B'])])],
      open: read.open,
      openStates: read.openStates,
    });
    expect(run.outcomes.map((outcome) => [outcome.source, outcome.outcome])).toEqual([
      ['zz-alpha', 'skipped'],
      ['zz-notices', 'full'],
    ]);
    const plan = planFilings({
      runId: 'plan-run',
      now,
      today: IN_WINDOW,
      adapters: [adapter('zz-notices', []), adapter('zz-alpha', [])],
      jurisdictions: new Map(),
      snapshots: [],
      open: read.open,
      openStates: read.openStates,
      states: null,
      due: true,
    });
    expect(plan.sources).toEqual({ ZZ: ['zz-notices'] });
  });

  it('runs a national source only on the 09:29 UTC run, window or not', () => {
    const fec = { id: 'fec', state: 'US' };
    expect(due(fec, '2027-06-08T09:29:00.000Z', ZZ_OPEN)).toBe('daily');
    expect(due(fec, '2027-06-08T14:29:00.000Z', ZZ_OPEN)).toBeNull();
  });

  it('forces a source named in --source, and with a plan runs exactly its sources', () => {
    expect(due(form, '2027-06-08T03:29:00.000Z', NO_WINDOW, { forced: true })).toBe('forced');
    const planned = new Set(['zz-beta']);
    expect(due(form, '2027-06-08T03:29:00.000Z', NO_WINDOW, { planned })).toBe('planned');
    expect(due(conditional, '2027-06-08T09:29:00.000Z', ZZ_OPEN, { planned })).toBeNull();
  });

  it('a run skips a source that is not due and writes nothing', async () => {
    const bucket = memoryBucket();
    const form2 = adapter('zz-beta', [body(['Fixture Person'])], {
      class: 'form_driven',
      conditional: false,
    });
    const before = bucket.keys();
    const result = await runFilings(
      filingsRunContext({ bucket, now: '2027-05-04T03:29:00.000Z' }),
      {
        ...RUN,
        adapters: [form2],
      },
    );
    expect(result.outcomes.map((o) => o.outcome)).toEqual(['skipped']);
    expect(result.exitCode).toBe(0);
    expect(form2.fetches()).toBe(0);
    expect(bucket.keys()).toEqual(before);
  });

  it('an open window in the stage 5 output makes the run hourly', async () => {
    const bucket = await windowBucket();
    const result = await runFilings(
      filingsRunContext({ bucket, now: '2027-05-04T14:29:00.000Z' }),
      {
        ...RUN,
        adapters: [adapter('zz-beta', [body(['Fixture Person'])], { class: 'form_driven' })],
      },
    );
    expect(result.outcomes.map((o) => o.outcome)).toEqual(['full']);
  });
});

/** The NC and WA fixture windows of the window tests: NC's statewide window 2027-01-13 to 2027-02-12. */
async function stateWindowBucket(): Promise<ReturnType<typeof memoryBucket>> {
  const bucket = memoryBucket();
  const dir = join(import.meta.dirname, '__fixtures__', 'windows');
  for (const state of ['nc', 'wa']) {
    const files = JSON.parse(readFileSync(join(dir, `zz-${state}.json`), 'utf8')) as Record<
      string,
      Record<string, Record<string, unknown>[]>
    >;
    for (const [stage, rows] of Object.entries(files)) {
      await writeStageOutput(bucket, stage as StageId, state.toUpperCase(), rows);
    }
  }
  return bucket;
}

/** A registered-like adapter of any state, for the plan. */
function stateAdapter(id: string, state: string): FilingAdapter {
  return { ...adapter(id, []), state };
}

function snapshotEntry(source: string, state: string, blocked = false): SnapshotSource {
  return {
    source,
    state,
    always: true,
    ...(blocked ? { blocked: true } : {}),
    recipe: { kind: 'get', url: `https://lists.example.test/${source}.csv` },
  };
}

describe('the plan', () => {
  const ADAPTERS = [
    stateAdapter('fec', 'US'),
    stateAdapter('nc-sbe', 'NC'),
    stateAdapter('nc-finance-fixture', 'NC'),
    stateAdapter('va-elections', 'VA'),
    stateAdapter('wa-sos', 'WA'),
  ];
  const SNAPSHOTS = [
    snapshotEntry('nc-sbe', 'NC'),
    snapshotEntry('nc-list-fixture', 'NC'),
    snapshotEntry('va-list-fixture', 'VA'),
    snapshotEntry('wa-blocked-fixture', 'WA', true),
  ];

  async function planAt(at: string, due = true, states: readonly string[] | null = null) {
    const bucket = await stateWindowBucket();
    const now = new Date(at);
    const ctx = filingsRunContext({ bucket, now });
    const zones: Readonly<Record<string, string>> = {
      NC: 'America/New_York',
      VA: 'America/New_York',
      WA: 'America/Los_Angeles',
    };
    return planFilings({
      runId: 'plan-run',
      now,
      today: ctx.today,
      adapters: ADAPTERS,
      jurisdictions: new Map(),
      snapshots: SNAPSHOTS,
      open: await openWindows(ctx, now, { zoneOf: (state) => zones[state] ?? null }),
      states,
      due,
    });
  }

  it("at 14:29 UTC with NC's window open, NC's adapters are planned and VA's are not", async () => {
    const plan = await planAt('2027-01-20T14:29:00.000Z');
    expect(plan.states).toEqual(['NC', 'WA']);
    expect(plan.sources).toEqual({
      NC: ['nc-finance-fixture', 'nc-sbe'],
      WA: ['wa-sos'],
    });
    // A list an adapter reads is never archived as snapshot-only; a blocked one is not planned.
    expect(plan.snapshot_sources).toEqual({ NC: ['nc-list-fixture'] });
    expect(plan.sources['VA']).toBeUndefined();
  });

  it('at 09:29 every state with an adapter and US are planned', async () => {
    const plan = await planAt('2027-06-08T09:29:00.000Z');
    expect(plan.states).toEqual(['NC', 'US', 'VA', 'WA']);
    expect(plan.sources).toEqual({
      NC: ['nc-finance-fixture', 'nc-sbe'],
      US: ['fec'],
      VA: ['va-elections'],
      WA: ['wa-sos'],
    });
    expect(plan.snapshot_sources).toEqual({ NC: ['nc-list-fixture'], VA: ['va-list-fixture'] });
  });

  it('outside every window and the 09:29 run nothing is planned', async () => {
    const plan = await planAt('2027-06-08T14:29:00.000Z');
    expect(plan.states).toEqual([]);
    expect(plan.sources).toEqual({});
  });

  it('a dispatch plans every source of the states it names', async () => {
    const plan = await planAt('2027-06-08T14:29:00.000Z', false, ['VA', 'US']);
    expect(plan.states).toEqual(['US', 'VA']);
    expect(plan.sources).toEqual({ US: ['fec'], VA: ['va-elections'] });
    expect(plan.snapshot_sources).toEqual({ VA: ['va-list-fixture'] });
  });

  it('a state job with the plan runs exactly its planned sources', async () => {
    const bucket = await windowBucket();
    const alpha = adapter('zz-alpha', [body(['Alpha Fixture'])]);
    const beta = adapter('zz-beta', [body(['Beta Fixture'])]);
    const plan = {
      run_id: 'fixture-run',
      planned_at: '2027-06-08T09:29:00.000Z',
      due: true,
      states: ['ZZ'],
      sources: { ZZ: ['zz-beta'] },
      snapshot_sources: {},
    };
    // An hour after the plan the window rules would run neither; the plan still runs zz-beta.
    const result = await runFilings(
      filingsRunContext({ bucket, now: '2027-06-08T10:31:00.000Z' }),
      { ...RUN, adapters: [alpha, beta], plan, publish: false },
    );
    expect(result.outcomes.map((o) => [o.source, o.outcome])).toEqual([
      ['zz-alpha', 'skipped'],
      ['zz-beta', 'full'],
    ]);
    expect(alpha.fetches()).toBe(0);
  });
});

describe('--no-publish', () => {
  it('writes the stage outputs, the first-seen keys and the run record, and no pointer', async () => {
    const bucket = await windowBucket();
    await bucket.putJson(
      bucketKeys.loaderInfo(),
      { schema_version: 1, schema_revision: 3, updated_at: '2027-05-01T00:00:00.000Z' },
      LoaderInfoSchema,
    );
    const result = await runFilings(filingsRunContext({ bucket, now: NOW, runId: 'run-a' }), {
      ...RUN,
      writerRevision: 3,
      publish: false,
      adapters: [adapter('zz-alpha', [body(names('Alpha', 2))])],
    });
    expect(result.outcomes[0]).toMatchObject({ outcome: 'full', changed: true, newKeys: 2 });
    expect(result.publication).toEqual({ status: 'none' });
    expect(bucket.keys().filter((key) => key.startsWith('bundles/index/'))).toEqual([
      bucketKeys.loaderInfo(),
    ]);
    expect(bucket.keys().some((key) => key.startsWith('bundles/2'))).toBe(false);
    expect(bucket.keys()).not.toContain(bucketKeys.filingsPublished());
    expect(await bucket.getBytes(sourceFileKey('ZZ', 'zz-alpha', 'rows'))).not.toBeNull();
    expect(bucket.keys()).toContain(firstSeenKey('zz-alpha'));
    const record = await readRunRecord(bucket, 'run-a', 'ZZ');
    expect(RunStateRecordSchema.parse(record)).toMatchObject({
      run_id: 'run-a',
      state: 'ZZ',
      registration_list_changed: [],
      checks: null,
    });
    expect(record?.sources).toEqual([
      {
        source: 'zz-alpha',
        state: 'ZZ',
        outcome: 'full',
        reason: null,
        rows: 2,
        errors: 0,
        changed: true,
        new_keys: 2,
        attempted_at: NOW,
        fetched_at: NOW,
        last_modified: null,
      },
    ]);
    expect(bucket.keys()).toContain(runStateKey('run-a', 'ZZ'));
  });

  it('a key seen again keeps its first time, and only new keys count', async () => {
    const bucket = await windowBucket();
    await runFilings(filingsRunContext({ bucket, now: NOW, runId: 'run-a' }), {
      ...RUN,
      publish: false,
      adapters: [adapter('zz-alpha', [body(['Alpha One'])])],
    });
    const later = '2027-05-04T10:29:00.000Z';
    const second = await runFilings(filingsRunContext({ bucket, now: later, runId: 'run-b' }), {
      ...RUN,
      publish: false,
      adapters: [adapter('zz-alpha', [body(['Alpha One', 'Alpha Two'])])],
    });
    expect(second.outcomes[0]).toMatchObject({ outcome: 'full', newKeys: 1 });
    const seen = await readFirstSeen(bucket, 'zz-alpha');
    expect(Object.values(seen.keys).sort()).toEqual([NOW, later]);
  });
});

describe('runFilings', () => {
  it.each(['304', 'identical bytes'])(
    'rechecks verified placement on %s without refreshing the source date',
    async (mode) => {
      const bucket = await windowBucket();
      const raw = body(names('Fixture', 2));
      const source = 'zz-alpha';
      await runFilings(filingsRunContext({ bucket, now: NOW, runId: 'run-one' }), {
        ...RUN,
        adapters: [adapter(source, [raw])],
      });
      const before = await bucket.getJson(
        sourceFileKey('ZZ', source, 'snapshot'),
        SourceSnapshotSchema,
      );
      const mapped = {
        ...adapter(source, mode === '304' ? [] : [raw], {
          rows: (bytes) => {
            const parsed = parseNames(bytes);
            return { ...parsed, rows: parsed.rows.map((r) => ({ ...r, officeHint: OFFICE })) };
          },
        }),
        recheckPlacement: true,
      };
      const replay = await runFilings(
        filingsRunContext({ bucket, now: '2027-05-04T10:29:00.000Z', runId: 'run-two' }),
        { ...RUN, adapters: [mapped] },
      );
      expect(replay.outcomes[0]).toMatchObject({ outcome: 'full', changed: true });
      expect((await rowsOf(bucket, source)).map((r) => r.office_hint)).toEqual([OFFICE, OFFICE]);
      expect(
        await bucket.getJson(sourceFileKey('ZZ', source, 'snapshot'), SourceSnapshotSchema),
      ).toMatchObject({ raw_key: before?.raw_key, fetched_at: before?.fetched_at });
      const repeat = await runFilings(
        filingsRunContext({ bucket, now: '2027-05-04T11:29:00.000Z', runId: 'run-three' }),
        { ...RUN, adapters: [mapped] },
      );
      expect(repeat.outcomes[0]?.outcome).toBe('not_modified');
    },
  );
  it('keeps the last good rows when a reparse would change source data', async () => {
    const bucket = await windowBucket();
    const source = 'zz-alpha';
    await runFilings(filingsRunContext({ bucket, now: NOW, runId: 'run-one' }), {
      ...RUN,
      adapters: [adapter(source, [body(names('Fixture', 2))])],
    });
    const before = await rowsOf(bucket, source);
    const drift = {
      ...adapter(source, [], { rows: (bytes) => parseNames(bytes, 'withdrawn') }),
      recheckPlacement: true,
    };
    const result = await runFilings(
      filingsRunContext({ bucket, now: '2027-05-04T10:29:00.000Z', runId: 'run-two' }),
      { ...RUN, adapters: [drift] },
    );
    expect(result.outcomes[0]).toMatchObject({ outcome: 'none', reason: 'format' });
    expect(await rowsOf(bucket, source)).toEqual(before);
  });

  it('a body equal to the last full snapshot is not modified: its copy goes, an unchanged sidecar stays', async () => {
    const bucket = await windowBucket();
    const lines = names('Fixture', 2);
    await runFilings(filingsRunContext({ bucket, now: NOW, runId: 'run-one' }), {
      ...RUN,
      adapters: [adapter('zz-alpha', [body(lines)], { conditional: false })],
    });
    const record = await bucket.getJson(
      sourceFileKey('ZZ', 'zz-alpha', 'snapshot'),
      SourceSnapshotSchema,
    );
    const later = '2027-05-04T10:29:00.000Z';
    const result = await runFilings(filingsRunContext({ bucket, now: later, runId: 'run-two' }), {
      ...RUN,
      adapters: [adapter('zz-alpha', [body(lines)], { conditional: false })],
    });
    expect(result.outcomes[0]).toMatchObject({ outcome: 'not_modified', changed: false });
    const raw = bucket
      .keys()
      .filter((key) => key.startsWith('raw/filings/ZZ/2027-05-04/zz-alpha/'));
    expect(raw).toEqual([
      'raw/filings/ZZ/2027-05-04/zz-alpha/092900Z.csv',
      'raw/filings/ZZ/2027-05-04/zz-alpha/092900Z.json',
      'raw/filings/ZZ/2027-05-04/zz-alpha/102900Z.json',
    ]);
    expect(
      await bucket.getJson('raw/filings/ZZ/2027-05-04/zz-alpha/102900Z.json', FilingSidecarSchema),
    ).toMatchObject({ unchanged: true, fetched_at: later });
    // The stage output keeps the last full snapshot.
    expect(
      await bucket.getJson(sourceFileKey('ZZ', 'zz-alpha', 'snapshot'), SourceSnapshotSchema),
    ).toEqual(record);
    expect((await readAttempts(bucket))['zz-alpha']).toMatchObject({ outcome: 'not_modified' });
  });

  describe('the time a list was last read', () => {
    const SOURCE = 'zz-alpha';
    const at = (hour: number) => `${IN_WINDOW}T${String(hour).padStart(2, '0')}:29:00.000Z`;
    const LIST = body(names('Fixture', 2));

    /** One run of the source at the hour, and the entry the next edition has for it. */
    async function runAt(
      bucket: DataBucket,
      hour: number,
      adapters: readonly FilingAdapter[],
      opts: { dryRun?: boolean } = {},
    ) {
      const ctx = filingsRunContext({
        bucket,
        now: at(hour),
        runId: `run-${String(hour)}`,
      });
      const result = await runFilings(ctx, { ...RUN, sources: [SOURCE], ...opts, adapters });
      const [carried] = (await readStateFilings(ctx, 'ZZ')).sources;
      return { outcome: result.outcomes[0]?.outcome, carried };
    }
    async function readOnce(): Promise<ReturnType<typeof memoryBucket>> {
      const bucket = await windowBucket();
      const first = await runAt(bucket, 9, [adapter(SOURCE, [LIST])]);
      expect(first.carried?.readAt).toBe(at(9));
      return bucket;
    }

    it.each([
      ['a 304', () => adapter(SOURCE, [])],
      ['the same bytes', () => adapter(SOURCE, [LIST], { conditional: false })],
      ['a verified placement', () => ({ ...adapter(SOURCE, []), recheckPlacement: true })],
    ])('moves with %s, and the snapshot keeps its own time', async (_, unchanged) => {
      const bucket = await readOnce();
      const { outcome, carried } = await runAt(bucket, 10, [unchanged()]);
      expect(outcome).toBe('not_modified');
      expect(carried?.readAt).toBe(at(10));
      expect(carried?.snapshot.fetched_at).toBe(at(9));
    });

    it('moves when only the placement of its rows changes', async () => {
      const bucket = await readOnce();
      const mapped = {
        ...adapter(SOURCE, [], {
          rows: (bytes) => {
            const parsed = parseNames(bytes);
            return { ...parsed, rows: parsed.rows.map((r) => ({ ...r, officeHint: OFFICE })) };
          },
        }),
        recheckPlacement: true,
      };
      const { outcome, carried } = await runAt(bucket, 10, [mapped]);
      expect(outcome).toBe('full');
      expect(carried?.readAt).toBe(at(10));
      expect(carried?.snapshot.fetched_at).toBe(at(9));
    });

    it.each([
      ['a failed read', () => adapter(SOURCE, [body(['<html>'])], { rows: refuse })],
      [
        'a read with too many bad rows',
        () => adapter(SOURCE, [body(['Fixture 000', 'ERROR', 'ERROR'])]),
      ],
      ['an empty list', () => adapter(SOURCE, [body([])])],
      ['a refused fetch', () => ({ ...adapter(SOURCE, []), fetch: blocked })],
    ])('stays with %s, before and after an unchanged read', async (_, bad) => {
      const bucket = await readOnce();
      expect(await runAt(bucket, 10, [bad()])).toMatchObject({
        outcome: 'none',
        carried: { readAt: at(9) },
      });
      // After a failure the list is asked for anew, so the same bytes are a new snapshot.
      const again = await runAt(bucket, 11, [adapter(SOURCE, [LIST])]);
      expect(again.carried?.readAt).toBe(at(11));
      await runAt(bucket, 12, [adapter(SOURCE, [])]);
      // The failure after it does not take the good read away.
      expect(await runAt(bucket, 13, [bad()])).toMatchObject({
        outcome: 'none',
        carried: { readAt: at(12), snapshot: { fetched_at: at(11) } },
      });
      // The next snapshot of the same bytes is newer than the record of that read.
      const last = await runAt(bucket, 14, [adapter(SOURCE, [LIST])]);
      expect(last.carried).toMatchObject({ readAt: at(14), snapshot: { fetched_at: at(14) } });
    });

    it('stays with a dry run', async () => {
      const bucket = await readOnce();
      const { carried } = await runAt(bucket, 10, [adapter(SOURCE, [])], { dryRun: true });
      expect(carried?.readAt).toBe(at(9));
    });

    it('is of one body: a later list has its own time', async () => {
      const bucket = await readOnce();
      await runAt(bucket, 10, [adapter(SOURCE, [])]);
      const changed = await runAt(bucket, 11, [adapter(SOURCE, [body(names('Fixture', 3))])]);
      expect(changed).toMatchObject({ outcome: 'full', carried: { readAt: at(11) } });
      // A record of another body, or a damaged one, says nothing of this list.
      await bucket.putJson(
        bucketKeys.filingsLastRead(SOURCE),
        { read_at: at(12), raw_sha256: 'c'.repeat(64) },
        LastReadSchema,
      );
      const ctx = filingsRunContext({ bucket, now: at(13) });
      expect((await readStateFilings(ctx, 'ZZ')).sources[0]?.readAt).toBe(at(11));
      await bucket.putBytes(
        bucketKeys.filingsLastRead(SOURCE),
        Buffer.from('{"read_at":1}'),
        'application/json',
      );
      expect((await readStateFilings(ctx, 'ZZ')).sources[0]?.readAt).toBe(at(11));
    });

    it('stays for a notice adapter, whose unchanged body is no new read of a page', async () => {
      const bucket = await windowBucket();
      const id = 'zz-notices';
      const run = async (hour: number, bodies: readonly Uint8Array[]) => {
        const ctx = filingsRunContext({ bucket, now: at(hour), runId: `run-${String(hour)}` });
        await runFilings(ctx, { ...RUN, sources: [id], adapters: [adapter(id, bodies)] });
        return (await readStateFilings(ctx, 'ZZ')).sources[0]?.readAt;
      };
      expect(await run(9, [LIST])).toBe(at(9));
      expect(await run(10, [])).toBe(at(9));
    });

    describe('and whether it proves who is not on it', () => {
      /** 200 names, of which the last `bad` no longer read: within the 1% a full read may lose. */
      const long = (bad: number) =>
        body([...names('Fixture', 200 - bad), ...Array.from({ length: bad }, () => 'ERROR')]);
      const withParts = (seen: Record<string, string>, read: FilingAdapter): FilingAdapter => ({
        ...read,
        async fetch(ctx) {
          await mergeParts(
            ctx.run.bucket,
            SOURCE,
            Object.entries(seen).map(([url, seenAt]) => ({ url, label: null, seenAt })),
          );
          return read.fetch(ctx);
        },
      });
      const PART = 'https://example.test/part';

      it('does with no error, and not with a row in a hundred that no longer reads', async () => {
        const bucket = await windowBucket();
        const first = await runAt(bucket, 9, [adapter(SOURCE, [long(0)])]);
        expect(first.carried).toMatchObject({ readAt: at(9), proven: { complete: true } });
        const second = await runAt(bucket, 10, [adapter(SOURCE, [long(2)])]);
        expect(second).toMatchObject({
          outcome: 'full',
          carried: { readAt: at(10), proven: { complete: false } },
        });
        expect(second.carried?.rows).toHaveLength(198);
        // The same list again has the same rows it cannot read.
        const third = await runAt(bucket, 11, [adapter(SOURCE, [])]);
        expect(third).toMatchObject({
          outcome: 'not_modified',
          carried: { readAt: at(11), proven: { complete: false } },
        });
        const fourth = await runAt(bucket, 12, [adapter(SOURCE, [long(0)])]);
        expect(fourth.carried).toMatchObject({ readAt: at(12), proven: { complete: true } });
      });

      it('does not while a part of the last two weeks is missing from it', async () => {
        const bucket = await windowBucket();
        const read = (hour: number, seen: Record<string, string>, list: readonly string[]) =>
          runAt(bucket, hour, [withParts(seen, adapter(SOURCE, [body(list)]))]);
        const [one, two] = [`${PART}/1`, `${PART}/2`];
        const whole = await read(9, { [one]: at(9), [two]: at(9) }, names('Fixture', 4));
        expect(whole.carried?.proven.complete).toBe(true);
        const lost = await read(10, { [one]: at(10) }, names('Fixture', 3));
        expect(lost).toMatchObject({
          outcome: 'full',
          carried: { readAt: at(10), proven: { complete: false } },
        });
        const back = await read(11, { [one]: at(11), [two]: at(11) }, names('Fixture', 4));
        expect(back.carried?.proven.complete).toBe(true);
        // One not seen for longer is no part of the list any more.
        await mergeParts(bucket, SOURCE, [
          { url: two, label: null, seenAt: '2027-04-01T09:29:00.000Z' },
        ]);
        const gone = await read(12, { [one]: at(12) }, names('Fixture', 3));
        expect(gone.carried?.proven.complete).toBe(true);
      });

      it('does once a missing part is taken for gone, though the list is the same', async () => {
        const bucket = await windowBucket();
        const one = { [`${PART}/1`]: at(10) };
        await runAt(bucket, 9, [
          withParts({ [`${PART}/2`]: at(8) }, adapter(SOURCE, [body(names('Fixture', 3))])),
        ]);
        const lost = await runAt(bucket, 10, [withParts(one, adapter(SOURCE, []))]);
        expect(lost.carried).toMatchObject({ readAt: at(10), proven: { complete: false } });
        await mergeParts(bucket, SOURCE, [
          { url: `${PART}/2`, label: null, seenAt: '2027-04-01T09:29:00.000Z' },
        ]);
        const gone = await runAt(bucket, 11, [
          withParts({ [`${PART}/1`]: at(11) }, adapter(SOURCE, [])),
        ]);
        expect(gone.carried).toMatchObject({ readAt: at(11), proven: { complete: true } });
      });

      it('tells since when no read did, through failures and unchanged reads, and how many rows are bad', async () => {
        const bucket = await windowBucket();
        const since = async (hour: number, bodies: readonly Uint8Array[]) =>
          (await runAt(bucket, hour, [adapter(SOURCE, bodies)])).carried?.proven.incomplete;
        expect(await since(8, [long(0)])).toBeNull();
        expect(await since(9, [long(2)])).toEqual({ since: at(9), bad_rows: 2 });
        expect(await since(10, [])).toEqual({ since: at(9), bad_rows: 2 });
        // A failed read, after which the list is asked for anew.
        expect(await since(11, [body(['<html>', 'ERROR', 'ERROR'])])).toEqual({
          since: at(9),
          bad_rows: 2,
        });
        expect(await since(12, [long(1)])).toEqual({ since: at(9), bad_rows: 1 });
        expect(await since(13, [long(0)])).toBeNull();
        expect(await since(14, [long(1)])).toEqual({ since: at(14), bad_rows: 1 });
      });

      it('does not for a short list with one bad row, also while it is unchanged', async () => {
        const bucket = await windowBucket();
        const incomplete = { since: at(9), bad_rows: 1 };
        const short = body(['Fixture 000', 'Fixture 001', 'ERROR']);
        const first = await runAt(bucket, 9, [adapter(SOURCE, [short])]);
        expect(first).toMatchObject({
          outcome: 'partial',
          carried: { readAt: at(9), proven: { complete: false, incomplete } },
        });
        const same = await runAt(bucket, 10, [adapter(SOURCE, [])]);
        expect(same).toMatchObject({
          outcome: 'not_modified',
          carried: { readAt: at(10), proven: { complete: false, incomplete } },
        });
        const whole = await runAt(bucket, 11, [adapter(SOURCE, [body(names('Fixture', 3))])]);
        expect(whole).toMatchObject({ outcome: 'full', carried: { proven: { complete: true } } });
      });

      it('does as soon as the reader knows the rows it could not read, though the list is the same', async () => {
        const bucket = await windowBucket();
        await runAt(bucket, 9, [adapter(SOURCE, [long(2)])]);
        const knowing = (raw: Uint8Array) =>
          parseNames(
            Buffer.from(
              Buffer.from(raw)
                .toString('utf8')
                .replace(/^ERROR$/gmu, 'X Fixture'),
            ),
          );
        const read = await runAt(bucket, 10, [adapter(SOURCE, [], { rows: knowing })]);
        // Two lines of one name are one filing, so one of them is still not read.
        expect(read).toMatchObject({
          outcome: 'full',
          carried: { readAt: at(10), proven: { incomplete: { since: at(9), bad_rows: 1 } } },
        });
        expect(read.carried?.rows).toHaveLength(199);
        const same = await runAt(bucket, 11, [adapter(SOURCE, [], { rows: knowing })]);
        expect(same).toMatchObject({ outcome: 'not_modified', carried: { readAt: at(11) } });
        expect(same.carried?.snapshot.fetched_at).toBe(at(10));
      });

      it('does with a row no status is true of, which it names by a hash alone', async () => {
        const bucket = await windowBucket();
        const [first] = names('Fixture', 3);
        // The list has the first and says nothing true of them.
        const without = (raw: Uint8Array) => {
          const { rows, ...rest } = parseNames(raw);
          return {
            ...rest,
            rows: rows.filter(({ row }) => row.name !== first),
            unstated: rows
              .filter(({ row }) => row.name === first)
              .map(({ row }) => ({
                electionDate: row.election_date,
                officeText: row.office_text,
                rawName: row.name,
              })),
          };
        };
        const run = async (hour: number, count: number) =>
          (
            await runAt(bucket, hour, [
              adapter(SOURCE, [body(names('Fixture', 3).slice(-count))], { rows: without }),
            ])
          ).carried;
        const { row } = fixtureParsedFiling({ name: first ?? '' });
        const key = filingKey({
          state: 'ZZ',
          source: SOURCE,
          electionDate: row.election_date,
          officeText: row.office_text,
          rawName: row.name,
        });
        const all = await run(9, 3);
        expect(all?.rows).toHaveLength(2);
        expect(all?.proven).toMatchObject({ complete: true, unstated: [filingHash(key)] });
        expect(JSON.stringify(all?.snapshot)).not.toContain('Fixture 00');
        // Once the list drops them they are missing like anyone else.
        expect((await run(10, 2))?.proven.unstated).toEqual([]);
      });

      it('never does of a source that lists only its latest filings', async () => {
        const bucket = await windowBucket();
        for (const id of ['fec-f2', 'ok-filings']) {
          const ctx = filingsRunContext({ bucket, now: at(9), runId: `run-${id}` });
          await runFilings(ctx, { ...RUN, sources: [id], adapters: [adapter(id, [LIST])] });
          const { sources } = await readStateFilings(ctx, 'ZZ');
          // Nor is anyone told that it does not.
          expect(sources.find((each) => each.snapshot.source === id)?.proven).toEqual({
            complete: false,
            incomplete: null,
            unstated: [],
          });
        }
      });

      it('is not known of a snapshot written before this was recorded', async () => {
        const bucket = await readOnce();
        const key = sourceFileKey('ZZ', SOURCE, 'snapshot');
        const { complete, ...older } = (await bucket.getJson(key, SourceSnapshotSchema)) ?? {};
        expect(complete).toBe(true);
        const read = await lastReadOf(bucket, older as SourceSnapshot, new Date(at(10)));
        expect(read).toEqual({ at: at(9), complete: false });
      });
    });

    it('is not one later than now, which a clock ahead of this one wrote', async () => {
      const bucket = await readOnce();
      const snapshot = await readSourceSnapshot(bucket, 'ZZ', SOURCE);
      if (snapshot === null) throw new Error('no snapshot');
      await writeLastRead(bucket, SOURCE, {
        readAt: at(20),
        rawSha256: snapshot.raw_sha256,
        complete: true,
      });
      expect((await lastReadOf(bucket, snapshot, new Date(at(12)))).at).toBe(at(9));
      expect((await lastReadOf(bucket, snapshot, new Date(at(21)))).at).toBe(at(20));
    });

    it('is the time of the source in the hourly filings edition', async () => {
      const bucket = await readOnce();
      await runAt(bucket, 10, [adapter(SOURCE, [])]);
      await bucket.putJson(
        bucketKeys.loaderInfo(),
        { schema_version: 1, schema_revision: LOADER_SCHEMA_REVISION, updated_at: at(9) },
        LoaderInfoSchema,
      );
      await writePublished(bucket, {});
      const { outcome } = await runAt(bucket, 11, [adapter(SOURCE, [])]);
      expect(outcome).toBe('not_modified');
      const key = bucket.keys().find((each) => /^bundles\/.*-filings\/manifest\.json$/.test(each));
      const manifest = await bucket.getJson(key ?? '', BundleManifestSchema);
      expect(manifest?.filing_sources).toEqual([
        { source: SOURCE, state: 'ZZ', snapshot: 'full', fetched_at: at(11), rows: 2 },
      ]);
      expect(manifest?.checks).toContainEqual({
        name: `filings_read:${SOURCE}:ZZ`,
        passed: true,
        detail: 'complete',
      });
    });
  });

  it('not modified writes nothing under stage-out and records the attempt', async () => {
    const bucket = await windowBucket();
    const result = await runFilings(filingsRunContext({ bucket, now: NOW }), {
      ...RUN,
      adapters: [adapter('zz-alpha', [])],
    });
    expect(result.outcomes[0]).toMatchObject({ outcome: 'not_modified', changed: false });
    expect(result.exitCode).toBe(0);
    expect(bucket.keys().filter((key) => key.startsWith('stage-out/s08-filings/'))).toEqual([]);
    expect((await readAttempts(bucket))['zz-alpha']).toEqual({
      state: 'ZZ',
      attempted_at: NOW,
      outcome: 'not_modified',
    });
  });

  it('a full snapshot writes rows, facts, the record and the meta last', async () => {
    const store = await windowBucket();
    await runFilings(filingsRunContext({ bucket: store, now: NOW, runId: 'run-one' }), {
      ...RUN,
      adapters: [adapter('zz-beta', [body(['Beta Fixture'])])],
    });
    const betaRows = await store.getBytes(sourceFileKey('ZZ', 'zz-beta', 'rows'));
    const { bucket, writes } = recording(store);
    const result = await runFilings(filingsRunContext({ bucket, now: NOW, runId: 'run-two' }), {
      ...RUN,
      adapters: [adapter('zz-alpha', [body(['Zed Fixture', 'Émile Fixture', 'Adam Fixture'])])],
    });
    expect(result.outcomes[0]).toMatchObject({
      outcome: 'full',
      rows: 3,
      errors: 0,
      changed: true,
    });
    const finals = writes.filter(
      (key) => key.startsWith('stage-out/s08-filings/ZZ/') && !key.includes('.part-'),
    );
    expect(finals).toEqual([
      sourceFileKey('ZZ', 'zz-alpha', 'rows'),
      sourceFileKey('ZZ', 'zz-alpha', 'facts'),
      sourceFileKey('ZZ', 'zz-alpha', 'snapshot'),
      bucketKeys.stageMeta('s08-filings', 'ZZ'),
    ]);
    expect(store.keys().some((key) => key.includes('.part-'))).toBe(false);
    // Byte order of UTF-8: 'Z' before 'É'.
    expect((await rowsOf(store, 'zz-alpha')).map((row) => row.raw.name)).toEqual([
      'Adam Fixture',
      'Zed Fixture',
      'Émile Fixture',
    ]);
    const meta = StageMetaSchema.parse(
      await store.getJson(bucketKeys.stageMeta('s08-filings', 'ZZ'), StageMetaSchema),
    );
    expect(meta.files.map((file) => file.name)).toEqual([
      metaFileName('zz-alpha', 'rows'),
      metaFileName('zz-alpha', 'facts'),
      metaFileName('zz-alpha', 'snapshot'),
      metaFileName('zz-beta', 'rows'),
      metaFileName('zz-beta', 'facts'),
      metaFileName('zz-beta', 'snapshot'),
    ]);
    expect(await store.getBytes(sourceFileKey('ZZ', 'zz-beta', 'rows'))).toEqual(betaRows);
    expect(meta.checks.map((check) => check.name)).toEqual([
      'filings_snapshot:zz-alpha',
      'filings_snapshot:zz-beta',
      'personal_data:zz-alpha',
      'personal_data:zz-beta',
    ]);
    expect(meta.checks[0]?.detail).toBe('rows 3, errors 0');
  });

  it('the one-percent rule', async () => {
    const run = async (lines: readonly string[], published: number | null) => {
      const bucket = await windowBucket();
      if (published !== null) {
        await writePublished(bucket, {
          'zz-alpha': {
            state: 'ZZ',
            rows: published,
            rows_sha256: 'b'.repeat(64),
            version: '20270503T092900Z-filings',
            published_at: NOW,
          },
        });
      }
      const result = await runFilings(filingsRunContext({ bucket, now: NOW }), {
        ...RUN,
        adapters: [adapter('zz-alpha', [body(lines)])],
      });
      return result.outcomes[0];
    };
    expect(await run([...names('Fixture', 100), 'ERROR'], null)).toMatchObject({
      outcome: 'full',
      rows: 100,
      errors: 1,
    });
    expect(await run([...names('Fixture', 100), 'ERROR', 'ERROR'], null)).toMatchObject({
      outcome: 'none',
      reason: 'parse_errors',
    });
    expect(await run([], null)).toMatchObject({ outcome: 'none', reason: 'empty' });
    expect(await run([], 3)).toMatchObject({ outcome: 'none', reason: 'empty' });
    expect(await run([], 0)).toMatchObject({ outcome: 'full', rows: 0 });
  });

  it('a list whose every record the adapter withheld by its rules is full, not empty', () => {
    expect(snapshotStatus({ rows: 0, errors: 0, previousRows: 3, withheld: 66 })).toEqual({
      snapshot: 'full',
    });
    expect(snapshotStatus({ rows: 0, errors: 0, previousRows: null, withheld: 1 })).toEqual({
      snapshot: 'full',
    });
    expect(snapshotStatus({ rows: 0, errors: 0, previousRows: 3, withheld: 0 })).toEqual({
      snapshot: 'none',
      reason: 'empty',
    });
    expect(snapshotStatus({ rows: 0, errors: 1, previousRows: 3, withheld: 66 })).toEqual({
      snapshot: 'none',
      reason: 'parse_errors',
    });
  });

  it('a short list under 100 rows with one bad row publishes as a partial snapshot, which proves nobody absent', async () => {
    expect(snapshotStatus({ rows: 5, errors: 1, previousRows: null })).toEqual({
      snapshot: 'partial',
    });
    expect(snapshotStatus({ rows: 98, errors: 1, previousRows: null })).toEqual({
      snapshot: 'partial',
    });
    expect(snapshotStatus({ rows: 99, errors: 1, previousRows: null })).toEqual({
      snapshot: 'full',
    });
    // Two bad rows in a short list still fail as parse_errors.
    expect(snapshotStatus({ rows: 5, errors: 2, previousRows: null })).toEqual({
      snapshot: 'none',
      reason: 'parse_errors',
    });
    // Zero valid rows with one bad row still fails as parse_errors.
    expect(snapshotStatus({ rows: 0, errors: 1, previousRows: null })).toEqual({
      snapshot: 'none',
      reason: 'parse_errors',
    });

    const bucket = await windowBucket();
    await bucket.putJson(
      bucketKeys.loaderInfo(),
      { schema_version: 1, schema_revision: 3, updated_at: '2027-05-01T00:00:00.000Z' },
      LoaderInfoSchema,
    );
    const result = await runFilings(filingsRunContext({ bucket, now: NOW, runId: 'run-partial' }), {
      ...RUN,
      writerRevision: 3,
      adapters: [adapter('zz-alpha', [body(['Fixture One', 'Fixture Two', 'ERROR'])])],
    });
    expect(result.exitCode).toBe(0);
    expect(result.outcomes[0]).toMatchObject({
      source: 'zz-alpha',
      outcome: 'partial',
      rows: 2,
      errors: 1,
      changed: true,
    });
    expect(result.changedSources).toEqual(['zz-alpha']);
    const snapshot = await bucket.getJson(
      sourceFileKey('ZZ', 'zz-alpha', 'snapshot'),
      SourceSnapshotSchema,
    );
    expect(snapshot).toMatchObject({ snapshot: 'full', complete: false, incomplete_since: NOW });
    expect(snapshot?.rows).toBe(2);
    expect(snapshot?.parse_errors).toBe(1);
    expect(result.publication.status).toBe('published');
    if (result.publication.status === 'published') {
      const manifest = await bucket.getJson(
        bucketKeys.bundleFile(result.publication.version, 'manifest.json'),
        BundleManifestSchema,
      );
      expect(manifest?.filing_sources).toEqual([
        expect.objectContaining({
          source: 'zz-alpha',
          state: 'ZZ',
          snapshot: 'full',
          rows: 2,
        }),
      ]);
      expect(filingsReadOf(manifest?.checks ?? [], 'zz-alpha', 'ZZ')).toEqual({
        complete: false,
        incomplete: { since: NOW, bad_rows: 1 },
        unstated: [],
      });
    }
  });

  it('a format error is none and keeps the last good output', async () => {
    const bucket = await windowBucket();
    await runFilings(filingsRunContext({ bucket, now: NOW, runId: 'run-one' }), {
      ...RUN,
      adapters: [adapter('zz-alpha', [body(['Fixture Person'])])],
    });
    const good = await bucket.getBytes(sourceFileKey('ZZ', 'zz-alpha', 'rows'));
    expect(good).not.toBeNull();
    const failing = adapter('zz-alpha', [body(['<html>'])], {
      rows: () => {
        throw new FilingFormatError('fixture');
      },
    });
    const result = await runFilings(filingsRunContext({ bucket, now: NOW, runId: 'run-two' }), {
      ...RUN,
      adapters: [failing],
    });
    expect(result.outcomes[0]).toMatchObject({ outcome: 'none', reason: 'format' });
    expect(result.exitCode).toBe(1);
    expect(await bucket.getBytes(sourceFileKey('ZZ', 'zz-alpha', 'rows'))).toEqual(good);
    expect(bucket.keys()).toContain(bucketKeys.stageFailed('s08-filings', 'ZZ', 'run-two'));
    expect((await readAttempts(bucket))['zz-alpha']?.outcome).toBe('none');
  });

  it('a source that last failed is fetched without the previous snapshot', async () => {
    const bucket = await windowBucket();
    const seen: (string | null)[] = [];
    const watching = fakeAdapter({
      id: 'zz-alpha',
      state: 'ZZ',
      class: 'single_file',
      conditional: true,
      bodies: [],
      rows: (raw) => parseNames(raw),
      fetch(ctx) {
        seen.push(ctx.previous?.url ?? null);
        return Promise.reject(new FilingFetchError('challenge'));
      },
    });
    await runFilings(filingsRunContext({ bucket, now: NOW }), {
      ...RUN,
      adapters: [adapter('zz-alpha', [body(['Fixture Person'])])],
    });
    await runFilings(filingsRunContext({ bucket, now: NOW }), { ...RUN, adapters: [watching] });
    await runFilings(filingsRunContext({ bucket, now: NOW }), { ...RUN, adapters: [watching] });
    expect(seen).toEqual(['https://example.test/fixture-list', null]);
  });

  it('personal data blocks the snapshot', async () => {
    const bucket = await windowBucket();
    const result = await runFilings(filingsRunContext({ bucket, now: NOW }), {
      ...RUN,
      adapters: [adapter('zz-alpha', [body(['Fixture Person', 'Fixture 919-555-0100'])])],
    });
    expect(result.outcomes[0]).toMatchObject({ outcome: 'none', reason: 'personal_data' });
    expect(bucket.keys()).not.toContain(sourceFileKey('ZZ', 'zz-alpha', 'rows'));
  });

  it('duplicate keys count as errors', async () => {
    const bucket = await windowBucket();
    const lines = [...names('Fixture', 150), 'Fixture 007'];
    const result = await runFilings(filingsRunContext({ bucket, now: NOW }), {
      ...RUN,
      adapters: [adapter('zz-alpha', [body(lines)])],
    });
    expect(result.outcomes[0]).toMatchObject({ outcome: 'full', rows: 150, errors: 1 });
    expect(await rowsOf(bucket, 'zz-alpha')).toHaveLength(150);
  });

  it('change detection', async () => {
    const lines = names('Fixture', 3);
    const rows = buildFilingRows({ id: 'zz-alpha', state: 'ZZ' }, parseNames(body(lines))).rows;
    const published = async (bucket: DataBucket) => {
      await writePublished(bucket, {
        'zz-alpha': {
          state: 'ZZ',
          rows: 3,
          rows_sha256: rowsSha256(rows),
          version: '20270503T092900Z-filings',
          published_at: NOW,
        },
      });
    };
    const same = await windowBucket();
    await published(same);
    const unchanged = await runFilings(filingsRunContext({ bucket: same, now: NOW }), {
      ...RUN,
      adapters: [adapter('zz-alpha', [body(lines)])],
    });
    expect(unchanged.outcomes[0]).toMatchObject({ outcome: 'full', changed: false });
    expect(unchanged.changedSources).toEqual([]);

    const other = await windowBucket();
    await published(other);
    const changed = await runFilings(filingsRunContext({ bucket: other, now: NOW }), {
      ...RUN,
      adapters: [
        adapter('zz-alpha', [body(lines)], { rows: (raw) => parseNames(raw, 'withdrawn') }),
      ],
    });
    expect(changed.outcomes[0]).toMatchObject({ outcome: 'full', changed: true });
    expect(changed.changedSources).toEqual(['zz-alpha']);
  });

  it('one failing source does not stop another', async () => {
    const bucket = await windowBucket();
    const refused = fakeAdapter({
      id: 'zz-alpha',
      state: 'ZZ',
      class: 'single_file',
      conditional: true,
      bodies: [],
      rows: (raw) => parseNames(raw),
      fetch: () => Promise.reject(new FilingFetchError('challenge')),
    });
    const result = await runFilings(filingsRunContext({ bucket, now: NOW }), {
      ...RUN,
      adapters: [adapter('zz-beta', [body(['Fixture Person'])]), refused],
    });
    expect(result.outcomes.map((o) => [o.source, o.outcome, o.reason])).toEqual([
      ['zz-alpha', 'none', 'challenge'],
      ['zz-beta', 'full', null],
    ]);
    expect(result.exitCode).toBe(1);
  });

  describe('a source the pipeline may never fetch (D-1005)', () => {
    const refusing = (id: string, reason: 'disallowed' | 'challenge' | 'fetch_failed') =>
      fakeAdapter({
        id,
        state: 'ZZ',
        class: 'single_file',
        conditional: true,
        bodies: [],
        rows: (raw) => parseNames(raw),
        fetch: () => Promise.reject(new FilingFetchError(reason)),
      });

    it('its refusal is left for local collection and does not fail the run', async () => {
      const { log, lines } = captureLogger();
      const bucket = await windowBucket();
      const result = await runFilings(filingsRunContext({ bucket, now: NOW, log }), {
        ...RUN,
        adapters: [
          adapter('zz-beta', [body(['Fixture Person'])]),
          refusing('zz-local', 'disallowed'),
        ],
        localOnly: new Set(['zz-local']),
        // As a state job of the schedule runs it: the run publishes once, after every job.
        publish: false,
      });
      expect(result.outcomes.map((o) => [o.source, o.outcome, o.reason])).toEqual([
        ['zz-beta', 'full', null],
        ['zz-local', 'none', 'disallowed'],
      ]);
      expect(result.exitCode).toBe(0);
      const events = lines.map((line) => line.parsed.event);
      expect(events).toContain('filings.source_local_only');
      expect(events).not.toContain('filings.source_failed');
    });

    it('a challenge or a failed fetch of a source CI may fetch still fails the run', async () => {
      for (const reason of ['challenge', 'fetch_failed'] as const) {
        const bucket = await windowBucket();
        const result = await runFilings(filingsRunContext({ bucket, now: NOW }), {
          ...RUN,
          adapters: [refusing('zz-local', 'disallowed'), refusing('zz-remote', reason)],
          localOnly: new Set(['zz-local']),
        });
        expect(result.outcomes.map((o) => [o.source, o.reason])).toEqual([
          ['zz-local', 'disallowed'],
          ['zz-remote', reason],
        ]);
        expect(result.exitCode).toBe(1);
      }
    });

    it('a refusal of a source CI may fetch, or a failed fetch of a local one, still fails', async () => {
      const cases = [
        { adapter: refusing('zz-remote', 'disallowed'), localOnly: new Set(['zz-local']) },
        { adapter: refusing('zz-local', 'fetch_failed'), localOnly: new Set(['zz-local']) },
        { adapter: refusing('zz-local', 'disallowed'), localOnly: undefined },
      ];
      for (const entry of cases) {
        const bucket = await windowBucket();
        const result = await runFilings(filingsRunContext({ bucket, now: NOW }), {
          ...RUN,
          adapters: [entry.adapter],
          ...(entry.localOnly === undefined ? {} : { localOnly: entry.localOnly }),
        });
        expect(result.exitCode).toBe(1);
      }
    });

    it('maps ForbiddenHostError to disallowed so manual/forbidden localOnly adapters do not fail the run', async () => {
      const bucket = await windowBucket();
      const forbiddenAdapter = fakeAdapter({
        id: 'zz-manual-forbidden',
        state: 'ZZ',
        class: 'single_file',
        conditional: false,
        bodies: [],
        rows: (raw) => parseNames(raw),
        fetch: () => Promise.reject(new ForbiddenHostError('forbidden.example.test')),
      });
      const result = await runFilings(filingsRunContext({ bucket, now: NOW }), {
        ...RUN,
        adapters: [forbiddenAdapter],
        localOnly: new Set(['zz-manual-forbidden']),
        publish: false,
      });
      expect(result.outcomes.map((o) => [o.source, o.outcome, o.reason])).toEqual([
        ['zz-manual-forbidden', 'none', 'disallowed'],
      ]);
      expect(result.exitCode).toBe(0);
    });

    it('skips future-window adapters before opensOn unless explicitly forced', () => {
      const open = { states: new Set(['ZZ']), jurisdictions: new Set<string>() };
      const futureAdapter = { id: 'zz-future-2028', state: 'ZZ', opensOn: '2028-01-03' };
      expect(
        dueReason({
          adapter: futureAdapter,
          jurisdictionKey: null,
          open,
          now: new Date('2026-12-31T09:29:00.000Z'),
          forced: false,
          planned: new Set(['zz-future-2028']),
        }),
      ).toBeNull();
      expect(
        dueReason({
          adapter: futureAdapter,
          jurisdictionKey: null,
          open,
          now: new Date('2028-01-03T09:29:00.000Z'),
          forced: false,
          planned: null,
        }),
      ).toBe('window');
      expect(
        dueReason({
          adapter: futureAdapter,
          jurisdictionKey: null,
          open,
          now: new Date('2026-12-31T09:29:00.000Z'),
          forced: true,
          planned: null,
        }),
      ).toBe('forced');
    });
  });

  describe('a list the source answers with no one on it', () => {
    /** A body of no records, read by an adapter that vouches (or not) for its known shape. */
    const answering = (id: string, listedEmpty: boolean) =>
      adapter(id, [body([])], {
        rows: (raw) => ({ ...parseNames(raw), ...(listedEmpty ? { listedEmpty: true } : {}) }),
      });

    it('is recorded none (empty) and does not fail the run', async () => {
      const { log, lines } = captureLogger();
      const bucket = await windowBucket();
      const result = await runFilings(
        filingsRunContext({ bucket, now: NOW, runId: 'run-empty', log }),
        {
          ...RUN,
          adapters: [adapter('zz-beta', [body(['Fixture Person'])]), answering('zz-alpha', true)],
          publish: false,
        },
      );
      expect(result.outcomes.map((o) => [o.source, o.outcome, o.reason, o.rows])).toEqual([
        ['zz-alpha', 'none', 'empty', 0],
        ['zz-beta', 'full', null, 1],
      ]);
      expect(result.exitCode).toBe(0);
      // Recorded like any `none`: no rows written, the attempt and the reason kept.
      expect(bucket.keys()).not.toContain(sourceFileKey('ZZ', 'zz-alpha', 'rows'));
      expect((await readAttempts(bucket))['zz-alpha']?.outcome).toBe('none');
      expect(
        await bucket.getJson(
          bucketKeys.stageFailed('s08-filings', 'ZZ', 'run-empty'),
          SourceFailureSchema,
        ),
      ).toMatchObject({ source: 'zz-alpha', reason: 'empty' });
      const record = await readRunRecord(bucket, 'run-empty', 'ZZ');
      expect(record?.sources.find((s) => s.source === 'zz-alpha')).toMatchObject({
        outcome: 'none',
        reason: 'empty',
      });
      const events = lines.map((line) => line.parsed.event);
      expect(events).toContain('filings.source_empty');
      expect(events).not.toContain('filings.source_failed');
    });

    it('once a published snapshot had no rows, it is full as before', async () => {
      const bucket = await windowBucket();
      await writePublished(bucket, {
        'zz-alpha': {
          state: 'ZZ',
          rows: 0,
          rows_sha256: 'b'.repeat(64),
          version: '20270503T092900Z-filings',
          published_at: NOW,
        },
      });
      const result = await runFilings(filingsRunContext({ bucket, now: NOW }), {
        ...RUN,
        adapters: [answering('zz-alpha', true)],
        publish: false,
      });
      expect(result.outcomes[0]).toMatchObject({ outcome: 'full', rows: 0 });
      expect(result.exitCode).toBe(0);
    });

    it('zero rows the adapter does not vouch for still fail the run', async () => {
      const { log, lines } = captureLogger();
      const bucket = await windowBucket();
      const result = await runFilings(filingsRunContext({ bucket, now: NOW, log }), {
        ...RUN,
        adapters: [answering('zz-alpha', false)],
        publish: false,
      });
      expect(result.outcomes[0]).toMatchObject({ outcome: 'none', reason: 'empty' });
      expect(result.exitCode).toBe(1);
      const events = lines.map((line) => line.parsed.event);
      expect(events).toContain('filings.source_failed');
      expect(events).not.toContain('filings.source_empty');
    });

    it('a changed format beside an empty list still fails the run', async () => {
      const bucket = await windowBucket();
      const changed = adapter('zz-beta', [body(['<html>'])], {
        rows: () => {
          throw new FilingFormatError('fixture');
        },
      });
      const result = await runFilings(filingsRunContext({ bucket, now: NOW }), {
        ...RUN,
        adapters: [answering('zz-alpha', true), changed],
        publish: false,
      });
      expect(result.outcomes.map((o) => [o.source, o.reason])).toEqual([
        ['zz-alpha', 'empty'],
        ['zz-beta', 'format'],
      ]);
      expect(result.exitCode).toBe(1);
    });

    it('a vouched list with unreadable records is parse_errors and fails the run', async () => {
      const bucket = await windowBucket();
      const result = await runFilings(filingsRunContext({ bucket, now: NOW }), {
        ...RUN,
        adapters: [
          adapter('zz-alpha', [body(['ERROR'])], {
            rows: (raw) => ({ ...parseNames(raw), listedEmpty: true }),
          }),
        ],
        publish: false,
      });
      expect(result.outcomes[0]).toMatchObject({ outcome: 'none', reason: 'parse_errors' });
      expect(result.exitCode).toBe(1);
    });
  });

  it('an unexpected parse failure is none with parse_failed', async () => {
    const bucket = await windowBucket();
    const broken = adapter('zz-alpha', [body(['Fixture Person'])], {
      rows: () => {
        throw new TypeError('fixture');
      },
    });
    const result = await runFilings(filingsRunContext({ bucket, now: NOW }), {
      ...RUN,
      adapters: [broken],
    });
    expect(result.outcomes[0]).toMatchObject({ outcome: 'none', reason: 'parse_failed' });
  });

  it('--dry-run writes nothing and still counts', async () => {
    const bucket = await windowBucket();
    const before = bucket.keys();
    const lines = names('Fixture', 2);
    const archived = adapter('zz-alpha', [body(lines)]);
    await runFilings(filingsRunContext({ bucket, now: '2027-05-03T09:29:00.000Z' }), {
      ...RUN,
      adapters: [archived],
    });
    const stored = bucket.keys();
    const dry = filingsRunContext({
      bucket: {
        ...bucket,
        dryRun: true,
        putBytes: () => Promise.reject(new Error('no write')),
        putJson: () => Promise.reject(new Error('no write')),
      },
      now: NOW,
    });
    const result = await runFilings(dry, {
      ...RUN,
      fromArchive: true,
      dryRun: true,
      adapters: [archived],
    });
    expect(result.outcomes[0]).toMatchObject({ outcome: 'full', rows: 2 });
    expect(bucket.keys()).toEqual(stored);
    expect(stored.length).toBeGreaterThan(before.length);
  });

  it('--from-archive parses the newest archived body and fetches nothing', async () => {
    const bucket = await windowBucket();
    const first = adapter('zz-alpha', [body(['Old Fixture'])]);
    await runFilings(filingsRunContext({ bucket, now: '2027-05-03T09:29:00.000Z' }), {
      ...RUN,
      adapters: [first],
    });
    const second = adapter('zz-alpha', [body(['New Fixture'])]);
    await runFilings(filingsRunContext({ bucket, now: '2027-05-04T08:00:00.000Z' }), {
      ...RUN,
      adapters: [second],
    });
    const never = adapter('zz-alpha', []);
    const result = await runFilings(filingsRunContext({ bucket, now: NOW }), {
      ...RUN,
      fromArchive: true,
      adapters: [never],
    });
    expect(never.fetches()).toBe(0);
    expect(result.outcomes[0]).toMatchObject({ outcome: 'full', rows: 1 });
    expect((await rowsOf(bucket, 'zz-alpha')).map((row) => row.raw.name)).toEqual(['New Fixture']);

    const empty = await windowBucket();
    const none = await runFilings(filingsRunContext({ bucket: empty, now: NOW }), {
      ...RUN,
      fromArchive: true,
      adapters: [never],
    });
    expect(none.outcomes[0]).toMatchObject({ outcome: 'none', reason: 'fetch_failed' });
  });

  it('logs carry no row content', async () => {
    const marker = 'Qzmarker';
    const { log, lines } = captureLogger();
    const bucket = await windowBucket();
    await runFilings(filingsRunContext({ bucket, now: NOW, log }), {
      ...RUN,
      adapters: [
        adapter('zz-alpha', [body([`${marker} Fixture`, `${marker} 919-555-0100`])]),
        adapter('zz-beta', [body([`${marker} Person`])]),
        adapter('zz-gamma', [body([`${marker} Format`])], {
          rows: () => {
            throw new FilingFormatError(marker);
          },
        }),
      ],
    });
    const raw = lines.map((line) => line.raw).join('\n');
    expect(lines.filter((line) => line.parsed.event === 'filings.source_done')).toHaveLength(1);
    expect(lines.filter((line) => line.parsed.event === 'filings.source_failed')).toHaveLength(2);
    expect(raw).not.toContain(marker);
    expect(raw).not.toContain('Fixture County Commissioner');
    expect(raw).not.toContain('raw/filings/');
    expect(raw).not.toContain('example.test');
  });

  it('logs a sanitized errorMessage beside reason when fetch fails', async () => {
    const { log, lines } = captureLogger();
    const bucket = await windowBucket();
    const noLink = fakeAdapter({
      id: 'zz-no-link',
      state: 'ZZ',
      class: 'single_file',
      conditional: true,
      bodies: [],
      rows: (raw) => parseNames(raw),
      fetch: () =>
        Promise.reject(
          new FilingFetchError(
            'fetch_failed',
            'the page links no candidate list book at https://example.test/list?token=secret',
          ),
        ),
    });
    const result = await runFilings(
      filingsRunContext({ bucket, now: NOW, log, runId: 'msg-run' }),
      {
        ...RUN,
        adapters: [noLink],
      },
    );
    expect(result.exitCode).toBe(1);
    expect(result.outcomes[0]).toMatchObject({ outcome: 'none', reason: 'fetch_failed' });
    const failedLine = lines.find((line) => line.parsed.event === 'filings.source_failed');
    expect(failedLine?.parsed.reason).toBe('fetch_failed');
    expect(failedLine?.parsed.errorMessage).toBe(
      'the page links no candidate list book at [redacted-url]',
    );
    expect(failedLine?.raw).not.toContain('example.test');
    expect(failedLine?.raw).not.toContain('secret');

    const storedFailure = await bucket.getJson(
      bucketKeys.stageFailed('s08-filings', 'ZZ', 'msg-run'),
      SourceFailureSchema,
    );
    expect(storedFailure?.detail).toBe(
      'fetch_failed: the page links no candidate list book at [redacted-url]',
    );
  });

  it('sanitizeErrorMessage redacts URLs, bucket keys, secrets, personal data, and truncates', () => {
    expect(sanitizeErrorMessage('the page links no candidate list book')).toBe(
      'the page links no candidate list book',
    );
    expect(
      sanitizeErrorMessage('failed at https://secret.example/a raw/filings/ZZ/2027/x.csv'),
    ).toBe('failed at [redacted-url] [redacted-key]');
    expect(sanitizeErrorMessage('auth failed api_key=abc12345 bearer tok_999')).toBe(
      'auth failed [redacted] [redacted]',
    );
    expect(sanitizeErrorMessage('contact candidate@example.org for details')).toBeNull();
    expect(sanitizeErrorMessage('call 555-234-5678 for details')).toBeNull();
    const longMsg = 'x'.repeat(250);
    const truncated = sanitizeErrorMessage(longMsg);
    expect(truncated?.length).toBe(200);
    expect(truncated?.endsWith('...')).toBe(true);
  });
});

describe('the adapter registry', () => {
  it('every registered adapter has a sources entry', async () => {
    // A finance source's registrations are read from its dataset (tx-tec is one entry, kind dataset).
    const finance = new Set(FINANCE_ADAPTERS.map((entry) => entry.adapter.id));
    // A notice adapter's entry names the county and municipal election offices' hosts (8.8).
    const adapters = new Set(
      (await loadSources())
        .filter(
          (entry) =>
            entry.kind === 'adapter' ||
            (entry.kind === 'dataset' && finance.has(entry.id)) ||
            (entry.kind === 'crawl_host' && isNoticeAdapter(entry.id)),
        )
        .map((entry) => entry.id),
    );
    for (const registered of FILING_ADAPTERS) {
      expect(adapters.has(registered.id), registered.id).toBe(true);
    }
    const ids = FILING_ADAPTERS.map((registered) => registered.id);
    expect(ids).toEqual([...ids].sort());
  });
});

describe('publishing', () => {
  const R3 = { ...RUN, writerRevision: 3 } as const;

  async function withLoader(revision: number): Promise<ReturnType<typeof memoryBucket>> {
    const bucket = await windowBucket();
    await bucket.putJson(
      bucketKeys.loaderInfo(),
      { schema_version: 1, schema_revision: revision, updated_at: '2027-05-01T00:00:00.000Z' },
      LoaderInfoSchema,
    );
    return bucket;
  }

  const bundleKeys = (bucket: ReturnType<typeof memoryBucket>) =>
    bucket.keys().filter((key) => key.startsWith('bundles/') && key !== bucketKeys.loaderInfo());

  it('writes the artifact of a published bundle, and none when nothing is published', async () => {
    const bucket = await withLoader(3);
    const root = await mkdtemp(join(tmpdir(), 'filings-run-'));
    const run = (artifactDir: string) =>
      runFilings(filingsRunContext({ bucket, now: NOW }), {
        ...R3,
        adapters: [adapter('zz-alpha', [body(names('Alpha', 2)), body(names('Alpha', 2))])],
        artifactDir,
      });
    try {
      expect((await run(join(root, 'first'))).publication.status).toBe('published');
      expect(await readdir(join(root, 'first'))).toEqual(['bundles', 'promote.json']);
      expect((await run(join(root, 'second'))).publication).toEqual({ status: 'none' });
      expect(await readdir(root)).toEqual(['first']);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('changed sources are published once', async () => {
    const bucket = await withLoader(3);
    const result = await runFilings(filingsRunContext({ bucket, now: NOW }), {
      ...R3,
      adapters: [
        adapter('zz-alpha', [body(names('Alpha', 2))]),
        adapter('zz-beta', [body(names('Beta', 3))]),
      ],
    });
    expect(result.exitCode).toBe(0);
    expect(result.changedSources).toEqual(['zz-alpha', 'zz-beta']);
    expect(result.publication).toEqual({
      status: 'published',
      version: '20270504T092900Z-filings',
    });
    const version = '20270504T092900Z-filings';
    expect(bundleKeys(bucket).sort()).toEqual(
      [
        `bundles/${version}/filings.ndjson.gz`,
        `bundles/${version}/manifest.json`,
        'bundles/index/filings.json',
      ].sort(),
    );
    const manifest = await bucket.getJson(`bundles/${version}/manifest.json`, BundleManifestSchema);
    expect(manifest?.filing_sources.map((entry) => [entry.source, entry.rows])).toEqual([
      ['zz-alpha', 2],
      ['zz-beta', 3],
    ]);
    expect(manifest?.files).toHaveLength(1);
    expect(manifest?.files[0]?.rows).toBe(5);
    const published = await readPublished(bucket);
    expect(Object.keys(published)).toEqual(['zz-alpha', 'zz-beta']);
    expect(published['zz-alpha']?.version).toBe(version);
    expect(published['zz-alpha']?.rows_sha256).toBe(
      rowsSha256(
        buildFilingRows({ id: 'zz-alpha', state: 'ZZ' }, parseNames(body(names('Alpha', 2)))).rows,
      ),
    );

    // The next run finds the same rows: nothing changed, nothing published.
    const again = await runFilings(filingsRunContext({ bucket, now: '2027-05-04T10:29:00.000Z' }), {
      ...R3,
      adapters: [
        adapter('zz-alpha', [body(names('Alpha', 2))]),
        adapter('zz-beta', [body(names('Beta', 3))]),
      ],
    });
    expect(again.changedSources).toEqual([]);
    expect(again.publication).toEqual({ status: 'none' });
    expect(bundleKeys(bucket)).toHaveLength(3);
  });

  it('unchanged sources publish nothing', async () => {
    const bucket = await withLoader(3);
    const lines = names('Fixture', 3);
    await writePublished(bucket, {
      'zz-alpha': {
        state: 'ZZ',
        rows: 3,
        rows_sha256: rowsSha256(
          buildFilingRows({ id: 'zz-alpha', state: 'ZZ' }, parseNames(body(lines))).rows,
        ),
        version: '20270503T092900Z-filings',
        published_at: NOW,
      },
    });
    const before = await readPublished(bucket);
    const result = await runFilings(filingsRunContext({ bucket, now: NOW }), {
      ...R3,
      adapters: [adapter('zz-alpha', [body(lines)])],
    });
    expect(result.outcomes[0]).toMatchObject({ outcome: 'full', changed: false });
    expect(result.publication).toEqual({ status: 'none' });
    expect(bundleKeys(bucket)).toEqual([]);
    expect(await readPublished(bucket)).toEqual(before);
  });

  it('a refused publication exits 1 and leaves published.json unchanged', async () => {
    // No loader.json: the deployed loader has not said which revision it accepts.
    const bucket = await windowBucket();
    const { log, lines } = captureLogger();
    const result = await runFilings(filingsRunContext({ bucket, now: NOW, log }), {
      ...R3,
      adapters: [adapter('zz-alpha', [body(names('Alpha', 2))])],
    });
    expect(result.outcomes[0]).toMatchObject({ outcome: 'full', changed: true });
    expect(result.publication).toEqual({ status: 'refused', reason: 'loader_missing' });
    expect(result.exitCode).toBe(1);
    expect(bundleKeys(bucket)).toEqual([]);
    expect(bucket.keys()).not.toContain(bucketKeys.filingsPublished());
    const refused = lines.filter((line) => line.parsed.event === 'filings.publish_refused');
    expect(refused.map((line) => line.parsed.reason)).toEqual(['loader_missing']);

    // Published.json was not written, so the next run with a loader publishes the source.
    await bucket.putJson(
      bucketKeys.loaderInfo(),
      { schema_version: 1, schema_revision: 3, updated_at: '2027-05-04T10:00:00.000Z' },
      LoaderInfoSchema,
    );
    const next = await runFilings(filingsRunContext({ bucket, now: '2027-05-04T10:29:00.000Z' }), {
      ...R3,
      adapters: [adapter('zz-alpha', [body(names('Alpha', 2))])],
    });
    expect(next.publication).toMatchObject({ status: 'published' });
    expect(next.exitCode).toBe(0);
  });

  it('--dry-run publishes nothing', async () => {
    const bucket = await withLoader(3);
    const archived = adapter('zz-alpha', [body(names('Alpha', 2))]);
    // A first run at revision 2 stores the body without publishing it.
    await runFilings(filingsRunContext({ bucket, now: '2027-05-03T09:29:00.000Z' }), {
      ...RUN,
      writerRevision: 2,
      adapters: [archived],
    });
    const stored = bucket.keys();
    const dry = filingsRunContext({
      bucket: {
        ...bucket,
        dryRun: true,
        putBytes: () => Promise.reject(new Error('no write')),
        putJson: () => Promise.reject(new Error('no write')),
      },
      now: NOW,
    });
    const result = await runFilings(dry, {
      ...R3,
      fromArchive: true,
      dryRun: true,
      adapters: [archived],
    });
    expect(result.outcomes[0]).toMatchObject({ outcome: 'full', changed: true });
    expect(result.publication).toEqual({ status: 'none' });
    expect(result.exitCode).toBe(0);
    expect(bucket.keys()).toEqual(stored);
    expect(bundleKeys(bucket)).toEqual([]);
  });

  it('below revision 3 changed sources are kept, not published, and the run exits 0', async () => {
    const bucket = await withLoader(2);
    const { log, lines } = captureLogger();
    const result = await runFilings(filingsRunContext({ bucket, now: NOW, log }), {
      ...RUN,
      writerRevision: 2,
      adapters: [
        adapter('zz-alpha', [body(names('Alpha', 2))]),
        adapter('zz-beta', [body(names('Beta', 1))]),
      ],
    });
    expect(result.exitCode).toBe(0);
    expect(result.changedSources).toEqual(['zz-alpha', 'zz-beta']);
    expect(result.publication).toEqual({ status: 'deferred' });
    expect(bundleKeys(bucket)).toEqual([]);
    expect(bucket.keys()).not.toContain(bucketKeys.filingsPublished());
    const deferred = lines.filter((line) => line.parsed.event === 'filings.publish_deferred');
    expect(deferred.map((line) => line.parsed)).toEqual([
      expect.objectContaining({ level: 'info', revision: 2, changedSources: 2 }),
    ]);
    // The rows wait in the stage output; the next run's body is the same, so the list is not
    // modified, and the rows still differ from their last publication.
    expect(await rowsOf(bucket, 'zz-alpha')).toHaveLength(2);
    const next = await runFilings(filingsRunContext({ bucket, now: '2027-05-04T10:29:00.000Z' }), {
      ...RUN,
      writerRevision: 2,
      adapters: [adapter('zz-alpha', [body(names('Alpha', 2))])],
    });
    expect(next.outcomes[0]).toMatchObject({ outcome: 'not_modified' });
    expect(next.changedSources).toEqual([]);
    expect(next.publication).toEqual({ status: 'deferred' });
  });
});

describe('a national source', () => {
  const MONDAY = '2027-05-03T09:29:00.000Z';
  // These runs write the files of all 51 states; a slow runner gets more than the default time.
  const NATIONAL_TIMEOUT_MS = 30_000;

  /** A national adapter (`state` US): each fetch stores one body, and `rows` parses it. */
  function national(
    rows: () => ParseResult,
    fetch?: () => Promise<never>,
  ): FilingAdapter & { fetches(): number } {
    let calls = 0;
    return {
      id: 'fec',
      state: 'US',
      class: 'single_file',
      conditional: false,
      coversLocalOffices: false,
      fetches: () => calls,
      async fetch(ctx) {
        calls += 1;
        if (fetch !== undefined) {
          return fetch();
        }
        return putRawSnapshot(ctx.run.bucket, {
          state: 'US',
          source: 'fec',
          now: ctx.run.now,
          ext: 'txt',
          body: Buffer.from(`fixture body ${String(calls)}`),
          url: FIXTURE_LIST_URL,
          status: 200,
        });
      },
      parse: () => rows(),
    };
  }

  const stateRows = (...states: string[]): ParseResult => ({
    rows: states.map((state, i) =>
      fixtureParsedFiling({ name: `Fixture Person ${String(i)}`, jurisdiction_text: state }),
    ),
    errors: 0,
    partyLabels: [],
    statusLabels: [],
  });

  async function stateFile(bucket: DataBucket, state: string): Promise<string[]> {
    const bytes = await bucket.getBytes(sourceFileKey(state, 'fec', 'rows'));
    expect(bytes, state).not.toBeNull();
    return gunzipSync(bytes ?? new Uint8Array())
      .toString('utf8')
      .split('\n')
      .filter((line) => line !== '')
      .map((line) => BFilingSchema.parse(JSON.parse(line)).state);
  }

  it(
    'a national source is written per state',
    async () => {
      const bucket = memoryBucket();
      const result = await runFilings(filingsRunContext({ bucket, now: MONDAY }), {
        ...RUN,
        adapters: [national(() => stateRows('NC', 'WA', 'NC'))],
      });
      expect(result.outcomes[0]).toMatchObject({
        source: 'fec',
        state: 'US',
        outcome: 'full',
        rows: 3,
      });
      expect(await stateFile(bucket, 'NC')).toEqual(['NC', 'NC']);
      expect(await stateFile(bucket, 'WA')).toEqual(['WA']);
      expect(NATIONAL_ROW_STATES).toHaveLength(51);
      for (const state of NATIONAL_ROW_STATES) {
        if (state !== 'NC' && state !== 'WA') {
          expect(await stateFile(bucket, state)).toEqual([]);
        }
        const meta = await bucket.getJson(
          bucketKeys.stageMeta('s08-filings', state),
          StageMetaSchema,
        );
        expect(meta?.files.map((file) => file.name)).toEqual(['fec', 'fec_facts', 'fec_snapshot']);
        expect(meta?.files.find((file) => file.name === 'fec_facts')?.rows).toBe(0);
      }
      const nc = await bucket.getJson(sourceFileKey('NC', 'fec', 'snapshot'), SourceSnapshotSchema);
      expect(nc).toMatchObject({ state: 'NC', rows: 2 });
      // One attempt for the source, as the national state.
      expect((await readAttempts(bucket))['fec']).toMatchObject({ state: 'US', outcome: 'full' });
      expect(bucket.keys().some((key) => key.startsWith('stage-out/s08-filings/US/'))).toBe(false);
    },
    NATIONAL_TIMEOUT_MS,
  );

  it('a national row needs a state', () => {
    const built = buildFilingRows({ id: 'fec', state: 'US' }, stateRows('NC', 'PR', 'Texas', 'DC'));
    expect(built.rows.map((row) => row.state)).toEqual(['NC', 'DC']);
    expect(built.dropped).toBe(2);
    // The key is built with the row's state.
    for (const row of built.rows) {
      expect(row.source_key).toBe(
        filingKey({
          state: row.state,
          source: 'fec',
          electionDate: row.raw.election_date,
          officeText: row.raw.office_text,
          rawName: row.raw.name,
        }),
      );
    }
  });

  it(
    'a national row needs a state: dropped rows are counted in errors',
    async () => {
      const bucket = memoryBucket();
      const rows = (): ParseResult => {
        const good = stateRows(...Array.from({ length: 300 }, () => 'NC'));
        return { ...good, rows: [...good.rows, ...stateRows('PR', 'Texas').rows] };
      };
      const result = await runFilings(filingsRunContext({ bucket, now: MONDAY }), {
        ...RUN,
        adapters: [national(rows)],
      });
      expect(result.outcomes[0]).toMatchObject({ outcome: 'full', rows: 300, errors: 2 });
      expect(await stateFile(bucket, 'NC')).toHaveLength(300);
    },
    NATIONAL_TIMEOUT_MS,
  );

  it(
    'a refused national fetch changes no state',
    async () => {
      const bucket = memoryBucket();
      await runFilings(filingsRunContext({ bucket, now: MONDAY }), {
        ...RUN,
        adapters: [national(() => stateRows('NC'))],
      });
      const before = new Map<string, Uint8Array | null>();
      for (const state of NATIONAL_ROW_STATES) {
        for (const key of [
          sourceFileKey(state, 'fec', 'rows'),
          sourceFileKey(state, 'fec', 'snapshot'),
          bucketKeys.stageMeta('s08-filings', state),
        ]) {
          before.set(key, await bucket.getBytes(key));
        }
      }
      const refused = national(
        () => stateRows('NC'),
        () => Promise.reject(new FilingFetchError('disallowed')),
      );
      const result = await runFilings(
        filingsRunContext({ bucket, now: '2027-05-10T09:29:00.000Z', runId: 'refused-run' }),
        { ...RUN, adapters: [refused] },
      );
      expect(result.outcomes[0]).toMatchObject({ outcome: 'none', reason: 'disallowed' });
      expect(result.exitCode).toBe(1);
      const failed = await bucket.getJson(
        bucketKeys.stageFailed('s08-filings', 'US', 'refused-run'),
        SourceFailureSchema,
      );
      expect(failed).toMatchObject({ state: 'US', source: 'fec', reason: 'disallowed' });
      for (const [key, bytes] of before) {
        expect(await bucket.getBytes(key), key).toEqual(bytes);
      }
    },
    NATIONAL_TIMEOUT_MS,
  );

  it('the FEC is due on the 09:29 run every day', () => {
    const fec = national(() => stateRows());
    const due = (now: string) =>
      dueReason({
        adapter: fec,
        jurisdictionKey: null,
        open: NO_WINDOW,
        now: new Date(now),
        forced: false,
        planned: null,
      });
    expect(due('2027-06-07T09:29:00.000Z')).toBe('daily');
    expect(due('2027-06-08T09:29:00.000Z')).toBe('daily');
    expect(due('2027-06-08T10:29:00.000Z')).toBeNull();
  });

  it(
    'a changed national source is published once, with an entry in every state',
    async () => {
      const bucket = memoryBucket();
      await bucket.putJson(
        bucketKeys.loaderInfo(),
        { schema_version: 1, schema_revision: 3, updated_at: '2027-05-01T00:00:00.000Z' },
        LoaderInfoSchema,
      );
      const result = await runFilings(filingsRunContext({ bucket, now: MONDAY }), {
        ...RUN,
        writerRevision: 3,
        adapters: [national(() => stateRows('NC', 'WA'))],
      });
      expect(result.publication).toEqual({
        status: 'published',
        version: '20270503T092900Z-filings',
      });
      const manifest = await bucket.getJson(
        'bundles/20270503T092900Z-filings/manifest.json',
        BundleManifestSchema,
      );
      expect(manifest?.filing_sources).toHaveLength(51);
      expect(manifest?.states).toEqual(NATIONAL_ROW_STATES);
      expect(
        manifest?.filing_sources
          .filter((entry) => entry.rows > 0)
          .map((entry) => [entry.source, entry.state, entry.snapshot, entry.rows]),
      ).toEqual([
        ['fec', 'NC', 'full', 1],
        ['fec', 'WA', 'full', 1],
      ]);
      expect((await readPublished(bucket))['fec']).toMatchObject({ state: 'US', rows: 2 });
      // The same rows the next week change nothing.
      const again = await runFilings(
        filingsRunContext({ bucket, now: '2027-05-10T09:29:00.000Z' }),
        {
          ...RUN,
          writerRevision: 3,
          adapters: [national(() => stateRows('NC', 'WA'))],
        },
      );
      expect(again.changedSources).toEqual([]);
      expect(again.publication).toEqual({ status: 'none' });
    },
    NATIONAL_TIMEOUT_MS,
  );
});

describe('daily due-source plan, individual receipts, overdue carryover, and alerts', () => {
  it('persists due sources with stable identity before dispatch, carries overdue eligible sources past 09 UTC, preserves honest snapshot evidence, alerts even after publish, and closes only on comparable read or reviewed retirement', async () => {
    const bucket = memoryBucket();
    await bucket.putJson(
      bucketKeys.loaderInfo(),
      { schema_version: 1, schema_revision: 3, updated_at: '2027-05-01T00:00:00.000Z' },
      LoaderInfoSchema,
    );

    const priorEvidenceAt = '2027-06-07T09:29:00.000Z';
    const day = '2027-06-08';
    const morning = new Date(`${day}T09:29:00.000Z`);

    // Seed an accepted snapshot from the previous day for the failing source.
    const goodInitial = adapter('zz-failing', [body(['Prior Candidate'])]);
    const seeded = await runFilings(filingsRunContext({ bucket, now: priorEvidenceAt }), {
      ...RUN,
      sources: ['zz-failing'],
      publish: false,
      adapters: [goodInitial],
    });
    expect(seeded.outcomes[0]?.outcome).toBe('full');
    const priorSnapshot = await readSourceSnapshot(bucket, 'ZZ', 'zz-failing');
    expect(priorSnapshot?.fetched_at).toBe(priorEvidenceAt);

    // Three daily sources on June 8 at 09:29 UTC:
    // 1. zz-good succeeds and publishes
    // 2. zz-failing hits temporary fetch_failed (eligible for hourly carryover)
    // 3. zz-refused hits disallowed access stop (NOT retried automatically, still alerted)
    // 4. zz-missing-receipt is planned but never writes a mergeRunRecord receipt
    const adapters: FilingAdapter[] = [
      adapter('zz-good', [body(['Fresh Candidate'])]),
      {
        ...adapter('zz-failing', []),
        fetch: () => Promise.reject(new FilingFetchError('fetch_failed', 'temporary 503')),
      },
      {
        ...adapter('zz-refused', []),
        fetch: () => Promise.reject(new FilingFetchError('disallowed', 'terms forbid bots')),
      },
      adapter('zz-missing-receipt', [body(['Unrun Candidate'])]),
    ];

    // Step 1: Persist the daily due plan BEFORE dispatch.
    const planned = await planAndPersistFilings(bucket, {
      runId: 'daily-09',
      now: morning,
      today: day,
      adapters,
      jurisdictions: new Map(),
      snapshots: [],
      open: NO_WINDOW,
      states: null,
      due: true,
    });
    expect(planned.plan.due_entries?.map((e) => e.source)).toEqual([
      'zz-failing',
      'zz-good',
      'zz-missing-receipt',
      'zz-refused',
    ]);
    const persistedBefore = await readDailyDuePlan(bucket, day);
    expect(persistedBefore?.entries).toHaveLength(4);
    expect(persistedBefore?.entries.map((e) => dueSourceKey(e.identity))).toEqual(
      planned.plan.due_entries?.map((e) => dueSourceKey(e)),
    );

    // Step 2: Run the first three sources (leave zz-missing-receipt unrun to simulate missing receipt).
    const runCtx = filingsRunContext({ bucket, now: morning, runId: 'daily-09' });
    const runResult = await runFilings(runCtx, {
      ...RUN,
      sources: ['zz-good', 'zz-failing', 'zz-refused'],
      publish: false,
      adapters,
    });
    expect(runResult.outcomes.map((o) => [o.source, o.outcome, o.reason])).toEqual([
      ['zz-failing', 'none', 'fetch_failed'],
      ['zz-good', 'full', null],
      ['zz-refused', 'none', 'disallowed'],
    ]);

    // Individual attempt files are persisted separately with honest preserved evidence timestamps.
    const failingAttempt = await readIndividualAttempt(bucket, 'daily-09', 'zz-failing');
    expect(failingAttempt).toMatchObject({
      outcome: 'none',
      reason: 'fetch_failed',
      preserved_evidence_at: priorEvidenceAt,
    });
    // Previous accepted snapshot on disk retains its honest original evidence date.
    const preservedSnap = await readSourceSnapshot(bucket, 'ZZ', 'zz-failing');
    expect(preservedSnap?.fetched_at).toBe(priorEvidenceAt);

    // Step 3: Publish succeeds for zz-good, yet per-source overdue alerts are emitted for all 3 unresolved sources.
    const { log: pubLog, lines: pubLines } = captureLogger();
    const pubCtx = filingsRunContext({
      bucket,
      now: `${day}T09:45:00.000Z`,
      runId: 'pub-09',
      log: pubLog,
    });
    const pub = await publishRun(pubCtx, 'daily-09', {
      writerRevision: 3,
      watched: () => Promise.resolve([]),
    });
    expect(pub.publication.status).toBe('published');
    expect(
      pub.report.overdue_alerts?.map((a) => [a.identity.source, a.alert_status, a.retry_eligible]),
    ).toEqual([
      ['zz-failing', 'failed', true],
      ['zz-missing-receipt', 'missing_receipt', true],
      ['zz-refused', 'access_stopped', false],
    ]);
    const failingAlert = pub.report.overdue_alerts?.find((a) => a.identity.source === 'zz-failing');
    expect(failingAlert?.preserved_evidence_at).toBe(priorEvidenceAt);
    expect(failingAlert?.evidence_age_hours).toBe(24);
    expect(
      pubLines.filter((line) => line.parsed['event'] === 'filings.source_overdue_alert'),
    ).toHaveLength(3);

    // Step 4: At 10:29 UTC (past 09 UTC), overdue eligible sources carry forward into the hourly plan,
    // while zz-good (completed) and zz-refused (access_stopped) do NOT retry!
    const afterDaily = await readDailyDuePlan(bucket, day);
    expect(overdueEligibleSources(afterDaily)).toEqual(
      new Set(['zz-failing', 'zz-missing-receipt']),
    );
    const hourlyNow = new Date(`${day}T10:29:00.000Z`);
    const hourlyPlan = planFilings({
      runId: 'hourly-10',
      now: hourlyNow,
      today: day,
      adapters,
      jurisdictions: new Map(),
      snapshots: [],
      open: NO_WINDOW,
      dailyPlan: afterDaily,
      states: null,
      due: true,
    });
    expect(hourlyPlan.sources).toEqual({ ZZ: ['zz-failing', 'zz-missing-receipt'] });
    expect(
      dueReason({
        adapter: { id: 'zz-failing', state: 'ZZ' },
        jurisdictionKey: null,
        open: NO_WINDOW,
        now: hourlyNow,
        forced: false,
        planned: null,
        overdue: overdueEligibleSources(afterDaily),
      }),
    ).toBe('carryover');

    // Step 5: A partial read does NOT close the incident; only a comparable read or reviewed retirement does.
    expect(afterDaily).not.toBeNull();
    if (afterDaily === null) return;
    const partialRec = reconcileDailyDuePlan({
      dailyPlan: afterDaily,
      runId: 'hourly-10',
      receipts: [
        {
          source: 'zz-failing',
          state: 'ZZ',
          outcome: 'partial',
          reason: null,
          attempted_at: `${day}T10:30:00.000Z`,
          fetched_at: `${day}T10:30:00.000Z`,
        },
      ],
      now: new Date(`${day}T10:35:00.000Z`),
      preservedEvidenceBySource: new Map([['zz-failing', priorEvidenceAt]]),
    });
    expect(
      partialRec.updatedPlan.entries.find((e) => e.identity.source === 'zz-failing')?.status,
    ).toBe('overdue');

    // Successful comparable read closes zz-failing; explicit reviewed retirement closes zz-refused.
    const recovered = reconcileDailyDuePlan({
      dailyPlan: partialRec.updatedPlan,
      runId: 'hourly-11',
      receipts: [
        {
          source: 'zz-failing',
          state: 'ZZ',
          outcome: 'full',
          reason: null,
          attempted_at: `${day}T11:30:00.000Z`,
          fetched_at: `${day}T11:30:00.000Z`,
        },
      ],
      now: new Date(`${day}T11:35:00.000Z`),
      preservedEvidenceBySource: new Map([['zz-failing', `${day}T11:30:00.000Z`]]),
    });
    expect(
      recovered.updatedPlan.entries.find((e) => e.identity.source === 'zz-failing'),
    ).toMatchObject({
      status: 'completed',
      closure_reason: 'comparable_read',
    });

    const retired = retireDueSource(recovered.updatedPlan, 'zz-refused', {
      retiredAt: `${day}T12:00:00.000Z`,
      note: 'Replaced by reviewed alternate public feed',
    });
    expect(retired.entries.find((e) => e.identity.source === 'zz-refused')).toMatchObject({
      status: 'retired',
      closure_reason: 'reviewed_retirement',
      retirement_note: 'Replaced by reviewed alternate public feed',
    });
  });

  it('single-notice parsing errors in fragmented notice adapters preserve all other intact county notices as partial', async () => {
    const bucket = memoryBucket();
    // 13 malformed notice lines alongside 20 intact notices (would exceed 1% error cap without partial preservation).
    const noticeLines = [
      ...Array.from({ length: 20 }, (_, i) => `Intact Candidate ${String(i + 1)}`),
      ...Array.from({ length: 13 }, () => 'ERROR'),
    ];
    const caNotices = {
      ...adapter('ca-notices', [body(noticeLines)]),
      state: 'CA',
      class: 'fragmented' as const,
    };
    const result = await runFilings(
      filingsRunContext({ bucket, now: '2026-12-29T09:29:00.000Z' }),
      {
        ...RUN,
        sources: ['ca-notices'],
        publish: false,
        adapters: [caNotices],
      },
    );
    expect(result.outcomes[0]).toMatchObject({
      source: 'ca-notices',
      outcome: 'partial',
      rows: 20,
      errors: 13,
    });
    const snap = await readSourceSnapshot(bucket, 'CA', 'ca-notices');
    expect(snap?.rows).toBe(20);
    expect(snap?.complete).toBe(false);
  });

  it('Indiana January 6 filing window schedules covered Indiana adapters in planFilings despite weekly-sweep turnover deferral through January 7', async () => {
    const bucket = memoryBucket();
    await writeStageOutput(bucket, 's04-expand', 'IN', {
      offices: [{ slug: 'in-maple-city-mayor', jurisdiction_key: 'census:991001' }],
      elections: [
        {
          source_key: 'in-maple-primary',
          office_key: 'in-maple-city-mayor',
          election_date: '2027-05-04',
          kind: 'primary',
          party: 'democratic',
        },
      ],
    });
    await writeStageOutput(bucket, 's05-deadlines', 'IN', {
      filing_tracks: [
        {
          election_key: 'in-maple-primary',
          opens_on: '2027-01-06',
          closes_on: '2027-02-05',
          track: 'party_primary',
        },
      ],
    });
    const jan6 = new Date('2027-01-06T14:29:00.000Z');
    const ctx = filingsRunContext({ bucket, now: jan6 });
    const windows = await openWindowsByState(ctx, jan6, {
      zoneOf: () => 'America/Indiana/Indianapolis',
      extraWindows: [],
    });
    const inLocal = stateAdapter('in-maple-clerk', 'IN');
    const plan = planFilings({
      runId: 'in-jan6-hourly',
      now: jan6,
      today: ctx.today,
      adapters: [inLocal],
      jurisdictions: new Map([['in-maple-clerk', 'census:991001']]),
      snapshots: [],
      open: windows.open,
      openStates: windows.openStates,
      parallelTracks: windows.parallelTracks,
      states: null,
      due: true,
    });
    expect(plan.states).toEqual(['IN']);
    expect(plan.sources).toEqual({ IN: ['in-maple-clerk'] });
  });

  it('wires independent slot seeding, scope-bound 304 revision reparsing, and season-watch checks through planAndPersistFilings, runFilings, and publishRun', async () => {
    const bucket = memoryBucket();
    await bucket.putJson(
      bucketKeys.loaderInfo(),
      { schema_version: 1, schema_revision: 3, updated_at: '2027-05-01T00:00:00.000Z' },
      LoaderInfoSchema,
    );
    const day = '2027-01-11';
    // Missed 09 UTC run: first tick arrives at 10:29 UTC with zero prior daily plan.
    const ten29 = new Date(`${day}T10:29:00.000Z`);
    const zzAdapter = adapter('zz-missed-09', [body(['Candidate Alpha'])]);

    const planned = await planAndPersistFilings(bucket, {
      runId: 'missed-09-recover',
      now: ten29,
      today: day,
      adapters: [zzAdapter],
      jurisdictions: new Map(),
      snapshots: [],
      open: NO_WINDOW,
      states: null,
      due: true,
    });
    // Slot seeder materialized the missed 09 UTC daily slot and carried it into the 10:29 plan.
    expect(planned.plan.sources).toEqual({ ZZ: ['zz-missed-09'] });

    // A follow-up tick at 11:29 UTC sees the slot already delivered once (no duplicate delivery),
    // while the daily due plan still holds it overdue until completed.
    const runResult = await runFilings(
      filingsRunContext({ bucket, now: ten29, runId: 'missed-09-recover' }),
      {
        ...RUN,
        sources: ['zz-missed-09'],
        publish: false,
        adapters: [zzAdapter],
        readerRevision: 'reader-v1',
      },
    );
    expect(runResult.outcomes[0]?.outcome).toBe('full');

    const pub = await publishRun(
      filingsRunContext({ bucket, now: `${day}T10:45:00.000Z`, runId: 'pub-recover' }),
      'missed-09-recover',
      { writerRevision: 3, readerRevision: 'reader-v1', calendarContests: [] },
    );
    expect(pub.publication.status).toBe('published');
    expect(pub.scopeReconciliation?.closed.map((c) => c.source)).toEqual(['zz-missed-09']);
    expect(
      pub.seasonWatch?.dispatches.some((d) => d.entry_id === 'ky-2027-05-18-statewide-party'),
    ).toBe(true);
    expect((pub.calendarGaps?.length ?? 0) > 0).toBe(true);

    // On a subsequent 304 not_modified with a bumped reader revision, runFilings reparses the stored body.
    let parseCalls = 0;
    const revAdapter: FilingAdapter = {
      ...zzAdapter,
      fetch: () => Promise.resolve(null),
      parse: (raw, ctx) => {
        parseCalls += 1;
        return zzAdapter.parse(raw, ctx);
      },
    };
    await runFilings(
      filingsRunContext({ bucket, now: `${day}T11:29:00.000Z`, runId: 'rev-bump-304' }),
      {
        ...RUN,
        sources: ['zz-missed-09'],
        publish: false,
        adapters: [revAdapter],
        readerRevision: 'reader-v2',
      },
    );
    expect(parseCalls).toBe(1);
  });

  it('openWindowAlarm keeps closed-window 503 states daily-only and green, logs failed sources by name and count, and alarms when an open window has no data for 24 hours', async () => {
    expect(OPEN_WINDOW_STALE_HOURS).toBe(24);
    expect(
      sourceHasOpenWindow({ id: 'wy-sos', state: 'WY' }, null, {
        states: new Set(['MO']),
        jurisdictions: new Set(),
      }),
    ).toBe(false);
    expect(
      sourceHasOpenWindow({ id: 'mo-sos', state: 'MO' }, null, {
        states: new Set(['MO']),
        jurisdictions: new Set(),
      }),
    ).toBe(true);
    expect(
      isOpenWindowStaleFailure('2027-05-03T12:00:00.000Z', new Date('2027-05-04T10:00:00.000Z')),
    ).toBe(false);
    expect(
      isOpenWindowStaleFailure('2027-05-03T09:00:00.000Z', new Date('2027-05-04T09:29:00.000Z')),
    ).toBe(true);
    expect(isOpenWindowStaleFailure(null, new Date('2027-05-04T09:29:00.000Z'))).toBe(true);

    // 1. Closed-window 503 state (e.g. WY when no filing window is open):
    //    logged by name and count, does NOT fail the hourly run, and is NOT retried hourly.
    const wyBucket = memoryBucket();
    const wy503 = {
      ...adapter('wy-sos', []),
      state: 'WY',
      fetch: () => Promise.reject(new FilingFetchError('fetch_failed', 'HTTP 503')),
    };
    const { log: wyLog, lines: wyLines } = captureLogger();
    const wyRun = await runFilings(
      filingsRunContext({ bucket: wyBucket, now: '2027-05-04T09:29:00.000Z', log: wyLog }),
      {
        ...RUN,
        adapters: [wy503],
        open: { states: new Set(), jurisdictions: new Set() },
        publish: false,
        openWindowAlarm: true,
      },
    );
    expect(wyRun.exitCode).toBe(0);
    const wySummary = wyLines.find((l) => l.parsed['event'] === 'filings.failed_sources_summary');
    expect(wySummary?.parsed).toMatchObject({
      policy: 'open_window_24h',
      failed_count: 1,
      open_window_stale_count: 0,
      closed_window_noted_count: 1,
      failed_sources: ['wy-sos'],
      closed_window_noted_sources: ['wy-sos'],
    });

    // Under closedWindowDailyOnly, an overdue closed-window source is NOT scheduled at 10:29 UTC.
    const dailyOverduePlan = {
      version: 1 as const,
      expected_publication_day: '2027-05-04',
      updated_at: '2027-05-04T09:45:00.000Z',
      entries: [
        {
          key: 'state:WY|wy-sos|statewide:WY|2027-05-04|daily',
          identity: {
            issuer: 'state:WY',
            source: 'wy-sos',
            scope: 'statewide:WY',
            expected_publication_day: '2027-05-04',
            track: 'daily',
          },
          state: 'WY',
          kind: 'adapter' as const,
          due_reason: 'daily' as const,
          planned_at: '2027-05-04T09:29:00.000Z',
          status: 'overdue' as const,
          attempts: 1,
          last_attempt_at: '2027-05-04T09:30:00.000Z',
          last_outcome: 'none' as const,
          last_reason: 'fetch_failed' as const,
          last_run_id: 'daily-09',
          preserved_evidence_at: null,
          closed_at: null,
          closure_reason: null,
          retirement_note: null,
        },
      ],
    };
    const nextHourPlan = planFilings({
      runId: 'hourly-10',
      now: new Date('2027-05-04T10:29:00.000Z'),
      today: '2027-05-04',
      adapters: [wy503],
      jurisdictions: new Map(),
      snapshots: [],
      open: { states: new Set(), jurisdictions: new Set() },
      dailyPlan: dailyOverduePlan,
      states: null,
      due: true,
      closedWindowDailyOnly: true,
    });
    expect(nextHourPlan.sources).toEqual({});

    // 2. Open-window source (e.g. MO): transient error < 24h after a good read stays green,
    //    then alarms (exitCode 1) once 24+ hours elapse without data.
    const moBucket = await windowBucket();
    const moGood = adapter('zz-mo-sos', [body(['Candidate Alpha'])]);
    const seeded = await runFilings(
      filingsRunContext({ bucket: moBucket, now: '2027-05-04T09:29:00.000Z', runId: 'mo-good' }),
      {
        ...RUN,
        adapters: [moGood],
        publish: false,
        openWindowAlarm: true,
      },
    );
    expect(seeded.exitCode).toBe(0);

    const moFailing = {
      ...moGood,
      fetch: () => Promise.reject(new FilingFetchError('fetch_failed', 'transient 503')),
    };
    const { log: recentLog, lines: recentLines } = captureLogger();
    const recentFail = await runFilings(
      filingsRunContext({
        bucket: moBucket,
        now: '2027-05-04T15:29:00.000Z',
        runId: 'mo-transient',
        log: recentLog,
      }),
      {
        ...RUN,
        adapters: [moFailing],
        publish: false,
        openWindowAlarm: true,
      },
    );
    expect(recentFail.exitCode).toBe(0);
    expect(
      recentLines.find((l) => l.parsed['event'] === 'filings.failed_sources_summary')?.parsed,
    ).toMatchObject({
      failed_count: 1,
      open_window_recent_count: 1,
      open_window_stale_count: 0,
      failed_sources: ['zz-mo-sos'],
    });

    const { log: staleLog, lines: staleLines } = captureLogger();
    const staleFail = await runFilings(
      filingsRunContext({
        bucket: moBucket,
        now: '2027-05-05T10:29:00.000Z',
        runId: 'mo-stale',
        log: staleLog,
      }),
      {
        ...RUN,
        adapters: [moFailing],
        publish: false,
        openWindowAlarm: true,
      },
    );
    expect(staleFail.exitCode).toBe(1);
    expect(
      staleLines.find((l) => l.parsed['event'] === 'filings.failed_sources_summary')?.parsed,
    ).toMatchObject({
      failed_count: 1,
      open_window_stale_count: 1,
      open_window_stale_sources: ['zz-mo-sos'],
    });

    // 3. Open-window source with no prior data at all fails immediately under openWindowAlarm,
    //    while a closed-window secondary city reader beside a healthy statewide list stays green.
    expect(
      shouldFailFilingsRunForSource({
        outcome: { source: 'mo-st-louis-2027', outcome: 'none', reason: 'empty' },
        listedEmpty: false,
        localOnly: undefined,
        hasOpenWindow: false,
        priorFetchedAt: null,
        now: new Date('2027-05-04T10:29:00.000Z'),
        policy: 'open_window_24h',
      }),
    ).toBe(false);
    expect(
      shouldFailFilingsRunForSource({
        outcome: { source: 'mo-sos', outcome: 'none', reason: 'fetch_failed' },
        listedEmpty: false,
        localOnly: undefined,
        hasOpenWindow: true,
        priorFetchedAt: null,
        now: new Date('2027-05-04T10:29:00.000Z'),
        policy: 'open_window_24h',
      }),
    ).toBe(true);
  });
});
