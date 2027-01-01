import { PASSKEY_PRF_SALT } from '@citizenrun/messaging/protected';
import { BRAND } from '@citizenrun/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { CHATS_INPUT, SECRET_KEPT_MS } from './chats-secret';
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

/** The page, as far as the module hears of it. */
let page: EventTarget;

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
  page = Object.assign(new EventTarget(), { PublicKeyCredential: Credential });
  vi.stubGlobal('window', page);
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

describe('the secret of the private chats', () => {
  const given = (): Uint8Array<ArrayBuffer> =>
    Uint8Array.from({ length: 32 }, (_, index) => 200 + (index % 50));
  const giving = (first: unknown): Record<string, unknown> => ({
    prf: { enabled: true, results: { first } },
  });
  const ASKED = {
    prf: { eval: { first: new TextEncoder().encode('protected-chat recovery v1') } },
  };

  it('is asked for with the input of the encryption, and by these two alone', async () => {
    expect(CHATS_INPUT).toBe(PASSKEY_PRF_SALT);
    create.mockResolvedValue(made());
    get.mockResolvedValue(touched(null));
    const passkey = await load();
    await passkey.make(REQUEST, null);
    await passkey.makeForChats(REQUEST, null);
    await passkey.touch(REQUEST);
    await passkey.touchForChats(REQUEST);
    expect(create.mock.calls.map(([options]) => options.publicKey?.extensions)).toEqual([
      { prf: {} },
      ASKED,
    ]);
    expect(get.mock.calls.map(([options]) => options.publicKey?.extensions)).toEqual([
      undefined,
      ASKED,
    ]);
  });

  it('comes beside the answer for the server, is given once, and is in nothing that is written', async () => {
    create.mockResolvedValue(made(giving(given().buffer)));
    get.mockResolvedValue(touched(bytes('handle'), giving(given())));
    const passkey = await load();
    const answers = [
      await passkey.makeForChats(REQUEST, null),
      await passkey.touchForChats(REQUEST),
    ];
    for (const [index, answer] of answers.entries()) {
      if (!('secret' in answer) || answer.secret === null) throw new Error('no secret');
      const { secret, credential } = answer;
      expect(JSON.stringify(credential)).not.toMatch(/prf|secret/);
      expect(JSON.stringify(answer)).toContain('"secret":{}');
      expect(JSON.stringify(Object.getOwnPropertyDescriptors(secret))).not.toContain('200');
      expect(structuredClone(secret)).toEqual({});
      expect(secret.take()).toEqual({
        type: 'prf',
        credential: index === 0 ? 'bmV3' : 'dG91Y2hlZA',
        output: given(),
      });
      expect(secret.take()).toBeNull();
    }
  });

  it('says whether the passkey is on another device, and how long it is good for', async () => {
    vi.useFakeTimers();
    try {
      for (const [attachment, isFromElsewhere] of [
        ['cross-platform', true],
        ['platform', false],
        [null, false],
      ] as const) {
        get.mockResolvedValue(
          Object.assign(touched(null, giving(given())), { authenticatorAttachment: attachment }),
        );
        const answer = await (await load()).touchForChats(REQUEST);
        if (answer.kind !== 'touched' || answer.secret === null) throw new Error('no secret');
        const { secret } = answer;
        expect(secret.isFromElsewhere).toBe(isFromElsewhere);
        vi.advanceTimersByTime(1_000);
        expect(secret.leftMs).toBe(SECRET_KEPT_MS - 1_000);
        secret.take();
        expect(secret.leftMs).toBe(0);
      }
    } finally {
      vi.useRealTimers();
    }
  });

  it('is wiped where the browser had it, and where nobody took it in time', async () => {
    vi.useFakeTimers();
    try {
      const there = given();
      get.mockResolvedValue(touched(null, giving(there)));
      const answer = await (await load()).touchForChats(REQUEST);
      expect([...there]).toEqual(Array(32).fill(0));
      if (answer.kind !== 'touched' || answer.secret === null) throw new Error('no secret');
      vi.advanceTimersByTime(SECRET_KEPT_MS);
      expect(answer.secret.take()).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([
    ['gives none', {}],
    ['says that it can, and gives none yet', { prf: { enabled: true } }],
    ['gives something else', giving(new Uint8Array(16))],
  ])(
    'is null where the passkey %s, and signing in works all the same',
    async (_name, extensions) => {
      get.mockResolvedValue(touched(null, extensions));
      create.mockResolvedValue(made(extensions));
      const passkey = await load();
      expect(await passkey.touchForChats(REQUEST)).toMatchObject({ kind: 'touched', secret: null });
      expect(await passkey.makeForChats(REQUEST, null)).toMatchObject({
        kind: 'made',
        secret: null,
      });
    },
  );

  it('is null where the password manager fails to say what it gave, and signing in works', async () => {
    const odd = (credential: Credential): Credential =>
      Object.assign(credential, {
        getClientExtensionResults: () => {
          throw refusal('NotReadableError');
        },
      });
    get.mockResolvedValue(odd(touched(null)));
    create.mockResolvedValue(odd(made()));
    const passkey = await load();
    expect(await passkey.touchForChats(REQUEST)).toMatchObject({ kind: 'touched', secret: null });
    const none = { kind: 'made', givesSecret: null };
    expect(await passkey.makeForChats(REQUEST, null)).toMatchObject({ ...none, secret: null });
    expect(await passkey.make(REQUEST, null)).toMatchObject(none);
  });

  it('is too old for a page that stood still, whose clocks for it did not run', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      get.mockImplementation(() => Promise.resolve(touched(null, giving(given()))));
      const passkey = await load();
      const now = Date.now();
      const taken = [];
      for (const later of [SECRET_KEPT_MS - 1, SECRET_KEPT_MS, -1]) {
        vi.setSystemTime(now);
        const answer = await passkey.touchForChats(REQUEST);
        vi.setSystemTime(now + later);
        taken.push(answer.kind === 'touched' && answer.secret?.take() !== null);
      }
      expect(taken).toEqual([true, false, false]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('is dropped as the page goes, also where the browser keeps the page', async () => {
    get.mockResolvedValue(touched(null, giving(given())));
    const answer = await (await load()).touchForChats(REQUEST);
    page.dispatchEvent(new Event('pagehide'));
    expect(answer.kind === 'touched' && answer.secret?.take()).toBeNull();
  });

  it.each(['clientDataJSON', 'authenticatorData', 'signature', 'userHandle'])(
    'sends nothing where the passkey wrote it into %s as well',
    async (field) => {
      const answer = touched(bytes('handle'), giving(given()));
      answer.response[field] = Uint8Array.from([1, 2, ...given(), 3]).buffer;
      get.mockResolvedValue(answer);
      expect(await (await load()).touchForChats(REQUEST)).toEqual({ kind: 'failed' });
    },
  );

  it.each(['clientDataJSON', 'attestationObject'])(
    'sends nothing of a new passkey that wrote it into %s as well',
    async (field) => {
      const answer = made(giving(given()));
      answer.response[field] = Uint8Array.from([...given()]).buffer;
      create.mockResolvedValue(answer);
      expect(await (await load()).makeForChats(REQUEST, null)).toEqual({ kind: 'failed' });
    },
  );

  it('is dropped by the ordinary ways, whatever the browser gives', async () => {
    create.mockResolvedValue(made(giving(given())));
    get.mockResolvedValue(touched(null, giving(given())));
    const passkey = await load();
    expect(await passkey.make(REQUEST, null)).not.toHaveProperty('secret');
    expect(await passkey.touch(REQUEST)).not.toHaveProperty('secret');
  });

  it('closes and fails like the ordinary ways', async () => {
    get.mockRejectedValue(refusal('NotAllowedError'));
    create.mockRejectedValue(refusal('InvalidStateError'));
    const passkey = await load();
    expect(await passkey.touchForChats(REQUEST)).toEqual({ kind: 'closed' });
    expect(await passkey.makeForChats(REQUEST, null)).toEqual({ kind: 'here' });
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
