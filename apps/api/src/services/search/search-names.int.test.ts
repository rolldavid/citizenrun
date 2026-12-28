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

  it('leads with a person whose title or place is typed with the name', async () => {
    const { db } = testApp.deps;
    for (const state of ['OH', 'KS', 'IA', 'NC', 'TX']) {
      await insertTown(db, 'Veldane city', state);
      await insertTown(db, 'Orquist town', state);
    }
    const [mayor = ''] = await insertTown(db, 'Kellor city', 'KS', ['Mayor']);
    const holder = await insertPerson(db, { name: 'Veldane Orquist' });
    await insertOfficeholder(db, { personId: holder.id, officeId: mayor });
    for (const q of [
      'mayor veldane orquist',
      'Senator Veldane Orquist',
      'veldane orquist kansas',
      'veldane orquist, KS',
      'who is veldane orquist',
    ]) {
      expect((await shown(q))[0], q).toBe('@Veldane Orquist');
    }
    expect(kindsOf(await shown('mayor veldane orquist'))).toMatch(/^po+$/);
  });

  it('shows the person after the office that holds every word, a name that is a place too', async () => {
    const { db } = testApp.deps;
    await insertTown(db, 'Veldane Orquist town', 'OH');
    await insertTown(db, 'Orquist town', 'TX');
    await insertPerson(db, { name: 'Veldane Orquist' });
    const rows = await shown('Veldane Orquist town clerk');
    expect(rows.slice(0, 2)).toEqual(['Veldane Orquist town Clerk', '@Veldane Orquist']);
    expect(rows.length).toBeGreaterThan(2);
  });

  it('changes at most once from offices to people while a name is typed', async () => {
    const { db } = testApp.deps;
    for (const state of ['OH', 'TX', 'IA']) {
      await insertTown(db, 'Veldane city', state);
      await insertTown(db, 'Orquist town', state);
      await insertTown(db, "O'Quist town", state);
    }
    for (const name of ['Veldane Orquist', 'Veldane Orrin', 'J.Q. Orquist', "Joe O'Quist"]) {
      await insertPerson(db, { name });
    }
    for (const name of ['veldane orquist', 'j.q. orquist', 'jq orquist', 'joe o quist']) {
      let kinds = '';
      for (let end = 2; end <= name.length; end += 1) {
        const [first] = await shown(name.slice(0, end));
        if (first !== undefined) kinds += first.startsWith('@') ? 'p' : 'o';
      }
      expect(kinds, name).toMatch(/^o*p+$/);
    }
  });

  // Two runs, for the limit on the searches of a minute.
  it.each([
    [
      'a place or an office',
      [
        'veldane county sheriff',
        'veldane sheriff',
        'veldane clerk',
        'veldane treasurer',
        'veldane mayor',
        'veldane school',
      ],
      ['pa', 'coury', 'Coury'],
    ],
    ['a state', ['veldane michigan', 'veldane kentucky'], ['mi', 'michae', 'Michaels']],
  ] as const)(
    'shows the offices first while the name of %s is typed, whoever is called so',
    async (_of, names, [code, begun, surname]) => {
      const { db } = testApp.deps;
      await insertTown(db, 'Veldane County', 'OH', ['Sheriff', 'Clerk', 'Treasurer', 'Council']);
      await insertTown(db, 'Veldane County', 'PA', ['Sheriff', 'Clerk']);
      await insertTown(db, 'Veldane County', 'MI', ['Sheriff', 'Clerk']);
      await insertTown(db, 'Veldane city', 'TX');
      for (const last of [
        'Cox',
        'Court',
        'Coury',
        'Shea',
        'Clark',
        'Trent',
        'Mayne',
        'Page',
        'Michaels',
        'Kenner',
      ]) {
        await insertPerson(db, { name: `Veldane ${last}` });
        await insertPerson(db, { name: `Ada ${last.charAt(0)}. Veldane` });
      }
      const texts = names.flatMap((text) =>
        Array.from({ length: text.length - 'veldane '.length }, (_, extra) =>
          text.slice(0, 'veldane '.length + extra + 1),
        ),
      );
      for (const q of new Set(texts)) {
        expect(kindsOf(await shown(q)), q).toMatch(/^o+p*$/);
      }
      // The code of a state is no surname on its way.
      expect(kindsOf(await shown(`veldane ${code}`))).toMatch(/^o+p*$/);
      // Once the word begins none of an office, the person leads.
      expect((await shown(`veldane ${begun}`))[0]).toBe(`@Veldane ${surname}`);
    },
  );

  it('puts a person who has every word before those with a word that begins so', async () => {
    const { db } = testApp.deps;
    await insertTown(db, 'Orquist town', 'OH');
    for (const name of ['Veldane Orquistman', 'Veldane Orquister', 'Veldane J. Orquist']) {
      await insertPerson(db, { name });
    }
    const rows = await shown('veldane orquist');
    expect(rows[0]).toBe('@Veldane J. Orquist');
    expect(kindsOf(rows)).toMatch(/^pppo+$/);
  });

  it('reads initials with points, spaces or neither as one word', async () => {
    const { db } = testApp.deps;
    const [mayor = ''] = await insertTown(db, 'Kellor city', 'OH', ['Mayor']);
    await insertPerson(db, { name: 'JQ Orquist' });
    const holder = await insertPerson(db, { name: 'J.Q. Orquist' });
    await insertOfficeholder(db, { personId: holder.id, officeId: mayor });
    for (const q of ['jq orquist', 'J.Q. Orquist', 'J. Q. Orquist', 'mayor jq orquist']) {
      expect((await shown(q)).slice(0, 2), q).toEqual(['@J.Q. Orquist', '@JQ Orquist']);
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
