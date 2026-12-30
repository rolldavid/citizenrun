import { readFileSync } from 'node:fs';
import { getTestDb, insertUser } from '@citizenrun/db/testing';
import { FakeClock } from '@citizenrun/shared/testing';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { signIn } from '../../testing/auth.ts';
import type { TestAuth, TestResponse } from '../../testing/request.ts';
import { signatureChecks } from './checks.ts';

// The routes with the module that checks real signatures, and bytes that real devices made once. The
// other tests of protected chats have checks of their own.

type Vectors = { account: string; phone: string; entries: string[]; package: string; time: number };
const file = new URL('vectors.json', import.meta.resolve('@citizenrun/messaging-checks'));
const vectors = JSON.parse(readFileSync(file, 'utf8')) as Vectors; // made with the module beside it
const wire = (hex: string): string => Buffer.from(hex, 'hex').toString('base64url');

let testApp: TestApp;
let auth: TestAuth;
beforeEach(async () => {
  await getTestDb().execute(sql`update app_flags set enabled = true where key = 'protected_chats'`);
  // An entry from after the server's time is refused, so the server's time is the one of the bytes.
  const clock = new FakeClock(new Date(vectors.time * 1000));
  testApp = await createTestApp({ signatureChecks, clock });
  const user = await insertUser(testApp.deps.db, { id: vectors.account });
  auth = await signIn(testApp.deps.db, user, 'bearer');
});

const post = (path: string, body: unknown): Promise<TestResponse> =>
  testApp.request.post(`/v1${path}`, { auth, body });
const enter = (entry: string): Promise<TestResponse> =>
  post('/chat-devices/entries', { entry, expected: 0, device: null });
const codeOf = async (response: TestResponse): Promise<string> =>
  (await response.json<{ error: { code: string } }>()).error.code;

describe('real signatures over the routes', () => {
  it('let the first device in, and take a package that is its own', async () => {
    const [first = ''] = vectors.entries;
    const entered = await enter(wire(first));
    expect(await entered.json()).toEqual({ number: 1 });
    const day = Math.floor(testApp.deps.clock.now().getTime() / 1000) + 86_400;
    const given = (bytes: string) => ({
      packages: [{ package: bytes, lastResort: true, expiresAt: day }],
    });
    const damaged = Buffer.from(vectors.package, 'hex');
    damaged[900] = (damaged[900] ?? 0) ^ 1;
    const refused = await post('/chat-devices/packages', given(damaged.toString('base64url')));
    expect(await codeOf(refused)).toBe('signature_invalid');
    expect((await post('/chat-devices/packages', given(wire(vectors.package)))).status).toBe(200);
  });

  it('refuse a list that was changed, or that begins with a later entry', async () => {
    const [first = '', second = ''] = vectors.entries;
    const changed = Buffer.from(first, 'hex');
    const last = changed.length - 1;
    changed[last] = (changed[last] ?? 0) ^ 1;
    for (const entry of [changed.toString('base64url'), wire(second)]) {
      expect(await codeOf(await enter(entry))).toBe('signature_invalid');
    }
  });
});
