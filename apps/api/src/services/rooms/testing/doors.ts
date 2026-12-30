import { GroupMembersPageSchema, newId } from '@citizenrun/shared';
import { expect } from 'vitest';
import { createTestApp } from '../../../testing/app.ts';
import type { TestApp } from '../../../testing/app.ts';
import { accept, groupOf, invitationOf, tryGroup } from './groups.ts';
import { ask, errorOf, pass, personOf, turn } from './world.ts';
import type { Answer, Person } from './world.ts';

// One group and the people around it, and who a route of rooms opens for, for the test of each route.

export type Doors = {
  testApp: TestApp;
  roomId: string;
  owner: Person;
  member: Person;
  /** Asked into the group, and has not answered. */
  invited: Person;
  invitationId: string;
  stranger: Person;
};

export async function doors(): Promise<Doors> {
  const testApp = await createTestApp();
  await turn(testApp, 'room_joins_open', true);
  await turn(testApp, 'room_sends_open', true);
  const owner = await personOf(testApp);
  const member = await personOf(testApp);
  const invited = await personOf(testApp);
  const stranger = await personOf(testApp);
  const { room } = groupOf(await tryGroup(testApp, owner, [member, invited]));
  pass(testApp, 1);
  expect((await accept(testApp, member, await invitationOf(testApp, member))).status).toBe(200);
  const invitationId = await invitationOf(testApp, invited);
  return { testApp, roomId: room.id, owner, member, invited, invitationId, stranger };
}

export type Call = {
  method: 'get' | 'post' | 'put' | 'patch' | 'delete';
  path: string;
  body?: Record<string, unknown>;
};

export function call(testApp: TestApp, who: Person | null, sent: Call): Promise<Answer> {
  const { method, path, body } = sent;
  const options = {
    ...(who === null ? {} : { auth: who.auth }),
    ...(body === undefined ? {} : { body }),
  };
  return ask(testApp.request[method](`/v1${path}`, options));
}

/** Refused to a visitor and to an account that is not finished. */
export async function expectMembersOnly(testApp: TestApp, sent: Call): Promise<void> {
  expect(errorOf(await call(testApp, null, sent))).toEqual([401, 'unauthenticated']);
  const unfinished = await personOf(testApp, {
    overrides: { onboardingStep: 'location', onboardedAt: null },
  });
  expect(errorOf(await call(testApp, unfinished, sent))).toEqual([403, 'onboarding_incomplete']);
}

/** One answer to these people, the same as for something that is not there. */
export async function expectUnknown(
  testApp: TestApp,
  people: readonly Person[],
  sent: Call,
): Promise<void> {
  for (const person of people) {
    expect(errorOf(await call(testApp, person, sent))).toEqual([404, 'not_found']);
  }
}

export async function expectInvalid(
  testApp: TestApp,
  who: Person,
  calls: readonly Call[],
): Promise<void> {
  for (const sent of calls) {
    expect(errorOf(await call(testApp, who, sent)), JSON.stringify(sent)).toEqual([
      400,
      'invalid_request',
    ]);
  }
}

/** What a request calls this member of the group. */
export async function refOf({ testApp, roomId, owner }: Doors, person: Person): Promise<string> {
  const answer = await call(testApp, owner, { method: 'get', path: `/rooms/${roomId}/members` });
  const { members } = GroupMembersPageSchema.parse(answer.json);
  return members.find(({ user }) => user?.id === person.id)?.ref ?? newId();
}
