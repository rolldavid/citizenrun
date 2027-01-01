import { BRAND } from '@citizenrun/shared';
import { describe, expect, it, vi } from 'vitest';

import { phonePasskey } from './phone';
import type { PhoneWindows } from './phone';
import type { PasskeyRequest } from './types';

const REQUEST: PasskeyRequest = {
  challenge: 'Y2hhbGxlbmdl',
  rpId: 'app.example.test',
  userHandle: 'aGFuZGxl',
  passkeys: [{ id: 'a25vd24', transports: ['internal'] }],
};
const SECRET = 'the-secret-of-a-passkey';
const HELD = { type: 'asked', id: '00000000-0000-4000-8000-00000000000a' } as const;

/** An answer with the secret in every place where no answer may have it. */
const answer = (response: Record<string, unknown>): string =>
  JSON.stringify({
    id: 'dG91Y2hlZA',
    rawId: SECRET,
    type: 'public-key',
    authenticatorAttachment: SECRET,
    clientExtensionResults: { prf: { results: { first: SECRET } } },
    response: { clientDataJSON: 'Y2xpZW50', prf: SECRET, ...response },
  });
const TOUCHED = answer({ authenticatorData: 'ZGF0YQ', signature: 'c2ln' });
const MADE = answer({ attestationObject: 'YXR0' });

function phone(windows: Partial<PhoneWindows> = {}) {
  const ask = vi.fn<PhoneWindows['askPasskey']>(() =>
    Promise.resolve({ answer: TOUCHED, secret: HELD }),
  );
  const make = vi.fn<PhoneWindows['makePasskey']>(() =>
    Promise.resolve({ answer: MADE, secret: null, canGiveSecret: true }),
  );
  const forget = vi.fn<PhoneWindows['forgetPasskey']>(() => Promise.resolve());
  const all = { askPasskey: ask, makePasskey: make, forgetPasskey: forget, ...windows };
  return { ask, make, forget, passkey: phonePasskey(all) };
}

const refusing = (code: string) => () => Promise.reject(Object.assign(new Error(SECRET), { code }));

describe('a phone', () => {
  it('without the module offers none and asks nobody', async () => {
    const passkey = phonePasskey(null);
    expect(passkey.isSupported()).toBe(false);
    expect(await passkey.touch(REQUEST)).toEqual({ kind: 'failed' });
    expect(await passkey.makeForChats(REQUEST, null)).toEqual({ kind: 'failed' });
  });

  it('asks the module with the request alone: what is asked for the chats is asked there', async () => {
    const { ask, make, passkey } = phone();
    await passkey.touchForChats(REQUEST);
    await passkey.makeForChats(REQUEST, null);
    const known = [{ type: 'public-key', id: 'a25vd24', transports: ['internal'] }];
    expect(JSON.parse(ask.mock.calls[0]?.[0] ?? '')).toEqual({
      challenge: 'Y2hhbGxlbmdl',
      rpId: 'app.example.test',
      userVerification: 'required',
      allowCredentials: known,
    });
    const asked = JSON.parse(make.mock.calls[0]?.[0] ?? '') as Record<string, unknown>;
    expect(asked).toMatchObject({
      rp: { id: 'app.example.test', name: BRAND.displayName },
      user: { id: 'aGFuZGxl', name: BRAND.displayName, displayName: BRAND.displayName },
      excludeCredentials: known,
    });
    expect(asked).not.toHaveProperty('extensions');
  });

  it('gives the server the named fields alone, and the chats a name for the secret', async () => {
    const { passkey } = phone();
    const touched = await passkey.touchForChats(REQUEST);
    const made = await passkey.makeForChats(REQUEST, null);
    expect(JSON.stringify([touched, made])).not.toContain(SECRET);
    expect(touched).toMatchObject({
      kind: 'touched',
      credential: {
        id: 'dG91Y2hlZA',
        type: 'public-key',
        response: {
          clientDataJSON: 'Y2xpZW50',
          authenticatorData: 'ZGF0YQ',
          signature: 'c2ln',
          userHandle: null,
        },
      },
    });
    expect(made).toMatchObject({
      kind: 'made',
      credential: {
        response: { clientDataJSON: 'Y2xpZW50', attestationObject: 'YXR0', transports: [] },
      },
      givesSecret: true,
      secret: null,
    });
    if (touched.kind !== 'touched') throw new Error('not touched');
    expect(Object.keys(touched.credential.response).sort()).toEqual([
      'authenticatorData',
      'clientDataJSON',
      'signature',
      'userHandle',
    ]);
    expect(touched.secret?.take()).toEqual(HELD);
    expect(touched.secret?.take()).toBeNull();
  });

  it('knows whether the passkey is on another device, where the system says it', async () => {
    const where = async (attachment: unknown): Promise<unknown> => {
      const said = { ...(JSON.parse(TOUCHED) as object), authenticatorAttachment: attachment };
      const askPasskey = () => Promise.resolve({ answer: JSON.stringify(said), secret: HELD });
      const touched = await phone({ askPasskey }).passkey.touchForChats(REQUEST);
      return touched.kind === 'touched' ? touched.secret?.isFromElsewhere : touched.kind;
    };
    expect([await where('cross-platform'), await where('platform'), await where(null)]).toEqual([
      true,
      false,
      false,
    ]);
  });

  it('asks for a secret only for the chats', async () => {
    const { ask, make, passkey } = phone();
    await passkey.touch(REQUEST);
    await passkey.touchForChats(REQUEST);
    await passkey.make(REQUEST, null);
    await passkey.makeForChats(REQUEST, null);
    expect([...ask.mock.calls, ...make.mock.calls].map(([, isForChats]) => isForChats)).toEqual([
      false,
      true,
      false,
      true,
    ]);
  });

  it('has the module forget it once it is dropped, before or after it was taken', async () => {
    const { forget, passkey } = phone();
    const [dropped, taken] = [
      await passkey.touchForChats(REQUEST),
      await passkey.touchForChats(REQUEST),
    ];
    if (!('secret' in dropped) || !('secret' in taken)) throw new Error('no secret');
    dropped.secret?.drop();
    expect(taken.secret?.take()).toEqual(HELD);
    expect(forget).toHaveBeenCalledTimes(1);
    forget.mockRejectedValueOnce(new Error('no module'));
    taken.secret?.drop();
    expect(forget.mock.calls).toEqual([[HELD.id], [HELD.id]]);
  });

  it('drops the secret in the ordinary ways, should there be one', async () => {
    const { passkey, forget } = phone({
      makePasskey: () => Promise.resolve({ answer: MADE, secret: HELD, canGiveSecret: false }),
    });
    const answers = [await passkey.touch(REQUEST), await passkey.make(REQUEST, null)];
    for (const one of answers) expect(one).not.toHaveProperty('secret');
    expect(JSON.stringify(answers)).not.toContain(HELD.id);
    expect(forget).toHaveBeenCalledTimes(2);
    // The system says no more than that it does not know.
    expect(answers[1]).toMatchObject({ kind: 'made', givesSecret: null });
  });

  it.each([
    ['passkey_cancelled', 'closed', 'closed'],
    ['passkey_exists', 'failed', 'here'],
    ['passkey_unsupported', 'failed', 'failed'],
  ])('reads %s, and hands on nothing of the error', async (code, touched, made) => {
    const { passkey } = phone({ askPasskey: refusing(code), makePasskey: refusing(code) });
    expect(await passkey.touchForChats(REQUEST)).toEqual({ kind: touched });
    expect(await passkey.makeForChats(REQUEST, null)).toEqual({ kind: made });
  });

  it('fails on an answer that is none, and opens no window for a quiet look', async () => {
    const { ask, forget, passkey } = phone({
      makePasskey: () =>
        Promise.resolve({ answer: `{"id":"${SECRET}"}`, secret: HELD, canGiveSecret: true }),
    });
    expect(await passkey.makeForChats(REQUEST, null)).toEqual({ kind: 'failed' });
    expect(forget).toHaveBeenCalledWith(HELD.id);
    expect(await passkey.touch(REQUEST, { quietly: true })).toEqual({ kind: 'closed' });
    expect(ask).not.toHaveBeenCalled();
  });
});
