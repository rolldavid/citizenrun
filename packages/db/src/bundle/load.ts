import { localDateTimeIn, newId } from '@citizenrun/shared';
import type { Logger } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import type { Db, Tx } from '../client.ts';
import type { Enqueue } from '../queue/enqueue.ts';
import { addOfficeWords } from '../sql/office-search.ts';
import type { MediaAssetWriter } from './assets.ts';
import { SCORE_LIST_KEY, queueChangedOffices } from './changed-offices.ts';
import { ID_CHUNK, chunk } from './chunk.ts';
import {
  beforeObject,
  columnType,
  loaderColumnNames,
  rowKeyObject,
  stagedValue,
} from './columns.ts';
import {
  DEADLINE_NOTICES_MAX,
  detectDeadlineChanges,
  detectGovernmentEnds,
  enqueueDeadlineNotices,
  enqueueGovernmentEnds,
  recordDeadlineNoticeCount,
} from './change-events.ts';
import { writeCompleteness } from './completeness.ts';
import { BundleAssetError, copyAssets } from './copy-assets.ts';
import { markFieldReportsFixed } from './field-reports.ts';
import { applyForms } from './forms.ts';
import { applyGeometry } from './geometry.ts';
import { retireTakenDownContactPoints } from './contact-takedown.ts';
import { HOLD_TODAY_ZONE, evaluateHolds } from './holds.ts';
import { deferredCounts, prepareLoad, recordRejection, stagedCounts } from './prepare.ts';
import type { PreparedLoad } from './prepare.ts';
import { JOINED_PEOPLE_MAX, countJoinsOf, gatherLatecomers, planJoins } from './join-people.ts';
import type { BundleReader } from './reader.ts';
import { dropStagedSeatless } from './result-changeover.ts';
import { clearStaging } from './stage.ts';
import { releaseStaging } from './staging-room.ts';
import { BundleStatsSchema, emptyStats } from './stats.ts';
import type { BundleStats, GateResult } from './stats.ts';
import { MATCH_FILES, isFullFile, needsMatch } from './tables.ts';
import type { FullFile } from './tables.ts';
import { checksumsOf, loaderState } from './unchanged-files.ts';
import { applyUpsert } from './upsert.ts';
import type { UpsertOutcome } from './upsert.ts';

// loadBundle of PIPE-loader: the gates (prepareLoad), then the holds, the assets, the one
// upsert transaction, the geometry and the record. J-bundle.load and seed step 020-sample-bundle
// run this same core.

export type LoadOptions = {
  readonly bundleId: string; // the data_bundles row J-bundle.poll inserted as 'loading'
  readonly approved: boolean; // an admin approved a held load: holds are skipped
  readonly now: Date;
  readonly enqueue: Enqueue; // the one enqueue helper
  readonly media: MediaAssetWriter; // PIPE-loader-assets
  readonly log?: Logger; // aggregate load progress and geometry warnings
};
export type LoadResult = {
  readonly status: 'loaded' | 'rejected' | 'held';
  readonly stats: BundleStats;
};

export { revertBundle, revertTogether } from './revert.ts';
export type { RevertOutcome } from './revert.ts';
export { BundleRestageError, restageForMatch, skippedFilesOf } from './stage.ts';

/**
 * The public tables a load writes (the upsert's file tables, `powers` for the power phrases, and
 * the geometry step's tables), and `office_issues`, which the load's scoring rebuilds (D-928).
 */
export const LOAD_ANALYZED_TABLES = [
  'jurisdictions',
  'districts',
  'district_fallbacks',
  'district_display',
  'district_parts',
  'offices',
  'office_powers',
  'office_issues',
  'elections',
  'filing_tracks',
  'results',
  'people',
  'person_aliases',
  'given_name_aliases',
  'officeholders',
  'powers',
  'search_synonyms',
  'forms',
  'parties',
  'elector_contests',
  'finance_report_deadlines',
  'campaign_links',
  'contact_points',
  'person_facts',
  'office_past_terms',
  'zip_centroids',
] as const;

/** Gives the planner statistics for what the merge wrote, before any scoring or tile build reads it (D-928). */
async function analyzeLoadedTables(db: Db): Promise<void> {
  const tables = LOAD_ANALYZED_TABLES.map((table) => sql.identifier(table));
  await db.execute(sql`analyze ${sql.join(tables, sql`, `)}`);
}

const ident = (name: string): SQL => sql`${sql.identifier(name)}`;

/**
 * B-elector_contests (T-elector_contests, D-943): every staged contest upserted by id, after the
 * offices and elections of this load, with one bundle_changes row per insert and update, so a revert
 * undoes it. The office and election ids come from their keys; a contest is never removed by a load,
 * so a bundle without a year's contests keeps them, like results.
 */
async function applyElectorContests(tx: Tx, bundleId: string): Promise<void> {
  const b = sql`${bundleId}::uuid`;
  const columns = loaderColumnNames('elector_contests');
  const values: Readonly<Record<string, SQL>> = {
    office_id: sql`o.id`,
    election_id: sql`case when s.data ->> 'election_key' is null then null else e.id end`,
  };
  const list = (items: readonly SQL[]): SQL => sql.join([...items], sql`, `);
  const select = list(
    columns.map(
      (name) =>
        sql`${values[name] ?? stagedValue('s', name, columnType('elector_contests', name))} as ${ident(name)}`,
    ),
  );
  const all = list(columns.map(ident));
  const set = list(columns.map((name) => sql`${ident(name)} = excluded.${ident(name)}`));
  const live = list(columns.map((name) => sql`t.${ident(name)}`));
  const incoming = list(columns.map((name) => sql`excluded.${ident(name)}`));
  // index: bundle_rows_key; offices_source_key_key; elections_source_key_key; elector_contests_pkey
  await tx.execute(
    sql`with src as (
          select s.id, ${select}
          from staging.bundle_rows s
          join offices o on o.source_key = s.data ->> 'office_key'
          left join elections e on e.source_key = s.data ->> 'election_key'
          where s.bundle_id = ${b} and s.file = 'elector_contests'),
        prior as (select t.* from elector_contests t join src on src.id = t.id),
        up as (
          insert into elector_contests as t (id, ${all})
          select id, ${all} from src
          on conflict (id) do update set ${set}
          where (${live}) is distinct from (${incoming})
          returning t.id, (t.xmax = 0) as inserted)
      insert into bundle_changes (bundle_id, table_name, row_key, op, before)
      select ${b}, 'elector_contests', ${rowKeyObject('elector_contests', 'up')},
             case when up.inserted then 'insert' else 'update' end,
             case when up.inserted then null else ${beforeObject('elector_contests', 'prior')} end
      from up left join prior on prior.id = up.id`,
  );
}

/** What the parties step wrote: rows inserted and rows whose name, source or check time changed. */
type PartyCounts = { readonly inserted: number; readonly updated: number };

/**
 * B-parties (T-parties, D-944): every staged party upserted by key, inside the upsert transaction.
 * A key the bundle no longer carries is kept, because candidacies and results may still name it, and
 * no change is recorded in bundle_changes, so a revert never removes a name either.
 */
async function applyParties(tx: Tx, bundleId: string): Promise<PartyCounts> {
  // index: bundle_rows_key; parties_pkey
  const rows = await tx.execute<{ inserted: boolean }>(
    sql`insert into parties as t (key, name, source_url, checked_at)
        select s.data ->> 'key', s.data ->> 'name', s.data ->> 'source_url',
               (s.data ->> 'checked_at')::timestamptz
        from staging.bundle_rows s
        where s.bundle_id = ${bundleId}::uuid and s.file = 'parties'
        on conflict (key) do update
          set name = excluded.name, source_url = excluded.source_url, checked_at = excluded.checked_at
          where (t.name, t.source_url, t.checked_at)
                is distinct from (excluded.name, excluded.source_url, excluded.checked_at)
        returning (t.xmax = 0) as inserted`,
    'objects',
  );
  const inserted = rows.filter((row) => row.inserted).length;
  return { inserted, updated: rows.length - inserted };
}

/** J-bundle.poll's insert: on conflict (version) do nothing; returns the new id or null. */
export async function insertLoadingBundle(
  tx: Tx,
  input: { version: string; kind: 'full' | 'filings'; publishedAt?: string },
): Promise<string | null> {
  const [row] = await tx.execute<{ id: string }>(
    sql`insert into data_bundles (id, version, kind, status, published_at)
        values (${newId()}::uuid, ${input.version}, ${input.kind}, 'loading',
                ${input.publishedAt ?? null}::timestamptz)
        on conflict (version) do nothing
        returning id`,
    'objects',
  );
  return row?.id ?? null;
}

/** Sets status 'rejected' and appends { name: gate, passed: false, detail } to stats.gates (creating the stats object when null). */
export async function markBundleRejected(
  db: Db,
  bundleId: string,
  gate: 'superseded' | 'load_error',
  detail: string | null,
): Promise<void> {
  await db.transaction(async (tx) => {
    const [row] = await tx.execute<{ stats: unknown }>(
      sql`select stats from data_bundles where id = ${bundleId}::uuid for update`,
      'objects',
    );
    if (row === undefined) {
      throw new Error('No such bundle.');
    }
    const parsed = row.stats === null ? null : BundleStatsSchema.safeParse(row.stats);
    const stats = parsed?.success === true ? parsed.data : emptyStats();
    const next = BundleStatsSchema.parse({
      ...stats,
      gates: [...stats.gates, { name: gate, passed: false, detail }],
    });
    await tx.execute(
      sql`update data_bundles set status = 'rejected', stats = ${JSON.stringify(next)}::jsonb
          where id = ${bundleId}::uuid`,
    );
  });
}

async function writeStats(
  db: Db | Tx,
  bundleId: string,
  status: 'held' | 'loaded',
  stats: BundleStats,
  loadedAt: Date | null,
): Promise<void> {
  const checked = BundleStatsSchema.parse(stats);
  const loaded =
    loadedAt === null ? sql`` : sql`, loaded_at = ${loadedAt.toISOString()}::timestamptz`;
  // What the edition said of its lists stays through its own reload, which an approval starts.
  await db.execute(
    sql`update data_bundles
        set status = ${status},
            stats = ${JSON.stringify(checked)}::jsonb || jsonb_strip_nulls(
              jsonb_build_object('lists_lacking', stats -> 'lists_lacking',
                                 'lists_incomplete', stats -> 'lists_incomplete'))${loaded}
        where id = ${bundleId}::uuid`,
  );
}

/**
 * Drops what an earlier load of a bundle recorded once none of its rows are in place: a revert undid
 * them and cleared `loaded_at`, so a later revert must not undo them a second time. A load that goes
 * on after its rows were committed has `loaded_at` and keeps its records.
 */
async function forgetUndoneLoad(tx: Tx, bundleId: string): Promise<void> {
  // index: data_bundles_pkey; bundle_changes_bundle
  await tx.execute(
    sql`delete from bundle_changes
        where bundle_id = (select id from data_bundles
                           where id = ${bundleId}::uuid and loaded_at is null)`,
  );
  // Only a bundle the previous code reverted has both, so the row of a new one is not locked here.
  await tx.execute(
    sql`update data_bundles set changes_purged_at = null
        where id = ${bundleId}::uuid and loaded_at is null and changes_purged_at is not null`,
  );
}

/** The rows of the bundle's contact_points file and how many were refused; null without the file. */
function contactPointCounts(prepared: PreparedLoad): { rows: number; refused: number } | null {
  const reasons = prepared.stats.refused_rows?.contact_points;
  return reasons === undefined
    ? null
    : {
        rows: prepared.rows.contact_points ?? 0,
        refused: Object.values(reasons).reduce((sum, n) => sum + n, 0),
      };
}

/** `stats` with the pairs of keys the merge refused, beside those staging left out. */
function withRefusedPairs(stats: BundleStats, pairs: UpsertOutcome['refusedPairs']): BundleStats {
  if (pairs === null) {
    return stats;
  }
  const reasons = { ...stats.refused_rows?.person_merges };
  for (const [reason, count] of Object.entries(pairs)) {
    reasons[reason] = (reasons[reason] ?? 0) + count;
  }
  return { ...stats, refused_rows: { ...stats.refused_rows, person_merges: reasons } };
}

/** The gates of `stats` with the `assets` entry replaced by a failure. */
function withAssetFailure(stats: BundleStats, detail: string): BundleStats {
  const failed: GateResult = { name: 'assets', passed: false, detail };
  const gates = stats.gates.some((gate) => gate.name === 'assets')
    ? stats.gates.map((gate) => (gate.name === 'assets' ? failed : gate))
    : [...stats.gates, failed];
  return { ...stats, gates };
}

/**
 * stats.counts from the staged rows and this bundle's bundle_changes by op. A side file counts under
 * the table its step writes (field_report_resolutions as field_reports). An office's completeness
 * label is a change row of its own but no update of the office the bundle carries, so it is not
 * counted in `offices`.
 */
async function countChanges(
  tx: Tx,
  prepared: PreparedLoad,
  parties: PartyCounts | null,
): Promise<BundleStats['counts']> {
  const counts = stagedCounts(prepared.rows);
  Object.assign(counts, deferredCounts(prepared.deferred));
  // index: bundle_changes_bundle
  const rows = await tx.execute<{ table_name: string; op: string; n: number }>(
    sql`select table_name, op, count(*)::int as n from bundle_changes
        where bundle_id = ${prepared.bundleId}::uuid
          and not (table_name = 'offices' and coalesce(before ? 'completeness', false))
        group by table_name, op`,
    'objects',
  );
  for (const row of rows) {
    const entry = (counts[row.table_name] ??= { rows: 0, inserted: 0, updated: 0, retired: 0 });
    if (row.op === 'insert') {
      entry.inserted += row.n;
    } else if (row.op === 'update') {
      entry.updated += row.n;
    } else if (row.op === 'retire') {
      entry.retired += row.n;
    }
  }
  // The parties step records no bundle_changes; its own counts stand in for them.
  const partyEntry = counts.parties;
  if (parties !== null && partyEntry !== undefined) {
    partyEntry.inserted = parties.inserted;
    partyEntry.updated = parties.updated;
  }
  return counts;
}

/**
 * The record of PIPE-loader, in one transaction: the score.issues jobs, a full load's
 * score.offices job, the filings.match job of a bundle with a filings or results file, the stats and
 * status, the staged rows dropped but those J-filings.match reads (steps 9 to 11).
 */
async function record(
  db: Db,
  prepared: PreparedLoad,
  opts: LoadOptions,
  parties: PartyCounts | null,
  upserted: Pick<UpsertOutcome, 'pendingLinks' | 'refusedPairs' | 'parted'> | null,
  state: string | null,
): Promise<BundleStats> {
  return db.transaction(async (tx) => {
    // A filings bundle has no upsert; the match records its writes after this transaction.
    await forgetUndoneLoad(tx, prepared.bundleId);
    // index: bundle_changes_bundle
    const changed = await tx.execute<{ id: string }>(
      sql`select distinct (row_key ->> 'office_id')::uuid as id from bundle_changes
          where bundle_id = ${prepared.bundleId}::uuid and table_name = 'office_powers'
          order by 1`,
      'objects',
    );
    for (const officeIds of chunk(
      changed.map((row) => row.id),
      ID_CHUNK,
    )) {
      // offices whose powers changed get their office_issues rebuilt.
      await opts.enqueue('score.issues', { scope: 'offices', officeIds }, { tx });
    }
    if (prepared.manifest.kind === 'full') {
      await gatherLatecomers(tx);
      // The offices wait in a table since the merge, so this load loses nothing when the queue drops
      // the send because one is waiting (PIPE-loader). Sent for no office too: the map is pre-warmed
      // after it.
      await opts.enqueue(
        'score.offices',
        { scope: 'offices', reason: 'bundle' },
        { tx, singletonKey: SCORE_LIST_KEY },
      );
    }
    // The upsert transaction wrote the deadline notices' count; an attempt that found nothing
    // new (a retry after the upsert committed) keeps it (PIPE-loader-change-events rule 3).
    // Locked: a takedown lifted from here on waits, and then finds the state this writes.
    const [stored] = await tx.execute<{ n: number | null; read_everything: boolean | null }>(
      sql`select (stats -> 'notices' ->> 'deadline_changed')::int as n,
                 (stats ->> 'read_everything_next')::boolean as read_everything
          from data_bundles where id = ${prepared.bundleId}::uuid for update`,
      'objects',
    );
    const notices = prepared.stats.notices ?? { deadline_changed: 0, new_candidacies: 0 };
    const pendingLinks = upserted?.pendingLinks ?? null;
    const joined = {
      joined: await countJoinsOf(tx, prepared.bundleId),
      separated: upserted?.parted ?? 0,
    };
    const hasPairs = (upserted?.refusedPairs ?? null) !== null;
    const stats: BundleStats = {
      ...withRefusedPairs(prepared.stats, upserted?.refusedPairs ?? null),
      ...(hasPairs || joined.joined + joined.separated > 0 ? { joined_people: joined } : {}),
      counts: await countChanges(tx, prepared, parties),
      notices: {
        ...notices,
        deadline_changed: Math.max(notices.deadline_changed, stored?.n ?? 0),
      },
      ...(pendingLinks === null ? {} : { pending_links: pendingLinks }),
      ...(state === null ? {} : { source_files: checksumsOf(prepared.published) }),
      // Without the state the next load reads every file (readEverythingNext).
      ...(state === null || stored?.read_everything === true ? {} : { source_state: state }),
    };
    await writeStats(tx, prepared.bundleId, 'loaded', stats, opts.now);
    const match = needsMatch(prepared.published);
    if (match) {
      // The match reads the staged filings, results and filing sources (PIPE-loader step 9).
      await opts.enqueue(
        'filings.match',
        { bundleId: prepared.bundleId, approved: opts.approved },
        { tx },
      );
    }
    const kept = match ? sql` and file not in ${[...MATCH_FILES]}` : sql``;
    // index: bundle_rows pkey (bundle_id prefix)
    await tx.execute(
      sql`delete from staging.bundle_rows where bundle_id = ${prepared.bundleId}::uuid${kept}`,
    );
    return stats;
  });
}

/** Gives the room of the staged rows back, unless a match still reads some: it does so at its end. */
async function releaseUnlessMatched(db: Db, prepared: PreparedLoad, log?: Logger): Promise<void> {
  if (!needsMatch(prepared.published)) {
    await releaseStaging(db, 'bundle_rows', log);
  }
}

/**
 * Loads the bundle whose manifest is at `manifestPath` (relative to the reader's root) into the
 * live tables under `opts.bundleId`, which J-bundle.poll inserted as `loading`. Returns
 * `rejected` when a gate fails, `held` when a hold is crossed (unless approved), else `loaded`.
 * A failure inside the upsert rolls it back and propagates, leaving the row `loading`.
 */
export async function loadBundle(
  db: Db,
  reader: BundleReader,
  manifestPath: string,
  opts: LoadOptions,
): Promise<LoadResult> {
  const { bundleId } = opts;
  const outcome = await prepareLoad(db, reader, manifestPath, {
    bundleId,
    media: opts.media,
    now: opts.now,
    ...(opts.log === undefined ? {} : { log: opts.log }),
  });
  if (!outcome.ok) {
    return { status: 'rejected', stats: outcome.stats };
  }
  const { prepared } = outcome;
  const officesLeftOut = prepared.unchanged.names.has('offices');
  if (prepared.manifest.kind === 'filings') {
    // The filing steps only (PIPE-loader, last paragraph): no geometry, hold, asset or civic
    // table; the new-candidacy hold is J-filings.match's.
    const stats = await record(db, prepared, opts, null, null, null);
    await releaseUnlessMatched(db, prepared, opts.log);
    return { status: 'loaded', stats };
  }
  // Freshly staged rows have no planner statistics; without them the hold and upsert joins over
  // staging fall back to nested loops that scan the staged file once per row.
  await db.execute(sql`analyze staging.bundle_rows, staging.district_geometry`);

  await dropStagedSeatless(db, bundleId);

  // Before anything is written: the live rows are still the old ones (PIPE-loader-change-events).
  const notices = await detectDeadlineChanges(db, bundleId, prepared.manifest, opts.now, opts.log);
  const ends = await detectGovernmentEnds(db, bundleId, prepared.manifest, opts.log);

  const files = new Set<FullFile>(
    prepared.manifest.files.map((file) => file.name).filter(isFullFile),
  );
  if (!opts.approved) {
    const today = localDateTimeIn(HOLD_TODAY_ZONE, opts.now).date;
    const { holds } = await evaluateHolds(
      db,
      bundleId,
      today,
      localDateTimeIn('UTC', opts.now).date,
      contactPointCounts(prepared),
      officesLeftOut,
    );
    if (notices.length + ends.length > DEADLINE_NOTICES_MAX) {
      holds.push('deadline_notices');
    }
    // A wrong pair sends a reader to somebody else: many at once wait for a look at the edition.
    const pairs = files.has('person_merges')
      ? await planJoins(db, bundleId, { files, today, officesWritten: false })
      : null;
    if ((pairs?.joins.length ?? 0) > JOINED_PEOPLE_MAX) {
      holds.push('joined_people');
    }
    if (holds.length > 0) {
      // Nothing is notified here: J-bundle.load sends the one bundle_held alert.
      const stats: BundleStats = { ...prepared.stats, holds };
      await writeStats(db, bundleId, 'held', stats, null);
      await clearStaging(db, opts.log);
      return { status: 'held', stats };
    }
  }

  // Intermediate events are diagnostic only. Only the recorded load and committed
  // bundle.loaded event indicate that an edition can be counted in the app.
  const progress = (step: string, counts?: Record<string, number>) => {
    opts.log?.info('bundle.load_progress', { bundleId, step, ...counts });
  };
  if (prepared.unchanged.names.size > 0) {
    progress('unchanged_files_skipped', { files: prepared.unchanged.names.size });
  }
  for (const [file, reasons] of Object.entries(prepared.stats.refused_rows ?? {})) {
    if (Object.keys(reasons).length > 0) {
      opts.log?.warn('bundle.rows_left_out', { bundleId, file, ...reasons });
    }
  }
  for (const [file, reasons] of Object.entries(prepared.stats.left_out_items ?? {})) {
    opts.log?.warn('bundle.items_left_out', { bundleId, file, ...reasons });
  }
  progress('assets_checked', { assets: prepared.assets.length });
  let photos;
  try {
    photos = await copyAssets(db, reader, prepared.assets, opts.media);
  } catch (error) {
    if (!(error instanceof BundleAssetError)) {
      throw error;
    }
    const stats = withAssetFailure(prepared.stats, error.message);
    await recordRejection(db, bundleId, stats);
    await clearStaging(db, opts.log);
    return { status: 'rejected', stats };
  }

  progress('merge_started');
  let parties: PartyCounts | null = null;
  let upserted: UpsertOutcome | null = null;
  let state = '';
  await db.transaction(async (tx) => {
    // Before the first write, so an admin's change made while the load runs is a new state to the
    // next one. The tables of the files left out are still those of the live edition's state.
    state = prepared.unchanged.state ?? (await loaderState(tx));
    await forgetUndoneLoad(tx, bundleId);
    const written = await applyUpsert(tx, {
      bundleId,
      now: opts.now,
      files,
      officesLeftOut,
      photos,
      progress,
    });
    upserted = written;
    if (files.has('forms')) {
      await applyForms(tx, bundleId);
    }
    if (files.has('parties')) {
      parties = await applyParties(tx, bundleId);
    }
    if (files.has('elector_contests')) {
      await applyElectorContests(tx, bundleId);
    }
    if (prepared.manifest.kind === 'full') {
      // After every civic table and L-headline-deadline, so both read what this load wrote.
      if (prepared.manifest.files.some((file) => file.name === 'field_report_resolutions')) {
        await markFieldReportsFixed(tx, bundleId, opts.now); // PIPE-loader-field-reports
      }
      // PIPE-loader-completeness
      const labels = await writeCompleteness(tx, bundleId, opts.now);
      progress('completeness_complete', { targets: labels.offices, written: labels.changed });
    }
    await retireTakenDownContactPoints(tx, sql`${opts.now.toISOString()}::timestamptz`);
    // After the last upsert, so the notices commit exactly when the changed rows do.
    await enqueueDeadlineNotices(tx, opts.enqueue, bundleId, notices);
    await enqueueGovernmentEnds(tx, opts.enqueue, bundleId, ends);
    await recordDeadlineNoticeCount(tx, bundleId, notices.length, prepared.stats);
    // After the last write of an office: a title correction locks its office first, then its words.
    await addOfficeWords(tx, written.searched);
    if (prepared.manifest.kind === 'full') {
      // With the rows, so a load that ends before its record leaves no changed office unscored.
      const offices = await queueChangedOffices(tx, bundleId);
      opts.log?.info('bundle.offices_to_score', { bundleId, offices });
    }
    // Written with the rows, so it tells that they are in place however the load ends (D-1115).
    await tx.execute(
      sql`update data_bundles set loaded_at = ${opts.now.toISOString()}::timestamptz
          where id = ${bundleId}::uuid`,
    );
  });

  progress('merge_committed');
  await applyGeometry(db, bundleId, prepared.geometry.states, prepared.geometry.staged, opts.log);
  // After the merge has committed and before record() enqueues score.offices.
  progress('geometry_complete');
  await analyzeLoadedTables(db);

  const stats = await record(db, prepared, opts, parties, upserted, state);
  await releaseUnlessMatched(db, prepared, opts.log);
  return { status: 'loaded', stats };
}
