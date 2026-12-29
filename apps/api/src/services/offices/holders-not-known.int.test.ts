import {
  holdersNotKnownByKind,
  insertJurisdiction,
  insertOffice,
  insertOfficeholder,
  insertPerson,
  insertSuppression,
} from '@citizenrun/db/testing';
import { OfficeDetailSchema } from '@citizenrun/shared';
import { beforeEach, describe, expect, it } from 'vitest';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';

// The count of packages/db/src/sql/holders-not-known.sql says what the office pages say. Every name is invented.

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
    const ward = await office({ ...board, seats: 1 }, split.at);
    const emptyWard = await office(
      { ...board, seats: 1, bodySize: null, vacantSeatsUpNext: 1, seatsUpNext: 1 },
      split.at,
    );
    // One seat of three is held and one is vacant by its notice: the third is not known.
    const answer = {
      seat_label: null,
      seats: 1,
      reason: 'vacant',
      as_of: '2020-01-01',
      since: null,
      other_office_key: null,
      source_url: 'https://a.test/',
      quote: 'The seat is vacant.',
      confidence: 'high' as const,
      checked_at: '2020-02-01T00:00:00.000Z',
    };
    const answered = await office({
      ...board,
      seats: 3,
      bodySize: 3,
      vacantSeatsUpNext: 1,
      seatsUpNext: 1,
      unnamedSeats: [answer],
    });
    await holds(answered.id, ['Hal Eight']);
    const inactive = await office({
      ...board,
      unnamedSeats: [{ ...answer, seats: 5, reason: 'body_inactive' }],
    });
    // A placeholder counts nothing, until an admin states its number.
    const placeholder = await office({ ...board, seats: 1, bodySize: null, placeholder: true });
    const stated = await office({
      ...board,
      bodySize: null,
      placeholder: true,
      overrides: { seats: { value: 5 } },
    });
    await holds(stated.id, ['Ira Nine', 'Jo Ten']);
    // A mayor is one seat, until more people are on file than one.
    const seat = { officeTypeId: 'mayor', seats: 1, bodySize: null, placeholder: true };
    const mayors = [await office(seat), await office(seat), await office(seat)];
    await holds(mayors[1]?.id ?? '', ['Kit Eleven']);
    await holds(mayors[2]?.id ?? '', ['Lou Twelve', 'Max Thirteen']);
    const retired = await office({ ...board, retiredAt: new Date('2026-01-01T00:00:00.000Z') });
    expect(retired.id).not.toBe('');

    const said = await Promise.all(
      [
        ...[some, none, tooMany, longOver, split, pair, twin, ward, emptyWard, answered, inactive],
        ...[placeholder, stated],
      ].map(({ id }) => onThePage(id)),
    );
    expect(said).toEqual([3, 4, 0, 1, 0, 0, 0, 1, 0, 1, 0, 0, 3]);
    expect(await Promise.all(mayors.map(({ id }) => onThePage(id)))).toEqual([1, 0, 0]);

    const rows = await holdersNotKnownByKind(db);
    const all = rows.find((row) => row.kind === 'school-board' && row.state === 'all');
    expect(
      Object.fromEntries(
        Object.entries(all ?? {})
          .filter(([key]) => key !== 'kind' && key !== 'state')
          .map(([key, value]) => [key, Number(value)]),
      ),
    ).toEqual({
      offices: 13,
      with_line: 6,
      with_line_pct: 46.2,
      seats_not_known: said.reduce((sum, each) => sum + each, 0),
      nobody_on_file: 2,
      some_on_file: 3,
      more_holders_than_seats: 1,
      size_without_source: 4,
      term_long_over_only: 1,
      size_not_known: 2,
      board_of_several_offices: 3,
    });
    const ofMayors = rows.find((row) => row.kind === 'mayor' && row.state === 'all');
    expect([ofMayors?.offices, ofMayors?.with_line, ofMayors?.size_not_known].map(Number)).toEqual([
      3, 1, 1,
    ]);
  });
});
