import { CreateGroupResponseSchema, InvitationsPageSchema, newId } from '@citizenrun/shared';
import type { CreateGroupResponse } from '@citizenrun/shared';
import { expect } from 'vitest';
import type { TestApp } from '../../../testing/app.ts';
import { ask, pass } from './world.ts';
import type { Answer, Person } from './world.ts';

// Groups through the endpoints, for the integration tests.

export function tryGroup(
  testApp: TestApp,
  owner: Person,
  invited: readonly Person[],
  input: { name?: string; createKey?: string } = {},
): Promise<Answer> {
  return ask(
    testApp.request.post('/v1/groups', {
      auth: owner.auth,
      body: {
        createKey: newId(),
        name: 'Fixture group',
        ...input,
        inviteeIds: invited.map((person) => person.id),
      },
    }),
  );
}

export function groupOf(answer: Answer, status = 201): CreateGroupResponse {
  expect(answer.status).toBe(status);
  return CreateGroupResponseSchema.parse(answer.json);
}

/** The one open invitation of a person. */
export async function invitationOf(testApp: TestApp, person: Person): Promise<string> {
  const answer = await ask(testApp.request.get('/v1/invitations', { auth: person.auth }));
  const [first] = InvitationsPageSchema.parse(answer.json).invitations;
  return first?.id ?? '';
}

export function accept(testApp: TestApp, person: Person, invitationId: string): Promise<Answer> {
  return ask(testApp.request.post(`/v1/invitations/${invitationId}/accept`, { auth: person.auth }));
}

/** A group whose invited people have all come in. */
export async function groupWith(
  testApp: TestApp,
  owner: Person,
  members: readonly Person[],
): Promise<string> {
  const { room } = groupOf(await tryGroup(testApp, owner, members));
  pass(testApp, 1);
  for (const person of members) {
    expect((await accept(testApp, person, await invitationOf(testApp, person))).status).toBe(200);
    pass(testApp, 1);
  }
  return room.id;
}
