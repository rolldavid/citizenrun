import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { fixtureMe } from '@/lib/view-models/__fixtures__/common';
import { ChatsSecret } from '@/platform/passkey/chats-secret';
import { apiError, configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import type { ApiStub, StubReply } from '@/test/api-stub';
import { aSecret, MADE, passkeyFake, TOUCHED } from '@/test/platform/passkey';

import { createChatsWindow } from './chats-window';

const OWN = TOUCHED.credential.id;
const OTHER = 'YW5vdGhlcg';
const SOON = new Date(Date.now() + 600_000).toISOString();

/** The account's passkeys, as the server names them; a new one is among them once it was added. */
let passkeys: string[];
/** What the server says to a touch. */
let proof: StubReply;
/** What it refuses a challenge with, and a new passkey. */
let challenge: StubReply | null;
let addition: StubReply | null;
let stub: ApiStub;

const meUntil = (sensitiveActionsUntil: string) => {
  const me = fixtureMe();
  return { ...me, session: { ...me.session, sensitiveActionsUntil } };
};
const touches = (): (string[] | 'made')[] =>
  passkeyFake.calls.flatMap((call) =>
    call.op === 'touch' ? [call.passkeys] : call.op === 'make' ? ['made' as const] : [],
  );
const sentTo = (path: string): unknown[] =>
  stub.requests.filter((request) => request.path === path).map(({ body }) => body);

beforeEach(() => {
  passkeys = [OWN];
  proof = { kind: 'empty', status: 204 };
  challenge = null;
  addition = null;
  passkeyFake.support();
  stub = installApiStub([
    {
      method: 'POST',
      path: '/v1/auth/passkey/challenge',
      reply: () =>
        challenge ??
        json(200, {
          challenge: 'Y2hhbGxlbmdl',
          rpId: 'app.example.test',
          userHandle: 'aGFuZGxl',
          passkeys: passkeys.map((id) => ({ id, transports: ['internal'] })),
          expiresAt: SOON,
        }),
    },
    { method: 'POST', path: '/v1/auth/passkey/prove', reply: () => proof },
    {
      method: 'POST',
      path: '/v1/me/passkeys',
      reply: () => {
        if (addition !== null) return addition;
        passkeys = [...passkeys, MADE.credential.id];
        return { kind: 'empty', status: 204 };
      },
    },
  ]);
  configureTestApiClient();
});
afterEach(() => {
  passkeyFake.reset();
  vi.restoreAllMocks();
});

describe('opening the chats with a press', () => {
  it('proves the touch to the server, and gives its secret beside that', async () => {
    const answer = await createChatsWindow().open();
    if (answer.kind !== 'given') throw new Error('nothing was given');
    expect(answer.secret.take()).toEqual(aSecret());
    expect(sentTo('/v1/auth/passkey/prove')).toEqual([
      { challenge: 'Y2hhbGxlbmdl', credential: TOUCHED.credential },
    ]);
  });

  it('says what may help where the passkey gives nothing, and asks for the others next', async () => {
    passkeys = [OWN, OTHER];
    passkeyFake.scriptSecrets(null, null);
    passkeyFake.scriptTouches(TOUCHED, {
      ...TOUCHED,
      credential: { ...TOUCHED.credential, id: OTHER },
    });
    const chats = createChatsWindow();
    expect(await chats.open()).toEqual({ kind: 'cannotThis' });
    expect(await chats.open()).toEqual({ kind: 'cannotHere' });
    await chats.open();
    expect(touches()).toEqual([[OWN, OTHER], [OTHER], [OWN, OTHER]]);
    // A touch that opens nothing proves nothing either.
    expect(sentTo('/v1/auth/passkey/prove')).toHaveLength(1);
  });

  it('is closed with the window, and fails on everything else', async () => {
    const chats = createChatsWindow();
    passkeyFake.scriptTouches({ kind: 'closed' }, { kind: 'failed' });
    expect(await chats.open()).toEqual({ kind: 'closed' });
    await expect(chats.open()).rejects.toThrow('generic');
    proof = apiError(422, 'passkey_unknown');
    const drop = vi.spyOn(ChatsSecret.prototype, 'drop');
    await expect(chats.open()).rejects.toThrow('passkey_unknown');
    expect(drop).toHaveBeenCalledOnce();
  });

  it('opens no window for an account without a passkey', async () => {
    passkeys = [];
    await expect(createChatsWindow().open()).rejects.toThrow();
    expect(touches()).toEqual([]);
  });
});

describe('keeping the chats with a press', () => {
  it('takes the passkey the person signs in with, and makes no second one', async () => {
    expect(await createChatsWindow().keep(meUntil('2020-01-01T00:00:00.000Z'))).toMatchObject({
      kind: 'given',
    });
    expect(touches()).toEqual([[OWN]]);
  });

  it('makes one where there is none, in one step where the browser gives the secret with it', async () => {
    passkeys = [];
    passkeyFake.scriptMadeSecret(aSecret());
    expect(await createChatsWindow().keep(meUntil(SOON))).toMatchObject({ kind: 'given' });
    expect(touches()).toEqual(['made']);
    expect(sentTo('/v1/me/passkeys')).toEqual([
      { challenge: 'Y2hhbGxlbmdl', credential: MADE.credential, givesSecret: true },
    ]);
  });

  it('touches the new one where it gives the secret only then', async () => {
    passkeys = [];
    expect(await createChatsWindow().keep(meUntil(SOON))).toMatchObject({ kind: 'given' });
    expect(touches()).toEqual(['made', [MADE.credential.id]]);
  });

  it('makes one that can after one that gives nothing, and says so where none does', async () => {
    passkeys = [OTHER];
    passkeyFake.scriptTouches({
      ...TOUCHED,
      credential: { ...TOUCHED.credential, id: OTHER },
    });
    passkeyFake.scriptSecrets(null);
    passkeyFake.scriptMade({ ...MADE, givesSecret: false });
    const chats = createChatsWindow();
    expect(await chats.keep(meUntil(SOON))).toEqual({ kind: 'cannotThis' });
    expect(await chats.keep(meUntil(SOON))).toEqual({ kind: 'cannotHere' });
    // It makes no third.
    expect(await chats.keep(meUntil(SOON))).toEqual({ kind: 'cannotHere' });
    expect(touches()).toEqual([[OTHER], 'made']);
  });

  it('asks for a sign-in before it makes one, and opens no window', async () => {
    passkeys = [];
    expect(await createChatsWindow().keep(meUntil('2020-01-01T00:00:00.000Z'))).toEqual({
      kind: 'signInFirst',
      refusal: null,
    });
    expect(touches()).toEqual([]);
  });

  it('asks for a sign-in with an older way where the one at hand may add none, and hands nothing on', async () => {
    const refusal = { code: 'older_way_in_required', retryAfterSeconds: 86_400 };
    const first = { kind: 'signInFirst', refusal };
    passkeys = [];
    challenge = apiError(403, 'older_way_in_required', { retryAfterSeconds: 86_400 });
    const chats = createChatsWindow();
    expect(await chats.keep(meUntil(SOON))).toEqual(first);
    expect(touches()).toEqual([]);
    // The server may see it only as the new one is added.
    challenge = null;
    addition = apiError(403, 'older_way_in_required', { retryAfterSeconds: 86_400 });
    passkeyFake.scriptMadeSecret(aSecret());
    const drop = vi.spyOn(ChatsSecret.prototype, 'drop');
    expect(await chats.keep(meUntil(SOON))).toEqual(first);
    expect(drop).toHaveBeenCalledOnce();
    addition = null;
    passkeyFake.scriptMadeSecret(aSecret());
    expect(await chats.keep(meUntil(SOON))).toMatchObject({ kind: 'given' });
  });
});
