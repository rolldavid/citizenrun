import { jurisdictions, officeTypes, people, users } from '@citizenrun/db';
import {
  insertBookmark,
  insertCandidacy,
  insertDeclaration,
  insertElection,
  insertFollow,
  insertJurisdiction,
  insertOffice,
  insertOfficeholder,
  insertPerson,
  insertResult,
  insertUser,
} from '@citizenrun/db/testing';
import { OfficeDetailSchema, PersonDetailSchema } from '@citizenrun/shared';
import type { OfficeDetail, PersonDetail } from '@citizenrun/shared';
import { ne } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { signIn } from '../../testing/auth.ts';
import type { TestAuth } from '../../testing/request.ts';
import { officeImageMeta, ogCacheKey } from '../../web/og.ts';
import { resetRecordContextCache } from '../records/context.ts';

// D-1111: a government that ended keeps the pages of its offices. From its last day on, on its own
// clock, the office says the day, its successor and the source; its holders left that day; and nobody
// can follow it, save it or run for it. What a person already had there still answers.

const LAST_DAY = '2026-06-30';
const TITLE = 'Fixture Harbor Selectman';
const HOLDER = 'Fixture Lastholder';
const NEXT = 'Fixture Harbor Town';
const PROOF = {
  source_url: 'https://example.test/fixture-merger-act',
  quote: 'Fixture act quote.',
  confidence: 'high',
  checked_at: '2026-05-20T12:00:00.000Z',
};
const BEFORE = '2026-06-29T16:00:00.000Z';
const ON = '2026-06-30T16:00:00.000Z';
const AFTER = '2026-07-15T16:00:00.000Z';

let testApp: TestApp;

beforeEach(async () => {
  resetRecordContextCache();
  testApp = await createTestApp();
});

type World = {
  officeId: string;
  officeSlug: string;
  personSlug: string;
  viewerId: string;
  declarationId: string;
  auth: TestAuth;
  other: TestAuth;
  /** A person whose run is private. */
  private: TestAuth;
  privateId: string;
};

async function otherType(than: string): Promise<string> {
  const { db } = testApp.deps;
  const [type] = await db
    .select({ id: officeTypes.id })
    .from(officeTypes)
    .where(ne(officeTypes.id, than))
    .orderBy(officeTypes.id)
    .limit(1);
  if (type === undefined) throw new Error('there is one office type');
  return type.id;
}

/** An office of a government that ends, its holder, a past result, a race after the end, and one person who follows it, saved it and runs for it in public. */
async function world(
  given: {
    endedOn?: string | null;
    successor?: 'same' | 'other' | 'none' | null;
    /** Whether the holder's own won race is on file. */
    won?: boolean;
  } = {},
): Promise<World> {
  const { db } = testApp.deps;
  testApp.deps.clock.set(new Date(BEFORE));
  const kind = given.successor === undefined ? 'same' : given.successor;
  const successor =
    kind === null
      ? null
      : await insertJurisdiction(db, { name: NEXT, timezone: 'America/New_York' });
  const place = await insertJurisdiction(db, {
    name: 'Fixture Harbor Village',
    timezone: 'America/New_York',
    endedOn: given.endedOn === undefined ? LAST_DAY : given.endedOn,
    successorId: successor?.id ?? null,
    fieldMeta: {
      ended_on: PROOF,
      ...(successor === null ? {} : { successor_key: PROOF }),
    },
  });
  const office = await insertOffice(db, {
    jurisdictionId: place.id,
    title: TITLE,
    seats: 1,
  });
  if (successor !== null && kind !== 'none') {
    await insertOffice(db, {
      jurisdictionId: successor.id,
      title: kind === 'same' ? 'Fixture Town Selectman' : 'Fixture Town Clerk',
      officeTypeId: kind === 'same' ? office.officeTypeId : await otherType(office.officeTypeId),
    });
  }
  const person = await insertPerson(db, { name: HOLDER });
  await insertOfficeholder(db, {
    officeId: office.id,
    personId: person.id,
    since: '2023-01-02',
    termEnd: '2027-01-04',
  });
  const past = await insertElection(db, { officeId: office.id, electionDate: '2022-11-08' });
  if (given.won === true) {
    await insertCandidacy(db, { personId: person.id, electionId: past.id, status: 'won' });
  }
  await insertResult(db, { officeId: office.id, electionId: past.id, electionDate: '2022-11-08' });
  const later = await insertElection(db, { officeId: office.id, electionDate: '2026-11-03' });
  await insertCandidacy(db, { personId: person.id, electionId: later.id, status: 'filed' });

  const viewer = await insertUser(db);
  await insertFollow(db, { followerId: viewer.id, targetType: 'office', targetId: office.id });
  await insertBookmark(db, { userId: viewer.id, officeId: office.id });
  const declaration = await insertDeclaration(db, {
    userId: viewer.id,
    officeId: office.id,
    public: true,
  });
  const quiet = await insertUser(db);
  const own = await insertDeclaration(db, { userId: quiet.id, officeId: office.id });
  return {
    officeId: office.id,
    officeSlug: office.slug,
    personSlug: person.slug,
    viewerId: viewer.id,
    declarationId: declaration.id,
    auth: await signIn(db, viewer, 'bearer'),
    other: await signIn(db, await insertUser(db), 'bearer'),
    private: await signIn(db, quiet, 'bearer'),
    privateId: own.id,
  };
}

async function text(path: string, auth?: TestAuth): Promise<string> {
  const response = await testApp.request.get(path, auth === undefined ? {} : { auth });
  const body = await response.text();
  expect(response.status, `${path} ${body.slice(0, 300)}`).toBe(200);
  return body;
}

async function officeAt(at: string, made: World, auth?: TestAuth): Promise<OfficeDetail> {
  testApp.deps.clock.set(new Date(at));
  return OfficeDetailSchema.parse(JSON.parse(await text(`/v1/offices/${made.officeId}`, auth)));
}

async function personAt(at: string, made: World): Promise<PersonDetail> {
  testApp.deps.clock.set(new Date(at));
  return PersonDetailSchema.parse(JSON.parse(await text(`/v1/people/${made.personSlug}`)));
}

describe('an office whose government has ended', () => {
  it.each([
    ['its last day', ON],
    ['two weeks later', AFTER],
  ])('%s: the page gives the day, the successor and the source', async (_name, at) => {
    const made = await world();
    const office = await officeAt(at, made);
    expect(office.endedOn).toBe(LAST_DAY);
    expect(office.ended).toMatchObject({
      on: LAST_DAY,
      successor: { name: NEXT, state: 'ZZ', office: { title: 'Fixture Town Selectman' } },
      fieldMeta: {
        on: { sourceUrl: PROOF.source_url, quote: PROOF.quote },
        successor: { sourceUrl: PROOF.source_url },
      },
    });
    // Its holder left that day, its results stay, and nothing after it is on the page.
    expect(office.officeholders).toMatchObject([
      { person: { name: HOLDER }, since: '2023-01-02', until: LAST_DAY, termEndedOn: null },
    ]);
    expect(office.results).toHaveLength(1);
    expect(office).toMatchObject({
      nextElection: null,
      nextElectionDetail: null,
      upcomingElections: [],
      candidates: [],
      declaredRunners: [],
      filingStatus: 'no_election',
      filingDeadline: null,
      openSeat: null,
      featuredOfficeholder: null,
      holdersNotKnown: 0,
    });
  });

  it('the day before: the office stands, and the race after the last day is already gone', async () => {
    const office = await officeAt(BEFORE, await world());
    expect(office).toMatchObject({
      endedOn: null,
      ended: null,
      nextElection: null,
      upcomingElections: [],
      featuredOfficeholder: { name: HOLDER },
    });
    expect(office.officeholders).toMatchObject([{ until: null }]);
    expect(office.declaredRunners).toHaveLength(1);
  });

  it('a government with no end day is untouched, and so is one an edition only left out', async () => {
    const made = await world({ endedOn: null });
    const office = await officeAt(AFTER, made);
    expect(office).toMatchObject({ endedOn: null, ended: null, retiredAt: null });
    expect(office.nextElection?.electionDate).toBe('2026-11-03');
    expect(office.officeholders).toMatchObject([{ until: null }]);
    expect(await text(`/office/${made.officeSlug}`)).not.toContain('This government ended');
  });

  it('the day is the one of its own zone', async () => {
    const made = await world();
    // 2026-06-30 02:00 in UTC is still the 29th in New York.
    expect((await officeAt('2026-06-30T02:00:00.000Z', made)).endedOn).toBeNull();
    expect((await officeAt('2026-06-30T05:00:00.000Z', made)).endedOn).toBe(LAST_DAY);
  });

  it('the successor is named without a link when it has no office, and not at all when unknown', async () => {
    const without = await officeAt(AFTER, await world({ successor: 'none' }));
    expect(without.ended?.successor).toMatchObject({ name: NEXT, office: null });
    // An office of another type is not where its reader goes on to.
    const other = await officeAt(AFTER, await world({ successor: 'other' }));
    expect(other.ended?.successor).toMatchObject({ name: NEXT, office: null });
    const unknown = await officeAt(AFTER, await world({ successor: null }));
    expect(unknown.ended).toMatchObject({ on: LAST_DAY, successor: null });
    expect(unknown.ended?.fieldMeta.successor).toBeUndefined();
  });

  it("the holder's own page closes the seat on that day, with the source", async () => {
    const made = await world();
    const before = await personAt(BEFORE, made);
    expect(before.seats[0]).toMatchObject({
      current: true,
      until: null,
      governmentEndedOn: null,
    });
    const after = await personAt(AFTER, made);
    expect(after.seats[0]).toMatchObject({
      current: false,
      until: LAST_DAY,
      termEndedOn: null,
      governmentEndedOn: LAST_DAY,
      fieldMeta: { governmentEndedOn: { sourceUrl: PROOF.source_url } },
    });
    expect(after.candidacies).toEqual([]);
    expect(await text(`/c/${made.personSlug}`)).not.toContain('holds the office of');
  });

  it('nobody can follow it, save it, report on it, run for it or be listed as running', async () => {
    const made = await world();
    testApp.deps.clock.set(new Date(AFTER));
    const { request } = testApp;
    const base = `/v1/offices/${made.officeId}`;
    const refused = [
      await request.post(`${base}/follow`, { auth: made.other }),
      await request.post(`${base}/bookmark`, { auth: made.other }),
      await request.post(`${base}/field-reports`, {
        auth: made.other,
        body: { field: 'pay_annual_cents', message: 'Fixture note.' },
      }),
      await request.post(`${base}/run`, { auth: made.other }),
      // Nor can a run that stayed private go public.
      await request.patch(`/v1/declarations/${made.privateId}`, {
        auth: made.private,
        body: { isPublic: true },
      }),
    ];
    for (const response of refused) {
      const body = await response.text();
      expect(response.status, body).toBe(422);
      expect(body).toContain('office_retired');
    }
  });

  it('before the last day a run is refused where no election stands, and taken where one does', async () => {
    const made = await world();
    testApp.deps.clock.set(new Date(BEFORE));
    const run = (auth: TestAuth) =>
      testApp.request.post(`/v1/offices/${made.officeId}/run`, { auth });
    const refused = await run(made.other);
    expect(refused.status).toBe(422);
    expect(await refused.text()).toContain('office_retired');
    // Whoever already runs still gets the plan, and a run that stayed private stays so.
    expect((await run(made.auth)).status).toBe(200);
    await testApp.deps.db.update(users).set({ createdAt: new Date('2020-01-01T00:00:00Z') });
    const goPublic = () =>
      testApp.request.patch(`/v1/declarations/${made.privateId}`, {
        auth: made.private,
        body: { isPublic: true },
      });
    const hidden = await goPublic();
    expect(hidden.status).toBe(422);
    expect(await hidden.text()).toContain('office_retired');
    await insertElection(testApp.deps.db, { officeId: made.officeId, electionDate: LAST_DAY });
    expect((await run(made.other)).status).toBe(201);
    expect((await goPublic()).status).toBe(200);
  });

  it("the runner's plan says the coming last day with its source, and nothing of it once it has come", async () => {
    const made = await world();
    const planAt = async (at: string): Promise<{ governmentEndsOn: unknown; phase: string }> => {
      testApp.deps.clock.set(new Date(at));
      const body = await text(`/v1/declarations/${made.declarationId}`, made.auth);
      return (JSON.parse(body) as { plan: { governmentEndsOn: unknown; phase: string } }).plan;
    };
    expect(await planAt(BEFORE)).toMatchObject({
      phase: 'no_election',
      governmentEndsOn: { value: LAST_DAY, meta: { sourceUrl: PROOF.source_url } },
    });
    expect(await planAt(ON)).toMatchObject({ governmentEndsOn: { value: null, meta: null } });
    await testApp.deps.db.update(jurisdictions).set({ endedOn: null });
    expect(await planAt(BEFORE)).toMatchObject({ governmentEndsOn: { value: null, meta: null } });
  });

  it('whoever follows it, saved it or runs for it still reads a true state, and can leave', async () => {
    const made = await world();
    const office = await officeAt(AFTER, made, made.auth);
    expect(office.viewer).toMatchObject({
      following: true,
      bookmarked: true,
      running: true,
      declarationId: made.declarationId,
    });
    for (const path of ['/v1/me/bookmarks', '/v1/me/declarations']) {
      const body = await text(path, made.auth);
      expect(body, path).toContain(TITLE);
      expect(body, path).toContain(`"endedOn":"${LAST_DAY}"`);
    }
    const plan = JSON.parse(await text(`/v1/declarations/${made.declarationId}`, made.auth)) as {
      plan: { election: unknown };
      declaration: { office: { endedOn: string | null }; publicListed: boolean };
    };
    expect(plan.declaration).toMatchObject({ office: { endedOn: LAST_DAY }, publicListed: false });
    expect(plan.plan.election).toBeNull();
    const left = await testApp.request.delete(`/v1/offices/${made.officeId}/follow`, {
      auth: made.auth,
    });
    expect(left.status).toBe(200);
  });

  it('the public page and its head say the same, and offer no run', async () => {
    const made = await world();
    testApp.deps.clock.set(new Date(AFTER));
    const html = await text(`/office/${made.officeSlug}`);
    expect(html).toContain('This government ended on June 30, 2026.');
    expect(html).toContain(`Its successor is ${NEXT}, ZZ.`);
    expect(html).toMatch(/<a href="\/office\/[^"]+">See Fixture Town Selectman<\/a>/);
    expect(html).toContain(`href="${PROOF.source_url}"`);
    expect(html).toContain('Source: example.test</a>');
    // The notice says it, so the card's sentences do not say it again.
    expect(html).not.toContain('<ul class="os-hero__lines"');
    expect(html).toContain('Who held it last');
    expect(html).toContain(HOLDER);
    expect(html).toMatch(/<meta name="robots" content="noindex/);
    const hero = /<div id="os-hero"[\s\S]*?<\/section><\/div>/.exec(html)?.[0] ?? '';
    expect(hero).not.toBe('');
    for (const offer of ['Filing deadline', 'Filing fee', 'Next election', 'Where to file']) {
      expect(hero, offer).not.toContain(offer);
    }
    const description = /<meta property="og:description" content="([^"]*)"/.exec(html)?.[1] ?? '';
    expect(description).toContain('This government ended on June 30, 2026.');
    const alt = /<meta property="og:image:alt" content="([^"]*)"/.exec(html)?.[1] ?? '';
    expect(alt).toContain('This government ended on June 30, 2026.');
  });

  it('its images change address and stored copy on the last day, so no old picture is kept', async () => {
    const made = await world();
    const images = async (at: string): Promise<{ page: string[]; keys: string[] }> => {
      testApp.deps.clock.set(new Date(at));
      const meta = await officeImageMeta(testApp.deps, { id: made.officeId, now: new Date(at) });
      if (meta === null) throw new Error('the office has images');
      const page = [meta.previewHash, meta.shareLightHash, meta.shareDarkHash];
      return {
        page,
        keys: page.map((dataHash) =>
          ogCacheKey({
            type: 'office',
            id: made.officeId,
            format: 'share',
            theme: 'light',
            locale: 'en',
            bundleVersion: 'none',
            dataHash,
          }),
        ),
      };
    };
    const before = await images(BEFORE);
    const on = await images(ON);
    expect(before.page.filter((hash) => on.page.includes(hash))).toEqual([]);
    expect(before.keys.filter((key) => on.keys.includes(key))).toEqual([]);
    // The end alone does it: on one and the same day, an office with an end has other images.
    const { db } = testApp.deps;
    await db.update(jurisdictions).set({ endedOn: null });
    const standing = await images(ON);
    expect(standing.page.filter((hash) => on.page.includes(hash))).toEqual([]);
  });

  it("the holder's public page says until when the seat was held, and why it closed", async () => {
    const made = await world();
    testApp.deps.clock.set(new Date(AFTER));
    expect(await text(`/c/${made.personSlug}`)).toContain(
      `Held ${TITLE}, Fixture Harbor Village, ZZ until June 30, 2026, when this government ended</p>`,
    );
  });

  it('a holder whose won race is on file gets the same line, and a later race its own', async () => {
    const made = await world({ won: true });
    const line = `Held ${TITLE}, Fixture Harbor Village, ZZ until June 30, 2026, when this government ended</p>`;
    testApp.deps.clock.set(new Date(BEFORE));
    expect(await text(`/c/${made.personSlug}`)).not.toContain('when this government ended');
    testApp.deps.clock.set(new Date(AFTER));
    expect(await text(`/c/${made.personSlug}`)).toContain(line);
    const { db } = testApp.deps;
    const next = await insertOffice(db, { title: 'Fixture Next Seat' });
    const race = await insertElection(db, { officeId: next.id, electionDate: '2026-11-03' });
    const [holder] = await db.select({ id: people.id }).from(people);
    await insertCandidacy(db, { personId: holder?.id ?? '', electionId: race.id, status: 'filed' });
    const later = await text(`/c/${made.personSlug}`);
    expect(later).toContain('<p class="os-hero__subtitle">Fixture Next Seat');
    expect(later).not.toContain(line);
  });
});
