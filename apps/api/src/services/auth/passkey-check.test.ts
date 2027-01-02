import { describe, expect, it } from 'vitest';
import { testApiEnv } from '../../testing/env.ts';
import { passkeySite } from './passkey-check.ts';

describe('where a passkey of this address may be used', () => {
  it('is our pages and the iOS app alone while the Android app has no certificate', () => {
    const env = testApiEnv({ ANDROID_CERT_FINGERPRINTS: undefined });
    expect(passkeySite(env).origins).toEqual([new URL(env.PUBLIC_URL).origin]);
  });

  it('is the Android app too, by each certificate it is signed with', () => {
    const env = testApiEnv({
      ANDROID_CERT_FINGERPRINTS: `${'A1:'.repeat(31)}A1,${'B2:'.repeat(31)}B2`,
    });
    expect(passkeySite(env).origins).toEqual([
      new URL(env.PUBLIC_URL).origin,
      'android:apk-key-hash:oaGhoaGhoaGhoaGhoaGhoaGhoaGhoaGhoaGhoaGhoaE',
      'android:apk-key-hash:srKysrKysrKysrKysrKysrKysrKysrKysrKysrKysrI',
    ]);
  });
});
