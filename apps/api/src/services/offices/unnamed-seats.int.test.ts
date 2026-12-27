import {
  insertElection,
  insertJurisdiction,
  insertOffice,
  insertOfficeholder,
  insertPerson,
  insertResult,
} from '@citizenrun/db/testing';
import { offices } from '@citizenrun/db';
import { OfficeDetailSchema } from '@citizenrun/shared';
import type { BUnnamedSeat, OfficeDetail } from '@citizenrun/shared';
import { eq, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';

// Why a seat has no name and the day of a holder's list, as the office page gets them. Every name and
// quote is invented.

let testApp: TestApp;

beforeEach(async () => {
  testApp = await createTestApp();
});

const PAGE = 'https://www.wrencounty.example/minutes';
const CHECKED = '2026-12-20T09:00:00.000Z';

function answer(change: Partial<BUnnamedSeat> = {}): BUnnamedSeat {
  return {
    seat_label: null,
    seats: 1,
    reason: 'vacant',
    as_of: '2026-12-01',
    since: null,
    other_office_key: null,
    source_url: PAGE,
    quote: 'The seat remains vacant.',
    confidence: 'high',
    checked_at: CHECKED,
    ...change,
  };
}

async function read(officeId: string): Promise<OfficeDetail> {
  const response = await testApp.request.get(`/v1/offices/${officeId}`);
  expect(response.status).toBe(200);
  return OfficeDetailSchema.parse(await response.json());
}

describe('unnamedSeats', () => {
  it('sends each answer with its proof, and names the other office where it is in force', async () => {
    const { db } = testApp.deps;
    const other = { sourceKey: 'zz-wren-mayor', slug: 'zz-wren-mayor', title: 'Mayor' };
    const mayor = await insertOffice(db, { seats: 1, ...other });
    const beside = {
      reason: 'held_by_other_office',
      as_of: null,
      other_office_key: other.sourceKey,
    };
    const office = await insertOffice(db, {
      seats: 3,
      bodySize: 3,
      unnamedSeats: [
        answer(beside),
        answer({ since: '2026-11', seat_label: 'Ward 2', quote: null }),
      ],
    });
    const detail = await read(office.id);
    expect(detail.unnamedSeats).toEqual([
      {
        seatLabel: null,
        seats: 1,
        reason: 'held_by_other_office',
        asOf: null,
        since: null,
        otherOffice: { slug: 'zz-wren-mayor', title: 'Mayor' },
        sourceUrl: PAGE,
        sourceWithheld: false,
        publisher: null,
        quote: 'The seat remains vacant.',
        confidence: 'high',
        checkedAt: CHECKED,
      },
      expect.objectContaining({
        reason: 'vacant',
        seatLabel: 'Ward 2',
        since: '2026-11',
        quote: null,
      }),
    ]);
    expect(detail.holdersNotKnown).toBe(1);

    await db
      .update(offices)
      .set({ retiredAt: new Date(CHECKED) })
      .where(eq(offices.id, mayor.id));
    expect((await read(office.id)).unnamedSeats?.[0]?.otherOffice).toBeNull();
  });

  it('says nothing of a seat somebody holds, of a reason of a later loader or of an answer that is broken', async () => {
    const { db } = testApp.deps;
    const office = await insertOffice(db, { seats: 1, unnamedSeats: [answer()] });
    expect((await read(office.id)).unnamedSeats).toHaveLength(1);
    const person = await insertPerson(db, { name: 'Fern Okafor' });
    await insertOfficeholder(db, { officeId: office.id, personId: person.id });
    expect((await read(office.id)).unnamedSeats).toBeNull();

    const later = await insertOffice(db, {
      seats: 1,
      unnamedSeats: [answer({ reason: 'on_leave' }), { ...answer(), quote: '' }],
    });
    expect(await read(later.id)).toMatchObject({ unnamedSeats: null, holdersNotKnown: 1 });
    const none = await insertOffice(db, { seats: 1 });
    expect(await read(none.id)).toMatchObject({ unnamedSeats: null, holdersNotKnown: 1 });
  });

  it('a reason yields to a newer winner, holder or vote of the seat, read when the page is', async () => {
    const { db } = testApp.deps;
    const at = async (stored: Partial<BUnnamedSeat>, over: Record<string, unknown> = {}) =>
      insertOffice(db, { seats: 1, termYears: '4', unnamedSeats: [answer(stored)], ...over });
    const won = (officeId: string, electionDate: string, name: string, over = {}) =>
      insertResult(db, {
        officeId,
        electionDate,
        kind: 'general',
        turnoutClass: 'midterm_general',
        candidates: [{ name, party: null, votes: 90, winner: true }],
        certified: true,
        ...over,
      });
    const said = async (id: string) => (await read(id)).unnamedSeats?.map(({ reason }) => reason);

    const vacant = await at({ as_of: '2026-06-01', since: '2026-03' });
    expect(await said(vacant.id)).toEqual(['vacant']);
    await won(vacant.id, '2026-11-03', 'Fern Okafor', {
      takesOfficeOn: '2026-12-01',
      takesOfficeBasis: 'cited_term_start',
    });
    expect(await read(vacant.id)).toMatchObject({ unnamedSeats: null, holdersNotKnown: 1 });

    const called = await at({ as_of: '2026-06-01' });
    await won(called.id, '2026-11-03', 'Fern Okafor', { certified: false });
    expect(await said(called.id)).toBeUndefined();

    const law = await at({ reason: 'not_elected', as_of: null });
    expect(await said(law.id)).toEqual(['not_elected']);
    await insertElection(db, {
      officeId: law.id,
      electionDate: '2027-03-02',
      kind: 'special',
      turnoutClass: 'standalone_local',
    });
    expect(await said(law.id)).toBeUndefined();

    const nobody = await at({ reason: 'too_few_filed', as_of: '2022-11-08' }, { termYears: '6' });
    await won(nobody.id, '2022-11-08', 'WRITE-IN');
    expect(await said(nobody.id)).toEqual(['too_few_filed']);
    await won(nobody.id, '2024-11-05', 'Fern Okafor');
    expect(await said(nobody.id)).toBeUndefined();

    const left = await at({ as_of: '2026-06-01' });
    const person = await insertPerson(db, { name: 'Teo Reyes' });
    await insertOfficeholder(db, {
      officeId: left.id,
      personId: person.id,
      since: '2026-07-01',
      until: '2026-09-01',
    });
    expect(await said(left.id)).toBeUndefined();
  });

  it('names the winner of the same vote, and no reason beside, before the first day of the term', async () => {
    const { db } = testApp.deps;
    for (const reason of ['tie', 'elected_not_named', 'too_few_filed'] as const) {
      const office = await insertOffice(db, {
        seats: 1,
        termYears: '4',
        unnamedSeats: [answer({ reason, as_of: '2026-11-17' })],
      });
      const said = async () => (await read(office.id)).unnamedSeats?.map((each) => each.reason);
      expect(await said()).toEqual([reason]);
      await insertResult(db, {
        officeId: office.id,
        electionDate: '2026-11-03',
        kind: 'general',
        turnoutClass: 'midterm_general',
        candidates: [{ name: 'Fern Okafor', party: null, votes: 90, winner: true }],
        certified: true,
        takesOfficeOn: '2099-01-04',
        takesOfficeBasis: 'cited_term_start',
      });
      expect(await read(office.id)).toMatchObject({
        unnamedSeats: null,
        incomingWinners: { names: ['Fern Okafor'], takesOfficeOn: '2099-01-04' },
      });
    }
  });

  it('gives no reason on a board whose seats the sitting and the elected fill', async () => {
    const { db } = testApp.deps;
    const office = await insertOffice(db, {
      seats: 5,
      bodySize: 5,
      termYears: '4',
      unnamedSeats: [answer({ reason: 'tie', as_of: '2026-11-17' })],
    });
    for (const name of ['Ada One', 'Bea Two']) {
      const person = await insertPerson(db, { name });
      await insertOfficeholder(db, { officeId: office.id, personId: person.id });
    }
    const elect = (names: string[], electionDate: string) =>
      insertResult(db, {
        officeId: office.id,
        electionDate,
        kind: 'general',
        turnoutClass: 'midterm_general',
        candidates: names.map((name) => ({ name, party: null, votes: 90, winner: true })),
        certified: true,
      });
    // One of them was elected again, and counts once.
    await elect(['ONE, ADA', 'Cy Three', 'Dee Four'], '2026-11-03');
    expect((await read(office.id)).unnamedSeats).toMatchObject([{ reason: 'tie' }]);
    await elect(['Eve Five'], '2024-11-05');
    expect(await read(office.id)).toMatchObject({ unnamedSeats: null, holdersNotKnown: 3 });
  });

  it('counts a holder who was elected again once, by a known short form of the name', async () => {
    const { db } = testApp.deps;
    await db.execute(sql`insert into given_name_aliases (canonical, alias, source)
                         values ('fernanda', 'fern', 'admin') on conflict do nothing`);
    const told = async (winner: string) => {
      const office = await insertOffice(db, {
        seats: 2,
        bodySize: 2,
        termYears: '4',
        unnamedSeats: [answer({ reason: 'tie', as_of: '2026-11-17' })],
      });
      const person = await insertPerson(db, { name: 'Fern Okafor' });
      await insertOfficeholder(db, { officeId: office.id, personId: person.id });
      await insertResult(db, {
        officeId: office.id,
        electionDate: '2026-11-03',
        kind: 'general',
        turnoutClass: 'midterm_general',
        candidates: [{ name: winner, party: null, votes: 90, winner: true }],
        certified: true,
      });
      return (await read(office.id)).unnamedSeats?.map(({ reason }) => reason);
    };
    expect(await told('Fernanda Okafor')).toEqual(['tie']);
    expect(await told('Ferdinand Okafor')).toBeUndefined();
  });

  it('shows a vacancy proved after the first day of the winner of its seat', async () => {
    const { db } = testApp.deps;
    const at = async (takesOfficeOn: string | null) => {
      const office = await insertOffice(db, {
        seats: 1,
        termYears: '4',
        unnamedSeats: [answer({ as_of: '2026-06-01' })],
      });
      await insertResult(db, {
        officeId: office.id,
        electionDate: '2024-11-05',
        kind: 'general',
        turnoutClass: 'presidential_general',
        candidates: [{ name: 'Fern Okafor', party: null, votes: 90, winner: true }],
        certified: true,
        takesOfficeOn,
        takesOfficeBasis: takesOfficeOn === null ? null : 'cited_term_start',
      });
      return read(office.id);
    };
    expect(await at('2025-01-06')).toMatchObject({
      unnamedSeats: [{ reason: 'vacant' }],
      holdersNotKnown: 0,
    });
    expect(await at(null)).toMatchObject({ unnamedSeats: null, holdersNotKnown: 1 });
  });

  it('a vacancy ends with a regular vote on file whose result is not', async () => {
    const { db } = testApp.deps;
    const office = await insertOffice(db, {
      seats: 1,
      unnamedSeats: [answer({ as_of: '2019-01-01' })],
    });
    expect((await read(office.id)).unnamedSeats).toHaveLength(1);
    await insertElection(db, {
      officeId: office.id,
      electionDate: '2024-11-05',
      kind: 'general',
      turnoutClass: 'presidential_general',
    });
    expect(await read(office.id)).toMatchObject({ unnamedSeats: null, holdersNotKnown: 1 });
  });

  it('tells the seats of a board apart by one key, and names none empty that a new holder may have', async () => {
    const { db } = testApp.deps;
    const office = await insertOffice(db, {
      seats: 5,
      bodySize: 5,
      unnamedSeats: [answer({ seat_label: 'WARD 2' }), answer({ seat_label: 'WARD 4' })],
    });
    const holds = async (name: string, seatLabel: string | null, since: string) => {
      const person = await insertPerson(db, { name });
      await insertOfficeholder(db, { officeId: office.id, personId: person.id, seatLabel, since });
    };
    const said = async () => (await read(office.id)).unnamedSeats?.map((each) => each.seatLabel);
    await holds('Ada One', 'Second Ward', '2024-01-02');
    expect(await said()).toEqual(['WARD 4']);
    // Somebody without a label may have Ward 4: a seat is empty, and nobody says which.
    await holds('Bea Two', null, '2024-01-02');
    expect(await said()).toEqual([null]);
    await holds('Cy Three', null, '2026-12-10');
    expect(await read(office.id)).toMatchObject({ unnamedSeats: null, holdersNotKnown: 2 });
  });

  it('sends whose site the source is where its address was withheld', async () => {
    const { db } = testApp.deps;
    const office = await insertOffice(db, {
      seats: 1,
      unnamedSeats: [answer({ source_url: null, publisher: 'wrencounty.example', quote: null })],
    });
    expect((await read(office.id)).unnamedSeats).toEqual([
      expect.objectContaining({
        sourceUrl: null,
        sourceWithheld: true,
        publisher: 'wrencounty.example',
        quote: null,
      }),
    ]);
  });

  it('says nothing of the seats of a government that ended', async () => {
    const { db } = testApp.deps;
    const at = await insertJurisdiction(db, { kind: 'city', endedOn: '2020-06-30' });
    const office = await insertOffice(db, {
      jurisdictionId: at.id,
      seats: 1,
      unnamedSeats: [answer()],
    });
    expect((await read(office.id)).unnamedSeats).toBeNull();
  });
});

describe('nameProof', () => {
  it('has the day of the list and what states it, and null where none is on file', async () => {
    const { db } = testApp.deps;
    const office = await insertOffice(db, { seats: 2, bodySize: 2 });
    const proof = { source_url: PAGE, quote: 'Roster', confidence: 'high', checked_at: CHECKED };
    for (const [name, listed] of [
      ['Ada One', { stated_on: '2025-10', stated_by: 'printed' }],
      ['Bea Two', {}],
    ] as const) {
      const person = await insertPerson(db, { name });
      await insertOfficeholder(db, {
        officeId: office.id,
        personId: person.id,
        fieldMeta: { person: { ...proof, ...listed } },
      });
    }
    const { officeholders } = await read(office.id);
    expect(
      officeholders.map(({ person, nameProof }) => [
        person.name,
        nameProof?.statedOn,
        nameProof?.statedBy,
      ]),
    ).toEqual([
      ['Ada One', '2025-10', 'printed'],
      ['Bea Two', null, null],
    ]);
  });
});
