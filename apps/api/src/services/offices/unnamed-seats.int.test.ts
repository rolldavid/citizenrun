import {
  insertJurisdiction,
  insertOffice,
  insertOfficeholder,
  insertPerson,
} from '@citizenrun/db/testing';
import { offices } from '@citizenrun/db';
import { OfficeDetailSchema } from '@citizenrun/shared';
import type { BUnnamedSeat, OfficeDetail } from '@citizenrun/shared';
import { eq } from 'drizzle-orm';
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
