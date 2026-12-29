import type { NewOfficeRow } from '@citizenrun/db';
import {
  insertElection,
  insertJurisdiction,
  insertOffice,
  insertOfficeholder,
  insertPerson,
  insertSuppression,
  insertResult,
} from '@citizenrun/db/testing';
import { OfficeDetailSchema, PersonDetailSchema } from '@citizenrun/shared';
import type { OfficeDetail, PersonDetail } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';

// The proof of a holder's name and the seats nobody is known to hold (D-1140), from the stored rows
// to the answers and the public pages. Every name, address and number is invented.

const NOW = '2027-01-05T17:00:00.000Z';
const ROSTER = 'https://alder.example.test/council';
const ROUND_THE_NAME = 'Dale Pike, 12 Fixture Lane, (555) 555-0100';
const NAME_META = {
  source_url: ROSTER,
  quote: ROUND_THE_NAME,
  confidence: 'high',
  checked_at: '2027-01-04T09:00:00.000Z',
} as const;

let testApp: TestApp;

beforeEach(async () => {
  testApp = await createTestApp();
  testApp.deps.clock.set(new Date(NOW));
});

async function city(): Promise<string> {
  const { id } = await insertJurisdiction(testApp.deps.db, {
    kind: 'city',
    name: 'Fixture Alder',
    state: 'SC',
    timezone: 'America/New_York',
  });
  return id;
}

async function council(jurisdictionId: string, values: Partial<NewOfficeRow>) {
  return insertOffice(testApp.deps.db, {
    jurisdictionId,
    officeTypeId: 'city-council',
    seatsKnown: true,
    bodySize: null,
    ...values,
  });
}

async function hold(
  officeId: string,
  values: {
    fieldMeta?: Record<string, unknown>;
    until?: string;
    termEndedOn?: string;
    termLimited?: boolean;
    termEnd?: string;
  } = {},
): Promise<string> {
  const { db } = testApp.deps;
  const { id, slug } = await insertPerson(db, { name: 'Dale Pike' });
  await insertOfficeholder(db, { officeId, personId: id, since: '2023-01-02', ...values });
  return slug;
}

async function text(path: string): Promise<string> {
  const response = await testApp.request.get(path);
  const body = await response.text();
  expect(response.status, `${path} ${body.slice(0, 300)}`).toBe(200);
  return body;
}

async function officeAt(id: string): Promise<OfficeDetail> {
  return OfficeDetailSchema.parse(JSON.parse(await text(`/v1/offices/${id}`)));
}

async function personAt(slug: string): Promise<PersonDetail> {
  return PersonDetailSchema.parse(JSON.parse(await text(`/v1/people/${slug}`)));
}

describe("the proof of a holder's name", () => {
  it('is sent on both pages with its page, day and confidence, and its quote nowhere', async () => {
    const office = await council(await city(), { seats: 1 });
    const slug = await hold(office.id, { fieldMeta: { person: NAME_META } });
    const proof = {
      sourceUrl: ROSTER,
      confidence: 'high',
      checkedAt: '2027-01-04T09:00:00.000Z',
      stale: false,
      derivedRule: null,
      cadence: null,
      sourceWithheld: false,
      disputed: false,
      statedOn: null,
      statedBy: null,
    };
    expect((await officeAt(office.id)).officeholders[0]?.nameProof).toEqual(proof);
    expect((await personAt(slug)).seats[0]?.nameProof).toEqual(proof);
    for (const path of [
      `/v1/offices/${office.id}`,
      `/v1/people/${slug}`,
      `/office/${office.slug}`,
      `/c/${slug}`,
    ]) {
      const body = await text(path);
      expect(body, path).toContain('Dale Pike');
      expect(body, path).not.toContain('Fixture Lane');
      expect(body, path).not.toContain('555-0100');
    }
  });

  it("is null where it is the person's own site, on both pages", async () => {
    const { db } = testApp.deps;
    const office = await council(await city(), { seats: 1 });
    const { id, slug } = await insertPerson(db, {
      name: 'Dale Pike',
      website: 'https://www.dalepike.example.test/',
    });
    await insertOfficeholder(db, {
      officeId: office.id,
      personId: id,
      since: '2023-01-02',
      fieldMeta: { person: { ...NAME_META, source_url: 'https://dalepike.example.test/about' } },
    });
    expect((await officeAt(office.id)).officeholders[0]?.nameProof).toBeNull();
    expect((await personAt(slug)).seats[0]?.nameProof).toBeNull();
  });

  it('stands where the site is the one of the government of the office, on both pages', async () => {
    const { db } = testApp.deps;
    const site = 'https://www.dalepike.example.test/';
    const page = 'https://dalepike.example.test/council';
    const held = async (
      put: (office: { id: string; jurisdictionId: string }) => Promise<unknown>,
    ) => {
      const office = await council(await city(), { seats: 1 });
      const { id, slug } = await insertPerson(db, { name: 'Dale Pike', website: site });
      await insertOfficeholder(db, {
        officeId: office.id,
        personId: id,
        since: '2023-01-02',
        fieldMeta: { person: { ...NAME_META, source_url: page } },
      });
      await put(office);
      return [
        (await officeAt(office.id)).officeholders[0]?.nameProof?.sourceUrl ?? null,
        (await personAt(slug)).seats[0]?.nameProof?.sourceUrl ?? null,
      ];
    };
    expect(
      await held(({ jurisdictionId }) =>
        db.execute(
          sql`update jurisdictions set website = ${site} where id = ${jurisdictionId}::uuid`,
        ),
      ),
    ).toEqual([page, page]);
    expect(
      await held(({ id }) =>
        db.execute(sql`update offices set body_page_url = ${page} where id = ${id}::uuid`),
      ),
    ).toEqual([page, page]);
    // A contact page can be the person's own.
    expect(
      await held(({ id }) =>
        db.execute(sql`update offices set contact_url = ${page} where id = ${id}::uuid`),
      ),
    ).toEqual([null, null]);
  });

  it('has no address where the address holds personal data', async () => {
    const office = await council(await city(), { seats: 1 });
    const slug = await hold(office.id, {
      fieldMeta: {
        person: { ...NAME_META, source_url: `${ROSTER}?by=dale%2540alder.example` },
        since: { ...NAME_META, source_url: `${ROSTER}?by=dale%40alder.example` },
      },
    });
    const [holder] = (await officeAt(office.id)).officeholders;
    expect(holder?.nameProof).toMatchObject({ sourceUrl: null, stale: false });
    expect(holder?.fieldMeta.since).toMatchObject({
      sourceUrl: null,
      confidence: 'high',
      sourceWithheld: true,
    });
    expect(await text(`/v1/people/${slug}`)).not.toContain('alder.example?by');
    expect(await text(`/v1/people/${slug}`)).not.toContain('dale%');
  });

  it('is null where none is stored, and for a seat the person no longer holds', async () => {
    const office = await council(await city(), { seats: 1 });
    const bare = await hold(office.id);
    expect((await officeAt(office.id)).officeholders[0]?.nameProof).toBeNull();
    expect((await personAt(bare)).seats[0]?.nameProof).toBeNull();
    const left = await council(await city(), { seats: 1 });
    const slug = await hold(left.id, { until: '2026-01-05', fieldMeta: { person: NAME_META } });
    expect((await personAt(slug)).seats[0]).toMatchObject({ current: false, nameProof: null });
  });
});

describe('the seats nobody is known to hold', () => {
  it('a council of seven with four names, one vacancy a source states: two', async () => {
    const office = await council(await city(), { seats: 7, bodySize: 7 });
    for (let each = 0; each < 4; each += 1) {
      await hold(office.id);
    }
    expect((await officeAt(office.id)).holdersNotKnown).toBe(3);
    const stated = await council(await city(), {
      seats: 7,
      bodySize: 7,
      seatsUpNext: 3,
      vacantSeatsUpNext: 1,
    });
    for (let each = 0; each < 4; each += 1) {
      await hold(stated.id);
    }
    expect((await officeAt(stated.id)).holdersNotKnown).toBe(2);
    expect(await text(`/office/${stated.slug}`)).toContain('2 more holders not listed');
  });

  it('a person who was taken down leaves a seat like any other nobody is on file for', async () => {
    const { db } = testApp.deps;
    const pages: string[] = [];
    for (const removed of [true, false]) {
      const office = await council(await city(), { seats: 3, bodySize: 3 });
      await hold(office.id, { fieldMeta: { person: NAME_META } });
      if (removed) {
        const { id, sourceKey } = await insertPerson(db, { name: 'Ivy Stone' });
        await insertOfficeholder(db, {
          officeId: office.id,
          personId: id,
          since: '2023-01-02',
          fieldMeta: { person: NAME_META },
        });
        expect((await officeAt(office.id)).holdersNotKnown).toBe(1);
        await insertSuppression(db, { targetTable: 'people', targetKey: sourceKey, field: '*' });
      }
      const read = await officeAt(office.id);
      expect(read.officeholders.map(({ person }) => person.name)).toEqual(['Dale Pike']);
      expect(read.holdersNotKnown).toBe(2);
      const page = await text(`/office/${office.slug}`);
      expect(page).not.toContain('Ivy Stone');
      pages.push(/Who holds it now.*?<\/li>|Who holds it now.*?<\/div>/su.exec(page)?.[0] ?? page);
    }
    // Nothing on the page tells the two gaps apart but the address of the holder.
    const [taken, never] = pages.map((page) => page.replaceAll(/dale-pike[\w-]*/gu, 'holder'));
    expect(taken).toContain('2 more holders not listed');
    expect(taken).toBe(never);
  });

  it('one seat of a divided board names nobody and calls it vacant only where a source does', async () => {
    const holdersOf = async (office: { id: string; slug: string }) => {
      const page = await text(`/office/${office.slug}`);
      return {
        count: (await officeAt(office.id)).holdersNotKnown,
        said: /<dt>Who holds it now<\/dt><dd>(.*?)<\/dd>/su.exec(page)?.[1],
        // The words of the preview image are on the page too.
        vacant: page.includes('Open seat: it is vacant.'),
      };
    };
    const notKnown = { count: 1, said: 'Holder not listed', vacant: false };
    const { db } = testApp.deps;
    const place = await city();
    const division = { seats: 1, bodySize: 5 };
    const voted = await council(place, division);
    await insertElection(db, { officeId: voted.id, electionDate: '2027-11-02' });
    expect(await holdersOf(voted)).toEqual(notKnown);
    // The size of the board is not on file.
    expect(await holdersOf(await council(place, { seats: 1 }))).toEqual(notKnown);
    // A seat no vote is on file for, as one that is filled by appointment.
    const appointed = await council(place, division);
    expect((await officeAt(appointed.id)).filingStatus).toBe('no_election');
    expect(await holdersOf(appointed)).toEqual(notKnown);

    const vacant = await council(place, { ...division, seatsUpNext: 1, vacantSeatsUpNext: 1 });
    await insertElection(db, { officeId: vacant.id, electionDate: '2027-04-06', kind: 'special' });
    expect((await officeAt(vacant.id)).openSeat).toBe('vacant');
    expect(await holdersOf(vacant)).toEqual({ count: 0, said: 'Vacant', vacant: true });

    const held = await council(place, division);
    await hold(held.id);
    expect(await holdersOf(held)).toEqual({ count: 0, said: 'Dale Pike', vacant: false });

    // A holder who was taken down leaves the words of a seat nobody was ever on file for.
    const taken = await council(place, division);
    const person = await insertPerson(db, { name: 'Ivy Stone' });
    await insertOfficeholder(db, { officeId: taken.id, personId: person.id, since: '2023-01-02' });
    expect(await holdersOf(taken)).toMatchObject({ count: 0, said: 'Ivy Stone' });
    await insertSuppression(db, {
      targetTable: 'people',
      targetKey: person.sourceKey,
      field: '*',
    });
    expect(await holdersOf(taken)).toEqual(notKnown);
  });

  it('several seats of a split council, or one of unknown size, count no seat nobody is on file for', async () => {
    const place = await city();
    await council(place, { seats: 1 });
    const atLarge = await council(place, { seats: 2 });
    await hold(atLarge.id);
    expect((await officeAt(atLarge.id)).holdersNotKnown).toBe(0);
    const part = await council(await city(), { seats: 2, bodySize: 7 });
    expect((await officeAt(part.id)).holdersNotKnown).toBe(0);
    const unsized = await council(await city(), { seats: 1, seatsKnown: false, bodySize: 7 });
    expect((await officeAt(unsized.id)).holdersNotKnown).toBe(0);
  });

  it('a placeholder with many holders is no office of one seat: its page names who is on file and no number', async () => {
    const office = await council(await city(), { seats: 1, placeholder: true });
    await hold(office.id, { termLimited: true, termEnd: '2028-12-31' });
    await hold(office.id);
    await hold(office.id);
    const detail = await officeAt(office.id);
    expect(detail).toMatchObject({ seatsKnown: false, openSeat: null, featuredOfficeholder: null });
    const page = await text(`/office/${office.slug}`);
    expect(page).toMatch(/<dt>Who holds it now<\/dt><dd>Dale Pike, /u);
    expect(page).not.toMatch(/How many people hold|not listed<\/dd>/u);
  });

  it('a placeholder of a mayor is one seat: its page names the holder and asks for no number', async () => {
    const mayor = { officeTypeId: 'mayor', seats: 1, placeholder: true };
    const held = await council(await city(), mayor);
    await hold(held.id, { termLimited: true, termEnd: '2028-12-31' });
    const detail = await officeAt(held.id);
    expect(detail).toMatchObject({
      seatsKnown: true,
      openSeat: 'term_limited',
      holdersNotKnown: 0,
    });
    expect(detail.featuredOfficeholder?.name).toBe('Dale Pike');
    expect(await text(`/office/${held.slug}`)).toContain('<dd>Dale Pike</dd>');
    // Nobody on file: there is a mayor, and the name is not known.
    expect((await officeAt((await council(await city(), mayor)).id)).holdersNotKnown).toBe(1);
  });

  it('another office of one person, or a retired one, splits no body', async () => {
    const place = await city();
    const board = await council(place, { seats: 3, bodySize: 3 });
    await council(place, { seats: 1, bodySize: 1 });
    await council(place, { seats: 1, retiredAt: new Date('2026-01-01T00:00:00.000Z') });
    await hold(board.id);
    expect((await officeAt(board.id)).holdersNotKnown).toBe(2);
  });

  it('a winner who does not sit yet is named and is no holder', async () => {
    const office = await council(await city(), { seats: 3, bodySize: 3 });
    await hold(office.id);
    await insertResult(testApp.deps.db, {
      officeId: office.id,
      electionDate: '2026-11-03',
      certified: true,
      candidates: [{ name: 'Fern Okafor', party: null, votes: 900, winner: true }],
      sourceUrl: ROSTER,
      checkedAt: new Date('2026-12-30T12:00:00.000Z'),
      takesOfficeOn: '2027-02-01',
      takesOfficeBasis: 'cited_term_start',
    });
    const read = await officeAt(office.id);
    expect(read.incomingWinners?.names).toEqual(['Fern Okafor']);
    expect(read.officeholders).toHaveLength(1);
    expect(read.holdersNotKnown).toBe(2);
  });
});
