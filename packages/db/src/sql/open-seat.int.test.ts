import { choicesOf, openSeatOf } from '@citizenrun/shared';
import type { OpenSeatHolder, OpenSeatOffice } from '@citizenrun/shared';
import { OPEN_SEAT_CASES } from '@citizenrun/shared/testing';
import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import type { Db } from '../client.ts';
import { getTestDb } from '../testing/index.ts';
import {
  insertDistrict,
  insertElection,
  insertJurisdiction,
  insertOffice,
  insertOfficeholder,
  insertPerson,
  insertResult,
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
import { seatsKnownSql } from './seats-known.ts';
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

  // The vote that filled every seat, and the end of the term it filled them for.
  const LAST = '2026-11-03';
  const termEnd = '2028-12-31';
  /** What a result of that vote says of the first day of its terms, as the law has it. */
  const cited = {
    kind: 'general',
    electionDate: LAST,
    takesOfficeOn: '2027-01-04',
    takesOfficeBasis: 'cited_term_start',
  } as const;
  /** The office's vote was held, and someone left in the term it filled. */
  const fellEmpty = async (officeId: string) => {
    await insertElection(db, { officeId, electionDate: LAST });
    await insertResult(db, { ...cited, officeId });
    await insertOfficeholder(db, { officeId, until: '2027-02-01' });
  };

  await fellEmpty(await office('vacant', 'vacant', { ...body, vacantSeatsUpNext: 1 }));
  await fellEmpty(await office('no vacancy', null, { ...body, vacantSeatsUpNext: 0 }));
  await office('nothing known', null, single);

  const both = await office('vacant and limited', 'vacant', { ...body, vacantSeatsUpNext: 1 });
  await fellEmpty(both);
  await insertElection(db, { officeId: both, electionDate: '2028-11-07' });
  await insertOfficeholder(db, { officeId: both, seatUpNext: true, termLimited: true, termEnd });

  const limited = await office('limited', 'term_limited', single);
  await insertOfficeholder(db, {
    officeId: limited,
    termLimited: true,
    notRunning: true,
    termEnd,
  });

  const leaving = await office('leaving', 'not_running', single);
  await insertOfficeholder(db, {
    officeId: leaving,
    termLimited: false,
    notRunning: true,
    termEnd,
  });

  const lastDay = await office('last day of the term', 'term_limited', single);
  await insertOfficeholder(db, {
    officeId: lastDay,
    termLimited: true,
    termEndedOn: TODAY,
    termEnd,
  });

  const upNext = await office('one of two up next', 'not_running', body);
  await insertOfficeholder(db, {
    officeId: upNext,
    seatUpNext: true,
    notRunning: false,
    termEnd,
  });
  await insertOfficeholder(db, {
    officeId: upNext,
    seatUpNext: true,
    notRunning: true,
    termEnd,
  });

  const stays = await office('holder stays', null, single);
  await insertOfficeholder(db, {
    officeId: stays,
    termLimited: false,
    notRunning: false,
    termEnd,
  });

  const left = await office('holder of before', null, single);
  await insertOfficeholder(db, {
    officeId: left,
    termLimited: true,
    until: '2026-12-31',
    termEnd,
  });

  const over = await office('term over', null, single);
  await insertOfficeholder(db, {
    officeId: over,
    termLimited: true,
    termEndedOn: YESTERDAY,
    termEnd,
  });

  const otherSeat = await office('a seat not up next', null, body);
  await insertOfficeholder(db, {
    officeId: otherSeat,
    seatUpNext: false,
    termLimited: true,
    termEnd,
  });

  const unknownSeats = await office('seats not known', null, { ...single, seatsKnown: false });
  await insertOfficeholder(db, { officeId: unknownSeats, termLimited: true, termEnd });

  // An office we only know to exist: its one seat is a stand-in.
  const placeholder = await office('placeholder', null, { ...single, placeholder: true });
  await insertOfficeholder(db, { officeId: placeholder, termLimited: true, termEnd });
  await insertOfficeholder(db, { officeId: placeholder, termLimited: false, termEnd });

  const hidden = await office('holder taken down', null, single);
  const person = await insertPerson(db);
  await insertOfficeholder(db, {
    officeId: hidden,
    personId: person.id,
    termLimited: true,
    termEnd,
  });
  await insertSuppression(db, {
    targetTable: 'people',
    targetKey: person.sourceKey,
    field: '*',
  });

  // Votes that chose who follows (the shared awaitsChoice).
  const NEXT = '2028-11-07';
  type Holder = Parameters<typeof insertOfficeholder>[1];
  const voted = async (
    name: string,
    reason: OpenSeatReason | null,
    votes: Parameters<typeof insertElection>[1][],
    holder: Holder,
    winners: string[] | null = null,
    of: Parameters<typeof insertPerson>[1] = {},
    columns: Parameters<typeof insertOffice>[1] = {},
  ) => {
    const id = await office(name, reason, { ...single, ...columns });
    for (const vote of votes) await insertElection(db, { ...vote, officeId: id });
    const { id: personId } = await insertPerson(db, {
      name: 'Tim Fixture',
      firstName: 'Tim',
      lastName: 'Fixture',
      ...of,
    });
    await insertOfficeholder(db, { termLimited: true, ...holder, officeId: id, personId });
    if (winners !== null) {
      const candidates = [
        ...winners.map((each) => ({ name: each, party: null, votes: 60, winner: true })),
        { name: 'PAT OTHER', party: null, votes: 40, winner: false },
      ];
      await insertResult(db, { ...cited, officeId: id, candidates });
    }
  };
  const limit = { termYears: '2', termLimitTerms: 4 };
  const held = { electionDate: LAST };
  const next = { electionDate: NEXT };
  const sat = { since: '2019-01-08' };
  // In a term that goes on, only a vote held can have chosen who follows.
  const serving = { ...sat, termEnd };
  await voted('sat through the vote', null, [held, next], sat);
  await voted('not running, sat through it', null, [held, next], {
    ...sat,
    termLimited: null,
    notRunning: true,
  });
  await voted('sat through a vote of long ago', null, [{ electionDate: '2020-11-03' }, next], sat);
  await voted('first day not known', null, [held], {});
  const late = { since: '2027-02-01' };
  await voted('came after the turnover', 'term_limited', [held, next], late, []);
  await voted('came then, the turnover not known', null, [held, next], late);
  await voted('came on its day', null, [held, next], { since: LAST });
  await voted('returned by it', 'term_limited', [held, next], sat, ['TIM A FIXTURE']);
  const long = { since: '2011-01-03', termEnd, fieldMeta: { term_limited: COUNTED } };
  await voted('past the limit by our count', null, [next], long, null, {}, limit);
  await voted(
    'past it on the word of a source',
    'term_limited',
    [next],
    { ...long, fieldMeta: {} },
    null,
    {},
    limit,
  );
  await voted('its result only, another won', null, [], serving, ['PAT FIXTURE']);
  await voted('another of the longer name won', null, [held], sat, ['TIM FIXTURETON']);
  await voted('a son won', null, [held], sat, ['Tim Fixture Jr.']);
  await voted('returned, with the mark', 'term_limited', [held], sat, ['TIM FIXTURE JR'], {
    suffix: 'Jr.',
  });
  await voted('returned, a name of marks', 'term_limited', [held], sat, ['Zoë O’Neil-Fixture'], {
    firstName: 'Zoë',
    lastName: 'O’Neil-Fixture',
  });
  await voted('term ends after the next vote', 'term_limited', [held, next], {
    ...sat,
    termEnd: '2028-12-01',
  });
  await voted('term ends before it', null, [held, next], { ...sat, termEnd: '2027-04-01' });
  await voted('term ended, not read again', null, [{ electionDate: '2027-03-20' }], {
    ...sat,
    termEnd: TODAY,
  });
  await voted('no later vote on file', null, [held], { ...sat, termEnd: '2028-12-01' });
  await voted('no vote on file at all', 'term_limited', [], { ...sat, termEnd: '2028-12-01' });
  await voted('term over, no vote on file', null, [], { ...sat, termEnd: YESTERDAY });
  await voted('lost it', null, [held], sat, ['PAT FIXTURE'], {
    firstName: 'Pat',
    lastName: 'Other',
  });
  const day = new Date('2026-12-20T00:00:00.000Z');
  await voted('dropped after its day', null, [{ ...held, retiredAt: day }], serving);
  const before = new Date('2026-10-01T00:00:00.000Z');
  await voted('withdrawn', 'term_limited', [{ ...held, retiredAt: before }], serving);
  await voted('a primary names no holder', 'term_limited', [{ ...held, kind: 'primary' }], serving);
  await voted(
    'a primary that elects outright',
    null,
    [{ ...held, kind: 'primary', electsOutright: true }],
    serving,
  );
  await voted('a vote on keeping them', 'term_limited', [{ ...held, kind: 'retention' }], serving);
  await voted('the vote is today', 'term_limited', [{ electionDate: TODAY }], serving);

  const emptied = async (
    name: string,
    reason: OpenSeatReason | null,
    votes: Parameters<typeof insertElection>[1][],
    until: string | null = null,
  ) => {
    const id = await office(name, reason, { ...body, vacantSeatsUpNext: 1 });
    for (const vote of votes) await insertElection(db, { ...vote, officeId: id });
    if (until !== null) await insertOfficeholder(db, { officeId: id, until });
    return id;
  };
  await emptied('vacant, filled by the vote', null, [held, next]);
  await emptied('vacant before the vote', null, [held, next], '2026-08-01');
  const since = await emptied('vacant since', 'vacant', [held, next], '2027-02-01');
  await insertResult(db, { ...cited, officeId: since });
  await emptied('vacant then, the turnover not known', null, [held, next], '2027-02-01');
  await emptied('vacant, special to come', 'vacant', [
    held,
    { electionDate: '2027-05-04', kind: 'special' },
    next,
  ]);

  // A government that ended has no seat to call open.
  const gone = await insertJurisdiction(db, { endedOn: YESTERDAY });
  const ended = await office('government ended', null, {
    ...body,
    jurisdictionId: gone.id,
    vacantSeatsUpNext: 1,
  });
  await fellEmpty(ended);
  return { offices, districtId: district.id, state: jurisdiction.state };
}

/** The proof of a term limit that is a count of our own. */
const COUNTED = {
  source_url: 'https://example.test/terms',
  quote: null,
  confidence: 'low',
  checked_at: '2026-12-05T00:00:00.000Z',
  derived: { rule: 'term_count', inputs: ['fixture-office'] },
} as const;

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

  it('the one seat of a placeholder counts once an admin has stated it', async () => {
    const db = getTestDb();
    const reasonOf = async (overrides: Record<string, unknown>) => {
      const { id: officeId } = await insertOffice(db, { placeholder: true, overrides });
      await insertOfficeholder(db, { officeId, termLimited: true, termEnd: '2028-12-31' });
      const [row] = await officeSummaryRows(db, {
        officeIds: [officeId],
        viewerId: null,
        singleIssueId: null,
        todayPagoPago: PAGO_PAGO,
        now: NOW,
      });
      return row?.openSeat;
    };
    expect(await reasonOf({})).toBeNull();
    expect(await reasonOf({ seats: { value: 1 } })).toBe('term_limited');
  });

  it('a placeholder of a mayor or a county executive is one seat while at most one holder is on file', async () => {
    const db = getTestDb();
    const read = async (officeTypeId: string, holders: number) => {
      const { id: officeId } = await insertOffice(db, { officeTypeId, placeholder: true });
      // Whoever left is no current holder.
      await insertOfficeholder(db, { officeId, until: '2020-01-01' });
      for (let n = 0; n < holders; n += 1) {
        await insertOfficeholder(db, { officeId, termLimited: true, termEnd: '2028-12-31' });
      }
      const [row] = await officeSummaryRows(db, {
        officeIds: [officeId],
        viewerId: null,
        singleIssueId: null,
        todayPagoPago: PAGO_PAGO,
        now: NOW,
      });
      return [row?.seatsKnown, row?.openSeat, (row?.featuredPersonId ?? null) !== null];
    };
    for (const type of ['mayor', 'county-executive']) {
      expect(await read(type, 0), type).toEqual([true, null, false]);
      expect(await read(type, 1), type).toEqual([true, 'term_limited', true]);
      expect(await read(type, 2), type).toEqual([false, null, false]);
    }
    // A type of one person of which a government may have several.
    for (const type of ['trial-judge', 'county-row-other', 'city-council']) {
      expect(await read(type, 1), type).toEqual([false, null, false]);
    }
  });

  it('is the shared rule: both give one answer from the same rows', async () => {
    type Vote = Parameters<typeof choicesOf>[0][number];
    const db = getTestDb();
    const { offices } = await world(db);
    const { rows } = await db.execute<{
      id: string;
      office: Omit<OpenSeatOffice, 'lastChoice' | 'termsBegan' | 'nextChoice'>;
      votes: Vote[];
      winners: { day: string; names: string[] | null } | null;
      holders: (Omit<OpenSeatHolder, 'wonLastChoice'> & { name: string; mark: string | null })[];
    }>(sql`
      select o.id,
             json_build_object('seats', o.seats, 'seatsKnown', ${seatsKnownSql('o')}, 'bodySize', o.body_size,
                               'vacantSeatsUpNext', o.vacant_seats_up_next, 'endedOn', j.ended_on,
                               'termYears', o.term_years::float8, 'termLimitTerms', o.term_limit_terms,
                               'leftOn', (select max(l.until) from officeholders l
                                          where l.office_id = o.id)) as office,
             coalesce((select json_agg(v.v) from (
                         select json_build_object('electionDate', e.election_date, 'kind', e.kind,
                                                  'electsOutright', e.elects_outright) as v
                         from elections e
                         where e.office_id = o.id
                           and (e.retired_at is null or e.retired_at >= e.election_date)
                         union all
                         select json_build_object('electionDate', r.election_date, 'kind', r.kind,
                                                  'electsOutright', null,
                                                  'takesOfficeOn', r.takes_office_on) from results r
                         where r.office_id = o.id) v), '[]') as votes,
             (select json_build_object('day', r.election_date,
                                       'names', jsonb_path_query_array(
                                         r.candidates, '$[*] ? (@.winner == true).name'))
              from results r where r.office_id = o.id) as winners,
             coalesce((select json_agg(json_build_object(
                                'name', p.first_name || ' ' || p.last_name, 'mark', p.suffix,
                                'until', h.until, 'termEndedOn', h.term_ended_on,
                                'since', h.since, 'termEnd', h.term_end,
                                'seatUpNext', h.seat_up_next, 'termLimited', h.term_limited,
                                'termCounted', coalesce(h.field_meta #> '{term_limited,derived}' is not null, false),
                                'notRunning', h.not_running))
                       from officeholders h join people p on p.id = h.person_id
                       where h.office_id = o.id
                         and not exists (select 1 from suppressions s
                                         where s.target_table = 'people' and s.target_key = p.source_key)),
                      '[]') as holders
      from offices o join jurisdictions j on j.id = o.jurisdiction_id`);
    // The shared rule is told who won. Here a name is the person's with its middle initial left out.
    const plain = (name: string) =>
      name
        .toLowerCase()
        .replace(/ [a-z] /, ' ')
        .replace('.', '');
    const said = new Map(
      rows.map((row) => {
        const choices = choicesOf(row.votes, TODAY);
        const names = row.winners?.day === choices.lastChoice ? (row.winners.names ?? []) : [];
        const holders = row.holders.map(({ name, mark, ...holder }) => ({
          ...holder,
          wonLastChoice: names.map(plain).includes(plain(mark === null ? name : `${name} ${mark}`)),
        }));
        return [row.id, openSeatOf({ ...row.office, ...choices }, holders, TODAY)] as const;
      }),
    );
    expect(offices.map(({ id, name }) => [name, said.get(id)])).toEqual(
      offices.map(({ name, reason }) => [name, reason]),
    );
  });

  it('is the shared rule case by case', async () => {
    const db = getTestDb();
    const jurisdiction = await insertJurisdiction(db);
    const said: [string, OpenSeatReason | null | undefined][] = [];
    for (const { name, today, votes, vacant, leftOn, holder } of OPEN_SEAT_CASES) {
      const { id: officeId } = await insertOffice(db, {
        jurisdictionId: jurisdiction.id,
        seats: 1,
        seatsKnown: true,
        bodySize: vacant ? 5 : null,
        vacantSeatsUpNext: vacant ? 1 : null,
        termYears: holder?.counted === undefined ? null : String(holder.counted.termYears),
        termLimitTerms: holder?.counted?.termLimitTerms ?? null,
      });
      for (const { takesOfficeOn, ...vote } of votes) {
        await insertElection(db, { ...vote, officeId });
        if (takesOfficeOn === undefined) continue;
        const won = holder?.won === true;
        await insertResult(db, {
          ...vote,
          officeId,
          candidates: [{ name: 'TIM FIXTURE', party: null, votes: 60, winner: won }],
          takesOfficeOn,
          takesOfficeBasis: takesOfficeOn === null ? 'unknown_start' : 'cited_term_start',
        });
      }
      if (leftOn !== undefined) await insertOfficeholder(db, { officeId, until: leftOn });
      if (holder !== undefined) {
        const person = { name: 'Tim Fixture', firstName: 'Tim', lastName: 'Fixture' };
        const { id: personId } = await insertPerson(db, person);
        const { since, termEnd, says, counted } = holder;
        await insertOfficeholder(db, {
          officeId,
          personId,
          since,
          termEnd,
          [says]: true,
          fieldMeta: counted === undefined ? {} : { term_limited: COUNTED },
        });
      }
      const [row] = await officeSummaryRows(db, {
        officeIds: [officeId],
        viewerId: null,
        singleIssueId: null,
        todayPagoPago: today,
        now: new Date(`${today}T18:00:00.000Z`),
      });
      said.push([name, row?.openSeat]);
    }
    expect(said).toEqual(OPEN_SEAT_CASES.map(({ name, reason }) => [name, reason]));
  });

  it('a holder who won either of two seats of the last day awaits the next choice', async () => {
    const db = getTestDb();
    const { id: officeId } = await insertOffice(db, { seats: 1, seatsKnown: true, bodySize: null });
    const names = { name: 'Tim Fixture', firstName: 'Tim', lastName: 'Fixture' };
    const { id: personId } = await insertPerson(db, names);
    await insertOfficeholder(db, { officeId, personId, since: '2019-01-07', notRunning: true });
    const wonBy = (seat: string, name: string) =>
      insertResult(db, {
        officeId,
        electionDate: '2026-11-03',
        seat,
        candidates: [{ name, party: null, votes: 60, winner: true }],
      });
    const openSeat = async () => {
      const [row] = await officeSummaryRows(db, {
        officeIds: [officeId],
        viewerId: null,
        singleIssueId: null,
        todayPagoPago: PAGO_PAGO,
        now: NOW,
      });
      return row?.openSeat;
    };
    await wonBy('ward-1', 'Someone Else');
    expect(await openSeat()).toBeNull();
    await wonBy('ward-2', 'Tim Fixture');
    expect(await openSeat()).toBe('not_running');
  });

  it('every read of the list holds the offices whose own answer says vacant, and no other', async () => {
    const db = getTestDb();
    const { offices, districtId, state } = await world(db);
    // A source says that these are vacant; every other reason makes a seat likely open.
    const open = byId(offices.filter((each) => each.reason === 'vacant').map((each) => each.id));
    expect(open.length).toBeGreaterThan(1);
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
    const open = offices.filter((each) => each.reason === 'vacant').length;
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
    const [first] = offices.filter((each) => each.reason === 'vacant');
    const [likely] = offices.filter((each) => each.reason === 'term_limited');
    const [notOpen] = offices.filter((each) => each.reason === null);
    for (const office of [first, likely, notOpen]) {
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
