import { ApiError, BRAND, RESTORE_KEY_RP_ID } from '@citizenrun/shared';
import type { ErrorCode } from '@citizenrun/shared';
import { randomToken } from '@citizenrun/shared/crypto';
import { describe, expect, it, vi } from 'vitest';
import { testApiEnv } from '../../testing/env.ts';
import {
  FIXTURE_CERT_FINGERPRINT,
  FIXTURE_UPLOAD_FINGERPRINT,
  FakeRestoreKey,
  apkOrigin,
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
    return codeOf(verifyNewRestoreKey(config(), credential, nonce));
  }

  it('gives its id and a public key that checks its signatures', async () => {
    const key = new FakeRestoreKey();
    const nonce = randomToken();
    const made = await verifyNewRestoreKey(config(), key.create(nonce), nonce);
    expect(made.credentialId).toBe(key.id);
    const next = randomToken();
    await verifyRestoreSignature(config(), key.get(next), next, made.publicKey);
  });

  it('is accepted with user verification and without backup eligibility', async () => {
    expect(await outcome({ flags: FLAG_USER_PRESENT })).toBe('accepted');
    expect(await outcome({ flags: FLAG_USER_PRESENT | FLAG_USER_VERIFIED })).toBe('accepted');
  });

  it.each<[string, RestoreKeyTweaks, ErrorCode]>([
    ['another app signature', { origin: OTHER_ORIGIN }, 'identity_token_invalid'],
    ['a web origin', { origin: 'https://app.example.test' }, 'identity_token_invalid'],
    ['another relying party', { rpId: 'example.test' }, 'identity_token_invalid'],
    ['a signature in place of a creation', { type: 'webauthn.get' }, 'identity_token_invalid'],
    ['another algorithm', { alg: RS256 }, 'identity_token_invalid'],
    ['no user presence', { flags: 0 }, 'identity_token_invalid'],
    ['another challenge', { challenge: randomToken() }, 'nonce_invalid'],
  ])('is refused with %s', async (_name, tweaks, code) => {
    expect(await outcome(tweaks)).toBe(code);
  });

  it('is refused under an id that is not the one it was made with', async () => {
    const nonce = randomToken();
    const credential = { ...new FakeRestoreKey().create(nonce), id: new FakeRestoreKey().id };
    expect(await codeOf(verifyNewRestoreKey(config(), credential, nonce))).toBe(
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
      expect(await codeOf(verifyNewRestoreKey(config(), { ...credential, response }, nonce))).toBe(
        'identity_token_invalid',
      );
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
    const { publicKey } = await verifyNewRestoreKey(config(), key.create(first), first);
    const nonce = randomToken();
    return codeOf(verifyRestoreSignature(config(), key.get(nonce, tweaks), nonce, publicKey));
  }

  it('is accepted from the app and refused from one signed with a certificate not set', async () => {
    expect(await outcome({})).toBe('accepted');
    expect(await outcome({ origin: apkOrigin(FIXTURE_UPLOAD_FINGERPRINT) })).toBe(
      'identity_token_invalid',
    );
  });

  it.each<[string, RestoreKeyTweaks, ErrorCode]>([
    ['another app signature', { origin: OTHER_ORIGIN }, 'identity_token_invalid'],
    ['another relying party', { rpId: 'example.test' }, 'identity_token_invalid'],
    ['a creation in place of a signature', { type: 'webauthn.create' }, 'identity_token_invalid'],
    ['another key', { signer: new FakeRestoreKey() }, 'identity_token_invalid'],
    ['no user presence', { flags: 0 }, 'identity_token_invalid'],
    ['another challenge', { challenge: randomToken() }, 'nonce_invalid'],
  ])('is refused with %s', async (_name, tweaks, code) => {
    expect(await outcome(tweaks)).toBe(code);
  });
});
