import {
  commentRow,
  createPool,
  followRow,
  likeRow,
  newMoneyRow,
  replyRow,
  reportOutcomeRow,
  tagRow,
  users,
} from '@citizenrun/db';
import type { FlagReader, NotificationRowInput } from '@citizenrun/db';
import {
  captureLogs,
  getTestDatabaseUrl,
  getTestDb,
  insertDataBundle,
  insertDeclaration,
  insertFinanceFilerLink,
  insertJurisdiction,
  insertMoneyPersonCycle,
  insertMoneyScope,
  insertOffice,
  insertPerson,
  insertRecordOverride,
  insertUser,
} from '@citizenrun/db/testing';
import { createLogger, newId } from '@citizenrun/shared';
import type * as Shared from '@citizenrun/shared';
import { eq, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { loadPushRows } from './push-load.ts';
import type { StoredNotification } from './push-load.ts';

// The brand's support address as a case sets it: null, as brand.json holds it until the owner
// gives it, or the fixture brand's.
const brand = vi.hoisted(() => ({ supportEmail: null as string | null }));
const NOW = new Date('2027-03-02T18:00:00.000Z');

vi.mock('@citizenrun/shared', async (importOriginal) => {
  const real = await importOriginal<typeof Shared>();
  return {
    ...real,
    BRAND: {
      ...real.BRAND,
      get contacts() {
        return { ...real.BRAND.contacts, supportEmail: brand.supportEmail };
      },
    },
  };
});

beforeEach(() => {
  brand.supportEmail = null;
});

const log = createLogger({ service: 'worker', level: 'debug', sink: captureLogs().sink });

async function office() {
  const db = getTestDb();
  const jurisdiction = await insertJurisdiction(db, {
    name: 'Fixture County',
    state: 'ZZ',
    timezone: 'America/Denver',
  });
  return insertOffice(db, { jurisdictionId: jurisdiction.id });
}

function declarationRow(officeId: string, actorId: string): StoredNotification {
  const id = newId();
  return {
    id,
    type: 'public_declaration',
    actorId,
    target: { type: 'declaration', id: newId(), office_id: officeId },
    groupKey: null,
  };
}

function reminderRow(officeId: string): StoredNotification {
  return {
    id: newId(),
    type: 'deadline_reminder',
    actorId: null,
    target: {
      type: 'election',
      id: newId(),
      office_id: officeId,
      declaration_id: null,
      days: 14,
      threshold: 14,
      closes_on: '2027-03-16',
      closes_time: null,
    },
    groupKey: null,
  };
}

function changedRow(officeId: string, declarationId: string): StoredNotification {
  return {
    id: newId(),
    type: 'deadline_changed',
    actorId: null,
    target: {
      type: 'office',
      id: officeId,
      office_id: officeId,
      declaration_id: declarationId,
      bundle_id: null,
      fields: ['fee_cents'],
      old: [5000],
      new: [7500],
    },
    groupKey: null,
  };
}

function endsRow(officeId: string, declarationId: string): StoredNotification {
  return {
    id: newId(),
    type: 'government_ends',
    actorId: null,
    target: { type: 'declaration', id: declarationId, office_id: officeId, bundle_id: newId() },
    groupKey: null,
  };
}

describe('loadPushRows', () => {
  it('reads the last day of a government when sending, and only with its source', async () => {
    const db = getTestDb();
    const target = await office();
    const recipient = await insertUser(db);
    const declaration = await insertDeclaration(db, {
      userId: recipient.id,
      officeId: target.id,
      nameInAlerts: true,
    });
    const row = endsRow(target.id, declaration.id);
    const endOn = (day: string | null, meta: Record<string, unknown>) =>
      db.execute(
        sql`update jurisdictions set ended_on = ${day}::date, field_meta = ${JSON.stringify(meta)}::jsonb
            where id = ${target.jurisdictionId}::uuid`,
      );
    const read = () => loadPushRows(db, recipient.id, [row], log, NOW);
    const sourced = { ended_on: { source_url: 'https://laws.example.test/order' } };
    await endOn('2027-12-31', sourced);
    expect(await read()).toEqual([
      {
        type: 'government_ends',
        id: row.id,
        runId: declaration.id,
        endsOn: '2027-12-31',
        office: {
          id: target.id,
          slug: target.slug,
          title: target.title,
          timezone: 'America/Denver',
        },
        generic: false,
      },
    ]);
    await endOn('2027-12-31', {});
    expect(await read()).toEqual([]);
    await endOn(null, {});
    expect(await read()).toEqual([]);
    await endOn('2027-12-31', sourced);
    expect(await read()).toHaveLength(1);
    await db.execute(
      sql`update declarations set ended_at = now() where id = ${declaration.id}::uuid`,
    );
    expect(await read()).toEqual([]);
  });

  it('loads facts in three statements', async () => {
    const db = getTestDb();
    const [first, second, third] = [await office(), await office(), await office()];
    const recipient = await insertUser(db);
    const a = await insertUser(db, { handle: 'fixture_a' });
    const b = await insertUser(db, { handle: 'fixture_b' });
    const own = await insertDeclaration(db, {
      userId: recipient.id,
      officeId: third.id,
      public: true,
    });
    const stored = [
      declarationRow(first.id, a.id),
      declarationRow(second.id, b.id),
      declarationRow(first.id, b.id),
      changedRow(third.id, own.id),
    ];

    let statements = 0;
    const pool = createPool(getTestDatabaseUrl(), { max: 3 });
    try {
      const counting = drizzle({
        client: pool,
        logger: {
          logQuery: () => {
            statements += 1;
          },
        },
      });
      const rows = await loadPushRows(counting, recipient.id, stored, log, NOW);
      expect(statements).toBe(3);
      expect(rows).toHaveLength(4);
      // Newest first: the ids are time-ordered.
      expect(rows.map((row) => row.id)).toEqual(
        stored
          .map((row) => row.id)
          .sort()
          .reverse(),
      );
      const facts = rows.find((row) => row.type === 'deadline_changed');
      expect(facts).toEqual({
        type: 'deadline_changed',
        id: stored[3]?.id,
        runId: own.id,
        office: { id: third.id, slug: third.slug, title: third.title, timezone: 'America/Denver' },
        generic: false,
      });
      const handles = rows.flatMap((row) =>
        row.type === 'public_declaration' ? [row.actorHandle] : [],
      );
      expect(handles.sort()).toEqual(['fixture_a', 'fixture_b', 'fixture_b']);
    } finally {
      await pool.end();
    }
  });

  it('marks a private declaration generic', async () => {
    const db = getTestDb();
    const target = await office();
    const hidden = await insertUser(db);
    await insertDeclaration(db, { userId: hidden.id, officeId: target.id, nameInAlerts: false });
    const named = await insertUser(db);
    await insertDeclaration(db, { userId: named.id, officeId: target.id, nameInAlerts: true });
    const follower = await insertUser(db);

    const read = async (userId: string) => {
      const [row] = await loadPushRows(db, userId, [reminderRow(target.id)], log, NOW);
      if (row?.type !== 'deadline_reminder') {
        throw new Error('A reminder row was expected.');
      }
      return { generic: row.generic, declared: row.declared };
    };
    expect(await read(hidden.id)).toEqual({ generic: true, declared: true });
    expect(await read(named.id)).toEqual({ generic: false, declared: true });
    expect(await read(follower.id)).toEqual({ generic: false, declared: false });
  });

  it('a public declaration is never generic and an ended private one still is (D-1172)', async () => {
    const db = getTestDb();
    const target = await office();
    const open = await insertUser(db);
    await insertDeclaration(db, {
      userId: open.id,
      officeId: target.id,
      public: true,
      nameInAlerts: false,
    });
    const ended = await insertUser(db);
    await insertDeclaration(db, {
      userId: ended.id,
      officeId: target.id,
      nameInAlerts: false,
      endedAt: new Date('2027-01-01T00:00:00Z'),
    });
    for (const [userId, expected] of [
      [open.id, { generic: false, declared: true }],
      [ended.id, { generic: true, declared: false }],
    ] as const) {
      const [row] = await loadPushRows(db, userId, [reminderRow(target.id)], log, NOW);
      expect(
        row?.type === 'deadline_reminder' ? { generic: row.generic, declared: row.declared } : null,
      ).toEqual(expected);
    }
  });

  it('leaves out a row whose target fails its schema', async () => {
    const db = getTestDb();
    const target = await office();
    const recipient = await insertUser(db);
    const actor = await insertUser(db);
    const broken: StoredNotification = {
      id: newId(),
      type: 'public_declaration',
      actorId: actor.id,
      target: { type: 'declaration', id: newId() },
      groupKey: null,
    };
    const good = declarationRow(target.id, actor.id);
    const rows = await loadPushRows(db, recipient.id, [broken, good], log, NOW);
    expect(rows.map((row) => row.id)).toEqual([good.id]);
    const lines = captureLogs().lines.filter(
      (line) => line.parsed.event === 'notify.push.target_invalid',
    );
    expect(lines.map((line) => line.parsed)).toEqual([
      expect.objectContaining({ level: 'warn', notificationId: broken.id }),
    ]);
  });

  it('leaves out a row whose office is gone or whose actor has no handle', async () => {
    const db = getTestDb();
    const target = await office();
    const recipient = await insertUser(db);
    const nameless = await insertUser(db, { handle: null });
    const rows = await loadPushRows(
      db,
      recipient.id,
      [declarationRow(target.id, nameless.id), changedRow(newId(), newId())],
      log,
      NOW,
    );
    expect(rows).toEqual([]);
  });

  it('an export notice is pushed and a suspension needs the support address', async () => {
    const db = getTestDb();
    const recipient = await insertUser(db);
    const exportId = newId();
    const id = newId();
    const rows = await loadPushRows(
      db,
      recipient.id,
      [
        {
          id,
          type: 'account_notice',
          actorId: null,
          target: {
            type: 'user',
            id: recipient.id,
            notice: 'export_ready',
            subject_type: 'export',
            subject_id: exportId,
          },
          groupKey: null,
        },
        {
          id: newId(),
          type: 'account_notice',
          actorId: null,
          target: {
            type: 'user',
            id: recipient.id,
            notice: 'suspended',
            subject_type: 'user',
            subject_id: recipient.id,
          },
          groupKey: null,
        },
      ],
      log,
      NOW,
    );
    expect(rows).toEqual([
      {
        type: 'account_notice',
        id,
        notice: 'export_ready',
        subjectType: 'export',
        suspendedReason: null,
        person: null,
        roomName: null,
      },
    ]);
    // The suspension is left out while the support address is not known; the row stays.
    expect(
      captureLogs()
        .lines.filter((line) => line.parsed.event === 'notify.push.skipped')
        .map((line) => line.parsed),
    ).toEqual([expect.objectContaining({ reason: 'no_support_email' })]);
  });
});

// A stored row as J-notify.event writes it, through the one builder of its type.
function storedOf(row: NotificationRowInput): StoredNotification {
  return {
    id: newId(),
    type: row.type,
    actorId: row.actorId,
    target: row.target,
    groupKey: row.groupKey,
  };
}

async function countStatements(
  recipientId: string,
  rows: readonly StoredNotification[],
): Promise<{ statements: number; loaded: number }> {
  let statements = 0;
  const pool = createPool(getTestDatabaseUrl(), { max: 3 });
  try {
    const counting = drizzle({
      client: pool,
      logger: {
        logQuery: () => {
          statements += 1;
        },
      },
    });
    const loaded = await loadPushRows(counting, recipientId, rows, log, NOW);
    return { statements, loaded: loaded.length };
  } finally {
    await pool.end();
  }
}

describe('loadPushRows, the social and account notice types', () => {
  it('loads the new types in a fixed number of statements', async () => {
    brand.supportEmail = 'support@example.test';
    const db = getTestDb();
    const recipient = await insertUser(db, {
      status: 'suspended',
      suspendedAt: new Date('2027-02-01T00:00:00Z'),
      suspendedReason: 'spam',
    });
    const actors = [
      await insertUser(db, { handle: 'fixture_a' }),
      await insertUser(db, { handle: 'fixture_b' }),
    ];
    const day = '2027-03-05';
    const sixTypes = (actorId: string): StoredNotification[] => {
      const postId = newId();
      const commentId = newId();
      return [
        storedOf(likeRow({ postId, actorId, utcDate: day })),
        storedOf(commentRow({ commentId, postId, actorId, utcDate: day })),
        storedOf(
          replyRow({ replyId: newId(), postId, parentId: commentId, actorId, utcDate: day }),
        ),
        storedOf(followRow({ recipientId: recipient.id, actorId, utcDate: day })),
        storedOf(tagRow({ postId, authorId: actorId })),
        storedOf(reportOutcomeRow({ reportId: newId(), outcome: 'actioned' })),
        {
          id: newId(),
          type: 'account_notice',
          actorId: null,
          target: {
            type: 'user',
            id: recipient.id,
            notice: 'suspended',
            subject_type: 'user',
            subject_id: recipient.id,
          },
          groupKey: null,
        },
      ];
    };
    const one = await countStatements(recipient.id, sixTypes(actors[0]?.id ?? ''));
    const many = await countStatements(recipient.id, [
      ...sixTypes(actors[0]?.id ?? ''),
      ...sixTypes(actors[1]?.id ?? ''),
      ...sixTypes(actors[0]?.id ?? ''),
    ]);
    expect(one.loaded).toBe(7);
    expect(many.loaded).toBe(21);
    // The actors' handles and the suspension reason: two statements, whatever the rows.
    expect(one.statements).toBe(2);
    expect(many.statements).toBe(one.statements);
    // A single social row costs one: the handles.
    const single = await countStatements(recipient.id, sixTypes(actors[0]?.id ?? '').slice(0, 1));
    expect(single.statements).toBe(1);
  });

  it('a social row carries its actor handle, post and group', async () => {
    const db = getTestDb();
    const recipient = await insertUser(db);
    const actor = await insertUser(db, { handle: 'fixture_liker' });
    const postId = newId();
    const like = storedOf(likeRow({ postId, actorId: actor.id, utcDate: '2027-03-05' }));
    const follow = storedOf(
      followRow({ recipientId: recipient.id, actorId: actor.id, utcDate: '2027-03-05' }),
    );
    const rows = await loadPushRows(db, recipient.id, [like, follow], log, NOW);
    expect(rows).toEqual(
      expect.arrayContaining([
        {
          type: 'like',
          id: like.id,
          actorId: actor.id,
          actorHandle: 'fixture_liker',
          postId,
          groupKey: `like:${postId}`,
        },
        {
          type: 'follow',
          id: follow.id,
          actorId: actor.id,
          actorHandle: 'fixture_liker',
          groupKey: `follow:${recipient.id}`,
        },
      ]),
    );
  });

  it('a suspended notice reads the reason at send time', async () => {
    brand.supportEmail = 'support@example.test';
    const db = getTestDb();
    const recipient = await insertUser(db, {
      status: 'suspended',
      suspendedAt: new Date('2027-02-01T00:00:00Z'),
      suspendedReason: 'spam',
    });
    const notice: StoredNotification = {
      id: newId(),
      type: 'account_notice',
      actorId: null,
      target: {
        type: 'user',
        id: recipient.id,
        notice: 'suspended',
        subject_type: 'user',
        subject_id: recipient.id,
      },
      groupKey: null,
    };
    const reasonOf = async (): Promise<unknown> => {
      const [row] = await loadPushRows(db, recipient.id, [notice], log, NOW);
      return row?.type === 'account_notice' ? row.suspendedReason : undefined;
    };
    expect(await reasonOf()).toBe('spam');
    await db
      .update(users)
      .set({ suspendedReason: 'impersonation' })
      .where(eq(users.id, recipient.id));
    expect(await reasonOf()).toBe('impersonation');
  });

  it("a links notice reads its person's name and slug, and is left out when the person is gone", async () => {
    const db = getTestDb();
    const recipient = await insertUser(db);
    const person = await insertPerson(db, { name: 'Fixture Candidate', claimedBy: recipient.id });
    const notice = (subjectId: string) => ({
      id: newId(),
      type: 'account_notice',
      actorId: null,
      target: {
        type: 'user',
        id: recipient.id,
        notice: 'links_approved',
        subject_type: 'person',
        subject_id: subjectId,
      },
      groupKey: null,
    });
    const kept = notice(person.id);
    const rows = await loadPushRows(db, recipient.id, [kept, notice(newId())], log, NOW);
    expect(rows).toEqual([
      {
        type: 'account_notice',
        id: kept.id,
        notice: 'links_approved',
        subjectType: 'person',
        suspendedReason: null,
        person: { slug: person.slug, name: 'Fixture Candidate' },
        roomName: null,
      },
    ]);
  });

  it('a money row is pushed until the finance link of its period is withdrawn', async () => {
    const db = getTestDb();
    const recipient = await insertUser(db);
    const holder = await insertPerson(db, { name: 'Fixture Holder' });
    const person = { id: holder.id, sourceKey: holder.sourceKey };
    await insertMoneyScope(db);
    await insertMoneyPersonCycle(db, {
      person,
      cycle: 2026,
      coverage: 'covered',
      totalReceiptsCents: 1_000_000,
      through: null,
    });
    const link = await insertFinanceFilerLink(db, {
      person,
      cycle: 2026,
      fecCandidateId: 'H6ZZ00001',
    });
    const row = newMoneyRow({
      officeId: (await office()).id,
      personId: holder.id,
      bundleId: (await insertDataBundle(db, { kind: 'money' })).id,
      scope: 'federal',
      cycle: 2026,
    });
    const stored = [{ id: newId(), ...row }] as StoredNotification[];
    const flags = { isOn: () => Promise.resolve(true) } as unknown as FlagReader;
    const load = () => loadPushRows(db, recipient.id, stored, log, NOW, flags);
    const read = async () => (await load()).map((each) => each.type);
    expect(await read()).toEqual(['new_money']);
    // The report states no last day, and the day it was read is not said in its place.
    expect(await load()).toMatchObject([{ totalReceiptsCents: 1_000_000, asOf: null }]);
    // Of a person with several campaigns nobody knows which ones the total holds.
    const campaigns = (ids: string[]) =>
      db.execute(
        sql`update money_person_cycles set candidate_ids = ${sql.param(ids)}::text[]
            where person_id = ${holder.id}::uuid`,
      );
    await campaigns(['H6ZZ00001', 'S6ZZ00001']);
    expect(await read()).toEqual([]);
    await campaigns(['H6ZZ00001']);
    expect(await read()).toEqual(['new_money']);
    await insertRecordOverride(db, {
      targetType: 'finance_link',
      targetKey: link.sourceKey,
      value: { target_type: 'finance_link', action: 'withdraw' },
    });
    expect(await read()).toEqual([]);
  });
});
