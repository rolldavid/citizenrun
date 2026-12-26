import { openSeatOf } from '@citizenrun/shared';
import type { OpenSeatHolder, OpenSeatOffice } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import type { Db } from '../client.ts';
import { getTestDb } from '../testing/index.ts';
import {
  insertDistrict,
  insertJurisdiction,
  insertOffice,
  insertOfficeholder,
  insertPerson,
  insertSuppression,
} from '../testing/factories/index.ts';
import {
  officeListRankedPage,
  officeListSetPage,
  officeSummaryRows,
  placeOfficeCounts,
} from './civic.ts';
import type { OfficeListFilters, OfficeListSort } from './civic.ts';
import { rankedNarrowedPage } from './civic-ranked.ts';
import { openMatchesSql } from './map-derived.ts';
import type { OpenSeatReason } from './open-seat.ts';
import { selectTileIssueIds } from './tiles.ts';

const NOW = new Date('2027-03-05T18:00:00.000Z');
const TODAY = '2027-03-05';
const PAGO_PAGO = '2027-03-05';
const YESTERDAY = '2027-03-04';

const ANY: OfficeListFilters = {
  issueIds: null,
  levels: null,
  officeTypeIds: null,
  jurisdictionKinds: null,
  minPayCents: null,
  fitsDayJob: false,
  maxHours: null,
  deadlineWithinDays: null,
  q: null,
};
const OPEN: OfficeListFilters = { ...ANY, openAt: NOW };

type Office = { id: string; name: string; reason: OpenSeatReason | null };
type World = { offices: Office[]; districtId: string; state: string };

/** One district whose offices show every way a seat is open, and every way it is not known to be. */
async function world(db: Db): Promise<World> {
  const jurisdiction = await insertJurisdiction(db);
  const district = await insertDistrict(db, { jurisdictionId: jurisdiction.id });
  const offices: Office[] = [];
  const office = async (
    name: string,
    reason: OpenSeatReason | null,
    columns: Parameters<typeof insertOffice>[1] = {},
  ) => {
    const row = await insertOffice(db, {
      jurisdictionId: jurisdiction.id,
      districtId: district.id,
      title: `Fixture Commissioner ${name}`,
      ...columns,
    });
    offices.push({ id: row.id, name, reason });
    return row.id;
  };
  const single = { seats: 1, seatsKnown: true, bodySize: null };
  const body = { seats: 1, seatsKnown: true, bodySize: 5, seatsUpNext: 2 };

  await office('vacant', 'vacant', { ...body, vacantSeatsUpNext: 1 });
  await office('no vacancy', null, { ...body, vacantSeatsUpNext: 0 });
  await office('nothing known', null, single);

  const both = await office('vacant and limited', 'vacant', { ...body, vacantSeatsUpNext: 1 });
  await insertOfficeholder(db, { officeId: both, seatUpNext: true, termLimited: true });

  const limited = await office('limited', 'term_limited', single);
  await insertOfficeholder(db, { officeId: limited, termLimited: true, notRunning: true });

  const leaving = await office('leaving', 'not_running', single);
  await insertOfficeholder(db, { officeId: leaving, termLimited: false, notRunning: true });

  const lastDay = await office('last day of the term', 'term_limited', single);
  await insertOfficeholder(db, { officeId: lastDay, termLimited: true, termEndedOn: TODAY });

  const upNext = await office('one of two up next', 'not_running', body);
  await insertOfficeholder(db, { officeId: upNext, seatUpNext: true, notRunning: false });
  await insertOfficeholder(db, { officeId: upNext, seatUpNext: true, notRunning: true });

  const stays = await office('holder stays', null, single);
  await insertOfficeholder(db, { officeId: stays, termLimited: false, notRunning: false });

  const left = await office('holder of before', null, single);
  await insertOfficeholder(db, { officeId: left, termLimited: true, until: '2026-12-31' });

  const over = await office('term over', null, single);
  await insertOfficeholder(db, { officeId: over, termLimited: true, termEndedOn: YESTERDAY });

  const otherSeat = await office('a seat not up next', null, body);
  await insertOfficeholder(db, { officeId: otherSeat, seatUpNext: false, termLimited: true });

  const unknownSeats = await office('seats not known', null, { ...single, seatsKnown: false });
  await insertOfficeholder(db, { officeId: unknownSeats, termLimited: true });

  const hidden = await office('holder taken down', null, single);
  const person = await insertPerson(db);
  await insertOfficeholder(db, { officeId: hidden, personId: person.id, termLimited: true });
  await insertSuppression(db, {
    targetTable: 'people',
    targetKey: person.sourceKey,
    field: '*',
  });

  // A government that ended has no seat to call open.
  const gone = await insertJurisdiction(db, { endedOn: YESTERDAY });
  await office('government ended', null, {
    ...body,
    jurisdictionId: gone.id,
    vacantSeatsUpNext: 1,
  });
  return { offices, districtId: district.id, state: jurisdiction.state };
}

const byId = (ids: readonly string[]): string[] => [...ids].sort();

describe('the open-seat rule', () => {
  it('an office answers why its seat is open, a vacancy first, and nothing where it is not known', async () => {
    const db = getTestDb();
    const { offices } = await world(db);
    const rows = await officeSummaryRows(db, {
      officeIds: offices.map((office) => office.id),
      viewerId: null,
      singleIssueId: null,
      todayPagoPago: PAGO_PAGO,
      now: NOW,
    });
    const said = new Map(rows.map((row) => [row.id, row.openSeat]));
    expect(offices.map(({ id, name }) => [name, said.get(id)])).toEqual(
      offices.map(({ name, reason }) => [name, reason]),
    );
  });

  it('is the shared rule: both give one answer from the same rows', async () => {
    const db = getTestDb();
    const { offices } = await world(db);
    const { rows } = await db.execute<{
      id: string;
      office: OpenSeatOffice;
      holders: OpenSeatHolder[];
    }>(sql`
      select o.id,
             json_build_object('seats', o.seats, 'seatsKnown', o.seats_known, 'bodySize', o.body_size,
                               'vacantSeatsUpNext', o.vacant_seats_up_next, 'endedOn', j.ended_on) as office,
             coalesce((select json_agg(json_build_object(
                                'until', h.until, 'termEndedOn', h.term_ended_on,
                                'seatUpNext', h.seat_up_next, 'termLimited', h.term_limited,
                                'notRunning', h.not_running))
                       from officeholders h join people p on p.id = h.person_id
                       where h.office_id = o.id
                         and not exists (select 1 from suppressions s
                                         where s.target_table = 'people' and s.target_key = p.source_key)),
                      '[]') as holders
      from offices o join jurisdictions j on j.id = o.jurisdiction_id`);
    const said = new Map(rows.map((row) => [row.id, openSeatOf(row.office, row.holders, TODAY)]));
    expect(offices.map(({ id, name }) => [name, said.get(id)])).toEqual(
      offices.map(({ name, reason }) => [name, reason]),
    );
  });

  it('every read of the list holds the offices whose own answer says open, and no other', async () => {
    const db = getTestDb();
    const { offices, districtId, state } = await world(db);
    const open = byId(offices.filter((each) => each.reason !== null).map((each) => each.id));
    const set = {
      mineUserId: null,
      districtId,
      includeContained: false,
      jurisdictionId: null,
      state: null,
      near: null,
      bbox: null,
    };
    const page = { todayPagoPago: PAGO_PAGO, after: null, limit: 50 };
    const sorts: OfficeListSort[] = [
      'opportunity',
      'overall',
      'impact',
      'ease',
      'pay',
      'pay_term',
      'pay_hourly',
    ];
    for (const sort of sorts) {
      const inSet = await officeListSetPage(db, {
        ...page,
        set,
        keepPlaceholders: false,
        filters: OPEN,
        sort,
        withTotal: true,
      });
      expect(byId(inSet.map((row) => row.id)), sort).toEqual(open);
      expect(inSet[0]?.total, sort).toBe(open.length);
      for (const q of [null, 'fixture commissioner']) {
        const filters = { ...OPEN, q };
        const ranked = await officeListRankedPage(db, { ...page, states: [state], filters, sort });
        expect(byId(ranked.map((row) => row.id)), `${sort} ${String(q)}`).toEqual(open);
      }
    }
    // A person's own order reads the bound scan.
    const personal = await rankedNarrowedPage(db, {
      sort: 'opportunity',
      viewerId: '00000000-0000-4000-8000-000000000000',
      states: [state],
      filters: OPEN,
      cursor: null,
      take: 50,
      todayPagoPago: PAGO_PAGO,
    });
    expect(byId(personal.map((row) => row.id))).toEqual(open);
    for (const place of [{ id: districtId }, { state }]) {
      const counts = await placeOfficeCounts(db, {
        place,
        filters: OPEN,
        viewer: { personal: false },
        todayPagoPago: PAGO_PAGO,
        now: NOW,
      });
      expect(counts.reduce((sum, row) => sum + row.count, 0)).toBe(open.length);
    }
  });

  it('the counts of the map hold the same offices as the list', async () => {
    const db = getTestDb();
    const { offices, districtId } = await world(db);
    const p = { issues: await selectTileIssueIds(db), now: NOW };
    const counted = async (within: SQL | null): Promise<number> => {
      const rows = await db.execute<{ day: number }>(openMatchesSql(p, within), 'objects');
      return rows.length;
    };
    const open = offices.filter((each) => each.reason !== null).length;
    expect(await counted(null)).toBe(open);
    expect(await counted(sql`select ${districtId}::uuid`)).toBe(open);
    expect(await counted(sql`select gen_random_uuid()`)).toBe(0);
    // A retired office is on no list and no map.
    await db.execute(sql`update offices set retired_at = now()`);
    expect(await counted(null)).toBe(0);
  });

  it('goes with the other filters', async () => {
    const db = getTestDb();
    const { offices, state } = await world(db);
    const [first] = offices.filter((each) => each.reason === 'term_limited');
    const [notOpen] = offices.filter((each) => each.reason === null);
    for (const office of [first, notOpen]) {
      await db.execute(
        sql`update offices set pay_annual_cents = 9000000 where id = ${office?.id ?? null}::uuid`,
      );
    }
    const rows = await officeListRankedPage(db, {
      states: [state],
      filters: { ...OPEN, minPayCents: 8_000_000 },
      sort: 'pay',
      todayPagoPago: PAGO_PAGO,
      after: null,
      limit: 50,
    });
    expect(rows.map((row) => row.id)).toEqual([first?.id]);
  });
});
