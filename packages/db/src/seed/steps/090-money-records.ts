import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { localDateTimeIn, newId } from '@citizenrun/shared';
import { OverrideValueRowSchema } from '@citizenrun/shared/kinds';
import { disputeDue } from '@citizenrun/shared/record';
import { sql } from 'drizzle-orm';
import type { Db } from '../../client.ts';
import { diskReader } from '../../bundle/reader.ts';
import { loadMoneyBundle, loadRecordsBundle } from '../../records.ts';
import type { Enqueue } from '../../queue/enqueue.ts';
import { SEED_USER_IDS, seedId } from '../ids.ts';
import type { SeedStep } from '../index.ts';
import { SeedError } from '../step.ts';

// Seed step 090-money-records (D-577 item 3, D-581): the committed sample money folder loaded
// through the same core J-money.load runs, one open report by seed_user_01 with its hold, one
// active override by seed_admin, and Funding switched on; then the sample records folder loaded
// through the core J-records.load runs; then, whether or not either folder exists, the record
// switches turned on for the seeded stack. The seed never runs in production, and the migrations
// and the harness keep every switch off. Every helper of the step lives in this file: the import
// fence admits only this seed file.

/** The committed sample money folder's manifest; absent until the first real money bundle is copied (B-sample). */
export const MONEY_SAMPLE_MANIFEST: string = fileURLToPath(
  new URL('../sample-bundle/money/manifest.json', import.meta.url),
);

/** The committed sample records folder's manifest; absent until the first label run's records bundle is copied (D-581). */
export const RECORDS_SAMPLE_MANIFEST: string = fileURLToPath(
  new URL('../sample-bundle/records/manifest.json', import.meta.url),
);

/** The scopes whose record directions the seeded stack shows (D-577 item 3). */
export const SEED_DIRECTION_SCOPES = ['US', 'NC', 'WA'] as const;

export type SeedMoneyOptions = {
  readonly moneyManifestPath: string;
  readonly recordsManifestPath: string;
  readonly enqueue: Enqueue;
};

/** The two seeded rows' target: a loaded receipt that is not a small group. */
type MoneyTarget = {
  id: string;
  source_key: string;
  source_url: string;
  amount_net_cents: number;
  count: number | null;
  person_id: string | null;
};

const SEED_REPORTER = SEED_USER_IDS['01'];
const SEED_ADMIN = SEED_USER_IDS.admin;
// 02 section 5.4: the earliest US date, so every jurisdiction's today is this date or later.
const CLOCK_PREFILTER_ZONE = 'Pacific/Pago_Pago';

type ClockElection = { date: string; zone: string | null };

async function money<T>(db: Db, query: ReturnType<typeof sql>): Promise<T[]> {
  return db.execute<T & Record<string, unknown>>(query, 'objects');
}

/** Deletes the report, hold and override rows an earlier run of this step wrote. */
async function deleteSeeded(db: Db): Promise<void> {
  await db.execute(
    sql`delete from record_holds
        where report_id in (select id from record_reports where reporter_id = ${SEED_REPORTER}::uuid)`,
  );
  await db.execute(sql`delete from record_reports where reporter_id = ${SEED_REPORTER}::uuid`);
  await db.execute(sql`delete from record_overrides where created_by = ${SEED_ADMIN}::uuid`);
}

/** Loads the folder through every gate; a sample that fails one is a build error (D-581). */
async function loadSample(db: Db, path: string, anchor: Date, enqueue: Enqueue): Promise<void> {
  const reader = diskReader(path);
  const manifest = await reader.readKindManifest(path);
  const [row] = await money<{ id: string }>(
    db,
    sql`insert into data_bundles (id, version, kind, status)
        values (${newId()}::uuid, ${manifest.version}, 'money', 'loading')
        on conflict (version) do update set status = 'loading'
        returning id`,
  );
  if (row === undefined) {
    throw new SeedError('the sample money bundle row could not be written');
  }
  const result = await loadMoneyBundle(db, reader, path, {
    bundleId: row.id,
    approved: false,
    now: anchor,
    enqueue,
  });
  if (result.status !== 'loaded') {
    const gate = result.stats.gates.find((entry) => !entry.passed)?.name ?? 'none';
    throw new SeedError(`sample money bundle ended ${result.status} at gate ${gate}`);
  }
}

/**
 * Loads the sample records folder through every gate unless a loaded bundle of its version
 * exists; a sample that fails one is a build error (D-581). True when it loaded now.
 */
async function loadRecordsSample(
  db: Db,
  path: string,
  anchor: Date,
  enqueue: Enqueue,
): Promise<boolean> {
  const reader = diskReader(path);
  const manifest = await reader.readKindManifest(path);
  // index: data_bundles_version_key
  const [existing] = await money<{ status: string }>(
    db,
    sql`select status from data_bundles where version = ${manifest.version}`,
  );
  if (existing?.status === 'loaded') {
    return false;
  }
  const [row] = await money<{ id: string }>(
    db,
    sql`insert into data_bundles (id, version, kind, status)
        values (${newId()}::uuid, ${manifest.version}, 'records', 'loading')
        on conflict (version) do update set status = 'loading'
        returning id`,
  );
  if (row === undefined) {
    throw new SeedError('the sample records bundle row could not be written');
  }
  const result = await loadRecordsBundle(db, reader, path, {
    bundleId: row.id,
    approved: false,
    now: anchor,
    enqueue,
  });
  if (result.status !== 'loaded') {
    const gate = result.stats.gates.find((entry) => !entry.passed)?.name ?? 'none';
    throw new SeedError(`sample records bundle ended ${result.status} at gate ${gate}`);
  }
  return true;
}

/** Turns records_on and topic_lines_on on, and directions on for SEED_DIRECTION_SCOPES, by seed_admin at the anchor. */
async function switchRecordsOn(db: Db, anchor: Date): Promise<void> {
  await db.execute(
    sql`update app_flags set enabled = true where key in ('records_on', 'topic_lines_on')`,
  );
  await db.execute(
    sql`update record_scope_rules
        set directions = 'on', updated_at = ${anchor.toISOString()}::timestamptz,
            updated_by = ${SEED_ADMIN}::uuid
        where scope = any(${sql.param([...SEED_DIRECTION_SCOPES])}::text[])`,
  );
}

/**
 * The first two receipts that are not small groups, by key, each with the person of the first
 * finance link it resolves through: the recipient's principal or authorized committee link for a
 * contribution, the candidate link for spending, the state filer link for a state row.
 */
async function seedTargets(db: Db): Promise<MoneyTarget[]> {
  return money<MoneyTarget>(
    db,
    sql`select r.id, r.source_key, r.source_url, r.amount_net_cents::float8 as amount_net_cents,
               r.count,
               (select l.person_id from finance_filer_links l
                where l.scope = r.scope and l.cycle = r.cycle
                  and ((r.channel in ('direct', 'earmarked_through', 'via_jfc', 'jfc_transfer', 'bundled_3l')
                        and l.filer_kind = 'fec_committee'
                        and l.fec_committee_id = r.recipient_committee_id
                        and l.fec_designation in ('P', 'A'))
                    or (r.channel in ('ie_support', 'ie_oppose', 'comm_cost_support', 'comm_cost_oppose', 'ec')
                        and l.filer_kind = 'fec_candidate'
                        and l.fec_candidate_id = r.candidate_id)
                    or (r.channel in ('state_direct', 'state_ie')
                        and l.filer_kind = 'state_filer'
                        and l.state_filer_id = r.state_filer_id))
                order by l.source_key collate "C"
                limit 1) as person_id
        from money_receipts r
        where not r.small_group
        order by r.source_key collate "C"
        limit 2`,
  );
}

/**
 * The upcoming elections of the offices the person holds or has a non-withdrawn candidacy for
 * (L-record-clock "Which elections"); no statement for a null person.
 */
async function seedClockElections(
  db: Db,
  personId: string | null,
  anchor: Date,
): Promise<ClockElection[]> {
  if (personId === null) {
    return [];
  }
  const ids = sql.param([personId]);
  const today = localDateTimeIn(CLOCK_PREFILTER_ZONE, anchor).date;
  // The API's clock elections statement (L-record-clock); the seed cannot import the API.
  const rows = await money<ClockElection>(
    db,
    sql`with offs as (
          select oh.office_id from officeholders oh
          where oh.person_id = any(${ids}::uuid[]) and oh.until is null
          union
          select e.office_id from candidacies c join elections e on e.id = c.election_id
          where c.person_id = any(${ids}::uuid[]) and c.status <> 'withdrawn'
        )
        select e.election_date::text as date, j.timezone as zone
        from elections e
        join offs on offs.office_id = e.office_id
        join offices o on o.id = e.office_id
        join jurisdictions j on j.id = o.jurisdiction_id
        where e.retired_at is null and e.election_date >= ${today}::date
        order by e.election_date, e.id`,
  );
  return rows.map((row) => ({ date: row.date, zone: row.zone }));
}

/** One open report by seed_user_01 on `target`, with its active hold. */
async function insertReport(db: Db, target: MoneyTarget, anchor: Date): Promise<void> {
  const reportId = seedId('record_report', 1, anchor);
  const host = new URL(target.source_url).hostname.toLowerCase();
  // PC12C-21: the clock runs from the report's creation and is fixed when the row is written.
  const elections = await seedClockElections(db, target.person_id, anchor);
  const { dueAt, electionWindow } = disputeDue(anchor, elections);
  await db.execute(
    sql`insert into record_reports (id, reporter_id, channel, target_type, target_id, person_id,
                                    target_key, source_url, source_host, reason, note, status, due_at,
                                    election_window, created_at)
        values (${reportId}::uuid, ${SEED_REPORTER}::uuid, 'app', 'money_row', ${target.id}::uuid,
                ${target.person_id}::uuid, ${target.source_key}, ${target.source_url}, ${host},
                'wrong_value', null, 'open', ${dueAt.toISOString()}::timestamptz, ${electionWindow},
                ${anchor.toISOString()}::timestamptz)`,
  );
  await db.execute(
    sql`insert into record_holds (id, report_id, target_type, target_id, person_id, target_key, status,
                                  placed_by, created_at)
        values (${seedId('record_hold', 1, anchor)}::uuid, ${reportId}::uuid, 'money_row',
                ${target.id}::uuid, ${target.person_id}::uuid, ${target.source_key}, 'active', 'report',
                ${anchor.toISOString()}::timestamptz)`,
  );
}

/** One active override by seed_admin on `target` that sets the row's own figures: nothing invented. */
async function insertOverride(db: Db, target: MoneyTarget, anchor: Date): Promise<void> {
  const value = OverrideValueRowSchema.parse({
    target_type: 'money_row',
    action: 'set',
    amount_net_cents: target.amount_net_cents,
    count: target.count,
  });
  await db.execute(
    sql`insert into record_overrides (id, target_type, target_id, person_id, target_key, action, value,
                                      source_url, status, created_by, report_id, created_at)
        values (${seedId('record_override', 1, anchor)}::uuid, 'money_row', ${target.id}::uuid,
                ${target.person_id}::uuid, ${target.source_key}, 'set', ${JSON.stringify(value)}::jsonb,
                ${target.source_url}, 'active', ${SEED_ADMIN}::uuid, null,
                ${anchor.toISOString()}::timestamptz)`,
  );
}

/** Loads the sample money folder when present with its report, hold and override and turns funding_on and lobbying_on on. */
async function seedMoney(db: Db, anchor: Date, opts: SeedMoneyOptions): Promise<boolean> {
  if (!existsSync(opts.moneyManifestPath)) {
    return false;
  }
  await deleteSeeded(db);
  await loadSample(db, opts.moneyManifestPath, anchor, opts.enqueue);
  const targets = await seedTargets(db);
  const [reported, overridden] = targets;
  if (reported === undefined || overridden === undefined) {
    throw new SeedError(
      'the sample money bundle has fewer than two receipts that are not small groups',
    );
  }
  await insertReport(db, reported, anchor);
  await insertOverride(db, overridden, anchor);
  await db.execute(
    sql`update app_flags set enabled = true, updated_by = null, updated_at = now()
        where key in ('funding_on', 'lobbying_on')`,
  );
  return true;
}

/**
 * Loads the sample money folder, then the sample records folder, each when present, and turns
 * the record switches on whether or not either exists. `loaded` is the money folder's load,
 * `recordsLoaded` whether the records folder loaded in this run.
 */
export async function seedMoneyRecords(
  db: Db,
  anchor: Date,
  opts: SeedMoneyOptions,
): Promise<{ readonly loaded: boolean; readonly recordsLoaded: boolean }> {
  const loaded = await seedMoney(db, anchor, opts);
  const recordsLoaded = existsSync(opts.recordsManifestPath)
    ? await loadRecordsSample(db, opts.recordsManifestPath, anchor, opts.enqueue)
    : false;
  await switchRecordsOn(db, anchor);
  return { loaded, recordsLoaded };
}

export const step: SeedStep = {
  name: '090-money-records',
  async run(tx, ctx) {
    // The core's own transactions become savepoints of the runner's transaction.
    const { loaded } = await seedMoneyRecords(tx, ctx.anchor, {
      moneyManifestPath: MONEY_SAMPLE_MANIFEST,
      recordsManifestPath: RECORDS_SAMPLE_MANIFEST,
      enqueue: ctx.enqueue,
    });
    if (!loaded) {
      ctx.log.info('seed.money_records_skipped', {});
    }
  },
};
