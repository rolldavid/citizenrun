import { BRAND } from '@citizenrun/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type * as WebIndex from './index.web';
import type { PasskeyRequest } from './types';

const REQUEST: PasskeyRequest = {
  challenge: 'Y2hhbGxlbmdl',
  rpId: 'app.example.test',
  userHandle: 'aGFuZGxl',
  passkeys: [],
};
const KNOWN = [{ id: 'a25vd24', transports: ['internal', 'hybrid'] }];

const bytes = (text: string): ArrayBuffer => new TextEncoder().encode(text).buffer;
const read = (source: unknown): string => new TextDecoder().decode(source as ArrayBuffer);

/** As much of the browser's class as the module and `instanceof` need. */
class Credential {
  static getClientCapabilities?: () => Promise<Record<string, boolean>>;
  static signalUnknownCredential?: (options: unknown) => Promise<void>;
  static signalCurrentUserDetails?: (options: unknown) => Promise<void>;
  readonly type = 'public-key';
  readonly id: string;
  readonly response: Record<string, unknown>;
  readonly #extensions: Record<string, unknown>;
  constructor(
    id: string,
    response: Record<string, unknown>,
    extensions: Record<string, unknown> = {},
  ) {
    this.id = id;
    this.response = response;
    this.#extensions = extensions;
  }
  getClientExtensionResults(): Record<string, unknown> {
    return this.#extensions;
  }
}

const create = vi.fn<(options: CredentialCreationOptions) => Promise<Credential | null>>();
const get =
  vi.fn<(options: CredentialRequestOptions & { uiMode?: string }) => Promise<Credential | null>>();

/** A fresh module on a browser with passkeys. */
async function load() {
  vi.resetModules();
  return (await vi.importActual<typeof WebIndex>('./index.web')).passkey;
}

function made(extensions?: Record<string, unknown>): Credential {
  return new Credential(
    'bmV3',
    {
      clientDataJSON: bytes('client'),
      attestationObject: bytes('attestation'),
      getTransports: () => ['internal'],
    },
    extensions,
  );
}

function touched(userHandle: ArrayBuffer | null, extensions?: Record<string, unknown>): Credential {
  return new Credential(
    'dG91Y2hlZA',
    {
      clientDataJSON: bytes('client'),
      authenticatorData: bytes('data'),
      signature: bytes('signature'),
      userHandle,
    },
    extensions,
  );
}

const refusal = (name: string): DOMException => new DOMException('fixture', name);

beforeEach(() => {
  create.mockReset();
  get.mockReset();
  delete Credential.getClientCapabilities;
  delete Credential.signalUnknownCredential;
  delete Credential.signalCurrentUserDetails;
  vi.stubGlobal('window', { PublicKeyCredential: Credential });
  vi.stubGlobal('PublicKeyCredential', Credential);
  vi.stubGlobal('navigator', { credentials: { create, get } });
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe('a browser', () => {
  it('without passkeys is asked for none', async () => {
    vi.stubGlobal('window', {});
    const passkey = await load();
    expect(passkey.isSupported()).toBe(false);
    await passkey.prepare();
    expect(passkey.looksQuietly()).toBe(false);
    expect(await passkey.make(REQUEST, null)).toEqual({ kind: 'failed' });
    expect(await passkey.touch(REQUEST)).toEqual({ kind: 'failed' });
    expect(create).not.toHaveBeenCalled();
    expect(get).not.toHaveBeenCalled();
  });

  it.each([
    ['says so', () => Promise.resolve({ immediateGet: true }), true],
    ['says not', () => Promise.resolve({ conditionalGet: true }), false],
    ['does not answer', () => Promise.reject(refusal('NotSupportedError')), false],
    ['has no way to say', undefined, false],
  ])('looks quietly where it %s', async (_name, capabilities, looks) => {
    if (capabilities !== undefined) Credential.getClientCapabilities = capabilities;
    const passkey = await load();
    expect(passkey.looksQuietly()).toBe(false);
    await passkey.prepare();
    expect(passkey.looksQuietly()).toBe(looks);
  });
});

describe('making a passkey', () => {
  it('asks for one that needs the person, is found without a name, and says nothing of them', async () => {
    create.mockResolvedValue(made({ prf: { enabled: true } }));
    const passkey = await load();
    await passkey.make({ ...REQUEST, passkeys: KNOWN }, null);
    const asked = create.mock.calls[0]?.[0].publicKey;
    if (asked === undefined) throw new Error('nothing was asked');
    const { challenge, user, excludeCredentials, ...rest } = asked;
    expect(read(challenge)).toBe('challenge');
    expect([read(user.id), user.name, user.displayName]).toEqual([
      'handle',
      BRAND.displayName,
      BRAND.displayName,
    ]);
    expect(excludeCredentials?.map(({ id, transports }) => [read(id), transports])).toEqual([
      ['known', ['internal', 'hybrid']],
    ]);
    expect(rest).toEqual({
      rp: { id: 'app.example.test', name: BRAND.displayName },
      pubKeyCredParams: [
        { type: 'public-key', alg: -7 },
        { type: 'public-key', alg: -257 },
      ],
      authenticatorSelection: {
        residentKey: 'required',
        requireResidentKey: true,
        userVerification: 'required',
      },
      attestation: 'none',
      extensions: { prf: {} },
    });
  });

  it('lists it under the username of a person who has one', async () => {
    create.mockResolvedValue(made());
    await (await load()).make(REQUEST, 'fixture_person');
    expect(create.mock.calls[0]?.[0].publicKey?.user).toMatchObject({
      name: 'fixture_person',
      displayName: 'fixture_person',
    });
  });

  it.each([
    [{ prf: { enabled: true } }, true],
    [{ prf: { enabled: false } }, false],
    [{}, null],
  ])('keeps whether it could give a secret: %o', async (extensions, givesSecret) => {
    create.mockResolvedValue(made(extensions));
    expect(await (await load()).make(REQUEST, null)).toMatchObject({ kind: 'made', givesSecret });
  });

  it.each([
    ['NotAllowedError', 'closed'],
    ['AbortError', 'closed'],
    ['InvalidStateError', 'here'],
    ['SecurityError', 'failed'],
  ])('reads %s as %s', async (name, kind) => {
    create.mockRejectedValue(refusal(name));
    expect(await (await load()).make(REQUEST, null)).toEqual({ kind });
  });
});

describe('touching a passkey', () => {
  it('names none where the server names none, and those it names', async () => {
    get.mockResolvedValue(touched(bytes('handle')));
    const passkey = await load();
    await passkey.touch(REQUEST);
    await passkey.touch({ ...REQUEST, passkeys: KNOWN });
    const [first, second] = get.mock.calls.map(([options]) => options);
    expect(first).toEqual({
      publicKey: {
        challenge: expect.anything() as unknown,
        rpId: 'app.example.test',
        userVerification: 'required',
      },
    });
    expect(second?.publicKey?.allowCredentials?.map(({ id }) => read(id))).toEqual(['known']);
  });

  it('looks quietly without a word where nothing is found', async () => {
    const passkey = await load();
    for (const name of ['NotAllowedError', 'TypeError']) {
      get.mockRejectedValueOnce(refusal(name));
      expect(await passkey.touch(REQUEST, { quietly: true })).toEqual({ kind: 'closed' });
    }
    expect(get.mock.calls.map(([options]) => options.uiMode)).toEqual(['immediate', 'immediate']);
    get.mockRejectedValueOnce(refusal('SecurityError'));
    expect(await passkey.touch(REQUEST)).toEqual({ kind: 'failed' });
    expect(get.mock.calls[2]?.[0]).not.toHaveProperty('uiMode');
  });
});

// D-1232: an answer is built from named members, so what an extension says stays here.
describe('what leaves the module', () => {
  const secret = { prf: { enabled: true, results: { first: bytes('the secret of a passkey') } } };

  it('has the members the server takes and no others, whatever the browser answered', async () => {
    create.mockResolvedValue(made(secret));
    get.mockResolvedValue(touched(bytes('handle'), secret));
    const passkey = await load();
    expect(await passkey.make(REQUEST, null)).toEqual({
      kind: 'made',
      credential: {
        id: 'bmV3',
        type: 'public-key',
        response: {
          clientDataJSON: 'Y2xpZW50',
          attestationObject: 'YXR0ZXN0YXRpb24',
          transports: ['internal'],
        },
      },
      givesSecret: true,
    });
    expect(await passkey.touch(REQUEST)).toEqual({
      kind: 'touched',
      credential: {
        id: 'dG91Y2hlZA',
        type: 'public-key',
        response: {
          clientDataJSON: 'Y2xpZW50',
          authenticatorData: 'ZGF0YQ',
          signature: 'c2lnbmF0dXJl',
          userHandle: 'aGFuZGxl',
        },
      },
    });
  });
});

describe('the password manager', () => {
  it('hears of a passkey without an account, and of a username', async () => {
    const unknown = vi.fn(() => Promise.resolve());
    const details = vi.fn(() => Promise.reject(refusal('SecurityError')));
    Credential.signalUnknownCredential = unknown;
    Credential.signalCurrentUserDetails = details;
    const passkey = await load();
    passkey.forget('app.example.test', 'dG91Y2hlZA');
    passkey.nameIs({ rpId: 'app.example.test', userHandle: 'aGFuZGxl' }, 'fixture_person');
    await Promise.resolve();
    expect(unknown).toHaveBeenCalledWith({
      rpId: 'app.example.test',
      credentialId: 'dG91Y2hlZA',
    });
    expect(details).toHaveBeenCalledWith({
      rpId: 'app.example.test',
      userId: 'aGFuZGxl',
      name: 'fixture_person',
      displayName: 'fixture_person',
    });
  });

  it('is not told where the browser cannot', async () => {
    const passkey = await load();
    expect(() => {
      passkey.forget('app.example.test', 'dG91Y2hlZA');
      passkey.nameIs({ rpId: 'app.example.test', userHandle: 'aGFuZGxl' }, 'fixture_person');
    }).not.toThrow();
  });
});
