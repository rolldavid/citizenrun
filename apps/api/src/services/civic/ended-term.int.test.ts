import {
  insertBookmark,
  insertCandidacy,
  insertElection,
  insertJurisdiction,
  insertOffice,
  insertOfficeholder,
  insertPerson,
  insertUser,
} from '@citizenrun/db/testing';
import { OfficeDetailSchema, PersonDetailSchema } from '@citizenrun/shared';
import type { OfficeDetail, PersonDetail } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { signIn } from '../../testing/auth.ts';
import { personPreviewStatus } from '../../web/og.ts';
import { featuredPersonIds, loadFeaturedOffices } from '../feed/featured-person.ts';
import { resetRecordContextCache } from '../records/context.ts';
import { insertRecordFixture, turnRecordSwitches } from '../records/testing/record-fixture.ts';
import { civicReadContextOf, loadOfficeSummaries } from './loaders.ts';

// D-1111, D-1114: a term's stated end is its last day. The holder is in their term through it, is shown
// with the mark from the day after it through the 90th day after it, and is named by nothing from the
// 91st, on the office's own day. A holder in their term comes before one whose term ended. The
// same instant is asked of every read that names a holder, so they can never disagree.

const NAME = 'Fixture Endedterm Holder';
const ENDED_ON = '2027-01-04';
const MARK = 'term ended, successor not confirmed';
const PROOF = {
  source_url: 'https://example.test/fixture-term-law',
  quote: 'Fixture term quote.',
  confidence: 'high',
  checked_at: '2026-12-20T12:00:00.000Z',
};

let testApp: TestApp;

beforeEach(async () => {
  resetRecordContextCache();
  testApp = await createTestApp();
});

type Seat = { officeId: string; officeSlug: string; personId: string; personSlug: string };

async function seat(
  given: { termEndedOn?: string | null; termEnd?: string; timezone?: string } = {},
): Promise<Seat> {
  const { db } = testApp.deps;
  const place = await insertJurisdiction(db, { timezone: given.timezone ?? 'America/New_York' });
  const office = await insertOffice(db, { jurisdictionId: place.id, seats: 1 });
  const person = await insertPerson(db, { name: NAME });
  const termEndedOn = given.termEndedOn === undefined ? ENDED_ON : given.termEndedOn;
  await insertOfficeholder(db, {
    officeId: office.id,
    personId: person.id,
    since: '2023-01-02',
    termEnd: given.termEnd ?? ENDED_ON,
    termEndedOn,
    // What a holder said of the last race does not open the seat once their term ended.
    notRunning: true,
    fieldMeta: termEndedOn === null ? {} : { term_ended_on: PROOF },
  });
  return {
    officeId: office.id,
    officeSlug: office.slug,
    personId: person.id,
    personSlug: person.slug,
  };
}

async function text(path: string): Promise<string> {
  const response = await testApp.request.get(path);
  const body = await response.text();
  expect(response.status, `${path} ${body.slice(0, 300)}`).toBe(200);
  return body;
}

/** Everything that says who holds the seat, read at one instant. */
async function readAt(
  at: string,
  held: Seat,
): Promise<{
  office: OfficeDetail;
  person: PersonDetail;
  seat: PersonDetail['seats'][number] | undefined;
  officePage: string;
  personPage: string;
  featured: string | null;
}> {
  testApp.deps.clock.set(new Date(at));
  const office = OfficeDetailSchema.parse(JSON.parse(await text(`/v1/offices/${held.officeId}`)));
  const person = PersonDetailSchema.parse(JSON.parse(await text(`/v1/people/${held.personSlug}`)));
  const featured = await featuredPersonIds(testApp.deps.db, [held.officeId], new Date(at));
  return {
    office,
    person,
    seat: person.seats[0],
    officePage: await text(`/office/${held.officeSlug}`),
    personPage: await text(`/c/${held.personSlug}`),
    featured: featured.get(held.officeId) ?? null,
  };
}

/** The line under the name in the person page's own HTML; empty where it has none. */
function subtitleOf(html: string): string {
  return /<p class="os-hero__subtitle">([^<]*)<\/p>/.exec(html)?.[1] ?? '';
}

const NOON = 'T17:00:00.000Z';

describe('a term that ended with no successor on file', () => {
  it.each([
    ['the day before the last day', `2027-01-03${NOON}`, 'not_running'],
    // The next term begins on this day, so what the holder said of running opens nothing any more.
    ['the last day itself', `2027-01-04${NOON}`, null],
  ])('%s: the holder is in their term', async (_name, at, openSeat) => {
    const held = await seat();
    const read = await readAt(at, held);
    expect(read.office.officeholders).toMatchObject([
      { person: { name: NAME }, termEndedOn: null, fieldMeta: {} },
    ]);
    expect(read.office.officeholders[0]?.fieldMeta.termEndedOn).toBeUndefined();
    expect(read.office).toMatchObject({
      featuredOfficeholder: { name: NAME },
      featuredHolderTermEndedOn: null,
      holdersNotKnown: 0,
      openSeat,
    });
    expect(read.seat).toMatchObject({ current: true, termEndedOn: null });
    expect(read.seat?.fieldMeta.termEndedOn).toBeUndefined();
    expect(read.featured).toBe(held.personId);
    expect(personPreviewStatus(read.person, testApp.deps.clock.now()).status).toBe('holds');
    expect(read.officePage).toContain(NAME);
    expect(read.officePage).not.toContain(MARK);
    expect(read.personPage).toContain('holds the office of');
    expect(subtitleOf(read.personPage)).not.toBe('');
    expect(subtitleOf(read.personPage)).not.toContain(MARK);
  });

  it.each([
    ['the day after the last day', `2027-01-05${NOON}`],
    ['day 90', `2027-04-04T16:00:00.000Z`],
  ])('%s: the holder is shown with the mark', async (_name, at) => {
    const held = await seat();
    const read = await readAt(at, held);
    expect(read.office.officeholders).toMatchObject([
      {
        person: { name: NAME },
        termEndedOn: ENDED_ON,
        fieldMeta: { termEndedOn: { sourceUrl: PROOF.source_url } },
      },
    ]);
    expect(read.office).toMatchObject({
      featuredOfficeholder: { name: NAME },
      featuredHolderTermEndedOn: ENDED_ON,
      holdersNotKnown: 0,
      openSeat: null,
    });
    expect(read.seat).toMatchObject({
      current: true,
      until: null,
      termEndedOn: ENDED_ON,
      governmentEndedOn: null,
      fieldMeta: { termEndedOn: { sourceUrl: PROOF.source_url, quote: PROOF.quote } },
    });
    expect(read.featured).toBe(held.personId);
    expect(personPreviewStatus(read.person, testApp.deps.clock.now()).status).toBe('term_ended');
    expect(read.officePage).toContain(`${NAME} (${MARK})`);
    expect(read.personPage).not.toContain('holds the office of');
    expect(read.personPage).toContain('Term ended, successor not confirmed');
    expect(subtitleOf(read.personPage)).toContain(` (${MARK})`);
  });

  it('past the last day with no mark on file: the pages say the day and not that the office is held', async () => {
    const held = await seat({ termEndedOn: null });
    await testApp.deps.db.execute(
      sql`update officeholders set field_meta = ${JSON.stringify({ term_end: PROOF })}::jsonb
          where person_id = ${held.personId}::uuid`,
    );
    const said = 'term ran to Jan 4, 2027';
    const before = await readAt(`2027-01-04${NOON}`, held);
    expect(before.personPage).toContain('holds the office of');
    expect(before.officePage).not.toContain(said);
    const read = await readAt(`2027-01-05${NOON}`, held);
    // The mark is the source's to make: the answer sends none.
    expect(read.seat).toMatchObject({ current: true, termEndedOn: null });
    expect(personPreviewStatus(read.person, testApp.deps.clock.now())).toMatchObject({
      status: 'term_ran',
      office: { id: held.officeId },
    });
    expect(read.officePage).toContain(`${NAME} (${said})`);
    expect(subtitleOf(read.personPage)).toContain(` (${said})`);
    expect(read.personPage).toContain('Term ran to Jan 4, 2027.');
    for (const page of [read.officePage, read.personPage]) {
      expect(page).not.toContain('holds the office of');
      expect(page).not.toContain(MARK);
    }
  });

  it('day 91: who holds the seat is not known, and nothing names the last holder', async () => {
    const held = await seat();
    const read = await readAt(`2027-04-05T16:00:00.000Z`, held);
    expect(read.office).toMatchObject({
      officeholders: [],
      featuredOfficeholder: null,
      featuredHolderTermEndedOn: null,
      holdersNotKnown: 1,
      openSeat: null,
    });
    expect(read.seat).toMatchObject({
      current: false,
      until: null,
      termEndedOn: ENDED_ON,
      governmentEndedOn: null,
      fieldMeta: { termEndedOn: { sourceUrl: PROOF.source_url } },
    });
    expect(read.featured).toBeNull();
    expect(personPreviewStatus(read.person, testApp.deps.clock.now()).status).toBe('none');
    expect(read.officePage).not.toContain(NAME);
    expect(read.officePage).toContain('Holder not known yet');
    expect(read.personPage).not.toContain('holds the office of');
    expect(subtitleOf(read.personPage)).toBe('');
  });

  it("the day is the office's own, not the server's", async () => {
    // 2027-01-05 05:30 in UTC: the 5th in New York, still the 4th in Honolulu.
    const at = '2027-01-05T05:30:00.000Z';
    const east = await readAt(at, await seat());
    expect(east.office.officeholders[0]?.termEndedOn).toBe(ENDED_ON);
    const west = await readAt(at, await seat({ timezone: 'Pacific/Honolulu' }));
    expect(west.office.officeholders[0]?.termEndedOn).toBeNull();
    // The last hours of day 90 in Honolulu are day 91 in New York.
    const later = '2027-04-05T08:00:00.000Z';
    expect((await readAt(later, await seat())).office.officeholders).toEqual([]);
    expect(
      (await readAt(later, await seat({ timezone: 'Pacific/Honolulu' }))).office.officeholders,
    ).toHaveLength(1);
  });

  it("a race on file for the same office leaves the mark on the person page's own HTML", async () => {
    const { db } = testApp.deps;
    const held = await seat();
    const election = await insertElection(db, {
      officeId: held.officeId,
      electionDate: '2022-11-08',
    });
    await insertCandidacy(db, { personId: held.personId, electionId: election.id, status: 'won' });
    const read = await readAt(`2027-01-05${NOON}`, held);
    expect(read.person.candidacies).toHaveLength(1);
    expect(subtitleOf(read.personPage)).toContain(` (${MARK})`);
  });

  it('a term end that is past never makes the mark by itself', async () => {
    const held = await seat({ termEndedOn: null, termEnd: '2025-01-06' });
    const read = await readAt(`2027-04-05${NOON}`, held);
    expect(read.office.officeholders).toMatchObject([
      { person: { name: NAME }, termEnd: '2025-01-06', termEndedOn: null },
    ]);
    expect(read.office).toMatchObject({ featuredHolderTermEndedOn: null, holdersNotKnown: 0 });
    expect(read.seat).toMatchObject({ current: true, termEndedOn: null });
    expect(read.officePage).not.toContain(MARK);
  });

  it('a list of offices follows the same days', async () => {
    const { db, clock } = testApp.deps;
    const held = await seat();
    const viewer = await insertUser(db);
    clock.set(new Date(`2027-01-03${NOON}`));
    const auth = await signIn(db, viewer, 'bearer', {
      authenticatedAt: clock.now(),
      expiresAt: new Date('2028-01-01T00:00:00.000Z'),
    });
    await insertBookmark(db, { userId: viewer.id, officeId: held.officeId });
    const answers: Array<{ marked: boolean; named: boolean }> = [];
    for (const at of [
      `2027-01-04${NOON}`,
      `2027-01-05${NOON}`,
      '2027-04-04T16:00:00.000Z',
      '2027-04-05T16:00:00.000Z',
    ]) {
      clock.set(new Date(at));
      const response = await testApp.request.get('/v1/me/bookmarks', { auth });
      const body = await response.text();
      expect(response.status, body.slice(0, 300)).toBe(200);
      answers.push({
        marked: body.includes(`"featuredHolderTermEndedOn":"${ENDED_ON}"`),
        named: body.includes(NAME),
      });
    }
    expect(answers).toEqual([
      { marked: false, named: true },
      { marked: true, named: true },
      { marked: true, named: true },
      { marked: false, named: false },
    ]);
  });
});

describe('several holders, and several seats', () => {
  const AFTER = `2027-01-05${NOON}`;
  const SUCCESSOR = 'Fixture Interm Holder';

  /** An office with a holder whose term ended, in office longer, beside one still in their term. */
  async function shared(
    columns: { seats?: number; bodySize?: number | null; seatUpNext?: boolean | null } = {},
  ): Promise<{ officeId: string; slug: string; endedId: string; inTermId: string }> {
    const { db } = testApp.deps;
    const place = await insertJurisdiction(db, { timezone: 'America/New_York' });
    const office = await insertOffice(db, {
      jurisdictionId: place.id,
      seats: columns.seats ?? 1,
      bodySize: columns.bodySize ?? null,
    });
    const gone = await insertPerson(db, { name: NAME });
    const serving = await insertPerson(db, { name: SUCCESSOR });
    await insertOfficeholder(db, {
      officeId: office.id,
      personId: gone.id,
      since: '2010-01-04',
      termEndedOn: ENDED_ON,
      seatUpNext: columns.seatUpNext ?? null,
    });
    await insertOfficeholder(db, {
      officeId: office.id,
      personId: serving.id,
      since: '2025-01-06',
      seatUpNext: columns.seatUpNext ?? null,
    });
    return { officeId: office.id, slug: office.slug, endedId: gone.id, inTermId: serving.id };
  }

  async function featuredAt(at: string, officeId: string) {
    const { db } = testApp.deps;
    const now = new Date(at);
    const ctx = civicReadContextOf(testApp.deps);
    const summaries = await loadOfficeSummaries(db, { ids: [officeId], viewerId: null, now, ctx });
    const shown = await loadFeaturedOffices(db, {
      offices: [...summaries.values()],
      viewerId: null,
      now,
      ctx,
    });
    return shown.get(officeId);
  }

  it.each([
    ['one seat', {}],
    ['a body with several seats up next', { seats: 5, bodySize: 5, seatUpNext: true }],
  ])('%s: the holder in their term is featured, with no mark', async (_name, columns) => {
    const held = await shared(columns);
    testApp.deps.clock.set(new Date(AFTER));
    const office = OfficeDetailSchema.parse(JSON.parse(await text(`/v1/offices/${held.officeId}`)));
    expect(office).toMatchObject({
      featuredOfficeholder: { id: held.inTermId },
      featuredHolderSince: '2025-01-06',
      featuredHolderTermEndedOn: null,
    });
    expect(
      (await featuredPersonIds(testApp.deps.db, [held.officeId], new Date(AFTER))).get(
        held.officeId,
      ),
    ).toBe(held.inTermId);
    expect(await featuredAt(AFTER, held.officeId)).toMatchObject({
      featuredPerson: { id: held.inTermId },
      office: { featuredHolderTermEndedOn: null },
    });
  });

  it('a stand-in the summary does not feature carries the mark of their own row', async () => {
    // One seat of a larger body: the summary features nobody, and the card's stand-in is the holder.
    const { db } = testApp.deps;
    const office = await insertOffice(db, { seats: 1, bodySize: 7 });
    const person = await insertPerson(db, { name: NAME });
    await insertOfficeholder(db, {
      officeId: office.id,
      personId: person.id,
      termEndedOn: ENDED_ON,
    });
    expect(await featuredAt(`2027-01-04${NOON}`, office.id)).toMatchObject({
      featuredPerson: { id: person.id },
      office: { featuredOfficeholder: null, featuredHolderTermEndedOn: null },
    });
    expect(await featuredAt(AFTER, office.id)).toMatchObject({
      featuredPerson: { id: person.id },
      office: { featuredOfficeholder: null, featuredHolderTermEndedOn: ENDED_ON },
    });
    expect(await featuredAt('2027-04-05T16:00:00.000Z', office.id)).toMatchObject({
      featuredPerson: null,
      office: { featuredHolderTermEndedOn: null },
    });
  });

  it('the office page lists the holder in their term first, and reads the record of that one', async () => {
    const { db, clock } = testApp.deps;
    const board = await insertRecordFixture(db);
    // Both seats are up next, and the ended holder is the longer in office and the first by name.
    await db.execute(
      sql`update officeholders set seat_up_next = true, since = '2010-01-04',
                 term_ended_on = ${ENDED_ON}::date
          where person_id = ${board.member.id}::uuid`,
    );
    await db.execute(
      sql`update officeholders set seat_up_next = true, since = '2025-01-06'
          where person_id = ${board.other.id}::uuid`,
    );
    clock.set(new Date(AFTER));
    await turnRecordSwitches(db, clock, { records: true, lists: { US: 'on' } });
    const office = OfficeDetailSchema.parse(
      JSON.parse(await text(`/v1/offices/${board.officeId}`)),
    );
    expect(office.officeholders.map((each) => [each.person.id, each.termEndedOn])).toEqual([
      [board.other.id, null],
      [board.member.id, ENDED_ON],
    ]);
    expect(office.winPath.record).toMatchObject({
      personId: board.other.id,
      recordHref: `/c/${board.other.slug}/record`,
    });
  });

  it("a person's seats still in term come first, on their page, its preview and in search", async () => {
    const { db, clock } = testApp.deps;
    const place = await insertJurisdiction(db, { timezone: 'America/New_York' });
    const person = await insertPerson(db, { name: 'Fixture Twoseats Person' });
    const ids: string[] = [];
    // The ended seat is the older one and has the lower id: only the rule puts it second.
    for (const [index, given] of [
      { since: '2010-01-04', termEndedOn: ENDED_ON },
      { since: '2025-01-06', termEndedOn: null },
      { since: '2001-01-01', termEndedOn: '2026-01-05' },
    ].entries()) {
      const office = await insertOffice(db, { jurisdictionId: place.id });
      ids.push(office.id);
      await insertOfficeholder(db, {
        id: `00000000-0000-7000-8000-00000000000${String(index + 1)}`,
        officeId: office.id,
        personId: person.id,
        ...given,
      });
    }
    clock.set(new Date(AFTER));
    const detail = PersonDetailSchema.parse(JSON.parse(await text(`/v1/people/${person.slug}`)));
    expect(detail.seats.map((each) => [each.office.id, each.current, each.termEndedOn])).toEqual([
      [ids[1], true, null],
      [ids[0], true, ENDED_ON],
      [ids[2], false, '2026-01-05'],
    ]);
    expect(personPreviewStatus(detail, testApp.deps.clock.now())).toMatchObject({
      status: 'holds',
      office: { id: ids[1] },
    });
    const found = JSON.parse(await text('/v1/search?q=Fixture%20Twoseats')) as {
      items: Array<{ kind: string; office?: { id: string } }>;
    };
    expect(found.items.find((item) => item.kind === 'person')?.office?.id).toBe(ids[1]);
  });
});
