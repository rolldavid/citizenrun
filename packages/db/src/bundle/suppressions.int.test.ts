import { createHash } from 'node:crypto';
import { newId } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  fixtureVersion,
  getTestDb,
  insertPerson,
  insertRemovalRequest,
  insertSuppression,
  insertUser,
  loadFixture,
  resetStorage,
  snapshotCivic,
  zzBundle,
  zzGeometry,
  zzPhotoJpeg,
} from '../testing/index.ts';
import type { FixtureBundleInput, FixtureRows } from '../testing/index.ts';
import { revertBundle } from './revert.ts';
import { clearStaging } from './stage.ts';

// TEST-bundle-loader `suppressions hold` (PIPE-loader-suppressions): every load and revert
// respects `suppressions`, so an upheld removal survives every later load.

const TODAY = '2027-01-15';
const NOW = new Date('2027-01-15T06:00:00Z');
const LATER = new Date('2027-01-16T06:00:00Z');
const LATEST = new Date('2027-01-17T06:00:00Z');
const REVERTED_AT = new Date('2027-01-18T06:00:00Z');

const PHOTO_COLUMNS = sql`photo_key, photo_width, photo_height, photo_credit, photo_license, photo_source_url`;
const NO_PHOTO = {
  photo_key: null,
  photo_width: null,
  photo_height: null,
  photo_credit: null,
  photo_license: null,
  photo_source_url: null,
};

function version(minute: number): string {
  return fixtureVersion(`2027-01-15T06:${String(minute).padStart(2, '0')}:00Z`, 'full');
}

function input(minute: number, files: FixtureRows, photo?: Uint8Array): FixtureBundleInput {
  return {
    version: version(minute),
    files: structuredClone(files),
    geometry: zzGeometry(),
    ...(photo === undefined ? {} : { assets: [{ kind: 'photo' as const, bytes: photo }] }),
  };
}

function rowsOf(files: FixtureRows, file: keyof FixtureRows): Record<string, unknown>[] {
  const found = files[file];
  if (found === undefined) {
    throw new Error(`No ${file} rows.`);
  }
  return found;
}

/** The staged row of a file at a 1-based fixture index (office N, holder N). */
function nth(files: FixtureRows, file: keyof FixtureRows, index: number): Record<string, unknown> {
  const row = rowsOf(files, file)[index - 1];
  if (row === undefined) {
    throw new Error(`No ${file} row ${String(index)}.`);
  }
  return row;
}

const keyOf = (row: Record<string, unknown>): string => String(row.source_key);

async function query<T extends Record<string, unknown>>(
  text: ReturnType<typeof sql>,
): Promise<T[]> {
  return getTestDb().execute<T>(text, 'objects');
}

async function changesOf(
  bundleId: string,
): Promise<{ table_name: string; op: string; row_key: Record<string, string> }[]> {
  return query(
    sql`select table_name, op, row_key from bundle_changes where bundle_id = ${bundleId}::uuid order by id`,
  );
}

async function personByKey(key: string) {
  const [row] = await query<{ id: string; retired_at: string | null; website: string | null }>(
    sql`select id, to_char(retired_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as retired_at, website
        from people where source_key = ${key}`,
  );
  return row;
}

async function photoOf(key: string): Promise<Record<string, unknown> | undefined> {
  const [row] = await query(sql`select ${PHOTO_COLUMNS} from people where source_key = ${key}`);
  return row;
}

async function whereToFileOf(key: string): Promise<string | null | undefined> {
  const [row] = await query<{ where_to_file: string | null }>(
    sql`select where_to_file from offices where source_key = ${key}`,
  );
  return row?.where_to_file;
}

async function holderCount(key: string): Promise<number> {
  const [row] = await query<{ n: number }>(
    sql`select count(*)::int as n from officeholders where source_key = ${key}`,
  );
  return row?.n ?? -1;
}

function sha256(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

/**
 * The ZZ bundle with a website on holders 2 and 3, a filing place on offices 1 and 2 and, with
 * `withPhoto`, holder 1's photo (its asset passed to `input`).
 */
async function richBundle(withPhoto = false): Promise<{ files: FixtureRows; photo: Uint8Array }> {
  const photo = await zzPhotoJpeg();
  const files = zzBundle({ today: TODAY, ...(withPhoto ? { photoSha: sha256(photo) } : {}) });
  nth(files, 'people', 2).website = 'https://example.test/fixture-site-002';
  nth(files, 'people', 3).website = 'https://example.test/fixture-site-003';
  nth(files, 'offices', 1).where_to_file = 'Fixture Clerk, Room 1';
  nth(files, 'offices', 2).where_to_file = 'Fixture Clerk, Room 2';
  return { files, photo };
}

beforeEach(async () => {
  await resetStorage();
  await clearStaging(getTestDb());
});

describe('suppressions hold', () => {
  it('a suppressed person is not created', async () => {
    const db = getTestDb();
    const files = zzBundle({ today: TODAY });
    const person = keyOf(nth(files, 'people', 1));
    await insertSuppression(db, {
      targetTable: 'people',
      targetKey: person,
      field: '*',
      reason: 'wrong_match',
    });

    const { result } = await loadFixture(db, input(0, files), { now: NOW });
    expect(result.status).toBe('loaded');
    expect(await personByKey(person)).toBeUndefined();
    expect(await personByKey(keyOf(nth(files, 'people', 2)))).toBeDefined();
    const [aliases] = await query<{ n: number }>(
      sql`select count(*)::int as n from person_aliases a join people p on p.id = a.person_id`,
    );
    expect(aliases?.n).toBe(19);
  });

  it("a live person with a '*' suppression is retired by the next full load and never un-retired", async () => {
    const db = getTestDb();
    const files = zzBundle({ today: TODAY });
    const person = keyOf(nth(files, 'people', 1));
    await loadFixture(db, input(0, files), { now: NOW });
    const live = await personByKey(person);
    expect(live?.retired_at).toBeNull();
    await insertSuppression(db, {
      targetTable: 'people',
      targetKey: person,
      field: '*',
      reason: 'wrong_match',
    });

    const second = await loadFixture(db, input(1, files), { now: LATER });
    expect(second.result.status).toBe('loaded');
    expect((await personByKey(person))?.retired_at).toBe(LATER.toISOString());
    const retires = (await changesOf(second.bundleId)).filter(
      (change) => change.table_name === 'people',
    );
    expect(retires).toEqual([{ table_name: 'people', op: 'retire', row_key: { id: live?.id } }]);

    const third = await loadFixture(db, input(2, files), { now: LATEST });
    expect(third.result.status).toBe('loaded');
    expect((await personByKey(person))?.retired_at).toBe(LATER.toISOString());
    expect(
      (await changesOf(third.bundleId)).filter((change) => change.table_name === 'people'),
    ).toEqual([]);
  });

  it("a live person with a '*' suppression is retired whatever created them, unless their page is claimed", async () => {
    const db = getTestDb();
    const files = zzBundle({ today: TODAY });
    const filing = { created_by: 'filing', key: 'fixture', datasets: [] };
    const owner = await insertUser(db);
    const made = await insertPerson(db, { sourceKey: 'filing:fixture', origin: filing });
    const claimed = keyOf(nth(files, 'people', 1));
    const lifted = keyOf(nth(files, 'people', 2));
    await loadFixture(db, input(0, files), { now: NOW });
    await db.execute(
      sql`update people set claimed_by = ${owner.id}::uuid where source_key = ${claimed}`,
    );
    for (const targetKey of [made.sourceKey, claimed, lifted]) {
      await insertSuppression(db, { targetTable: 'people', targetKey, field: '*' });
    }

    const second = await loadFixture(db, input(1, files), { now: LATER });
    expect(second.result.status).toBe('loaded');
    expect((await personByKey(made.sourceKey))?.retired_at).toBe(LATER.toISOString());
    expect((await personByKey(claimed))?.retired_at).toBeNull();
    const [marked] = await query<{ n: number }>(
      sql`select count(*)::int as n from people where reverted_at = retired_at`,
    );
    expect(marked?.n).toBe(2);

    // A lifted takedown lets the next load bring the person back.
    await db.execute(sql`delete from suppressions where target_key = ${lifted}`);
    await loadFixture(db, input(2, files), { now: LATEST });
    expect((await personByKey(lifted))?.retired_at).toBeNull();
    expect((await personByKey(made.sourceKey))?.retired_at).toBe(LATER.toISOString());
  });

  it('a suppressed photo stays null with its five companion columns', async () => {
    const db = getTestDb();
    const { files, photo } = await richBundle(true);
    const person = keyOf(nth(files, 'people', 1));
    await insertSuppression(db, {
      targetTable: 'people',
      targetKey: person,
      field: 'photo_key',
      reason: 'photo_removal',
    });

    const { result } = await loadFixture(db, input(0, files, photo), { now: NOW });
    expect(result.status).toBe('loaded');
    expect(await photoOf(person)).toEqual(NO_PHOTO);
    // The rest of the row loads.
    const [row] = await query<{ name: string }>(
      sql`select name from people where source_key = ${person}`,
    );
    expect(row?.name).toBe('Fixture Holder 001');

    const again = await loadFixture(db, input(1, files, photo), { now: LATER });
    expect(again.result.status).toBe('loaded');
    expect(await photoOf(person)).toEqual(NO_PHOTO);
    expect(await changesOf(again.bundleId)).toEqual([]);
  });

  it('a suppressed website stays null', async () => {
    const db = getTestDb();
    const { files } = await richBundle();
    const suppressed = keyOf(nth(files, 'people', 2));
    const control = keyOf(nth(files, 'people', 3));
    await loadFixture(db, input(0, files), { now: NOW });
    expect((await personByKey(suppressed))?.website).toBe('https://example.test/fixture-site-002');
    await insertSuppression(db, {
      targetTable: 'people',
      targetKey: suppressed,
      field: 'website',
      reason: 'other',
    });

    await loadFixture(db, input(1, files), { now: LATER });
    expect((await personByKey(suppressed))?.website).toBeNull();
    expect((await personByKey(control))?.website).toBe('https://example.test/fixture-site-003');
    const again = await loadFixture(db, input(2, files), { now: LATEST });
    expect((await personByKey(suppressed))?.website).toBeNull();
    expect(await changesOf(again.bundleId)).toEqual([]);
  });

  it('a suppressed where_to_file stays null', async () => {
    const db = getTestDb();
    const { files } = await richBundle();
    const suppressed = keyOf(nth(files, 'offices', 1));
    const control = keyOf(nth(files, 'offices', 2));
    await insertSuppression(db, {
      targetTable: 'offices',
      targetKey: suppressed,
      field: 'where_to_file',
      reason: 'address_removal',
    });

    const { result } = await loadFixture(db, input(0, files), { now: NOW });
    expect(result.status).toBe('loaded');
    expect(await whereToFileOf(suppressed)).toBeNull();
    expect(await whereToFileOf(control)).toBe('Fixture Clerk, Room 2');
  });

  it("an offices '*' row and a pair outside the allowed list are not honoured", async () => {
    const db = getTestDb();
    const { files } = await richBundle();
    const office = keyOf(nth(files, 'offices', 2));
    // Neither pair is allowed (E-ADM-32), so neither is applied.
    await insertSuppression(db, {
      targetTable: 'offices',
      targetKey: office,
      field: '*',
      reason: 'other',
    });
    await insertSuppression(db, {
      targetTable: 'offices',
      targetKey: office,
      field: 'title',
      reason: 'other',
    });

    await loadFixture(db, input(0, files), { now: NOW });
    const [row] = await query<{ title: string; retired_at: string | null }>(
      sql`select title, retired_at::text from offices where source_key = ${office}`,
    );
    expect(row).toEqual({ title: 'Fixture Seat 002', retired_at: null });
    expect(await whereToFileOf(office)).toBe('Fixture Clerk, Room 2');
  });

  it('a suppressed officeholder is not loaded and a live one is deleted', async () => {
    const db = getTestDb();
    const files = zzBundle({ today: TODAY });
    const never = keyOf(nth(files, 'officeholders', 1));
    const live = keyOf(nth(files, 'officeholders', 2));
    await insertSuppression(db, {
      targetTable: 'officeholders',
      targetKey: never,
      field: '*',
      reason: 'wrong_match',
    });

    await loadFixture(db, input(0, files), { now: NOW });
    expect(await holderCount(never)).toBe(0);
    expect(await holderCount(live)).toBe(1);
    const [held] = await query<{ id: string }>(
      sql`select id from officeholders where source_key = ${live}`,
    );

    await insertSuppression(db, {
      targetTable: 'officeholders',
      targetKey: live,
      field: '*',
      reason: 'wrong_match',
    });
    const second = await loadFixture(db, input(1, files), { now: LATER });
    expect(second.result.status).toBe('loaded');
    expect(await holderCount(live)).toBe(0);
    expect(await holderCount(never)).toBe(0);
    expect(
      (await changesOf(second.bundleId)).filter((change) => change.table_name === 'officeholders'),
    ).toEqual([{ table_name: 'officeholders', op: 'delete', row_key: { id: held?.id } }]);

    const third = await loadFixture(db, input(2, files), { now: LATEST });
    expect(await holderCount(live)).toBe(0);
    expect(await changesOf(third.bundleId)).toEqual([]);
  });

  it('the next load after an upheld photo request does not restore it', async () => {
    const db = getTestDb();
    const { files, photo } = await richBundle(true);
    const person = keyOf(nth(files, 'people', 1));
    await loadFixture(db, input(0, files, photo), { now: NOW });
    expect((await photoOf(person))?.photo_key).not.toBeNull();

    // The writes of an upheld photo request (E-ADM-32), made by an admin.
    const admin = await insertUser(db);
    const request = await insertRemovalRequest(db, { kind: 'photo' });
    const at = LATER.toISOString();
    await db.transaction(async (tx) => {
      await tx.execute(
        sql`update people set photo_key = null, photo_pending_key = null, photo_credit = null,
              photo_license = null, photo_source_url = null, photo_width = null, photo_height = null,
              overrides = jsonb_set(overrides, '{photo_key}', jsonb_build_object('value', null,
                'suppressed', true, 'by', ${admin.id}::text, 'role', 'admin', 'at', ${at}::text))
            where source_key = ${person}`,
      );
      await tx.execute(
        sql`insert into suppressions (id, target_table, target_key, field, reason, request_id, created_by)
            values (${newId()}::uuid, 'people', ${person}, 'photo_key', 'photo_removal',
                    ${request.id}::uuid, ${admin.id}::uuid)
            on conflict do nothing`,
      );
      await tx.execute(
        sql`update removal_requests set status = 'upheld', decided_at = ${at}::timestamptz,
              decided_by = ${admin.id}::uuid
            where id = ${request.id}::uuid`,
      );
    });

    const next = await loadFixture(db, input(1, files, photo), { now: LATEST });
    expect(next.result.status).toBe('loaded');
    expect(await photoOf(person)).toEqual(NO_PHOTO);
    expect(await changesOf(next.bundleId)).toEqual([]);
  });

  it('an admin correction survives a load', async () => {
    const db = getTestDb();
    const { files } = await richBundle();
    const valued = keyOf(nth(files, 'offices', 1));
    const removed = keyOf(nth(files, 'offices', 2));
    await loadFixture(db, input(0, files), { now: NOW });

    // Two office.correct writes (E-ADM-28): one with a value, one with null, which suppresses it.
    const admin = newId();
    const at = LATER.toISOString();
    await db.execute(
      sql`update offices set where_to_file = 'Fixture Clerk, Corrected Room',
            overrides = jsonb_set(overrides, '{where_to_file}', jsonb_build_object(
              'value', 'Fixture Clerk, Corrected Room', 'suppressed', false,
              'by', ${admin}::text, 'role', 'admin', 'at', ${at}::text)),
            field_meta = jsonb_set(field_meta, '{where_to_file}', jsonb_build_object(
              'source_url', 'https://example.test/fixture-correction', 'quote', 'Fixture quote',
              'confidence', 'medium', 'checked_at', ${at}::text)),
            changed_at = ${at}::timestamptz, updated_at = ${at}::timestamptz
          where source_key = ${valued}`,
    );
    await db.execute(
      sql`update offices set where_to_file = null,
            overrides = jsonb_set(overrides, '{where_to_file}', jsonb_build_object(
              'value', null, 'suppressed', true,
              'by', ${admin}::text, 'role', 'admin', 'at', ${at}::text)),
            field_meta = field_meta - 'where_to_file',
            changed_at = ${at}::timestamptz, updated_at = ${at}::timestamptz
          where source_key = ${removed}`,
    );

    const next = await loadFixture(db, input(1, files), { now: LATEST });
    expect(next.result.status).toBe('loaded');
    expect(await whereToFileOf(valued)).toBe('Fixture Clerk, Corrected Room');
    expect(await whereToFileOf(removed)).toBeNull();
    const [removedRow] = await query<{ id: string; overrides: Record<string, unknown> }>(
      sql`select id, overrides from offices where source_key = ${removed}`,
    );
    expect(removedRow?.overrides.where_to_file).toMatchObject({ value: null, suppressed: true });
    expect(
      (await changesOf(next.bundleId)).filter(
        (change) => change.table_name === 'offices' && change.row_key.id === removedRow?.id,
      ),
    ).toEqual([]);
  });

  it('a suppression is not a material change', async () => {
    const db = getTestDb();
    const files = zzBundle({ today: TODAY });
    for (const row of rowsOf(files, 'offices')) {
      row.where_to_file = 'Fixture Clerk';
    }
    await loadFixture(db, input(0, files), { now: NOW });
    // Five of the twenty ZZ offices (25%, over the 20% hold) have their filing place removed:
    // the live value is cleared and a suppression names it, as an upheld address request does.
    const suppressed = rowsOf(files, 'offices').slice(0, 5).map(keyOf);
    for (const key of suppressed) {
      await db.execute(sql`update offices set where_to_file = null where source_key = ${key}`);
      await insertSuppression(db, {
        targetTable: 'offices',
        targetKey: key,
        field: 'where_to_file',
        reason: 'address_removal',
      });
    }
    const [before] = await query<{ changed: string }>(
      sql`select string_agg(changed_at::text, ',' order by source_key) as changed from offices`,
    );

    for (const [minute, now] of [
      [1, LATER],
      [2, LATEST],
    ] as const) {
      const { bundleId, result } = await loadFixture(db, input(minute, files), { now });
      expect(result.status).toBe('loaded');
      expect(result.stats.holds).toEqual([]);
      expect(await changesOf(bundleId)).toEqual([]);
    }
    for (const key of suppressed) {
      expect(await whereToFileOf(key)).toBeNull();
    }
    const [after] = await query<{ changed: string }>(
      sql`select string_agg(changed_at::text, ',' order by source_key) as changed from offices`,
    );
    expect(after?.changed).toBe(before?.changed);
  });

  it('a revert keeps suppressed values down', async () => {
    const db = getTestDb();
    const { files, photo } = await richBundle(true);
    const photoPerson = keyOf(nth(files, 'people', 1));
    const sitePerson = keyOf(nth(files, 'people', 2));
    const wrongPerson = keyOf(nth(files, 'people', 4));
    const office = keyOf(nth(files, 'offices', 1));
    const holder = keyOf(nth(files, 'officeholders', 5));
    await loadFixture(db, input(0, files, photo), { now: NOW });

    // Suppressions made after the first load, the live rows left as they are, so the next load
    // writes each removal and its revert would bring the bundle's values back.
    await insertSuppression(db, {
      targetTable: 'people',
      targetKey: photoPerson,
      field: 'photo_key',
      reason: 'photo_removal',
    });
    await insertSuppression(db, {
      targetTable: 'people',
      targetKey: sitePerson,
      field: 'website',
      reason: 'other',
    });
    await insertSuppression(db, {
      targetTable: 'people',
      targetKey: wrongPerson,
      field: '*',
      reason: 'wrong_match',
    });
    await insertSuppression(db, {
      targetTable: 'offices',
      targetKey: office,
      field: 'where_to_file',
      reason: 'address_removal',
    });
    await insertSuppression(db, {
      targetTable: 'officeholders',
      targetKey: holder,
      field: '*',
      reason: 'wrong_match',
    });

    const second = await loadFixture(db, input(1, files, photo), { now: LATER });
    expect(second.result.status).toBe('loaded');
    const removedState = async () => ({
      photo: await photoOf(photoPerson),
      website: (await personByKey(sitePerson))?.website,
      wrong: (await personByKey(wrongPerson))?.retired_at,
      whereToFile: await whereToFileOf(office),
      holders: await holderCount(holder),
    });
    expect(await removedState()).toEqual({
      photo: NO_PHOTO,
      website: null,
      wrong: LATER.toISOString(),
      whereToFile: null,
      holders: 0,
    });

    await revertBundle(db, second.bundleId, REVERTED_AT);
    expect(await removedState()).toEqual({
      photo: NO_PHOTO,
      website: null,
      wrong: REVERTED_AT.toISOString(),
      whereToFile: null,
      holders: 0,
    });
    // An unsuppressed value the bundle wrote is still restored as before.
    expect((await personByKey(keyOf(nth(files, 'people', 3))))?.website).toBe(
      'https://example.test/fixture-site-003',
    );
    expect(await whereToFileOf(keyOf(nth(files, 'offices', 2)))).toBe('Fixture Clerk, Room 2');
  });

  it('unsuppressed rows load as before', async () => {
    const db = getTestDb();
    const { files, photo } = await richBundle(true);
    // Suppressions of keys no row of the bundle has.
    await insertSuppression(db, { targetTable: 'people', field: '*', reason: 'wrong_match' });
    await insertSuppression(db, { targetTable: 'people', field: 'photo_key', reason: 'other' });
    await insertSuppression(db, { targetTable: 'people', field: 'website', reason: 'other' });
    await insertSuppression(db, {
      targetTable: 'offices',
      field: 'where_to_file',
      reason: 'other',
    });
    await insertSuppression(db, { targetTable: 'officeholders', field: '*', reason: 'other' });

    const first = await loadFixture(db, input(0, files, photo), { now: NOW });
    expect(first.result.status).toBe('loaded');
    expect(first.result.stats.counts.people).toEqual({
      rows: 20,
      inserted: 20,
      updated: 0,
      retired: 0,
    });
    expect(first.result.stats.counts.officeholders).toMatchObject({ rows: 20, inserted: 20 });
    expect((await photoOf(keyOf(nth(files, 'people', 1))))?.photo_key).not.toBeNull();
    expect((await personByKey(keyOf(nth(files, 'people', 2))))?.website).toBe(
      'https://example.test/fixture-site-002',
    );
    expect(await whereToFileOf(keyOf(nth(files, 'offices', 1)))).toBe('Fixture Clerk, Room 1');

    const snapshot = await snapshotCivic(db);
    const second = await loadFixture(db, input(1, files, photo), { now: LATER });
    expect(await changesOf(second.bundleId)).toEqual([]);
    expect(await snapshotCivic(db)).toEqual(snapshot);
  });
});
