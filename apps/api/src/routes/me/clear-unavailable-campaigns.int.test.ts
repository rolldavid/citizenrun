import { follows } from '@citizenrun/db';
import { insertJurisdiction, insertOffice, insertPerson } from '@citizenrun/db/testing';
import { ClearUnavailableCampaignsResponseSchema, newId } from '@citizenrun/shared';
import { eq, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { memberOf } from '../../services/people/testing/candidates.ts';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';

// E-OFF-14: which follows go, and whose.
const PATH = '/v1/me/campaigns/clear-unavailable';

type Member = Awaited<ReturnType<typeof memberOf>>;
type Target = { type: 'office' | 'person' | 'user'; id: string };

let testApp: TestApp;
let me: Member;

beforeEach(async () => {
  testApp = await createTestApp();
  me = await memberOf(testApp);
});

async function office(endedOn: string | null = null): Promise<Target> {
  const { db } = testApp.deps;
  const { id: jurisdictionId } = await insertJurisdiction(db, { state: 'ZZ' });
  if (endedOn !== null) {
    await db.execute(
      sql`update jurisdictions set ended_on = ${endedOn}::date where id = ${jurisdictionId}::uuid`,
    );
  }
  return { type: 'office', id: (await insertOffice(db, { jurisdictionId })).id };
}

async function person(): Promise<Target> {
  return { type: 'person', id: (await insertPerson(testApp.deps.db)).id };
}

async function retire({ type, id }: Target): Promise<void> {
  const table = sql.identifier(type === 'office' ? 'offices' : 'people');
  await testApp.deps.db.execute(sql`update ${table} set retired_at = now() where id = ${id}::uuid`);
}

/** Joins the first person to the second, as two records of one person are. */
async function merge(from: Target, into: Target): Promise<void> {
  await testApp.deps.db.execute(
    sql`update people set merged_into = ${into.id}::uuid where id = ${from.id}::uuid`,
  );
}

/** Takes the whole record of a person down. */
async function takeDown({ id }: Target): Promise<void> {
  await testApp.deps.db.execute(
    sql`insert into suppressions (id, target_table, target_key, reason)
        select ${newId()}::uuid, 'people', source_key, 'other' from people where id = ${id}::uuid`,
  );
}

async function follow(member: Member, ...targets: Target[]): Promise<void> {
  await testApp.deps.db.insert(follows).values(
    targets.map(({ type, id }) => ({
      followerId: member.user.id,
      targetType: type,
      targetId: id,
    })),
  );
}

async function followedBy(member: Member): Promise<string[]> {
  const rows = await testApp.deps.db
    .select()
    .from(follows)
    .where(eq(follows.followerId, member.user.id));
  return rows.map((row) => row.targetId).toSorted();
}

function idsOf(...targets: Target[]): string[] {
  return targets.map((target) => target.id).toSorted();
}

async function clearedFor(member: Member): Promise<number> {
  const response = await testApp.request.post(PATH, { auth: member.auth });
  expect(response.status).toBe(200);
  return ClearUnavailableCampaignsResponseSchema.parse(await response.json()).cleared;
}

describe('POST /v1/me/campaigns/clear-unavailable', () => {
  it('removes the offices and people that are gone: retired, joined to another, taken down', async () => {
    const [oldOffice, oldPerson, double, down, stays] = [
      await office(),
      await person(),
      await person(),
      await person(),
      await person(),
    ];
    await follow(me, oldOffice, oldPerson, double, down, stays);
    await retire(oldOffice);
    await retire(oldPerson);
    await merge(double, stays);
    await takeDown(down);
    expect(await clearedFor(me)).toBe(4);
    expect(await followedBy(me)).toEqual(idsOf(stays));
  });

  it('removes nothing that still has a page', async () => {
    const all = [
      await office(),
      // The page of an office whose government has ended says so, and stays.
      await office('2020-01-01'),
      await person(),
      { type: 'user', id: (await memberOf(testApp)).user.id } as const,
    ];
    await follow(me, ...all);
    expect(await clearedFor(me)).toBe(0);
    expect(await followedBy(me)).toEqual(idsOf(...all));
  });

  it("leaves everybody else's follows of the same pages", async () => {
    const other = await memberOf(testApp);
    const [gone, goneToo] = [await office(), await person()];
    await follow(me, gone);
    await follow(other, gone, goneToo);
    await retire(gone);
    await retire(goneToo);
    expect(await clearedFor(me)).toBe(1);
    expect(await followedBy(me)).toEqual([]);
    expect(await followedBy(other)).toEqual(idsOf(gone, goneToo));
  });

  it('a second time finds nothing left to remove and changes nothing', async () => {
    const [gone, stays] = [await office(), await office()];
    await follow(me, gone, stays);
    await retire(gone);
    expect(await clearedFor(me)).toBe(1);
    expect(await clearedFor(me)).toBe(0);
    expect(await followedBy(me)).toEqual(idsOf(stays));
  });

  it('needs a session, and removes nothing without one', async () => {
    const gone = await office();
    await follow(me, gone);
    await retire(gone);
    const response = await testApp.request.post(PATH);
    expect(response.status).toBe(401);
    expect(await response.json()).toMatchObject({
      error: { code: 'unauthenticated' },
    });
    expect(await followedBy(me)).toEqual(idsOf(gone));
  });
});
