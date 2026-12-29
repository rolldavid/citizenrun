import { civicId } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Db } from '../client.ts';
import { campaignLinks } from '../schema/civic.ts';
import { suppressions } from '../schema/moderation.ts';
import {
  getTestDb,
  insertCandidacy,
  insertCandidacyFiling,
  insertDeclaration,
  insertOfficeholder,
  insertPerson,
  insertRemovalRequest,
  insertSuppression,
  insertUser,
} from '../testing/index.ts';
import { liftTakedown, lockTakedowns, takeDown } from './takedown.ts';

// What an upheld takedown of a whole row does at once (T-suppressions, D-1124).

const NOW = new Date('2027-01-15T18:00:00Z');

let db: Db;

beforeEach(() => {
  db = getTestDb();
});

/** Writes the suppressions of a decision and takes the rows down with them. */
async function decide(
  table: 'people' | 'candidacies' | 'officeholders',
  keys: readonly string[],
): Promise<Awaited<ReturnType<typeof takeDown>>> {
  return db.transaction(async (tx) => {
    for (const targetKey of keys) {
      await insertSuppression(tx, { targetTable: table, targetKey, field: '*' });
    }
    return takeDown(tx, { table, keys, now: NOW });
  });
}

async function personState(id: string) {
  const [row] = await db.execute<{ live: boolean; marked: boolean; runs: number; seats: number }>(
    sql`select p.retired_at is null as live, coalesce(p.retired_at = p.reverted_at, false) as marked,
               (select count(*)::int from candidacies c where c.person_id = p.id) as runs,
               (select count(*)::int from officeholders h where h.person_id = p.id) as seats
        from people p where p.id = ${id}::uuid`,
    'objects',
  );
  return row;
}

describe('takeDown', () => {
  it.each(['bundle', 'filing', 'admin'])(
    'retires a person made by a %s, who keeps what a filing knows them by',
    async (createdBy) => {
      const person = await insertPerson(db, {
        origin: { created_by: createdBy, key: 'fixture', datasets: [] },
      });
      const other = await insertPerson(db);
      await insertCandidacy(db, { personId: person.id });
      await insertOfficeholder(db, { personId: person.id });
      expect(await decide('people', [person.sourceKey])).toEqual({
        people: 1,
        candidacies: 0,
        officeholders: 0,
        contact_points: 0,
        office_past_terms: 0,
      });
      expect(await personState(person.id)).toEqual({
        live: false,
        marked: true,
        runs: 1,
        seats: 1,
      });
      expect(await personState(other.id)).toMatchObject({ live: true });
    },
  );

  it('changes nothing for a person whose page is claimed', async () => {
    const owner = await insertUser(db);
    const person = await insertPerson(db, { claimedBy: owner.id });
    const run = await insertCandidacy(db, { personId: person.id });
    expect(await decide('people', [person.sourceKey])).toBe('claimed');
    expect(await decide('candidacies', [run.filingKey])).toBe('claimed');
    expect(await personState(person.id)).toMatchObject({ live: true, runs: 1 });
  });

  it('leaves one retired earlier for another reason without the mark', async () => {
    const person = await insertPerson(db, { retiredAt: new Date('2027-01-01T00:00:00Z') });
    expect(await decide('people', [person.sourceKey])).toMatchObject({ people: 0 });
    expect(await personState(person.id)).toMatchObject({ live: false, marked: false });
  });

  it('deletes a candidacy and its filings, and keeps the person, a declaration and a link', async () => {
    const person = await insertPerson(db);
    const run = await insertCandidacy(db, { personId: person.id });
    const second = await insertCandidacyFiling(db, { candidacyId: run.id });
    const kept = await insertCandidacy(db, { personId: person.id });
    const declaration = await insertDeclaration(db, { candidacyId: run.id });
    await db.insert(campaignLinks).values(
      [null, NOW].map((retiredAt, index) => {
        const sourceKey = `fixture-link-${String(index)}`;
        return {
          id: civicId('campaign_links', sourceKey),
          sourceKey,
          personId: person.id,
          candidacyId: run.id,
          kind: 'website' as const,
          url: 'https://example.test/',
          sourceKind: 'state_list' as const,
          sourceUrl: 'https://example.test/list',
          checkedAt: NOW,
          retiredAt,
        };
      }),
    );
    // One of its filings is enough, also one that came after the decision's own.
    expect(await decide('candidacies', [second.filingKey])).toEqual({
      people: 0,
      candidacies: 1,
      officeholders: 0,
      contact_points: 0,
      office_past_terms: 0,
    });
    expect(await personState(person.id)).toMatchObject({ live: true, runs: 1 });
    const [left] = await db.execute<Record<string, number>>(
      sql`select (select count(*)::int from candidacies where id = ${kept.id}::uuid) as kept,
                 (select count(*)::int from candidacy_filings where candidacy_id = ${run.id}::uuid) as filings,
                 (select count(*)::int from declarations
                  where id = ${declaration.id}::uuid and candidacy_id is null) as declarations,
                 (select count(*)::int from campaign_links
                  where candidacy_id is null and retired_at is not null) as links`,
      'objects',
    );
    expect(left).toEqual({ kept: 1, filings: 0, declarations: 1, links: 2 });
  });

  it('deletes the seats it names, also those of a claimed page', async () => {
    const owner = await insertUser(db);
    const person = await insertPerson(db, { claimedBy: owner.id });
    const seat = await insertOfficeholder(db, { personId: person.id });
    const other = await insertOfficeholder(db, { personId: person.id });
    expect(await decide('officeholders', [seat.sourceKey])).toMatchObject({ officeholders: 1 });
    expect(await personState(person.id)).toMatchObject({ live: true, seats: 1 });
    const [left] = await db.execute<{ id: string }>(
      sql`select id from officeholders where person_id = ${person.id}::uuid`,
      'objects',
    );
    expect(left?.id).toBe(other.id);
  });
});

describe('liftTakedown', () => {
  /** An upheld request that took the named rows down at `NOW`. */
  async function takenDown(
    table: 'people' | 'candidacies' | 'officeholders',
    keys: readonly string[],
  ): Promise<string> {
    const request = await insertRemovalRequest(db, { kind: 'wrong_match', status: 'upheld' });
    await db.transaction(async (tx) => {
      for (const targetKey of keys) {
        await insertSuppression(tx, {
          targetTable: table,
          targetKey,
          field: '*',
          reason: 'wrong_match',
          requestId: request.id,
          createdAt: NOW,
        });
      }
      await takeDown(tx, { table, keys, now: NOW });
    });
    return request.id;
  }

  const lift = (requestId: string) => db.transaction((tx) => liftTakedown(tx, { requestId }));
  const left = () => db.select({ key: suppressions.targetKey }).from(suppressions);

  it('brings a person back at once, with what they kept, and names what it took away', async () => {
    const person = await insertPerson(db);
    await insertCandidacy(db, { personId: person.id });
    await insertOfficeholder(db, { personId: person.id });
    const request = await takenDown('people', [person.sourceKey]);
    expect(await personState(person.id)).toMatchObject({ live: false });
    expect(await lift(request)).toEqual([
      { table: 'people', key: person.sourceKey, field: '*', reason: 'wrong_match' },
    ]);
    expect(await personState(person.id)).toMatchObject({ live: true, runs: 1, seats: 1 });
    expect(await left()).toEqual([]);
    expect(await lift(request)).toEqual([]);
  });

  it('leaves one retired before the takedown, and one a second takedown names', async () => {
    const before = new Date('2027-01-01T00:00:00Z');
    const reverted = await insertPerson(db, { retiredAt: before, revertedAt: before });
    const removed = await insertPerson(db);
    const request = await takenDown('people', [reverted.sourceKey]);
    await takenDown('people', [removed.sourceKey]);
    await lift(request);
    expect(await personState(reverted.id)).toMatchObject({ live: false });
    expect(await personState(removed.id)).toMatchObject({ live: false });
    expect(await left()).toEqual([{ key: removed.sourceKey }]);
  });

  it('hands over what another decision keeps out, and changes nothing about it', async () => {
    const entry = { value: null, by: null, role: 'admin', at: NOW.toISOString(), suppressed: true };
    const person = await insertPerson(db, { overrides: { website: entry } });
    await insertCandidacy(db, { personId: person.id });
    const request = await takenDown('people', [person.sourceKey]);
    await insertSuppression(db, {
      targetTable: 'people',
      targetKey: person.sourceKey,
      field: 'website',
      requestId: request,
      createdAt: NOW,
    });
    const other = await insertRemovalRequest(db, { kind: 'address', status: 'upheld' });
    const kept = { table: 'people', key: person.sourceKey };
    const lifted = await db.transaction((tx) =>
      liftTakedown(tx, {
        requestId: request,
        kept: [
          { ...kept, field: '*', requestId: other.id, reason: 'address_removal' },
          { ...kept, field: 'website', requestId: null, reason: 'other' },
        ],
      }),
    );
    expect(lifted).toEqual([]);
    expect(await personState(person.id)).toMatchObject({ live: false, marked: true });
    const rows = await db
      .select({
        field: suppressions.field,
        requestId: suppressions.requestId,
        reason: suppressions.reason,
        createdAt: suppressions.createdAt,
      })
      .from(suppressions)
      .orderBy(suppressions.field);
    expect(rows).toEqual([
      { field: '*', requestId: other.id, reason: 'address_removal', createdAt: NOW },
      { field: 'website', requestId: null, reason: 'other', createdAt: NOW },
    ]);
    const [row] = await db.execute<{ overrides: unknown }>(
      sql`select overrides from people where id = ${person.id}::uuid`,
      'objects',
    );
    expect(row?.overrides).toEqual({ website: entry });
    // The other one lifts it later, as its own.
    expect(await lift(other.id)).toHaveLength(1);
    expect(await personState(person.id)).toMatchObject({ live: true });
  });

  it('leaves a person whose candidacies and seats are all gone until a load brings one', async () => {
    const person = await insertPerson(db);
    const run = await insertCandidacy(db, { personId: person.id });
    const request = await takenDown('people', [person.sourceKey]);
    await db.execute(sql`delete from candidacies where id = ${run.id}::uuid`);
    expect(await lift(request)).toHaveLength(1);
    expect(await personState(person.id)).toMatchObject({ live: false, marked: true });
    expect(await left()).toEqual([]);
  });

  it('waits for a decision about the same person, and neither fails', async () => {
    const person = await insertPerson(db);
    await insertCandidacy(db, { personId: person.id });
    const request = await takenDown('people', [person.sourceKey]);
    const second = await insertRemovalRequest(db, { kind: 'wrong_match', status: 'upheld' });
    let lifting: Promise<unknown> = Promise.resolve();
    await db.transaction(async (tx) => {
      // As a decision does: the person first, then their suppression.
      await tx.execute(sql`select 1 from people where id = ${person.id}::uuid for update`);
      lifting = lift(request);
      await vi.waitFor(async () => {
        const [row] = await db.execute<{ count: number }>(
          sql`select count(*)::int as count from pg_stat_activity
              where datname = current_database() and wait_event_type = 'Lock'`,
          'objects',
        );
        expect(row?.count).toBeGreaterThan(0);
      }, 10_000);
      await tx.execute(
        sql`insert into suppressions (id, target_table, target_key, field, reason, request_id)
            values (gen_random_uuid(), 'people', ${person.sourceKey}, '*', 'wrong_match', ${second.id}::uuid)
            on conflict do nothing`,
      );
    });
    await expect(lifting).resolves.toHaveLength(1);
  });

  it('gives up on a row that something else holds, and frees the lock for the next', async () => {
    const person = await insertPerson(db);
    await insertCandidacy(db, { personId: person.id });
    const request = await takenDown('people', [person.sourceKey]);
    await db.transaction(async (tx) => {
      // As a data load does, for as long as it runs.
      await tx.execute(sql`select 1 from people where id = ${person.id}::uuid for update`);
      const refused = lift(request).then(
        () => null,
        (error: unknown) => (error as { cause?: { code?: string } }).cause?.code,
      );
      expect(await refused).toBe('55P03');
      await db.transaction((other) => lockTakedowns(other));
    });
    expect(await left()).toHaveLength(1);
    expect(await lift(request)).toHaveLength(1);
  }, 20_000);

  it('lifts a candidacy and a seat without making them again', async () => {
    const person = await insertPerson(db);
    const run = await insertCandidacy(db, { personId: person.id });
    const seat = await insertOfficeholder(db, { personId: person.id });
    const runs = await takenDown('candidacies', [run.filingKey]);
    const seats = await takenDown('officeholders', [seat.sourceKey]);
    expect(await lift(runs)).toMatchObject([{ table: 'candidacies', key: run.filingKey }]);
    expect(await lift(seats)).toMatchObject([{ table: 'officeholders', key: seat.sourceKey }]);
    expect(await personState(person.id)).toMatchObject({ live: true, runs: 0, seats: 0 });
    expect(await left()).toEqual([]);
  });

  it('frees a suppressed column, and keeps what an owner or an admin wrote', async () => {
    const entry = { value: null, by: null, role: 'admin', at: NOW.toISOString() };
    const website = { ...entry, value: 'https://example.test/' };
    const person = await insertPerson(db, {
      overrides: { photo_key: { ...entry, suppressed: true }, website },
    });
    const request = await insertRemovalRequest(db, { status: 'upheld' });
    for (const field of ['photo_key', 'website']) {
      await insertSuppression(db, {
        targetTable: 'people',
        targetKey: person.sourceKey,
        field,
        requestId: request.id,
        createdAt: NOW,
      });
    }
    expect(await lift(request.id)).toHaveLength(2);
    const [row] = await db.execute<{ overrides: unknown }>(
      sql`select overrides from people where id = ${person.id}::uuid`,
      'objects',
    );
    expect(row?.overrides).toEqual({ website });
  });
});
