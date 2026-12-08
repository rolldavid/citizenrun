import {
  GENERIC_RUN_PLAN_STEPS,
  PlanStateSchema,
  createLogger,
  resolveNotificationSetting,
} from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '../../client.ts';
import {
  AccountNoticeTargetSchema,
  DeadlineChangedTargetSchema,
  DeadlineReminderTargetSchema,
  PublicDeclarationTargetSchema,
  accountNoticeRow,
  deadlineChangedRow,
  deadlineReminderRow,
  publicDeclarationRow,
} from '../../notifications/storage.ts';
import type { NotificationRowInput } from '../../notifications/storage.ts';
import { createEnqueue } from '../../queue/enqueue.ts';
import {
  captureLogs,
  createTestBoss,
  getTestBucket,
  getTestDb,
  resetStorage,
} from '../../testing/index.ts';
import { restorePowersAfterEach } from '../../testing/keep-powers.ts';
import { SEED_USER_IDS, seedId } from '../ids.ts';
import type { SeedUserKey } from '../ids.ts';
import { SEED_STEPS, runSeed } from '../index.ts';

// The sample bundle holds power_phrases, which write the kept powers table.
restorePowersAfterEach();

// TEST-seed-declarations: runSeed with steps 000 to 040 on the committed sample. Nothing of the sample
// (a count, slug or name) is written here; each expectation is recomputed from the loaded rows.

const NOW = new Date('2027-03-05T12:00:30.000Z');
const ANCHOR = new Date('2027-03-05T12:00:00.000Z');
const SEED_TIMEOUT_MS = 300_000;
const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;

function key(n: number): SeedUserKey {
  return String(n).padStart(2, '0') as SeedUserKey;
}

function user(n: number): string {
  return SEED_USER_IDS[key(n)];
}

async function seed(): Promise<void> {
  await runSeed(getTestDb(), {
    appEnv: 'local',
    allowStaging: false,
    now: NOW,
    media: await getTestBucket('media'),
    enqueue: createEnqueue(await createTestBoss()),
    log: createLogger({ service: 'api', level: 'error', sink: () => undefined }),
    steps: SEED_STEPS.filter((step) => step.name <= '040-declarations'),
  });
}

async function rows<T extends Record<string, unknown>>(
  db: Db,
  query: ReturnType<typeof sql>,
): Promise<T[]> {
  return db.execute<T>(query, 'objects');
}

type Declared = {
  n: number;
  id: string;
  office_id: string;
  election_id: string | null;
  ballot_line: string | null;
  is_public: boolean;
  announced_at: string | null;
  ended_at: string | null;
  plan_state: unknown;
  partisan: boolean | null;
  signatures_required: number | null;
  filing_fee_cents: string | null;
  today: string;
};

/** Users 01 to 10's declarations with their office's facts and today in the office's zone. */
async function declared(db: Db): Promise<Map<number, Declared>> {
  const out = new Map<number, Declared>();
  for (let n = 1; n <= 10; n += 1) {
    const found = await rows<Omit<Declared, 'n'>>(
      db,
      sql`select d.id::text as id, d.office_id::text as office_id, d.election_id::text as election_id,
                 d.ballot_line, d.is_public, d.announced_at::text as announced_at,
                 d.ended_at::text as ended_at, d.plan_state, o.partisan, o.signatures_required,
                 o.filing_fee_cents::text as filing_fee_cents,
                 (${ANCHOR.toISOString()}::timestamptz
                   at time zone coalesce(j.timezone, 'America/New_York'))::date::text as today
          from declarations d
          join offices o on o.id = d.office_id
          join jurisdictions j on j.id = o.jurisdiction_id
          where d.user_id = ${user(n)}::uuid`,
    );
    expect(found.length, `seed_user_${key(n)}`).toBeLessThanOrEqual(1);
    const row = found[0];
    if (row !== undefined) out.set(n, { n, ...row });
  }
  return out;
}

/** The earliest upcoming democratic primary of the office, recomputed. */
async function democraticPrimary(db: Db, d: Declared): Promise<string | null> {
  const [row] = await rows<{ id: string }>(
    db,
    sql`select e.id::text as id from elections e
        where e.office_id = ${d.office_id}::uuid and e.retired_at is null and e.kind = 'primary'
          and e.party = 'democratic' and e.election_date >= ${d.today}::date
        order by e.election_date, e.id limit 1`,
  );
  return row?.id ?? null;
}

/** The office's next fileable election by L-target-election rules 1 and 2, recomputed. */
async function nextFileable(db: Db, d: Declared): Promise<string | null> {
  const [row] = await rows<{ id: string }>(
    db,
    sql`select e.id::text as id from elections e
        where e.office_id = ${d.office_id}::uuid and e.retired_at is null
          and e.kind in ('primary', 'general', 'special')
          and (e.filing_deadline >= ${d.today}::date
            or (e.filing_deadline is null and e.election_date > ${d.today}::date))
        order by coalesce(e.filing_deadline, e.election_date), e.election_date,
          case e.kind when 'primary' then 1 when 'general' then 2 else 3 end,
          coalesce(e.party, '') collate "C", e.id
        limit 1`,
  );
  return row?.id ?? null;
}

async function firstTrack(
  db: Db,
  electionId: string | null,
  track: string,
): Promise<{ id: string; signatures: number | null; fee_cents: string | null } | null> {
  if (electionId === null) return null;
  const [row] = await rows<{ id: string; signatures: number | null; fee_cents: string | null }>(
    db,
    sql`select id::text as id, signatures, fee_cents::text as fee_cents from filing_tracks
        where election_id = ${electionId}::uuid and track = ${track} order by id limit 1`,
  );
  return row ?? null;
}

/** The line, election and track that L-ballot-select gives the user, recomputed. */
async function expectedChoice(
  db: Db,
  d: Declared,
): Promise<{ line: string | null; electionId: string | null; trackKind: string | null }> {
  if (d.partisan === true && d.n % 2 === 1) {
    const primary = await democraticPrimary(db, d);
    return primary === null
      ? { line: null, electionId: await nextFileable(db, d), trackKind: null }
      : { line: 'party:democratic', electionId: primary, trackKind: 'party_primary' };
  }
  if (d.partisan === true) {
    const [general] = await rows<{ id: string }>(
      db,
      sql`select e.id::text as id from elections e
          where e.office_id = ${d.office_id}::uuid and e.retired_at is null and e.kind = 'general'
            and e.election_date >= ${d.today}::date
          order by e.election_date, e.id limit 1`,
    );
    return { line: 'independent', electionId: general?.id ?? null, trackKind: 'independent' };
  }
  return { line: null, electionId: await nextFileable(db, d), trackKind: 'nonpartisan' };
}

/** The user's first followed office by slug that is neither retired nor a placeholder. */
async function firstFollowed(db: Db, n: number): Promise<string | null> {
  const [row] = await rows<{ id: string }>(
    db,
    sql`select o.id::text as id from follows f join offices o on o.id = f.target_id
        where f.follower_id = ${user(n)}::uuid and f.target_type = 'office'
          and o.retired_at is null and o.placeholder = false
        order by o.slug collate "C" limit 1`,
  );
  return row?.id ?? null;
}

/** The first office of the user's districts by slug that is neither retired nor a placeholder. */
async function firstOfDistricts(db: Db, n: number): Promise<string | null> {
  const [row] = await rows<{ id: string }>(
    db,
    sql`select o.id::text as id from user_districts ud join offices o on o.district_id = ud.district_id
        where ud.user_id = ${user(n)}::uuid and o.retired_at is null and o.placeholder = false
        order by o.slug collate "C" limit 1`,
  );
  return row?.id ?? null;
}

type StoredNotification = {
  id: string;
  type: string;
  actor_id: string | null;
  target: Record<string, unknown>;
  group_key: string | null;
  dedupe_key: string | null;
  pinned: boolean;
  read_at: string | null;
  created_at: string;
};

async function notificationsOf(db: Db, n: number): Promise<StoredNotification[]> {
  return rows<StoredNotification>(
    db,
    sql`select id::text as id, type, actor_id::text as actor_id, target, group_key, dedupe_key,
               pinned, read_at::text as read_at, created_at::text as created_at
        from notifications where user_id = ${user(n)}::uuid
        order by created_at, id`,
  );
}

function iso(value: string | null): string | null {
  return value === null ? null : new Date(value).toISOString();
}

beforeEach(async () => {
  await resetStorage();
  captureLogs().clear();
});

describe('040-declarations', () => {
  it('ten declarations for users 01 to 10', { timeout: SEED_TIMEOUT_MS }, async () => {
    await seed();
    const db = getTestDb();
    const found = await declared(db);
    expect([...found.keys()]).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    for (const d of found.values()) {
      expect(d.ended_at).toBeNull();
      const first = (await firstFollowed(db, d.n)) ?? (await firstOfDistricts(db, d.n));
      expect(d.office_id, `seed_user_${key(d.n)}`).toBe(first);
    }
    const [others] = await rows<{ n: number }>(
      db,
      sql`select count(*)::int as n from declarations`,
    );
    expect(others?.n).toBe(10);
  });

  it(
    'a user whose follows are all placeholders declares on the first real office of their districts',
    { timeout: SEED_TIMEOUT_MS },
    async () => {
      await seed();
      const db = getTestDb();
      const found = await declared(db);
      let fallbacks = 0;
      for (let n = 1; n <= 10; n += 1) {
        if ((await firstFollowed(db, n)) !== null) continue;
        fallbacks += 1;
        const office = await firstOfDistricts(db, n);
        expect(office, `seed_user_${key(n)}`).not.toBeNull();
        expect(found.get(n)?.office_id, `seed_user_${key(n)}`).toBe(office);
        const [real] = await rows<{ placeholder: boolean; retired: boolean }>(
          db,
          sql`select placeholder, retired_at is not null as retired from offices
              where id = ${office}::uuid`,
        );
        expect(real).toEqual({ placeholder: false, retired: false });
      }
      // The case proves nothing unless the committed sample gives at least one such user.
      expect(fallbacks).toBeGreaterThan(0);
    },
  );

  it('ballot lines by parity', { timeout: SEED_TIMEOUT_MS }, async () => {
    await seed();
    const db = getTestDb();
    for (const d of (await declared(db)).values()) {
      const label = `seed_user_${key(d.n)}`;
      if (d.partisan !== true) {
        expect(d.ballot_line, label).toBeNull();
      } else if (d.n % 2 === 0) {
        expect(d.ballot_line, label).toBe('independent');
      } else {
        const primary = await democraticPrimary(db, d);
        expect(d.ballot_line, label).toBe(primary === null ? null : 'party:democratic');
      }
    }
  });

  it('the election and track follow the line', { timeout: SEED_TIMEOUT_MS }, async () => {
    await seed();
    const db = getTestDb();
    for (const d of (await declared(db)).values()) {
      const label = `seed_user_${key(d.n)}`;
      const expected = await expectedChoice(db, d);
      expect(d.ballot_line, label).toBe(expected.line);
      expect(d.election_id, label).toBe(expected.electionId);
      if (d.election_id !== null) {
        const [election] = await rows<{ kind: string }>(
          db,
          sql`select kind from elections where id = ${d.election_id}::uuid`,
        );
        expect(['primary_runoff', 'general_runoff'], label).not.toContain(election?.kind);
      }
    }
  });

  it('the first two applicable steps are done', { timeout: SEED_TIMEOUT_MS }, async () => {
    await seed();
    const db = getTestDb();
    for (const d of (await declared(db)).values()) {
      const label = `seed_user_${key(d.n)}`;
      const choice = await expectedChoice(db, d);
      const track =
        choice.trackKind === null ? null : await firstTrack(db, d.election_id, choice.trackKind);
      const signatures = track?.signatures ?? d.signatures_required;
      const fee = track?.fee_cents ?? d.filing_fee_cents;
      // A nonpartisan-only election (D-959) leaves a partisan office no line to choose.
      const kinds =
        d.election_id === null
          ? []
          : (
              await rows<{ track: string }>(
                db,
                sql`select track from filing_tracks
                    where election_id = ${d.election_id}::uuid and track <> 'incumbent'`,
              )
            ).map((row) => row.track);
      const nonpartisanOnly = kinds.length > 0 && kinds.every((kind) => kind === 'nonpartisan');
      const holds = (when: string) =>
        when === 'always' ||
        (when === 'partisan' && d.partisan === true && !nonpartisanOnly) ||
        (when === 'signatures' && signatures !== null && signatures > 0) ||
        (when === 'fee' && fee !== null && Number(fee) > 0);
      const firstTwo = GENERIC_RUN_PLAN_STEPS.filter((step) => holds(step.when))
        .slice(0, 2)
        .map((step) => step.id);
      const state = PlanStateSchema.parse(d.plan_state);
      expect(Object.keys(state.steps ?? {}), label).toEqual(firstTwo);
      for (const step of Object.values(state.steps ?? {})) {
        expect(step.done).toBe(true);
        expect(step.done_at).not.toBeNull();
      }
      expect(state.petition).toBeNull();
      expect(state.filed).toBe(false);
    }
  });

  it('users 01 to 04 are public', { timeout: SEED_TIMEOUT_MS }, async () => {
    await seed();
    for (const d of (await declared(getTestDb())).values()) {
      if (d.n <= 4) {
        expect(d.is_public).toBe(true);
        expect(iso(d.announced_at)).toBe(new Date(ANCHOR.getTime() - d.n * HOUR_MS).toISOString());
      } else {
        expect(d.is_public).toBe(false);
        expect(d.announced_at).toBeNull();
      }
    }
  });

  it('seed_user_02 opted in to reminder email', { timeout: SEED_TIMEOUT_MS }, async () => {
    await seed();
    const settings = await rows<{ n: number; settings: unknown }>(
      getTestDb(),
      sql`select case id when ${user(2)}::uuid then 2 else 3 end as n,
                 notification_settings as settings
          from users where id in (${user(2)}::uuid, ${user(3)}::uuid) order by 1`,
    );
    const [second, third] = settings;
    expect(resolveNotificationSetting(second?.settings, 'deadline_reminder', 'email')).toBe(true);
    expect(resolveNotificationSetting(second?.settings, 'deadline_reminder', 'push')).toBe(true);
    expect(resolveNotificationSetting(third?.settings, 'deadline_reminder', 'email')).toBe(false);
  });

  it("seed_user_01's notifications", { timeout: SEED_TIMEOUT_MS }, async () => {
    await seed();
    const db = getTestDb();
    const found = await declared(db);
    const own = found.get(1);
    expect(own).toBeDefined();
    if (own === undefined) return;

    const [exported] = await rows<{
      id: string;
      status: string;
      object_key: string | null;
      ready_at: string;
      expires_at: string;
      created_at: string;
    }>(
      db,
      sql`select id::text as id, status, object_key, ready_at::text as ready_at,
                 expires_at::text as expires_at, created_at::text as created_at
          from data_exports where user_id = ${user(1)}::uuid`,
    );
    expect(exported).toMatchObject({ status: 'expired', object_key: null });
    expect(iso(exported?.ready_at ?? null)).toBe(
      new Date(ANCHOR.getTime() - 72 * HOUR_MS).toISOString(),
    );
    expect(iso(exported?.expires_at ?? null)).toBe(
      new Date(ANCHOR.getTime() - 48 * HOUR_MS).toISOString(),
    );

    // The rows the storage builders give for the step's inputs, oldest first.
    const at = (offset: number) => new Date(ANCHOR.getTime() + offset);
    const expected: { k: number; createdAt: Date; row: NotificationRowInput }[] = [
      {
        k: 1,
        createdAt: at(-72 * HOUR_MS),
        row: accountNoticeRow({
          recipientId: user(1),
          kind: 'export_ready',
          subjectType: 'export',
          subjectId: exported?.id ?? '',
          utcDate: at(-72 * HOUR_MS)
            .toISOString()
            .slice(0, 10),
        }),
      },
    ];
    for (const [k, n] of [
      [2, 4],
      [3, 3],
      [4, 2],
    ] as const) {
      const d = found.get(n);
      if (d === undefined) continue;
      expected.push({
        k,
        createdAt: at(-n * HOUR_MS),
        row: publicDeclarationRow({
          declarationId: d.id,
          officeId: d.office_id,
          declarerId: user(n),
        }),
      });
    }
    const choice = await expectedChoice(db, own);
    const track =
      choice.trackKind === null ? null : await firstTrack(db, own.election_id, choice.trackKind);
    const [closing] = await rows<{ closes_on: string | null; closes_time: string | null }>(
      db,
      track === null
        ? sql`select filing_deadline::text as closes_on,
                     to_char(filing_deadline_time, 'HH24:MI') as closes_time
              from elections where id = ${own.election_id}::uuid`
        : sql`select coalesce(t.closes_on, e.filing_deadline)::text as closes_on,
                     case when t.closes_on is not null then to_char(t.closes_time, 'HH24:MI')
                          else to_char(e.filing_deadline_time, 'HH24:MI') end as closes_time
              from filing_tracks t join elections e on e.id = t.election_id
              where t.id = ${track.id}::uuid`,
    );
    if (own.election_id !== null && closing?.closes_on != null) {
      expected.push({
        k: 5,
        createdAt: at(-HOUR_MS),
        row: deadlineReminderRow({
          electionId: own.election_id,
          officeId: own.office_id,
          declarationId: own.id,
          days: 30,
          threshold: 30,
          closesOn: closing.closes_on,
          closesTime: closing.closes_time,
        }),
      });
    }
    expected.push({
      k: 6,
      createdAt: at(-10 * MINUTE_MS),
      row: deadlineChangedRow({
        targetType: own.election_id === null ? 'office' : 'election',
        targetId: own.election_id ?? own.office_id,
        officeId: own.office_id,
        declarationId: own.id,
        bundleId: null,
        changes: [{ field: 'where_to_file', old: null, new: null, formId: null }],
        utcDate: ANCHOR.toISOString().slice(0, 10),
      }),
    });
    expect([5, 6]).toContain(expected.length);

    const stored = await notificationsOf(db, 1);
    expect(stored).toHaveLength(expected.length);
    const read = Math.floor(expected.length / 2);
    for (const [i, entry] of expected.entries()) {
      const row = stored[i];
      expect(row?.id).toBe(seedId('notification', entry.k, entry.createdAt));
      expect(row?.type).toBe(entry.row.type);
      expect(row?.actor_id).toBe(entry.row.actorId);
      expect(row?.target).toEqual(entry.row.target);
      expect(row?.group_key).toBe(entry.row.groupKey);
      expect(row?.dedupe_key).toBe(entry.row.dedupeKey);
      expect(row?.pinned).toBe(entry.row.type === 'deadline_changed');
      expect(iso(row?.created_at ?? null)).toBe(entry.createdAt.toISOString());
      expect(iso(row?.read_at ?? null)).toBe(
        i < read ? new Date(entry.createdAt.getTime() + 5 * MINUTE_MS).toISOString() : null,
      );
    }
    const schemas = {
      public_declaration: PublicDeclarationTargetSchema,
      deadline_reminder: DeadlineReminderTargetSchema,
      deadline_changed: DeadlineChangedTargetSchema,
      account_notice: AccountNoticeTargetSchema,
    } as const;
    for (const row of stored) {
      const schema = schemas[row.type as keyof typeof schemas];
      expect(schema.safeParse(row.target).success, row.type).toBe(true);
    }
    const notice = stored.find((row) => row.type === 'account_notice');
    expect(notice?.target['subject_type']).toBe('export');
    expect(notice?.target['subject_id']).toBe(exported?.id);
    // The pinned change notice is unread.
    expect(stored.find((row) => row.type === 'deadline_changed')?.read_at).toBeNull();
  });

  it('no admin_alert is written by this step', { timeout: SEED_TIMEOUT_MS }, async () => {
    await seed();
    const [row] = await rows<{ n: number }>(
      getTestDb(),
      sql`select count(*)::int as n from notifications where type = 'admin_alert'`,
    );
    expect(row?.n).toBe(0);
  });

  it('no ballot line in any notification target', { timeout: SEED_TIMEOUT_MS }, async () => {
    await seed();
    const targets = await rows<{ target: string }>(
      getTestDb(),
      sql`select target::text as target from notifications`,
    );
    expect(targets.length).toBeGreaterThan(0);
    for (const { target } of targets) {
      expect(target).not.toContain('party:');
      expect(target).not.toContain('independent');
    }
  });

  it('no job is enqueued by the step', { timeout: SEED_TIMEOUT_MS }, async () => {
    await seed();
    const [row] = await rows<{ n: number }>(
      getTestDb(),
      sql`select count(*)::int as n from pgboss.job where name like 'notify.%'`,
    );
    expect(row?.n).toBe(0);
  });
});
