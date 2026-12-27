import { KindBundleStatsSchema, MONEY_KIND_FILES } from '@citizenrun/shared/kinds';
import type { KindBundleStats, KindManifest, MoneyKindFileName } from '@citizenrun/shared/kinds';
import { sql } from 'drizzle-orm';
import type { Db, Tx } from '../client.ts';
import type { Enqueue } from '../queue/enqueue.ts';
import { BundleManifestTooLargeError } from './errors.ts';
import { withKeptNotices } from './kept-notices.ts';
import type { LoadOptions } from './load.ts';
import {
  MoneyAssertionError,
  applyRaceRule,
  applyResolutions,
  assertLiveMoney,
  countOrphanedHolds,
  releaseSplitHolds,
} from './load-money-after.ts';
import {
  checkReferences,
  personArrays,
  resolvePersonKeys,
  skipPendingRows,
  stagedPersonKeys,
} from './load-money-resolve.ts';
import type { PersonResolution } from './load-money-resolve.ts';
import {
  checkMoneyManifest,
  deleteBundleStaging,
  failureDetail,
  stageMoneyFiles,
} from './load-money-stage.ts';
import { applyMoneyUpsert } from './load-money-upsert.ts';
import { MONEY_GATE_LIMIT_MS, MoneyGateTimeoutError, withGateLimit } from './money-gate-sets.ts';
import { moneyGate14, runMoneyGates } from './money-gates.ts';
import { NOTICE_DELAY_SECONDS } from './notice-wait.ts';
import type { KindBundleReader } from './reader.ts';
import {
  chooseUnchangedMoneyFiles,
  unchangedCounts,
  unchangedMoneyStats,
  withoutMoneyFiles,
} from './unchanged-money.ts';

// loadMoneyBundle of PIPE-money-loader: the eleven steps of the money loader, in order. Every
// rejection and hold goes through finish(), which writes the bundle row and clears this bundle's
// staging. Steps 6 to 11 run in one transaction with no bucket call inside it. The core never
// takes the civic lock (J-money.load does) and never logs.

// `media` is unused by this kind
export type MoneyLoadOptions = Omit<LoadOptions, 'media'> & {
  /** The longest one statement of a gate may run; default MONEY_GATE_LIMIT_MS. */
  readonly gateLimitMs?: number;
};
export type MoneyLoadResult = {
  readonly status: 'loaded' | 'rejected' | 'held';
  readonly stats: KindBundleStats;
  /** The gate that ran into its time limit, so the bundle was rejected without its answer. */
  readonly stopped: { readonly gate: string; readonly limitMs: number } | null;
  /** Resolutions that changed nothing, for the job's log line. */
  readonly ignored: { readonly overrideResolutions: number; readonly reportResolutions: number };
};

type GateEntry = KindBundleStats['gates'][number];

const NO_IGNORED = { overrideResolutions: 0, reportResolutions: 0 } as const;

function isInvalidManifest(error: unknown): boolean {
  return (
    error instanceof SyntaxError ||
    error instanceof BundleManifestTooLargeError ||
    (error instanceof Error && error.name === 'ZodError')
  );
}

/** The stats of a money load: 02's keys with the geometry, two-source and match keys null, and no notices. */
function baseStats(manifest: KindManifest | null): KindBundleStats {
  const datasets: KindBundleStats['datasets'] = {};
  for (const [name, dataset] of Object.entries(manifest?.datasets ?? {})) {
    datasets[name] = { edition: dataset.edition, downloaded_on: dataset.downloaded_on };
  }
  return {
    schema_version: manifest?.schema_version ?? null,
    geometry_version: null,
    counts: {},
    gates: [],
    holds: [],
    datasets,
    two_source_fields: null,
    notices: { deadline_changed: 0, new_candidacies: 0 },
    matched_at: null,
    match: null,
    files: null,
    parts_loaded: null,
    pending_filings: null,
    race_downgrades: null,
    overrides_retired: null,
    report_resolutions: null,
    holds_orphaned: null,
  };
}

/** One `<file>/<part>` key per listed file with its SHA-256. */
function filesOf(manifest: KindManifest): Record<string, string> {
  const files: Record<string, string> = {};
  for (const file of manifest.files) {
    files[`${file.name}/${file.part}`] = file.sha256;
  }
  return files;
}

/** Writes a rejected or held bundle row with its stats, clears its staging and returns. */
async function finish(
  db: Db,
  bundleId: string,
  now: Date,
  status: 'rejected' | 'held',
  stats: KindBundleStats,
  stopped: MoneyLoadResult['stopped'] = null,
): Promise<MoneyLoadResult> {
  // The notices of an earlier load of this bundle can still be waiting, and read their ids here
  // (D-1115).
  const kept = await withKeptNotices(
    db,
    { bundleId, now, field: 'new_money_people', max: NEW_MONEY_PEOPLE_MAX },
    {},
  );
  const checked = KindBundleStatsSchema.parse(
    Object.keys(kept).length === 0 ? stats : { ...stats, new_money_people: kept },
  );
  await db.execute(
    sql`update data_bundles set status = ${status}, stats = ${JSON.stringify(checked)}::jsonb
        where id = ${bundleId}::uuid`,
  );
  await deleteBundleStaging(db, bundleId);
  return { status, stats: checked, stopped, ignored: NO_IGNORED };
}

/** At most this many people of one scope are written to stats.new_money_people (D-948). */
const NEW_MONEY_PEOPLE_MAX = 2000;

/**
 * Step 7's new money, read before the upserts inside the load transaction (D-948): for each staged
 * scope, the people whose staged money_person_cycles row of the scope's newest cycle is `covered`,
 * carries a total, and is new or has a total_receipts_cents different from the live row's, in id
 * order, at most 2,000. A scope with no live money_scopes row is loaded for the first time and has
 * none: a backfill is not news. Every staged scope is present, with an empty list for none. When the
 * scopes are left out as unchanged, so are the cycles, and every live scope has none.
 */
async function newMoneyPeople(
  tx: Tx,
  input: { bundleId: string; persons: ReadonlyMap<string, string>; scopesLeftOut: boolean },
): Promise<Record<string, string[]>> {
  if (input.scopesLeftOut) {
    // index: none; the scopes are few
    const live = await tx.execute<{ scope: string }>(
      sql`select scope from money_scopes order by scope`,
      'objects',
    );
    return Object.fromEntries(live.map(({ scope }) => [scope, []]));
  }
  const { keys, ids } = personArrays(input.persons);
  // index: staging.money_records_rows primary key; money_scopes_scope_key; money_person_cycles_pkey
  const rows = await tx.execute<{ scope: string; person_id: string | null }>(
    sql`with pm as (select * from unnest(${keys}::text[], ${ids}::uuid[]) as pm(key, id)),
        scopes as (
          select s.data ->> 'scope' as scope,
                 (select max(c::int) from jsonb_array_elements_text(s.data -> 'cycles') c) as newest,
                 exists (select 1 from money_scopes l where l.scope = s.data ->> 'scope') as known
          from staging.money_records_rows s
          where s.bundle_id = ${input.bundleId}::uuid and s.file = 'money_scopes' and s.part = ''
        ), changed as (
          select distinct sc.scope, pm.id as person_id
          from scopes sc
          join staging.money_records_rows s
            on s.bundle_id = ${input.bundleId}::uuid and s.file = 'money_person_cycles'
               and s.part = '' and s.data ->> 'scope' = sc.scope
               and (s.data ->> 'cycle')::int = sc.newest
          join pm on pm.key = s.data ->> 'person_key'
          left join money_person_cycles l on l.id = s.id
          where sc.known
            and s.data ->> 'coverage' = 'covered'
            and s.data ->> 'total_receipts_cents' is not null
            and (l.id is null
                 or l.total_receipts_cents is distinct from (s.data ->> 'total_receipts_cents')::bigint)
        ), ranked as (
          select scope, person_id,
                 row_number() over (partition by scope order by person_id) as n
          from changed
        )
        select sc.scope, r.person_id::text as person_id
        from scopes sc
        left join ranked r on r.scope = sc.scope and r.n <= ${NEW_MONEY_PEOPLE_MAX}::int
        order by sc.scope, r.n`,
    'objects',
  );
  const found: Record<string, string[]> = {};
  for (const row of rows) {
    const list = (found[row.scope] ??= []);
    if (row.person_id !== null) {
      list.push(row.person_id);
    }
  }
  return found;
}

/** Enqueues new_money for each scope with a changed total, in the load's transaction (00 section 7.3). */
async function enqueueNewMoney(
  tx: Tx,
  enqueue: Enqueue,
  bundleId: string,
  found: Readonly<Record<string, readonly string[]>>,
): Promise<void> {
  for (const [scope, people] of Object.entries(found).sort(([a], [b]) => (a < b ? -1 : 1))) {
    if (people.length > 0) {
      await enqueue(
        'notify.event',
        { event: 'new_money', bundleId, scope },
        { tx, startAfter: NOTICE_DELAY_SECONDS },
      );
    }
  }
}

const passed = (name: string, detail: string | null = null): GateEntry => ({
  name,
  passed: true,
  detail,
});
const failed = (name: string, detail: string): GateEntry => ({ name, passed: false, detail });

/** A stopped gate's detail; a reload is worth it only when no other gate of the bundle failed. */
const stoppedDetail = (error: MoneyGateTimeoutError, gates: readonly GateEntry[]): string =>
  gates.every((gate) => gate.passed)
    ? `${error.detail}; reload this edition once the check is faster`
    : error.detail;

/**
 * Loads the `money` bundle whose manifest is at `manifestPath` (relative to the
 * reader's root manifest folder) into the money tables under `opts.bundleId`, which J-money.poll
 * inserted as `loading`. Returns `rejected` when a gate fails, `held` when money_gate_14 holds
 * (unless approved), else `loaded`. A gate that runs into its time limit also ends the load
 * `rejected`, with that gate failed after the results of the gates before it and `stopped` set: that
 * gate did not judge the bundle, and the same version can be reloaded. A failure inside the load
 * transaction other than an assertion rolls it back and propagates, leaving the row `loading`.
 */
export async function loadMoneyBundle(
  db: Db,
  reader: KindBundleReader,
  manifestPath: string,
  opts: MoneyLoadOptions,
): Promise<MoneyLoadResult> {
  const { bundleId } = opts;

  // 1. Manifest.
  let manifest: KindManifest;
  try {
    manifest = await reader.readKindManifest(manifestPath);
  } catch (error) {
    if (!isInvalidManifest(error)) {
      throw error;
    }
    return finish(db, bundleId, opts.now, 'rejected', {
      ...baseStats(null),
      gates: [failed('schema_valid', 'manifest')],
    });
  }
  const stats = baseStats(manifest);
  const gates: GateEntry[] = [];
  const reject = (entries: readonly GateEntry[], extra: Partial<KindBundleStats> = {}) =>
    finish(db, bundleId, opts.now, 'rejected', {
      ...stats,
      ...extra,
      gates: [...gates, ...entries],
    });

  const rejection = checkMoneyManifest(manifest);
  if (rejection?.gate === 'schema_valid' && rejection.detail === 'manifest kind') {
    return reject([failed(rejection.gate, rejection.detail)]);
  }
  if (rejection?.gate === 'schema_compatible') {
    return reject([failed(rejection.gate, rejection.detail)]);
  }
  gates.push(passed('schema_compatible'));
  if (rejection !== null) {
    return reject([failed(rejection.gate, rejection.detail)]);
  }
  gates.push(passed('pipeline_checks'));

  // 2. Stage, without the files that are those of the live edition (D-1140). The state is read before
  // the people are resolved, so a merge made while the load runs is a new state to the next one.
  const unchanged = await chooseUnchangedMoneyFiles(db, manifest, { bundleId, now: opts.now });
  const read = withoutMoneyFiles(manifest, unchanged.names);
  const report = await stageMoneyFiles(db, reader, read, bundleId);
  const schemaGate =
    report.schemaFailureTotal === 0
      ? passed('schema_valid')
      : failed('schema_valid', failureDetail(report.schemaFailureTotal, report.schemaFailures));
  if (report.checksumFailures.length > 0) {
    return reject([failed('checksums', report.checksumFailures.join(', ')), schemaGate]);
  }
  gates.push(passed('checksums'));
  if (!schemaGate.passed) {
    return reject([schemaGate]);
  }
  gates.push(schemaGate);

  // 3 to 5. Resolve, gates and hold, each check under the gate limit.
  const limitMs = opts.gateLimitMs ?? MONEY_GATE_LIMIT_MS;
  let persons: PersonResolution;
  let pendingFilings: number | null = null;
  try {
    const resolved = await withGateLimit(db, 'references', limitMs, async (tx) => {
      const people = await resolvePersonKeys(tx, await stagedPersonKeys(tx, bundleId));
      const skipped = await skipPendingRows(tx, bundleId, people.pending);
      return { people, skipped, references: await checkReferences(tx, bundleId, people) };
    });
    persons = resolved.people;
    pendingFilings = resolved.skipped;
    const { references } = resolved;
    if (references.total > 0) {
      return await reject(
        [
          failed(
            'references',
            failureDetail(references.total, references.failures, references.summary),
          ),
        ],
        { pending_filings: pendingFilings },
      );
    }
    gates.push(passed('references'));

    // 4. Gates: every one runs, so the admin sees every problem.
    const context = { db, bundleId, manifest, now: opts.now, persons: persons.resolved };
    await runMoneyGates(context, limitMs, ({ name, passed, detail }) => {
      gates.push({ name, passed, detail });
    });
    if (gates.some((gate) => !gate.passed)) {
      return await reject([], { pending_filings: pendingFilings });
    }

    // 5. Hold. Receipts that were left out are the live ones, not fewer.
    if (!opts.approved && !unchanged.names.has('money_receipts')) {
      const { holds } = await withGateLimit(db, 'money_gate_14', limitMs, (tx) =>
        moneyGate14({ ...context, db: tx }),
      );
      if (holds.length > 0) {
        // Nothing is notified here: J-money.load sends the one bundle_held alert.
        return await finish(db, bundleId, opts.now, 'held', {
          ...stats,
          gates,
          holds: [...holds],
          pending_filings: pendingFilings,
        });
      }
    }
  } catch (error) {
    if (!(error instanceof MoneyGateTimeoutError)) {
      throw error;
    }
    return finish(
      db,
      bundleId,
      opts.now,
      'rejected',
      {
        ...stats,
        gates: [...gates, failed(error.gate, stoppedDetail(error, gates))],
        pending_filings: pendingFilings,
      },
      { gate: error.gate, limitMs: error.limitMs },
    );
  }

  // 6 to 11, in one transaction.
  const listed = new Set<MoneyKindFileName>(
    MONEY_KIND_FILES.filter((file) => read.files.some((entry) => entry.name === file)),
  );
  const files = filesOf(manifest);
  let outcome: { stats: KindBundleStats; ignored: MoneyLoadResult['ignored'] };
  try {
    outcome = await db.transaction(async (tx) => {
      const fresh = await newMoneyPeople(tx, {
        bundleId,
        persons: persons.resolved,
        scopesLeftOut: unchanged.names.has('money_scopes'),
      });
      const counts = await applyMoneyUpsert(tx, {
        bundleId,
        now: opts.now,
        files: listed,
        persons: persons.resolved,
        rows: report.rows,
      });
      await withGateLimit(tx, 'money_gate_01', limitMs, assertLiveMoney);
      const raceDowngrades = await applyRaceRule(tx, opts.now);
      const resolutions = await applyResolutions(tx, {
        bundleId,
        now: opts.now,
        enqueue: opts.enqueue,
      });
      await releaseSplitHolds(tx, { now: opts.now, manifestCreatedAt: manifest.created_at });
      const orphaned = await countOrphanedHolds(tx);
      const loaded = KindBundleStatsSchema.parse({
        ...stats,
        counts: { ...counts, ...unchangedCounts(manifest, unchanged.names) },
        gates,
        files,
        parts_loaded: Object.keys(filesOf(read)),
        ...unchangedMoneyStats(unchanged),
        pending_filings: pendingFilings,
        race_downgrades: raceDowngrades,
        overrides_retired: resolutions.overridesRetired,
        report_resolutions: resolutions.reportResolutions,
        holds_orphaned: orphaned,
        new_money_people: await withKeptNotices(
          tx,
          { bundleId, now: opts.now, field: 'new_money_people', max: NEW_MONEY_PEOPLE_MAX },
          fresh,
        ),
      } satisfies KindBundleStats);
      await enqueueNewMoney(tx, opts.enqueue, bundleId, fresh);
      await tx.execute(
        sql`update data_bundles
            set status = 'loaded', loaded_at = ${opts.now.toISOString()}::timestamptz,
                stats = ${JSON.stringify(loaded)}::jsonb
            where id = ${bundleId}::uuid`,
      );
      return {
        stats: loaded,
        ignored: {
          overrideResolutions: resolutions.ignoredOverrides,
          reportResolutions: resolutions.ignoredReports,
        },
      };
    });
  } catch (error) {
    const slow = error instanceof MoneyGateTimeoutError;
    if (!slow && !(error instanceof MoneyAssertionError)) {
      throw error;
    }
    // The transaction rolled back: the live tables are as they were. The gate's earlier staged
    // entry is replaced by its live failure, so the first failing gate is the one named.
    const detail = slow ? stoppedDetail(error, gates) : `${String(error.rows)} rows`;
    return finish(
      db,
      bundleId,
      opts.now,
      'rejected',
      {
        ...stats,
        pending_filings: pendingFilings,
        gates: gates.map((gate) => (gate.name === error.gate ? failed(gate.name, detail) : gate)),
      },
      slow ? { gate: error.gate, limitMs: error.limitMs } : null,
    );
  }
  await deleteBundleStaging(db, bundleId);
  return { status: 'loaded', stats: outcome.stats, stopped: null, ignored: outcome.ignored };
}
