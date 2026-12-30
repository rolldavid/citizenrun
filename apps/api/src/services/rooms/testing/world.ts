import { insertFollow, insertJurisdiction, insertOffice } from '@citizenrun/db/testing';
import {
  DiscussionDoorSchema,
  ErrorEnvelopeSchema,
  RoomChangesSchema,
  RoomMessageViewSchema,
  RoomMessagesPageSchema,
  newId,
} from '@citizenrun/shared';
import type { RoomChanges, RoomMessageView, RoomMessagesPage } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { expect } from 'vitest';
import type { TestApp } from '../../../testing/app.ts';
import type { TestAuth, TestResponse } from '../../../testing/request.ts';
import { memberOf } from '../../people/testing/candidates.ts';

// Rooms through the endpoints, as an app uses them, for the integration tests.

const FLAG_CACHE_MS = 31_000;

export type Answer = { status: number; headers: Headers; json: unknown };

export async function ask(sent: Promise<TestResponse>): Promise<Answer> {
  const response = await sent;
  const json: unknown = response.status === 204 ? null : await response.json();
  return { status: response.status, headers: response.headers, json };
}

export function errorOf(answer: Answer): [number, string] {
  return [answer.status, ErrorEnvelopeSchema.parse(answer.json).error.code];
}

export type Person = { id: string; handle: string; auth: TestAuth };

export async function personOf(
  testApp: TestApp,
  options: Parameters<typeof memberOf>[1] = {},
): Promise<Person> {
  const { user, auth } = await memberOf(testApp, options);
  return { id: user.id, handle: user.handle ?? '', auth };
}

export async function turn(testApp: TestApp, key: string, enabled: boolean): Promise<void> {
  await testApp.deps.db.execute(sql`update app_flags set enabled = ${enabled} where key = ${key}`);
  pass(testApp, FLAG_CACHE_MS);
}

/** Moves the clock on. */
export function pass(testApp: TestApp, ms: number): void {
  testApp.deps.clock.set(new Date(testApp.deps.clock.now().getTime() + ms));
}

/** A discussion of a new office with these people in it. */
export async function discussionOf(
  testApp: TestApp,
  members: readonly Person[],
): Promise<{ roomId: string; officeId: string }> {
  const { db } = testApp.deps;
  const jurisdiction = await insertJurisdiction(db, { name: 'Fixture Town' });
  const office = await insertOffice(db, { jurisdictionId: jurisdiction.id, title: 'Fixture Seat' });
  let roomId = '';
  for (const { auth } of members) {
    const answer = await ask(
      testApp.request.post(`/v1/discussions/office/${office.id}/join`, { auth }),
    );
    expect(answer.status).toBe(200);
    roomId = DiscussionDoorSchema.parse(answer.json).roomId ?? '';
  }
  return { roomId, officeId: office.id };
}

export type Words = {
  body?: string;
  replyToId?: string;
  shared?: { type: 'office' | 'person'; id: string };
  uploadId?: string;
  fileName?: string;
  sendKey?: string;
  epoch?: number;
};

export function trySend(
  testApp: TestApp,
  from: Person,
  roomId: string,
  words: Words,
): Promise<Answer> {
  return ask(
    testApp.request.post(`/v1/rooms/${roomId}/messages`, {
      auth: from.auth,
      body: { sendKey: newId(), epoch: 1, ...words },
    }),
  );
}

export async function say(
  testApp: TestApp,
  from: Person,
  roomId: string,
  words: Words | string,
): Promise<RoomMessageView> {
  const answer = await trySend(
    testApp,
    from,
    roomId,
    typeof words === 'string' ? { body: words } : words,
  );
  expect(answer.status).toBe(201);
  // Two messages of one instant would share their time, which no test wants.
  pass(testApp, 1);
  return RoomMessageViewSchema.parse(answer.json);
}

export async function pageOf(
  testApp: TestApp,
  reader: Person,
  roomId: string,
  query = '',
): Promise<RoomMessagesPage> {
  const answer = await ask(
    testApp.request.get(`/v1/rooms/${roomId}/messages${query}`, { auth: reader.auth }),
  );
  expect(answer.status).toBe(200);
  return RoomMessagesPageSchema.parse(answer.json);
}

export async function changesOf(
  testApp: TestApp,
  reader: Person,
  roomId: string,
  after: number,
  more = '',
): Promise<RoomChanges> {
  const answer = await ask(
    testApp.request.get(`/v1/rooms/${roomId}/changes?after=${String(after)}${more}`, {
      auth: reader.auth,
    }),
  );
  expect(answer.status).toBe(200);
  return RoomChangesSchema.parse(answer.json);
}

/** From now on `by` takes messages and invitations of the target without being asked first. */
export async function followPerson(testApp: TestApp, by: Person, target: Person): Promise<void> {
  await insertFollow(testApp.deps.db, {
    followerId: by.id,
    targetType: 'user',
    targetId: target.id,
  });
}

export async function block(testApp: TestApp, by: Person, target: Person): Promise<void> {
  const answer = await ask(testApp.request.post(`/v1/users/${target.id}/block`, { auth: by.auth }));
  expect(answer.status).toBeLessThan(300);
}
