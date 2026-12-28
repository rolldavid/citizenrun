import { refreshOfficeSearch } from '@citizenrun/db';
import type { Db } from '@citizenrun/db';
import {
  insertDistrict,
  insertJurisdiction,
  insertOffice,
  insertOfficeholder,
  insertPerson,
} from '@citizenrun/db/testing';
import { SearchResultSchema } from '@citizenrun/shared';
import { beforeEach, describe, expect, it } from 'vitest';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';

// Whether a person or an office leads when a text is a name that places have too: invented towns
// and people.

const T0 = new Date('2027-03-05T12:00:30.000Z');
const SEATS = ['Mayor', 'Clerk', 'Council', 'Treasurer', 'Assessor'] as const;

let testApp: TestApp;

beforeEach(async () => {
  testApp = await createTestApp();
  testApp.deps.clock.set(T0);
});

/** A place with an office of each seat, called by the place's name; the office ids. */
async function insertTown(
  db: Db,
  name: string,
  state: string,
  seats: readonly string[] = SEATS,
): Promise<string[]> {
  const { id } = await insertJurisdiction(db, { name, state });
  const district = await insertDistrict(db, { jurisdictionId: id, name });
  const ids: string[] = [];
  for (const seat of seats) {
    const title = `${name} ${seat}`;
    const office = await insertOffice(db, {
      jurisdictionId: id,
      districtId: district.id,
      state,
      officeTypeId: seat === 'Sheriff' ? 'sheriff' : 'mayor',
      title,
    });
    ids.push(office.id);
  }
  await refreshOfficeSearch(db, ids);
  return ids;
}

/** What a visitor's search shows, in order: the title of an office, the name of a person after `@`. */
async function shown(q: string): Promise<string[]> {
  const response = await testApp.request.get('/v1/search', { auth: null, query: { q } });
  const text = await response.text();
  expect(response.status, text).toBe(200);
  return SearchResultSchema.parse(JSON.parse(text)).items.flatMap((item) => {
    if (item.kind === 'office') return [item.office.title];
    return item.kind === 'person' ? [`@${item.person.name}`] : [];
  });
}

const kindsOf = (rows: readonly string[]): string =>
  rows.map((row) => (row.startsWith('@') ? 'p' : 'o')).join('');

describe('search by a name that places have too', () => {
  it('leads with the person when places have only one of the words', async () => {
    const { db } = testApp.deps;
    for (const state of ['OH', 'TX', 'IA']) {
      await insertTown(db, 'Veldane city', state);
      await insertTown(db, 'Orquist town', state);
    }
    for (const name of ['Veldane Orquist', 'Veldane Orrin', 'Joe Orquist', 'Veldane R. Orquist']) {
      await insertPerson(db, { name });
    }
    const rows = await shown('Veldane Orquist');
    expect(rows.slice(0, 2)).toEqual(['@Veldane Orquist', '@Veldane R. Orquist']);
    // Then the offices, and last the people who share one word.
    expect(kindsOf(rows)).toBe(`pp${'o'.repeat(20)}pp`);
    expect((await shown('orquist, veldane'))[0]).toBe('@Veldane Orquist');
  });

  it('leads with the office when it holds every word', async () => {
    const { db } = testApp.deps;
    await insertTown(db, 'Veldane city', 'OH');
    await insertTown(db, 'Veldane County', 'OH', ['Sheriff', 'Commissioner']);
    for (const name of ['Veldane Orquist', 'Mayo Veldane', 'Veldane Countryman']) {
      await insertPerson(db, { name });
    }
    for (const [q, first] of [
      ['Veldane city mayor', 'Veldane city Mayor'],
      ['Veldane County Sheriff', 'Veldane County Sheriff'],
      ['veldane county commissioner', 'Veldane County Commissioner'],
      ['Veldane City Council', 'Veldane city Council'],
      ['mayor of Veldane', 'Veldane city Mayor'],
    ] as const) {
      const rows = await shown(q);
      expect(rows[0], q).toBe(first);
      expect(kindsOf(rows), q).toMatch(/^o+p*$/);
    }
  });

  it('shows a few offices and then people for one word that is a town and a surname', async () => {
    const { db } = testApp.deps;
    for (const state of ['OH', 'TX', 'IA', 'NC']) {
      await insertTown(db, 'Orquist town', state);
    }
    for (const name of ['Veldane Orquist', 'Joe Orquist', 'Ada Orquist', 'Lena Orquist']) {
      await insertPerson(db, { name });
    }
    expect(kindsOf(await shown('Orquist'))).toBe(`oooppp${'o'.repeat(17)}p`);
  });

  it('puts the one who holds an office first among people of one name', async () => {
    const { db } = testApp.deps;
    const [officeId = ''] = await insertTown(db, 'Orquist town', 'OH');
    const people = [];
    for (let n = 0; n < 3; n += 1) {
      people.push((await insertPerson(db, { name: 'Veldane Orquist' })).id);
    }
    const holder = [...people].sort().at(-1) ?? '';
    await insertOfficeholder(db, { personId: holder, officeId });
    const response = await testApp.request.get('/v1/search', {
      auth: null,
      query: { q: 'veldane orquist' },
    });
    const { items } = SearchResultSchema.parse(await response.json());
    const found = items.flatMap((item) => (item.kind === 'person' ? [item.person.id] : []));
    expect(items[0]?.kind).toBe('person');
    expect(found[0]).toBe(holder);
  });
});
