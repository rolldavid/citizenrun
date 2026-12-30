import { offices, people, roomMembers, roomSeats, rooms, sweepJoinIntents } from '@citizenrun/db';
import {
  insertCandidacy,
  insertElection,
  insertJurisdiction,
  insertOffice,
  insertPerson,
} from '@citizenrun/db/testing';
import {
  ChatsPageSchema,
  DiscussionDoorSchema,
  OfficeFollowStateSchema,
  RoomAccessSchema,
} from '@citizenrun/shared';
import type { RoomView } from '@citizenrun/shared';
import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { ask, pageOf, pass, personOf, say, turn } from '../../services/rooms/testing/world.ts';
import type { Answer, Person } from '../../services/rooms/testing/world.ts';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';

// A chat that came with a follow, after the follow has ended, the race is over or the page has another
// name: the same chat, as the person left it.

const DAY_MS = 24 * 60 * 60_000;

let testApp: TestApp;
let person: Person;
let other: Person;
let officeId: string;
let candidateId: string;
let raceEnds: Date;

const db = () => testApp.deps.db;
const now = () => testApp.deps.clock.now();

beforeEach(async () => {
  testApp = await createTestApp();
  await turn(testApp, 'room_joins_open', true);
  await turn(testApp, 'room_sends_open', true);
  person = await personOf(testApp);
  other = await personOf(testApp);
  const place = await insertJurisdiction(db(), { name: 'Fixture Town' });
  officeId = (await insertOffice(db(), { jurisdictionId: place.id, title: 'Fixture Seat' })).id;
  raceEnds = new Date(now().getTime() + 5 * DAY_MS);
  const election = await insertElection(db(), {
    officeId,
    electionDate: raceEnds.toISOString().slice(0, 10),
  });
  candidateId = (await insertPerson(db(), { name: 'Fixture Quill' })).id;
  await insertCandidacy(db(), {
    personId: candidateId,
    electionId: election.id,
    status: 'on_ballot',
  });
});

const get = ({ auth }: Person, path: string): Promise<Answer> =>
  ask(testApp.request.get(path, { auth }));
const post = ({ auth }: Person, path: string, body?: object): Promise<Answer> =>
  ask(testApp.request.post(path, { auth, ...(body === undefined ? {} : { body }) }));
const drop = ({ auth }: Person, path: string): Promise<Answer> =>
  ask(testApp.request.delete(path, { auth }));

type Subject = { kind: 'office' | 'person'; path: string; id: string };
const theOffice = (): Subject => ({ kind: 'office', path: 'offices', id: officeId });
const theCandidate = (): Subject => ({ kind: 'person', path: 'people', id: candidateId });

const chatOf = (answer: Answer) => {
  expect(answer.status).toBe(200);
  return OfficeFollowStateSchema.pick({ chat: true }).parse(answer.json).chat;
};

async function followed({ path, id }: Subject): Promise<string> {
  const chat = chatOf(await post(person, `/v1/${path}/${id}/follow`));
  expect(chat?.state).toBe('joined');
  return chat?.roomId ?? '';
}

async function roomOf(who: Person, roomId: string): Promise<RoomView> {
  const access = RoomAccessSchema.parse((await get(who, `/v1/rooms/${roomId}`)).json);
  if (access.access !== 'member') throw new Error('not a member');
  return access.room;
}

async function listed(who: Person) {
  return ChatsPageSchema.parse((await get(who, '/v1/chats')).json).threads;
}

/** Everything stored about who is in which room. */
async function memberships(): Promise<unknown> {
  return {
    rooms: await db().select().from(rooms).orderBy(rooms.id),
    seats: await db().select().from(roomSeats).orderBy(roomSeats.roomId),
    members: await db().select().from(roomMembers).orderBy(roomMembers.roomId, roomMembers.userId),
  };
}

describe('a chat that came with a follow stays when the follow ends', () => {
  const BEFORE: [string, (roomId: string, subject: Subject) => Promise<void>][] = [
    ['at once, unopened', () => Promise.resolve()],
    [
      'after the person wrote and read',
      async (roomId) => {
        await say(testApp, person, roomId, 'Fixture word');
        await post(person, `/v1/rooms/${roomId}/read`, { epoch: 1, position: 1 });
      },
    ],
    [
      'after it was muted',
      async (roomId) => {
        const sent = { auth: person.auth, body: { muted: true } };
        expect((await testApp.request.patch(`/v1/rooms/${roomId}/me`, sent)).status).toBe(200);
      },
    ],
    [
      'after the bookmarks were cleared',
      async () => {
        const path = `/v1/offices/${officeId}/bookmark`;
        expect((await post(person, path)).status).toBeLessThan(300);
        const before = await memberships();
        expect((await drop(person, path)).status).toBeLessThan(300);
        expect(await memberships()).toEqual(before);
      },
    ],
    [
      'after the race ended',
      async () => {
        pass(testApp, 8 * DAY_MS);
        await sweepJoinIntents(db(), now());
      },
    ],
  ];

  it.each(
    BEFORE.flatMap(([when, act]) => [
      ['office' as const, when, act] as const,
      ['person' as const, when, act] as const,
    ]),
  )('%s: %s', async (kind, _when, act) => {
    const subject = kind === 'office' ? theOffice() : theCandidate();
    const roomId = await followed(subject);
    await act(roomId, subject);
    const stored = await memberships();
    const room = await roomOf(person, roomId);

    expect(chatOf(await drop(person, `/v1/${subject.path}/${subject.id}/follow`))).toEqual({
      state: 'joined',
      roomId,
    });

    expect(await memberships()).toEqual(stored);
    expect(await roomOf(person, roomId)).toEqual(room);
    expect((await listed(person)).map(({ id }) => id)).toEqual([roomId]);
    const door = DiscussionDoorSchema.parse(
      (await get(person, `/v1/discussions/${kind}/${subject.id}`)).json,
    );
    expect(door).toMatchObject({ state: 'joined', roomId });
    const last = await say(testApp, person, roomId, 'Fixture word after');
    expect((await pageOf(testApp, person, roomId)).messages.at(-1)?.id).toBe(last.id);

    // The next follow finds the same chat, with the same choice about its notices.
    expect(await followed(subject)).toBe(roomId);
    expect((await roomOf(person, roomId)).muted).toBe(room.muted);
  });
});

describe('a page with another name', () => {
  it('keeps its chat, which has the new name for everybody at once', async () => {
    const [seat, runner] = [await followed(theOffice()), await followed(theCandidate())];
    await say(testApp, person, seat, 'Fixture word');
    const stored = await memberships();

    await db()
      .update(offices)
      .set({ title: 'Fixture Chair', slug: 'fixture-chair' })
      .where(eq(offices.id, officeId));
    await db()
      .update(people)
      .set({ name: 'Fixture Quillon', slug: 'fixture-quillon' })
      .where(eq(people.id, candidateId));

    expect(await memberships()).toEqual(stored);
    const titles = new Map((await listed(person)).map(({ id, title }) => [id, title]));
    expect(titles.get(seat)).toContain('Fixture Chair');
    expect(titles.get(runner)).toContain('Fixture Quillon');
    expect((await roomOf(person, seat)).title).toContain('Fixture Chair');
    expect((await roomOf(person, runner)).subject).toMatchObject({ slug: 'fixture-quillon' });

    // Who comes by the new name is in the same chat, with all that was said.
    for (const [subject, roomId] of [
      [theOffice(), seat],
      [theCandidate(), runner],
    ] as const) {
      const came = await post(other, `/v1/discussions/${subject.kind}/${subject.id}/join`);
      expect(DiscussionDoorSchema.parse(came.json)).toMatchObject({ state: 'joined', roomId });
    }
    const { messages } = await pageOf(testApp, other, seat);
    expect(messages.map(({ body }) => body)).toEqual(['Fixture word']);
    expect(await db().select().from(rooms)).toHaveLength(2);
  });
});
