import { beforeEach, describe, expect, it } from 'vitest';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { findTextInTables } from '../../testing/find-in-tables.ts';
import { expectError, passkeyChallenge, postAs } from '../../testing/passkeys.ts';

let testApp: TestApp;

beforeEach(async () => {
  testApp = await createTestApp();
});

describe('POST /v1/auth/passkey/challenge', () => {
  it('answers a random handle for a sign-up and stores only the hash of the challenge', async () => {
    const asked = await passkeyChallenge(testApp, 'sign_up');
    expect(asked).toEqual({
      challenge: expect.stringMatching(/^[A-Za-z0-9_-]{43}$/),
      rpId: new URL(testApp.deps.env.PUBLIC_URL).hostname,
      userHandle: expect.stringMatching(/^[A-Za-z0-9_-]{43}$/),
      passkeys: [],
      expiresAt: expect.any(String),
    });
    expect(await findTextInTables(testApp.deps.db, asked.challenge)).toEqual([]);
    expect((await passkeyChallenge(testApp, 'sign_up')).userHandle).not.toBe(asked.userHandle);
    expect((await passkeyChallenge(testApp, 'sign_in')).userHandle).toBeNull();
  });

  it('needs a session to add or to prove', async () => {
    for (const purpose of ['add', 'prove', 'wait']) {
      const path = '/v1/auth/passkey/challenge';
      await expectError(await postAs(testApp, path, null, { purpose }), 'unauthenticated');
    }
  });
});
