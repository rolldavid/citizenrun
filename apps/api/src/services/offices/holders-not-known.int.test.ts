import { readFileSync } from 'node:fs';
import {
  insertJurisdiction,
  insertOffice,
  insertOfficeholder,
  insertPerson,
  insertSuppression,
} from '@citizenrun/db/testing';
import { OfficeDetailSchema } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';

// The count of holders-not-known.sql says what the office pages say. Every name is invented.

const FILE = readFileSync(new URL('./holders-not-known.sql', import.meta.url), 'utf8');
/** The one query of the file, without the transaction psql runs it in. */
const COUNT = FILE.slice(FILE.indexOf('with office as'), FILE.indexOf(';\ncommit;'));

type Row = {
  kind: string;
  state: string;
  offices: string;
  with_line: string;
  seats_not_known: string;
  nobody_on_file: string;
  some_on_file: string;
  more_holders_than_seats: string;
  size_without_source: string;
  term_long_over_only: string;
  size_not_known: string;
  board_of_several_offices: string;
};

let testApp: TestApp;

beforeEach(async () => {
  testApp = await createTestApp();
  // The file reads the database's clock.
  testApp.deps.clock.set(new Date());
});

type OfficeValues = NonNullable<Parameters<typeof insertOffice>[1]>;

async function office(values: OfficeValues, place?: string): Promise<{ id: string; at: string }> {
  const { db } = testApp.deps;
  const at = place ?? (await insertJurisdiction(db, { kind: 'county' })).id;
  return { id: (await insertOffice(db, { jurisdictionId: at, ...values })).id, at };
}

async function holds(
  officeId: string,
  names: readonly string[],
  values: { termEndedOn?: string; until?: string } = {},
): Promise<void> {
  const { db } = testApp.deps;
  for (const name of names) {
    const person = await insertPerson(db, { name, sourceKey: `fixture:${name}` });
    await insertOfficeholder(db, { officeId, personId: person.id, ...values });
  }
}

async function onThePage(officeId: string): Promise<number> {
  const response = await testApp.request.get(`/v1/offices/${officeId}`);
  expect(response.status).toBe(200);
  return OfficeDetailSchema.parse(await response.json()).holdersNotKnown;
}

describe('the count of holders not known by kind of office', () => {
  it('adds up to what the pages say, and tells the signs of a wrong size', async () => {
    const { db } = testApp.deps;
    const board = { officeTypeId: 'school-board', seats: 5, seatsKnown: true, bodySize: 5 };
    const some = await office({
      ...board,
      fieldMeta: { seats: { source_url: 'https://a.test/' } },
    });
    await holds(some.id, ['Ada One', 'Bea Two', 'Cy Three']);
    await insertSuppression(db, {
      targetTable: 'people',
      targetKey: 'fixture:Cy Three',
      field: '*',
    });
    const none = await office({ ...board, vacantSeatsUpNext: 1, seatsUpNext: 2 });
    await holds(none.id, ['Di Four'], { until: '2020-01-01' });
    const tooMany = await office({ ...board, seats: 1, bodySize: 1 });
    await holds(tooMany.id, ['Ed Five', 'Fay Six']);
    const longOver = await office({ ...board, seatsKnown: false });
    await holds(longOver.id, ['Gus Seven'], { termEndedOn: '2020-01-01' });
    const split = await office({ ...board, seats: 2 });
    const pair = await office({ ...board, seats: 2, bodySize: null });
    const twin = await office({ ...board, seats: 2, bodySize: null }, pair.at);
    const retired = await office({ ...board, retiredAt: new Date('2026-01-01T00:00:00.000Z') });
    expect(retired.id).not.toBe('');

    const said = await Promise.all(
      [some, none, tooMany, longOver, split, pair, twin].map(({ id }) => onThePage(id)),
    );
    expect(said).toEqual([3, 4, 0, 1, 0, 0, 0]);

    const rows = await db.execute<Row>(sql.raw(COUNT), 'objects');
    const all = rows.find((row) => row.kind === 'school-board' && row.state === 'all');
    expect(
      Object.fromEntries(
        Object.entries(all ?? {})
          .filter(([key]) => key !== 'kind' && key !== 'state')
          .map(([key, value]) => [key, Number(value)]),
      ),
    ).toEqual({
      offices: 7,
      with_line: 3,
      with_line_pct: 42.9,
      seats_not_known: said.reduce((sum, each) => sum + each, 0),
      nobody_on_file: 1,
      some_on_file: 1,
      more_holders_than_seats: 1,
      size_without_source: 1,
      term_long_over_only: 1,
      size_not_known: 1,
      board_of_several_offices: 3,
    });
  });
});
