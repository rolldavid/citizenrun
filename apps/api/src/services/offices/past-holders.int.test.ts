import { officePastTerms, people } from '@citizenrun/db';
import type { NewOfficePastTermRow } from '@citizenrun/db';
import {
  insertGivenNameAlias,
  insertJurisdiction,
  insertOffice,
  insertOfficeholder,
  insertPerson,
  insertSuppression,
} from '@citizenrun/db/testing';
import {
  newId,
  OfficeDetailSchema,
  pastHolderKey,
  PastHolderViewPageSchema,
  pastTermKey,
} from '@citizenrun/shared';
import type { OfficeDetail } from '@citizenrun/shared';
import { eq, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';

// Who held an office before, from the stored rows to the office answer, its further pages and the public
// page. Every name, address and number is invented.

const NOW = '2027-01-05T17:00:00.000Z';
const CHECKED = '2026-12-26T06:10:00.000Z';
const LIST = 'https://archive.example.test/list-2003.pdf';

let testApp: TestApp;
let office: { id: string; slug: string; sourceKey: string };

beforeEach(async () => {
  testApp = await createTestApp();
  testApp.deps.clock.set(new Date(NOW));
  office = await sheriff();
});

async function sheriff() {
  const { db } = testApp.deps;
  const { id } = await insertJurisdiction(db, {
    kind: 'county',
    name: 'Fixture Alder County',
    timezone: 'America/Chicago',
  });
  const row = await insertOffice(db, { jurisdictionId: id, seats: 1, bodySize: 1 });
  return { id: row.id, slug: row.slug, sourceKey: row.sourceKey };
}

async function term(name: string, lastListed: string, values: Partial<NewOfficePastTermRow> = {}) {
  await testApp.deps.db.insert(officePastTerms).values({
    id: newId(),
    sourceKey: pastTermKey(office.sourceKey, name, lastListed),
    officeId: office.id,
    name,
    lastListed,
    nextListed: String(Number(lastListed.slice(0, 4)) + 2),
    basis: 'list_editions',
    sourceUrl: LIST,
    nextSourceUrl: 'https://archive.example.test/list-next.pdf',
    quote: `Sheriff ${name}`,
    checkedAt: new Date(CHECKED),
    ...values,
  });
}

async function text(path: string): Promise<string> {
  const response = await testApp.request.get(path);
  const body = await response.text();
  expect(response.status, `${path} ${body.slice(0, 300)}`).toBe(200);
  return body;
}

async function past(): Promise<OfficeDetail['pastHolders']> {
  return OfficeDetailSchema.parse(JSON.parse(await text(`/v1/offices/${office.id}`))).pastHolders;
}

async function page(query: string) {
  return PastHolderViewPageSchema.parse(
    JSON.parse(await text(`/v1/offices/${office.id}/past-holders${query}`)),
  );
}

const namesOf = (list: { items: readonly { name: string }[] }) => list.items.map((x) => x.name);

describe('the past holders of an office', () => {
  it('are none where none is on file', async () => {
    expect(await past()).toEqual({ items: [], count: 0, nextCursor: null });
    expect(await page('')).toEqual({ items: [], nextCursor: null });
  });

  it('are one list of seats with a last day and terms from lists, the newest first', async () => {
    const { db } = testApp.deps;
    const left = await insertPerson(db, { name: 'Dale Pike' });
    await insertOfficeholder(db, {
      officeId: office.id,
      personId: left.id,
      since: '2015-01-01',
      until: '2018-12-31',
      fieldMeta: {
        until: {
          source_url: 'https://alder.example.test/history',
          quote: 'Dale Pike left',
          confidence: 'high',
          checked_at: CHECKED,
        },
      },
    });
    const linked = await insertPerson(db, { name: 'Rosa Vale' });
    await term('Rosa Vale', '2013-05', { personId: linked.id, firstListed: '2011' });
    await term('ALEX EXAMPLE', '2013', { firstListed: '2009', chosen: 'appointed' });
    await term('Kim Fixture', '2003', { firstListed: null });
    const list = await past();
    expect(list.count).toBe(4);
    expect(list.nextCursor).toBeNull();
    expect(list.items).toMatchObject([
      {
        name: 'Dale Pike',
        person: { id: left.id, slug: left.slug },
        firstListed: '2015-01-01',
        lastListed: '2018-12-31',
        nextListed: null,
        basis: 'seat',
        sourceUrl: 'https://alder.example.test/history',
        quote: null,
        checkedAt: CHECKED,
      },
      { name: 'Alex Example', person: null, lastListed: '2013', chosen: 'appointed' },
      { name: 'Rosa Vale', person: { id: linked.id, slug: linked.slug }, lastListed: '2013-05' },
      {
        name: 'Kim Fixture',
        person: null,
        firstListed: null,
        nextListed: '2005',
        basis: 'list_editions',
        sourceUrl: LIST,
        sourceWithheld: false,
        nextSourceUrl: 'https://archive.example.test/list-next.pdf',
        quote: 'Sheriff Kim Fixture',
      },
    ]);
  });

  it('are ten at first, and every further page goes on where the last one ended', async () => {
    // From long before anybody living held it: 1870, 1876 and so on.
    for (let n = 0; n < 23; n += 1) {
      await term(`Person ${String.fromCharCode(65 + n)}`, String(1870 + n * 6));
    }
    const first = await past();
    expect(first.items).toHaveLength(10);
    expect(first.count).toBe(23);
    expect(first.items[0]?.lastListed).toBe('2002');
    const seen = [...namesOf(first)];
    let cursor = first.nextCursor;
    while (cursor !== null) {
      const next = await page(`?limit=5&cursor=${cursor}`);
      seen.push(...namesOf(next));
      cursor = next.nextCursor;
    }
    expect(seen).toHaveLength(23);
    expect(new Set(seen).size).toBe(23);
    expect(seen.at(-1)).toBe('Person A');
  });

  it('says so of a cursor it did not make, and of an office it does not have', async () => {
    const wrong = await testApp.request.get(`/v1/offices/${office.id}/past-holders?cursor=abc`);
    expect(wrong.status).toBe(400);
    expect((await testApp.request.get(`/v1/offices/${newId()}/past-holders`)).status).toBe(404);
  });

  it('name nobody who holds the office today, by the page or by the name', async () => {
    const { db } = testApp.deps;
    const holder = await insertPerson(db, { name: 'Jane Q. Roe Jr.' });
    await insertOfficeholder(db, { officeId: office.id, personId: holder.id, since: '2023-01-02' });
    await insertOfficeholder(db, {
      officeId: office.id,
      personId: holder.id,
      since: '2007-01-02',
      until: '2010-12-31',
      seatLabel: 'before',
    });
    await term('Jane Roe', '2001');
    await term('Jane Roe-Smith', '1999', { personId: holder.id });
    // A father of the same name is somebody else, as both have their suffix.
    await term('Jane Roe Sr.', '1991');
    expect(namesOf(await past())).toEqual(['Jane Roe Sr.']);
  });

  it('tell a term once that a seat with its last day tells already', async () => {
    const { db } = testApp.deps;
    const left = await insertPerson(db, { name: 'Dale Pike' });
    await insertOfficeholder(db, {
      officeId: office.id,
      personId: left.id,
      since: '2011-01-01',
      until: '2014-12-31',
    });
    await term('Dale Pike', '2013');
    await term('Dale Pike', '2003');
    expect((await past()).items.map((x) => [x.basis, x.lastListed])).toEqual([
      ['seat', '2014-12-31'],
      ['list_editions', '2003'],
    ]);
  });

  it('leave a name out under a takedown of the office and the name, and of the person', async () => {
    const { db } = testApp.deps;
    await term('Kim Fixture', '2003');
    await term('Alex Example', '2001');
    await term('Dale Pike', '1999');
    await insertSuppression(db, {
      targetTable: 'office_past_terms',
      targetKey: pastHolderKey(office.sourceKey, 'Kim Fixture'),
      field: '*',
    });
    // The person was taken down by a page of their own; the bare name of a list is theirs too.
    const gone = await insertPerson(db, { name: 'Alex Example', retiredAt: new Date(NOW) });
    await insertSuppression(db, {
      targetTable: 'people',
      targetKey: gone.sourceKey,
      field: '*',
    });
    expect(namesOf(await past())).toEqual(['Dale Pike']);
    expect((await past()).count).toBe(1);
    for (const path of [`/v1/offices/${office.id}/past-holders`, `/office/${office.slug}`]) {
      const body = await text(path);
      expect(body).not.toContain('Kim Fixture');
      expect(body).not.toContain('Alex Example');
    }
  });

  it('leave out every usual form of the name of somebody taken down', async () => {
    const { db } = testApp.deps;
    await insertGivenNameAlias(db, { canonical: 'william', alias: 'bill' });
    const forms = ['William Miller', 'Bill Miller', 'W. Miller', 'William Miller Jr.'];
    for (const [n, name] of [...forms, 'William Q. Miller', 'MILLER WILLIAM'].entries()) {
      await term(name, String(1990 + n));
    }
    await term('Wanda Miller', '1989');
    await term('William Mills', '1988');
    const gone = await insertPerson(db, { name: 'William Miller' });
    await insertSuppression(db, {
      targetTable: 'people',
      targetKey: gone.sourceKey,
      field: '*',
    });
    expect(namesOf(await past())).toEqual(['Wanda Miller', 'William Mills']);
  });

  it('leave out a term of a page that leads, by any number of steps, to one taken down', async () => {
    const { db } = testApp.deps;
    const last = await insertPerson(db, { name: 'Carla Miller' });
    const between = await insertPerson(db, { name: 'Bea Miller', mergedInto: last.id });
    const first = await insertPerson(db, { name: 'Anna Miller', mergedInto: between.id });
    await term('Anna Miller', '2003', { personId: first.id });
    expect((await past()).items).toMatchObject([{ person: { id: last.id, slug: last.slug } }]);
    await insertSuppression(db, {
      targetTable: 'people',
      targetKey: last.sourceKey,
      field: '*',
    });
    expect(await past()).toEqual({ items: [], count: 0, nextCursor: null });
  });

  it('leave out a term of somebody whose seat in the office was taken down', async () => {
    const { db } = testApp.deps;
    const person = await insertPerson(db, { name: 'Rosa Vale' });
    await term('R. Vale', '2003', { personId: person.id });
    await insertSuppression(db, {
      targetTable: 'officeholders',
      targetKey: `${office.sourceKey}|${person.sourceKey}|2001-01-01`,
      field: '*',
    });
    expect(namesOf(await past())).toEqual([]);
  });

  it('name nobody without a page where a seat was taken down that nobody can be matched to', async () => {
    const { db } = testApp.deps;
    await term('Kim Fixture', '2003');
    await insertSuppression(db, {
      targetTable: 'officeholders',
      targetKey: `${office.sourceKey}|registry:0001|2003-01-01`,
      field: '*',
    });
    expect(await past()).toEqual({ items: [], count: 0, nextCursor: null });
  });

  it('go to the page that stands after two pages of one person were joined', async () => {
    const { db } = testApp.deps;
    const before = await insertPerson(db, { name: 'Rosa Vale' });
    const stands = await insertPerson(db, { name: 'Rosa M. Vale' });
    await term('Rosa Vale', '2003', { personId: before.id });
    await db.update(people).set({ mergedInto: stands.id }).where(eq(people.id, before.id));
    expect((await past()).items[0]).toMatchObject({
      name: 'Rosa M. Vale',
      person: { id: stands.id, slug: stands.slug },
    });
  });

  it('are not the last holders of a government that has ended', async () => {
    const { db } = testApp.deps;
    const last = await insertPerson(db, { name: 'Dale Pike' });
    await insertOfficeholder(db, { officeId: office.id, personId: last.id, since: '2019-01-01' });
    await term('Dale Pike', '2021');
    await term('Kim Fixture', '2003');
    await db.execute(sql`update jurisdictions set ended_on = '2025-12-31'
                         where id = (select jurisdiction_id from offices where id = ${office.id}::uuid)`);
    expect(namesOf(await past())).toEqual(['Kim Fixture']);
  });

  it('keep an address that can name somebody back, and say so', async () => {
    await term('Kim Fixture', '2003', {
      sourceUrl: 'https://archive.example.test/?to=kim%40alder.example',
    });
    expect((await past()).items[0]).toMatchObject({ sourceUrl: null, sourceWithheld: true });
  });
});
