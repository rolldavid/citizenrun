import { describe, expect, it } from 'vitest';
import {
  ANDROID_CERT_FINGERPRINT_PATTERN,
  APPLE_APP_LINK_COMPONENTS,
  appStoreIdFrom,
  parseAndroidCertFingerprints,
} from './app-links.ts';

// Generated fixture fingerprints, never a real certificate's.
const FIRST = Array.from({ length: 32 }, (_, index) =>
  (index * 7).toString(16).padStart(2, '0').slice(-2),
).join(':');
const SECOND = Array.from({ length: 32 }, (_, index) =>
  (255 - index).toString(16).padStart(2, '0'),
).join(':');

describe('the app-link values', () => {
  it("the component list is the contract's", () => {
    expect(APPLE_APP_LINK_COMPONENTS).toHaveLength(36);
    const excluded = APPLE_APP_LINK_COMPONENTS.slice(0, 21);
    const included = APPLE_APP_LINK_COMPONENTS.slice(21);
    expect(excluded.every((component) => component.exclude === true)).toBe(true);
    expect(included.every((component) => !('exclude' in component))).toBe(true);
    expect(APPLE_APP_LINK_COMPONENTS[0]).toEqual({ '/': '/v1/*', exclude: true });
    expect(APPLE_APP_LINK_COMPONENTS[20]).toEqual({ '/': '/r/*', exclude: true });
    expect(APPLE_APP_LINK_COMPONENTS[21]).toEqual({ '/': '/' });
    expect(APPLE_APP_LINK_COMPONENTS[31]).toEqual({ '/': '/activity' });
    // The record and measure pages follow the app paths (D-978).
    expect(included.slice(11).map((component) => component['/'])).toEqual([
      '/committees/*',
      '/measures/*',
      '/how-we-count',
      '/corrections',
    ]);
    const paths = APPLE_APP_LINK_COMPONENTS.map((component) => component['/']);
    expect(new Set(paths).size).toBe(paths.length);
  });

  it('fingerprints parse', () => {
    expect(ANDROID_CERT_FINGERPRINT_PATTERN.test(FIRST.toUpperCase())).toBe(true);
    expect(parseAndroidCertFingerprints(undefined)).toBeNull();
    expect(parseAndroidCertFingerprints(null)).toBeNull();
    expect(parseAndroidCertFingerprints('')).toBeNull();
    expect(parseAndroidCertFingerprints('  ')).toBeNull();
    expect(parseAndroidCertFingerprints(` ${FIRST} , ${SECOND} `)).toEqual([
      FIRST.toUpperCase(),
      SECOND.toUpperCase(),
    ]);
  });

  it('a malformed fingerprint is refused', () => {
    const shortOne = FIRST.split(':').slice(0, 31).join(':');
    const withG = `G${FIRST.slice(1)}`;
    expect(parseAndroidCertFingerprints(shortOne)).toBe('malformed');
    expect(parseAndroidCertFingerprints(withG)).toBe('malformed');
    expect(parseAndroidCertFingerprints(`${FIRST},`)).toBe('malformed');
    expect(parseAndroidCertFingerprints(`${FIRST},${withG}`)).toBe('malformed');
  });

  it('the store id comes from the url', () => {
    expect(appStoreIdFrom('https://apps.apple.example.test/app/id1234567890')).toBe('1234567890');
    expect(appStoreIdFrom('https://apps.apple.example.test/app/fixture')).toBeNull();
    expect(appStoreIdFrom(null)).toBeNull();
  });
});
