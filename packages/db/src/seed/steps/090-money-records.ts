import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { localDateTimeIn, newId } from '@citizenrun/shared';
import { OverrideValueRowSchema } from '@citizenrun/shared/kinds';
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
const REPORT_DUE_BUSINESS_DAYS = 5; // L-business-days

// L-business-days: calendar days stepped in America/New_York, Saturdays and Sundays skipped, the
// time of day kept. Kept here until the shared helper exists on this code line.
const BUSINESS_DAYS_ZONE = 'America/New_York';
const DAY_MS = 86_400_000;
const MINUTE_MS = 60_000;
const LOCAL_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const LOCAL_TIME = /^(\d{2}):(\d{2})$/;

/** The wall-clock minute at `ms` in the zone, as milliseconds of a UTC date with those fields. */
function wallMinute(ms: number): number {
  const local = localDateTimeIn(BUSINESS_DAYS_ZONE, new Date(ms));
  const date = LOCAL_DATE.exec(local.date);
  const time = LOCAL_TIME.exec(local.time);
  if (date === null || time === null) {
    throw new RangeError('The local date or time did not parse.');
  }
  return Date.UTC(
    Number(date[1]),
    Number(date[2]) - 1,
    Number(date[3]),
    Number(time[1]),
    Number(time[2]),
  );
}

/** The instant `n` business days after `at` in America/New_York, at the same local time of day. */
function addBusinessDays(at: Date, n: number): Date {
  const start = at.getTime();
  const seconds = ((start % MINUTE_MS) + MINUTE_MS) % MINUTE_MS;
  const wall = wallMinute(start);
  const timeOfDay = ((wall % DAY_MS) + DAY_MS) % DAY_MS;
  let day = wall - timeOfDay;
  for (let left = n; left > 0;) {
    day += DAY_MS;
    const weekday = new Date(day).getUTCDay();
    if (weekday !== 0 && weekday !== 6) {
      left -= 1;
    }
  }
  const target = day + timeOfDay;
  // The zone's offset at the target wall time: guess, then correct once across a DST change.
  let instant = target - (wallMinute(target) - target);
  instant = target - (wallMinute(instant) - instant);
  return new Date(instant + seconds);
}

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

/** One open report by seed_user_01 on `target`, with its active hold. */
async function insertReport(db: Db, target: MoneyTarget, anchor: Date): Promise<void> {
  const reportId = seedId('record_report', 1, anchor);
  const host = new URL(target.source_url).hostname.toLowerCase();
  const due = addBusinessDays(anchor, REPORT_DUE_BUSINESS_DAYS);
  await db.execute(
    sql`insert into record_reports (id, reporter_id, channel, target_type, target_id, person_id,
                                    target_key, source_url, source_host, reason, note, status, due_at,
                                    election_window, created_at)
        values (${reportId}::uuid, ${SEED_REPORTER}::uuid, 'app', 'money_row', ${target.id}::uuid,
                ${target.person_id}::uuid, ${target.source_key}, ${target.source_url}, ${host},
                'wrong_value', null, 'open', ${due.toISOString()}::timestamptz, false,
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

/** Loads the sample money folder when present with its report, hold and override and turns funding_on on. */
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
        where key = 'funding_on'`,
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
