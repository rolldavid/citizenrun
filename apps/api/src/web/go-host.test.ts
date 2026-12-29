import { brandVariant, goHost } from '@citizenrun/shared';
import type * as Shared from '@citizenrun/shared';
import type { BrandVariant, BrandVariantName } from '@citizenrun/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { classifyUserAgent, goHostLocation, resolveGoHostName } from './go-host.ts';
import type { UaTarget } from './go-host.ts';

// L-ua-target and E-WEB-23's redirect table; the go host's name from the brand module.

// The brand helpers, the real ones unless a case replaces them.
vi.mock('@citizenrun/shared', async (importOriginal) => {
  const original = await importOriginal<typeof Shared>();
  return {
    ...original,
    brandVariant: vi.fn(original.brandVariant),
    goHost: vi.fn(original.goHost),
  };
});

afterEach(() => {
  vi.mocked(brandVariant).mockReset();
  vi.mocked(goHost).mockReset();
});

const PUBLIC_URL = 'https://app.example.test';
const APP_STORE_URL = 'https://apps.apple.example.test/app/id1234567890';
const PLAY_STORE_URL = 'https://play.example.test/store/apps/details?id=fixture.package';

// Real-format user agents.
const AGENTS: [string, string | null | undefined, UaTarget][] = [
  [
    'iPhone Safari',
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1',
    'ios',
  ],
  [
    'iPad Safari',
    'Mozilla/5.0 (iPad; CPU OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1',
    'ios',
  ],
  [
    'iPod',
    'Mozilla/5.0 (iPod; U; CPU OS 4_3_5 like Mac OS X) AppleWebKit/533.17.9 (KHTML, like Gecko) Mobile/8L1',
    'ios',
  ],
  [
    'iPhone Chrome',
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/126.0.6478.54 Mobile/15E148 Safari/604.1',
    'ios',
  ],
  [
    'Android phone',
    'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36',
    'android',
  ],
  [
    'Android tablet',
    'Mozilla/5.0 (Linux; Android 13; SM-X710) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
    'android',
  ],
  [
    'macOS Safari, also an iPad in desktop mode',
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15',
    'desktop',
  ],
  [
    'Windows Chrome',
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
    'desktop',
  ],
  [
    'Linux Firefox',
    'Mozilla/5.0 (X11; Linux x86_64; rv:127.0) Gecko/20100101 Firefox/127.0',
    'desktop',
  ],
  ['an empty string', '', 'desktop'],
  ['no header', undefined, 'desktop'],
  ['null', null, 'desktop'],
];

describe('the go host', () => {
  it('user agents are classified', () => {
    for (const [name, agent, target] of AGENTS) {
      expect(classifyUserAgent(agent), name).toBe(target);
    }
    // The class words are matched as user agents write them.
    expect(classifyUserAgent('iphone android')).toBe('desktop');
  });

  it('locations follow the table', () => {
    const withStores = {
      publicUrl: PUBLIC_URL,
      appStoreUrl: APP_STORE_URL,
      playStoreUrl: PLAY_STORE_URL,
    };
    const withoutStores = { publicUrl: PUBLIC_URL, appStoreUrl: null, playStoreUrl: null };
    const at = (target: UaTarget, path: string, stores: typeof withStores | typeof withoutStores) =>
      goHostLocation({ target, path, ...stores });

    // Phones go to their store whatever the path.
    expect(at('ios', '/office/fixture-clerk', withStores)).toBe(APP_STORE_URL);
    expect(at('ios', '/nope', withStores)).toBe(APP_STORE_URL);
    expect(at('android', '/office/fixture-clerk', withStores)).toBe(PLAY_STORE_URL);
    // Desktop never goes to a store.
    expect(at('desktop', '/office/fixture-clerk', withStores)).toBe(
      `${PUBLIC_URL}/office/fixture-clerk`,
    );

    // Each route class on desktop, and a phone without its store URL, which goes the same way.
    const byClass: [string, string][] = [
      ['/', `${PUBLIC_URL}/`], // public
      ['/office/fixture-clerk', `${PUBLIC_URL}/office/fixture-clerk`], // public
      ['/c/fixture-person', `${PUBLIC_URL}/c/fixture-person`], // public
      ['/u/test_user', `${PUBLIC_URL}/u/test_user`], // public
      ['/welcome', `${PUBLIC_URL}/welcome`], // auth
      ['/sign-in', `${PUBLIC_URL}/sign-in`], // auth
      ['/explore', `${PUBLIC_URL}/explore`], // public
      ['/campaigns', `${PUBLIC_URL}/campaigns`], // session
      ['/chats/requests', `${PUBLIC_URL}/chats/requests`], // session
      ['/messages/requests', `${PUBLIC_URL}/messages/requests`], // session
      ['/settings/notifications', `${PUBLIC_URL}/settings/notifications`], // session
      ['/onboarding/handle', `${PUBLIC_URL}/`], // onboarding
      ['/dev/gallery', `${PUBLIC_URL}/`], // dev
      ['/admin', `${PUBLIC_URL}/`], // unknown
      ['/nope/x', `${PUBLIC_URL}/`], // unknown
    ];
    for (const [path, location] of byClass) {
      expect(at('desktop', path, withStores), path).toBe(location);
      expect(at('ios', path, withoutStores), path).toBe(location);
      expect(at('android', path, withoutStores), path).toBe(location);
    }
    // A trailing slash on the origin is not doubled.
    expect(
      goHostLocation({
        target: 'desktop',
        path: '/explore',
        ...withoutStores,
        publicUrl: `${PUBLIC_URL}/`,
      }),
    ).toBe(`${PUBLIC_URL}/explore`);
  });

  it('no go host while the variant host is null', () => {
    expect(brandVariant('development').host).toBeNull();
    expect(resolveGoHostName('ci')).toBeNull();
    expect(resolveGoHostName('local')).toBeNull();
  });

  it('the go host follows the brand', async () => {
    const original = await vi.importActual<typeof Shared>('@citizenrun/shared');
    const hosted = (name: BrandVariantName): BrandVariant =>
      name === 'staging'
        ? { ...original.brandVariant(name), host: 'staging.example.test' }
        : original.brandVariant(name);
    vi.mocked(brandVariant).mockImplementation(hosted);
    vi.mocked(goHost).mockImplementation((name) => {
      const host = hosted(name).host;
      if (host === null) {
        throw new Error(`no host for ${name}`);
      }
      return `go.${host}`;
    });
    expect(resolveGoHostName('staging')).toBe('go.staging.example.test');
    expect(resolveGoHostName('ci')).toBeNull();
  });
});
