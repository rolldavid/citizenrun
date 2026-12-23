import { beforeEach, describe, expect, it, vi } from 'vitest';

import type * as NativeIndex from './index.native';
import type * as WebIndex from './index.web';
import { toBase64Url } from './request-json';

const CHALLENGE = 'A'.repeat(43);
const RP_ID = 'example.test';
const PROVIDER_ERROR = { kind: 'failed', code: 'restore_key.provider_error' };

const lib = vi.hoisted(() => {
  const module = {
    supported: true,
    create: vi.fn<(requestJson: string) => Promise<unknown>>(),
    get: vi.fn<(requestJson: string) => Promise<unknown>>(),
    clear: vi.fn<() => Promise<unknown>>(),
    isRegistered: vi.fn<() => boolean>(),
    setRegistered: vi.fn<(registered: boolean) => void>(),
    isClearPending: vi.fn<() => boolean>(),
    isGivenUp: vi.fn<() => boolean>(),
    setGivenUp: vi.fn<(givenUp: boolean) => void>(),
  };
  const state: { linked: boolean; names: string[]; fill: number | null } = {
    linked: true,
    names: [],
    fill: 0,
  };
  return { module, state };
});

vi.mock('expo', () => ({
  requireOptionalNativeModule: (name: string) => {
    lib.state.names.push(name);
    return lib.state.linked ? lib.module : null;
  },
}));

// Each call fills with the next byte value, so two random values are never equal by accident.
vi.mock('expo-crypto', () => ({
  getRandomValues: (bytes: Uint8Array) => {
    if (lib.state.fill === null) {
      throw new Error('no randomness');
    }
    lib.state.fill += 1;
    return bytes.fill(lib.state.fill);
  },
}));

async function load() {
  vi.resetModules();
  return (await vi.importActual<typeof NativeIndex>('./index.native')).restoreKey;
}

function sentTo(method: 'create' | 'get'): unknown {
  return JSON.parse(lib.module[method].mock.calls[0]?.[0] ?? 'null');
}

beforeEach(() => {
  vi.resetAllMocks();
  lib.module.supported = true;
  lib.state.linked = true;
  lib.state.names.length = 0;
  lib.state.fill = 0;
});

describe('restore key on Android', () => {
  it('create sends the options and no personal value', async () => {
    lib.module.create.mockResolvedValue({
      kind: 'created',
      responseJson: '{"id":"x"}',
      cloudBackup: false,
    });
    const restoreKey = await load();
    expect(restoreKey.supported).toBe(true);
    expect(lib.state.names).toEqual(['RestoreCredentials']);
    await expect(restoreKey.create({ challenge: CHALLENGE, rpId: RP_ID })).resolves.toEqual({
      kind: 'created',
      responseJson: '{"id":"x"}',
      cloudBackup: false,
    });
    expect(sentTo('create')).toEqual({
      challenge: CHALLENGE,
      rp: { id: RP_ID, name: expect.any(String) as string },
      user: {
        id: toBase64Url(new Uint8Array(32).fill(1)),
        name: 'account',
        displayName: 'account',
      },
      pubKeyCredParams: [{ type: 'public-key', alg: -7 }],
      attestation: 'none',
      authenticatorSelection: {
        requireResidentKey: true,
        residentKey: 'required',
        userVerification: 'discouraged',
      },
    });
  });

  it('get sends the challenge and answers the assertion', async () => {
    lib.module.get.mockResolvedValue({ kind: 'found', responseJson: '{"id":"y"}' });
    const restoreKey = await load();
    await expect(restoreKey.get({ challenge: CHALLENGE, rpId: RP_ID })).resolves.toEqual({
      kind: 'found',
      responseJson: '{"id":"y"}',
    });
    expect(sentTo('get')).toEqual({
      challenge: CHALLENGE,
      rpId: RP_ID,
      allowCredentials: [],
      userVerification: 'discouraged',
    });
  });

  it('probe signs a challenge of its own and drops the response', async () => {
    lib.module.get.mockResolvedValue({ kind: 'found', responseJson: '{"id":"y"}' });
    const restoreKey = await load();
    await expect(restoreKey.probe(RP_ID)).resolves.toEqual({ kind: 'found' });
    expect(sentTo('get')).toMatchObject({
      challenge: toBase64Url(new Uint8Array(32).fill(1)),
      rpId: RP_ID,
    });
    lib.module.get.mockResolvedValue({ kind: 'none' });
    await expect(restoreKey.probe(RP_ID)).resolves.toEqual({ kind: 'none' });
  });

  it.each([
    ['invalid_request', 'restore_key.invalid_request'],
    ['clear_pending', 'restore_key.clear_pending'],
    ['timeout', 'restore_key.timeout'],
    ['provider_error', 'restore_key.provider_error'],
    ['something new', 'restore_key.provider_error'],
  ])('the native reason %s is %s', async (reason, code) => {
    const restoreKey = await load();
    const answer = { kind: 'failed', reason };
    lib.module.create.mockResolvedValue(answer);
    lib.module.get.mockResolvedValue(answer);
    lib.module.clear.mockResolvedValue(answer);
    const failed = { kind: 'failed', code };
    const request = { challenge: CHALLENGE, rpId: RP_ID };
    await expect(restoreKey.create(request)).resolves.toEqual(failed);
    await expect(restoreKey.get(request)).resolves.toEqual(failed);
    await expect(restoreKey.probe(RP_ID)).resolves.toEqual(failed);
    await expect(restoreKey.clear()).resolves.toEqual(failed);
  });

  it('a rejected, malformed or misplaced answer is a provider error and never rejects', async () => {
    const restoreKey = await load();
    const request = { challenge: CHALLENGE, rpId: RP_ID };
    lib.module.create.mockRejectedValue(new Error('library text'));
    await expect(restoreKey.create(request)).resolves.toEqual(PROVIDER_ERROR);
    for (const answer of [null, 'created', {}, { kind: 'created' }, { kind: 'cleared' }]) {
      lib.module.create.mockResolvedValue(answer);
      lib.module.get.mockResolvedValue(answer);
      await expect(restoreKey.create(request)).resolves.toEqual(PROVIDER_ERROR);
      await expect(restoreKey.get(request)).resolves.toEqual(PROVIDER_ERROR);
    }
    lib.state.fill = null;
    await expect(restoreKey.create(request)).resolves.toEqual(PROVIDER_ERROR);
    await expect(restoreKey.probe(RP_ID)).resolves.toEqual(PROVIDER_ERROR);
  });

  it.each([
    { challenge: '', rpId: RP_ID },
    { challenge: 'A'.repeat(42), rpId: RP_ID },
    { challenge: `${'A'.repeat(42)}=`, rpId: RP_ID },
    { challenge: CHALLENGE, rpId: '' },
  ])('the request $challenge for "$rpId" never reaches Play services', async (request) => {
    const restoreKey = await load();
    const refused = { kind: 'failed', code: 'restore_key.invalid_request' };
    await expect(restoreKey.create(request)).resolves.toEqual(refused);
    await expect(restoreKey.get(request)).resolves.toEqual(refused);
    if (request.rpId === '') {
      await expect(restoreKey.probe(request.rpId)).resolves.toEqual(refused);
    }
    expect(lib.module.create).not.toHaveBeenCalled();
    expect(lib.module.get).not.toHaveBeenCalled();
  });

  it('clear and the marks reach the native module', async () => {
    const restoreKey = await load();
    lib.module.clear.mockResolvedValue({ kind: 'cleared' });
    await expect(restoreKey.clear()).resolves.toEqual({ kind: 'cleared' });
    lib.module.isRegistered.mockReturnValue(true);
    lib.module.isClearPending.mockReturnValue(false);
    expect(restoreKey.isRegistered()).toBe(true);
    expect(restoreKey.isClearPending()).toBe(false);
    restoreKey.setRegistered(true);
    expect(lib.module.setRegistered).toHaveBeenCalledExactlyOnceWith(true);
    lib.module.isGivenUp.mockReturnValue(true);
    expect(restoreKey.isGivenUp()).toBe(true);
    restoreKey.setGivenUp(true);
    expect(lib.module.setGivenUp).toHaveBeenCalledExactlyOnceWith(true);
  });

  it('marks that cannot be read block a restore and throw nothing', async () => {
    const restoreKey = await load();
    const broken = () => {
      throw new Error('library text');
    };
    lib.module.isRegistered.mockImplementation(broken);
    lib.module.isClearPending.mockImplementation(broken);
    lib.module.setRegistered.mockImplementation(broken);
    lib.module.isGivenUp.mockImplementation(broken);
    lib.module.setGivenUp.mockImplementation(broken);
    expect(restoreKey.isRegistered()).toBe(false);
    expect(restoreKey.isClearPending()).toBe(true);
    expect(restoreKey.isGivenUp()).toBe(false);
    expect(() => {
      restoreKey.setRegistered(true);
      restoreKey.setGivenUp(true);
    }).not.toThrow();
  });
});

describe('restore key where there is none', () => {
  async function expectNothing(restoreKey: typeof NativeIndex.restoreKey): Promise<void> {
    const unsupported = { kind: 'unsupported' };
    const request = { challenge: CHALLENGE, rpId: RP_ID };
    expect(restoreKey.supported).toBe(false);
    await expect(restoreKey.probe(RP_ID)).resolves.toEqual(unsupported);
    await expect(restoreKey.create(request)).resolves.toEqual(unsupported);
    await expect(restoreKey.get(request)).resolves.toEqual(unsupported);
    await expect(restoreKey.clear()).resolves.toEqual(unsupported);
    restoreKey.setRegistered(true);
    expect(restoreKey.isRegistered()).toBe(false);
    expect(restoreKey.isClearPending()).toBe(false);
    restoreKey.setGivenUp(true);
    expect(restoreKey.isGivenUp()).toBe(false);
    for (const method of ['create', 'get', 'clear', 'setRegistered', 'setGivenUp'] as const) {
      expect(lib.module[method]).not.toHaveBeenCalled();
    }
  }

  it('iOS has no native module', async () => {
    lib.state.linked = false;
    await expectNothing(await load());
  });

  it('Android before 9 has the module and no restore keys', async () => {
    lib.module.supported = false;
    await expectNothing(await load());
  });

  it('the web does nothing', async () => {
    const web = await vi.importActual<typeof WebIndex>('./index.web');
    await expectNothing(web.restoreKey);
  });
});

describe('toBase64Url', () => {
  it('writes unpadded base64url for every remainder', () => {
    const bytes = (...values: number[]) => new Uint8Array(values);
    expect(toBase64Url(bytes())).toBe('');
    expect(toBase64Url(bytes(255))).toBe('_w');
    expect(toBase64Url(bytes(255, 239))).toBe('_-8');
    expect(toBase64Url(bytes(77, 97, 110))).toBe('TWFu');
    expect(toBase64Url(new Uint8Array(32))).toBe(CHALLENGE);
  });
});
