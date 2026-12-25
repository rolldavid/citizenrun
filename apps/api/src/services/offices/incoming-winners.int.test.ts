import type { NewResultRow } from '@citizenrun/db';
import {
  insertGivenNameAlias,
  insertJurisdiction,
  insertOffice,
  insertOfficeholder,
  insertPerson,
  insertResult,
} from '@citizenrun/db/testing';
import { OfficeDetailSchema } from '@citizenrun/shared';
import type { OfficeDetail } from '@citizenrun/shared';
import { beforeEach, describe, expect, it } from 'vitest';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';

// L-incoming-winners (D-1134): from the stored result to the office's answer. Every name is invented.

const SOURCE = 'https://results.example.test/fixture-county';
const FIFTH_OF_JANUARY = '2027-01-05T17:00:00.000Z';

let testApp: TestApp;

beforeEach(async () => {
  testApp = await createTestApp();
});

/** A county office in the Eastern zone, held by Dale Pike. */
async function office(seats = 1): Promise<string> {
  const { db } = testApp.deps;
  const county = await insertJurisdiction(db, {
    kind: 'county',
    name: 'Fixture Alder County',
    state: 'SC',
    timezone: 'America/New_York',
  });
  const { id } = await insertOffice(db, { jurisdictionId: county.id, seats, seatsKnown: true });
  await hold(id, 'Dale', 'Pike');
  return id;
}

async function hold(officeId: string, first: string, last: string): Promise<void> {
  const { db } = testApp.deps;
  const person = await insertPerson(db, {
    name: `${first} ${last}`,
    firstName: first,
    lastName: last,
  });
  await insertOfficeholder(db, { officeId, personId: person.id, since: null, until: null });
}

async function result(
  officeId: string,
  winners: readonly string[],
  values: Partial<NewResultRow> = {},
): Promise<void> {
  await insertResult(testApp.deps.db, {
    officeId,
    electionDate: '2026-12-28',
    certified: true,
    candidates: [
      ...winners.map((name) => ({ name, party: null, votes: 900, winner: true })),
      { name: 'Morgan Vale', party: null, votes: 300, winner: false },
    ],
    sourceUrl: SOURCE,
    checkedAt: new Date('2026-12-30T12:00:00.000Z'),
    takesOfficeBasis: 'unknown_start',
    ...values,
  });
}

async function incoming(
  officeId: string,
  at = FIFTH_OF_JANUARY,
): Promise<OfficeDetail['incomingWinners']> {
  testApp.deps.clock.set(new Date(at));
  const response = await testApp.request.get(`/v1/offices/${officeId}`);
  const body = await response.text();
  expect(response.status, body.slice(0, 300)).toBe(200);
  return OfficeDetailSchema.parse(JSON.parse(body)).incomingWinners;
}

describe('the winners on an office page who do not hold the office yet', () => {
  it('a county elected on 28 December still shows its winner on 5 January, with the source', async () => {
    const id = await office();
    await result(id, ['FERN OKAFOR']);
    expect(await incoming(id)).toEqual({
      names: ['Fern Okafor'],
      takesOfficeOn: null,
      electionDate: '2026-12-28',
      sourceUrl: SOURCE,
      checkedAt: '2026-12-30T12:00:00.000Z',
    });
    expect(await incoming(id, '2027-04-07T17:00:00.000Z')).not.toBeNull();
    expect(await incoming(id, '2027-04-08T17:00:00.000Z')).toBeNull();
  });

  it('a first day counts for 100 days after it', async () => {
    const id = await office();
    await result(id, ['Fern Okafor'], {
      electionDate: '2026-11-03',
      takesOfficeOn: '2027-01-05',
      takesOfficeBasis: 'cited_term_start',
    });
    expect(await incoming(id)).toMatchObject({ takesOfficeOn: '2027-01-05' });
    expect(await incoming(id, '2027-04-15T17:00:00.000Z')).not.toBeNull();
    expect(await incoming(id, '2027-04-16T17:00:00.000Z')).toBeNull();
  });

  it('nothing is said without a basis, of an uncertified result or of more winners than seats', async () => {
    const silent = await office();
    await result(silent, ['Fern Okafor'], { takesOfficeBasis: null });
    expect(await incoming(silent)).toBeNull();
    const early = await office();
    await result(early, ['Fern Okafor'], { certified: false });
    expect(await incoming(early)).toBeNull();
    const crowded = await office(2);
    await result(crowded, ['Fern Okafor', 'Teo Reyes', 'Ada Lund']);
    expect(await incoming(crowded)).toBeNull();
  });

  it('only the newest certified general counts', async () => {
    const id = await office();
    await result(id, ['Fern Okafor'], { electionDate: '2026-11-03' });
    await result(id, ['Teo Reyes'], { kind: 'general_runoff', electionDate: '2026-12-01' });
    expect((await incoming(id))?.names).toEqual(['Teo Reyes']);
    // The newest says nothing of a first day, and the one before it is not asked.
    await result(id, ['Ada Lund'], { takesOfficeBasis: null });
    expect(await incoming(id)).toBeNull();
  });

  it('a special election and an unexpired term announce nobody, and end what stood before them', async () => {
    const special = await office();
    await result(special, ['Fern Okafor'], { kind: 'special' });
    expect(await incoming(special)).toBeNull();
    const unexpired = await office();
    await result(unexpired, ['Fern Okafor'], {
      sourceKey: 'fixture-alder|2026-12-28|general|unexpired term',
    });
    expect(await incoming(unexpired)).toBeNull();
    const both = await office();
    await result(both, ['Fern Okafor'], { electionDate: '2026-11-03' });
    expect(await incoming(both)).not.toBeNull();
    await result(both, ['Teo Reyes'], { kind: 'special' });
    expect(await incoming(both)).toBeNull();
  });

  it('a holder who was elected again is not announced, whatever short name the seat has', async () => {
    const id = await office(3);
    await hold(id, 'Robert', 'Lund');
    await insertGivenNameAlias(testApp.deps.db, { canonical: 'robert', alias: 'bob' });
    await result(id, ['Bob Lund', 'PIKE, DALE', 'Fern Okafor']);
    expect((await incoming(id))?.names).toEqual(['Fern Okafor']);
    // The new holder stands on the list: nothing is left to announce.
    await hold(id, 'Fern', 'Okafor');
    expect(await incoming(id)).toBeNull();
  });
});
