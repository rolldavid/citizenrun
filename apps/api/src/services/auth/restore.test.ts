import { ApiError, BRAND, RESTORE_KEY_RP_ID, createLogger } from '@citizenrun/shared';
import type { ErrorCode } from '@citizenrun/shared';
import { randomToken } from '@citizenrun/shared/crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { testApiEnv } from '../../testing/env.ts';
import {
  FIXTURE_CERT_FINGERPRINT,
  FIXTURE_UPLOAD_FINGERPRINT,
  FakeRestoreKey,
} from '../../testing/fakes/restore-key.ts';
import type { RestoreKeyTweaks } from '../../testing/fakes/restore-key.ts';
import { restoreKeyConfig, verifyNewRestoreKey, verifyRestoreSignature } from './restore.ts';
import type { RestoreKeyConfig } from './restore.ts';

const FLAG_USER_PRESENT = 0x01;
const FLAG_USER_VERIFIED = 0x04;
const RS256 = -257;
const OTHER_ORIGIN = `android:apk-key-hash:${'A'.repeat(43)}`;

function config(): RestoreKeyConfig {
  const made = restoreKeyConfig(
    testApiEnv({ ANDROID_CERT_FINGERPRINTS: FIXTURE_CERT_FINGERPRINT }),
  );
  if (made === null) {
    throw new Error('The fixture certificate did not configure restore keys.');
  }
  return made;
}

let logged: string[] = [];
const log = createLogger({ service: 'api', level: 'debug', sink: (line) => logged.push(line) });

beforeEach(() => {
  logged = [];
});

/** One warning naming no origin, key or nonce: the logger's own fields and the event. */
function expectOriginWarning(): void {
  expect(logged).toHaveLength(1);
  const line = JSON.parse(logged[0] ?? '') as Record<string, unknown>; // written by the logger above
  expect(line).toMatchObject({ level: 'warn', event: 'auth.restore_origin_not_accepted' });
  expect(Object.keys(line).sort()).toEqual(['event', 'level', 'service', 'time']);
}

async function codeOf(attempt: Promise<unknown>): Promise<ErrorCode | 'accepted'> {
  try {
    await attempt;
    return 'accepted';
  } catch (error) {
    if (error instanceof ApiError) {
      return error.code;
    }
    throw error;
  }
}

describe('restore key configuration', () => {
  it('names one origin per certificate and the brand domain as the relying party', () => {
    // The digest in hexadecimal, and the same 32 bytes in unpadded base64url.
    const made = restoreKeyConfig(
      testApiEnv({
        ANDROID_CERT_FINGERPRINTS: `${FIXTURE_CERT_FINGERPRINT},${FIXTURE_UPLOAD_FINGERPRINT}`,
      }),
    );
    expect(made).toEqual({
      rpId: BRAND.domain,
      origins: [
        'android:apk-key-hash:oaGhoaGhoaGhoaGhoaGhoaGhoaGhoaGhoaGhoaGhoaE',
        'android:apk-key-hash:srKysrKysrKysrKysrKysrKysrKysrKysrKysrKysrI',
      ],
    });
    expect(RESTORE_KEY_RP_ID).toBe(BRAND.domain);
  });

  it('is off without a certificate', () => {
    expect(restoreKeyConfig(testApiEnv({ ANDROID_CERT_FINGERPRINTS: undefined }))).toBeNull();
  });
});

describe('a new restore key', () => {
  async function outcome(tweaks: RestoreKeyTweaks): Promise<ErrorCode | 'accepted'> {
    const nonce = randomToken();
    const credential = new FakeRestoreKey().create(nonce, tweaks);
    return codeOf(verifyNewRestoreKey(config(), credential, nonce, log));
  }

  it('gives its id and a public key that checks its signatures', async () => {
    const key = new FakeRestoreKey();
    const nonce = randomToken();
    const made = await verifyNewRestoreKey(config(), key.create(nonce), nonce, log);
    expect(made.credentialId).toBe(key.id);
    const next = randomToken();
    await verifyRestoreSignature(config(), key.get(next), next, made.publicKey, log);
  });

  it('is accepted with user verification and without backup eligibility', async () => {
    expect(await outcome({ flags: FLAG_USER_PRESENT })).toBe('accepted');
    expect(await outcome({ flags: FLAG_USER_PRESENT | FLAG_USER_VERIFIED })).toBe('accepted');
  });

  it.each<[string, RestoreKeyTweaks, ErrorCode]>([
    ['another relying party', { rpId: 'example.test' }, 'identity_token_invalid'],
    ['a signature in place of a creation', { type: 'webauthn.get' }, 'identity_token_invalid'],
    ['another algorithm', { alg: RS256 }, 'identity_token_invalid'],
    ['no user presence', { flags: 0 }, 'identity_token_invalid'],
    ['another challenge', { challenge: randomToken() }, 'nonce_invalid'],
  ])('is refused with %s, from an accepted app signature or not', async (_name, tweaks, code) => {
    expect(await outcome(tweaks)).toBe(code);
    expect(await outcome({ ...tweaks, origin: OTHER_ORIGIN })).toBe(code);
    expect(logged).toEqual([]);
  });

  it('answers as unconfigured, with one warning, when only the app signature is not accepted', async () => {
    expect(await outcome({ origin: OTHER_ORIGIN })).toBe('provider_not_configured');
    expectOriginWarning();
  });

  it('is refused under an id that is not the one it was made with', async () => {
    const nonce = randomToken();
    const credential = { ...new FakeRestoreKey().create(nonce), id: new FakeRestoreKey().id };
    expect(await codeOf(verifyNewRestoreKey(config(), credential, nonce, log))).toBe(
      'identity_token_invalid',
    );
  });

  it('is refused when its parts are not what they should be', async () => {
    const nonce = randomToken();
    const credential = new FakeRestoreKey().create(nonce);
    for (const response of [
      { ...credential.response, clientDataJSON: 'AAAA' },
      { ...credential.response, attestationObject: 'AAAA' },
    ]) {
      expect(
        await codeOf(verifyNewRestoreKey(config(), { ...credential, response }, nonce, log)),
      ).toBe('identity_token_invalid');
    }
  });

  it('is refused with any attestation, and nothing is fetched', async () => {
    const fetched = vi.spyOn(globalThis, 'fetch');
    for (const fmt of ['packed', 'android-key', 'android-safetynet', 'tpm', 'apple', 'fido-u2f']) {
      expect(await outcome({ fmt }), fmt).toBe('identity_token_invalid');
    }
    expect(await outcome({})).toBe('accepted');
    expect(fetched).not.toHaveBeenCalled();
    fetched.mockRestore();
  });
});

describe('a restore signature', () => {
  async function outcome(tweaks: RestoreKeyTweaks): Promise<ErrorCode | 'accepted'> {
    const key = new FakeRestoreKey();
    const first = randomToken();
    const { publicKey } = await verifyNewRestoreKey(config(), key.create(first), first, log);
    const nonce = randomToken();
    return codeOf(verifyRestoreSignature(config(), key.get(nonce, tweaks), nonce, publicKey, log));
  }

  it('is accepted from the app', async () => {
    expect(await outcome({})).toBe('accepted');
    expect(logged).toEqual([]);
  });

  it('is refused when the origin was changed after it was signed', async () => {
    const key = new FakeRestoreKey();
    const first = randomToken();
    const { publicKey } = await verifyNewRestoreKey(config(), key.create(first), first, log);
    const nonce = randomToken();
    const signed = key.get(nonce);
    const { clientDataJSON } = key.get(nonce, { origin: OTHER_ORIGIN }).response;
    const forged = { ...signed, response: { ...signed.response, clientDataJSON } };
    expect(await codeOf(verifyRestoreSignature(config(), forged, nonce, publicKey, log))).toBe(
      'identity_token_invalid',
    );
    expect(logged).toEqual([]);
  });

  it.each<[string, RestoreKeyTweaks, ErrorCode]>([
    ['another relying party', { rpId: 'example.test' }, 'identity_token_invalid'],
    ['a creation in place of a signature', { type: 'webauthn.create' }, 'identity_token_invalid'],
    ['another key', { signer: new FakeRestoreKey() }, 'identity_token_invalid'],
    ['no user presence', { flags: 0 }, 'identity_token_invalid'],
    ['another challenge', { challenge: randomToken() }, 'nonce_invalid'],
  ])('is refused with %s, from an accepted app signature or not', async (_name, tweaks, code) => {
    expect(await outcome(tweaks)).toBe(code);
    expect(await outcome({ ...tweaks, origin: OTHER_ORIGIN })).toBe(code);
    expect(logged).toEqual([]);
  });

  it('answers as unconfigured, with one warning, when only the app signature is not accepted', async () => {
    expect(await outcome({ origin: OTHER_ORIGIN })).toBe('provider_not_configured');
    expectOriginWarning();
  });
});
