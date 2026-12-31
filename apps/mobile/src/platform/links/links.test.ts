import { brandVariant, goHost } from '@citizenrun/shared';
import type * as Shared from '@citizenrun/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Mock, MockInstance } from 'vitest';

import { contactTargetOf } from '@/lib/contact-target';
import type { ContactTarget } from '@/lib/contact-target';
import type { AppEnv } from '@/lib/env';
import { fixtureOfficeSummary, officeSummaryPayUpTo } from '@/lib/view-models/__fixtures__/civic';
import { storage } from '@/platform/storage';
import { links as fakeLinks, linksFake } from '@/test/platform/links';

import nativeSource from './index.native.ts?raw';
import { isIssuedUrlAllowed } from './issued-url';
import webSource from './index.web.ts?raw';
import type * as NativeIndex from './index.native';
import type * as WebIndex from './index.web';

const rn = vi.hoisted(() => {
  const Platform: { OS: string } = { OS: 'ios' };
  return {
    Platform,
    Linking: {
      openURL: (_url: string): Promise<unknown> => Promise.resolve(true),
      openSettings: (): Promise<void> => Promise.resolve(),
    },
  };
});

/** Every source file of the app, as text. */
const SOURCES = import.meta.glob(['../../**/*.{ts,tsx}', '../../../app/**/*.{ts,tsx}'], {
  query: '?raw',
  import: 'default',
  eager: true,
});

// The sign-in ids stay unset: the links read the two store listings only.
const NO_SIGN_IN = { googleIosClientId: null, googleWebClientId: null, appleServicesId: null };

const env = vi.hoisted(() => {
  const state: { value: AppEnv } = {
    value: {
      appStoreUrl: null,
      playStoreUrl: null,
      googleIosClientId: null,
      googleWebClientId: null,
      appleServicesId: null,
    },
  };
  return state;
});

/** The app config's extra, read by the web file's app targets. */
const constants = vi.hoisted(() => {
  const state: { extra: unknown } = { extra: { variant: 'staging' } };
  return state;
});

/** The variant's host as the tests set it; undefined keeps brand.json's own. */
const brandHost = vi.hoisted(() => {
  const state: { value: string | null | undefined } = { value: undefined };
  return state;
});

const restart = vi.hoisted(() => {
  const state: { kept: unknown[]; answer: unknown } = { kept: [], answer: null };
  return {
    state,
    native: {
      keepPlace: (url: string, route: string | null) => {
        state.kept.push([url, route]);
      },
      takeRestart: () => state.answer,
    },
  };
});

const linking = vi.hoisted(() => {
  const state: { url: string | null } = { url: null };
  return state;
});

vi.mock('react-native', () => rn);
vi.mock('expo-linking', () => ({
  getLinkingURL: () => linking.url,
  createURL: (path: string) => 'fixture-scheme:/' + path,
}));
vi.mock('expo', () => ({
  requireOptionalNativeModule: (name: string) => (name === 'ScreenRestart' ? restart.native : null),
}));
vi.mock('@/lib/env', () => ({ getAppEnv: (): AppEnv => env.value }));
vi.mock('expo-constants', () => ({
  default: {
    get expoConfig() {
      return { extra: constants.extra };
    },
  },
}));
vi.mock('@citizenrun/shared', async (importOriginal) => {
  const actual = await importOriginal<typeof Shared>();
  const hostOf = (name: Shared.BrandVariantName): string | null =>
    brandHost.value === undefined ? actual.brandVariant(name).host : brandHost.value;
  return {
    ...actual,
    brandVariant: vi.fn((name: Shared.BrandVariantName) => ({
      ...actual.brandVariant(name),
      host: hostOf(name),
    })),
    goHost: vi.fn((name: Shared.BrandVariantName) => {
      const host = hostOf(name);
      if (host === null) {
        throw new Error('fixture: goHost needs a host');
      }
      return 'go.' + host;
    }),
  };
});

const { links: phone } = await vi.importActual<typeof NativeIndex>('./index.native');
const { links: web } = await vi.importActual<typeof WebIndex>('./index.web');

const page = {
  open: vi.fn((_url: string, _target: string, _features: string): null => null),
  location: {
    reload: vi.fn(),
    assign: vi.fn((_url: string) => undefined),
    replace: vi.fn((_url: string) => undefined),
    href: '',
  },
};

function httpsUrl(length: number): string {
  const base = 'https://example.test/';
  return base + 'a'.repeat(length - base.length);
}

// A presigned download is longer than SOURCE_URL_MAX; a fixture, not a real signature.
const ISSUED_URL = httpsUrl(2100);
const REFUSED_ISSUED_URLS = [
  'javascript:alert(1)',
  'data:text/html,x',
  'file:///etc/hosts',
  'http://example.com/x',
];
const LOCAL_ISSUED_URLS = ['http://localhost:9000/x', 'http://127.0.0.1:8333/x'];

let openURL: MockInstance<(url: string) => Promise<unknown>>;
let openSettings: MockInstance<() => Promise<void>>;

beforeEach(async () => {
  rn.Platform.OS = 'ios';
  env.value = { appStoreUrl: null, playStoreUrl: null, ...NO_SIGN_IN };
  openURL = vi.spyOn(rn.Linking, 'openURL').mockResolvedValue(true);
  openSettings = vi.spyOn(rn.Linking, 'openSettings').mockResolvedValue(undefined);
  page.open.mockReset().mockReturnValue(null);
  page.location.reload.mockReset();
  page.location.assign.mockReset();
  page.location.href = '';
  vi.stubGlobal('window', page);
  await storage.hydrate();
  storage.remove('reload.chunkReloaded');
  storage.remove('reload.upgradeReloaded');
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('links', () => {
  it('the newest link is the phone’s to tell, and never the development launcher’s', () => {
    linking.url = null;
    expect(phone.newestLink()).toBeNull();
    linking.url = 'fixture-scheme://office/x';
    expect(phone.newestLink()).toBe('fixture-scheme://office/x');
    expect(web.newestLink()).toBeNull();
    linking.url = 'fixture-scheme://expo-development-client/?url=http%3A%2F%2Flocalhost%3A8081';
    expect(phone.newestLink()).toBeNull();
  });

  it('keeps the page for a screen that starts again, and tells of the restart', () => {
    phone.keepPlace('/office/x', '/office/[slug]');
    web.keepPlace('/office/x', '/office/[slug]');
    expect(restart.state.kept).toEqual([['fixture-scheme://office/x', '/office/[slug]']]);

    expect(phone.takeRestart()).toBeNull();
    restart.state.answer = { name: 'IllegalStateException', route: null };
    expect(phone.takeRestart()).toEqual({ name: 'IllegalStateException', route: null });
    restart.state.answer = { name: 7 };
    expect(phone.takeRestart()).toBeNull();
    expect(web.takeRestart()).toBeNull();
  });

  it('external links use the system browser', async () => {
    expect(await phone.openExternal('https://example.test/a')).toBe('opened');
    expect(openURL).toHaveBeenCalledWith('https://example.test/a');
    expect(await web.openExternal('https://example.test/a')).toBe('opened');
    expect(page.open).toHaveBeenCalledWith(
      'https://example.test/a',
      '_blank',
      'noopener,noreferrer',
    );
    expect(nativeSource).not.toContain('expo-web-browser');
    expect(webSource).not.toContain('expo-web-browser');
  });

  it('the web opens the tab inside the caller', () => {
    void web.openExternal('https://example.test/a');
    expect(page.open).toHaveBeenCalledTimes(1);
  });

  it('bad links are refused', async () => {
    for (const url of [
      'http://x.org',
      'https://user:pw@x.org',
      'https://10.0.0.1/',
      httpsUrl(2049),
      'javascript:alert(1)',
    ]) {
      expect(await phone.openExternal(url)).toBe('refused');
      expect(await web.openExternal(url)).toBe('refused');
    }
    expect(openURL).not.toHaveBeenCalled();
    expect(page.open).not.toHaveBeenCalled();
  });

  it('a long source link opens', async () => {
    for (const url of [httpsUrl(201), httpsUrl(2048)]) {
      expect(await phone.openExternal(url)).toBe('opened');
      expect(await web.openExternal(url)).toBe('opened');
    }
    expect(openURL).toHaveBeenCalledTimes(2);
    expect(page.open).toHaveBeenCalledTimes(2);
  });

  it('a link the system cannot open fails', async () => {
    openURL.mockRejectedValue(new Error('fixture'));
    expect(await phone.openExternal('https://example.test/a')).toBe('failed');
    page.open.mockImplementation(() => {
      throw new Error('fixture');
    });
    expect(await web.openExternal('https://example.test/a')).toBe('failed');
  });

  it('issued URLs', async () => {
    expect(ISSUED_URL.length).toBe(2100);
    expect(await phone.openIssuedUrl(ISSUED_URL)).toBe('opened');
    expect(openURL).toHaveBeenCalledWith(ISSUED_URL);
    expect(await web.openIssuedUrl(ISSUED_URL)).toBe('opened');
    expect(page.open).toHaveBeenCalledWith(ISSUED_URL, '_blank', 'noopener,noreferrer');

    openURL.mockClear();
    page.open.mockClear();
    for (const url of REFUSED_ISSUED_URLS) {
      expect(await phone.openIssuedUrl(url)).toBe('refused');
      expect(await web.openIssuedUrl(url)).toBe('refused');
    }
    expect(openURL).not.toHaveBeenCalled();
    expect(page.open).not.toHaveBeenCalled();

    for (const url of LOCAL_ISSUED_URLS) {
      expect(await phone.openIssuedUrl(url)).toBe('opened');
      expect(openURL).toHaveBeenLastCalledWith(url);
      expect(await web.openIssuedUrl(url)).toBe('opened');
      expect(page.open).toHaveBeenLastCalledWith(url, '_blank', 'noopener,noreferrer');
    }
  });

  it('the web opens an issued URL inside the caller', () => {
    void web.openIssuedUrl(ISSUED_URL);
    expect(page.open).toHaveBeenCalledTimes(1);
  });

  it('issued URL failure', async () => {
    openURL.mockRejectedValue(new Error('fixture'));
    expect(await phone.openIssuedUrl(ISSUED_URL)).toBe('failed');
    page.open.mockImplementation(() => {
      throw new Error('fixture');
    });
    expect(await web.openIssuedUrl(ISSUED_URL)).toBe('failed');
  });

  it('isIssuedUrlAllowed', () => {
    expect(isIssuedUrlAllowed(ISSUED_URL)).toBe(true);
    for (const url of REFUSED_ISSUED_URLS) {
      expect(isIssuedUrlAllowed(url)).toBe(false);
    }
    for (const url of LOCAL_ISSUED_URLS) {
      expect(isIssuedUrlAllowed(url)).toBe(true);
    }
    expect(isIssuedUrlAllowed('not a url')).toBe(false);
    expect(isIssuedUrlAllowed('')).toBe(false);
    // https is always allowed, whatever the host
    expect(isIssuedUrlAllowed('https://localhost.example.test/x')).toBe(true);
    expect(isIssuedUrlAllowed('https://10.0.0.1:9000/x')).toBe(true);
    // http only on the two local hosts, matched exactly
    expect(isIssuedUrlAllowed('http://localhost.example.test/x')).toBe(false);
    expect(isIssuedUrlAllowed('http://127.0.0.2/x')).toBe(false);
    expect(isIssuedUrlAllowed('http://localhost@example.test/x')).toBe(false);
    expect(isIssuedUrlAllowed('ftp://localhost/x')).toBe(false);
  });

  it('the fake records no URL', async () => {
    linksFake.scriptIssuedUrl('failed');
    expect(await fakeLinks.openIssuedUrl(ISSUED_URL)).toBe('failed');
    expect(linksFake.calls).toEqual([{ op: 'openIssuedUrl' }]);
    expect(JSON.stringify(linksFake.calls)).not.toContain('example.test');
    linksFake.reset();
    expect(await fakeLinks.openIssuedUrl(ISSUED_URL)).toBe('opened');
  });

  it('mail', async () => {
    expect(await phone.openMail('help@example.test')).toBe('opened');
    expect(openURL).toHaveBeenCalledWith('mailto:help@example.test');
    expect(await web.openMail('help@example.test')).toBe('opened');
    expect(page.location.href).toBe('mailto:help@example.test');

    openURL.mockClear();
    page.location.href = '';
    expect(await phone.openMail('not an address')).toBe('refused');
    expect(await web.openMail('not an address')).toBe('refused');
    expect(openURL).not.toHaveBeenCalled();
    expect(page.location.href).toBe('');

    openURL.mockRejectedValue(new Error('fixture'));
    expect(await phone.openMail('help@example.test')).toBe('failed');
  });

  const contactOf = (kind: ContactTarget['kind'], value: string): ContactTarget => {
    const target = contactTargetOf({
      ownerKind: 'unit',
      kind,
      value,
      desk: 'main_office',
      alsoElections: false,
      sourceUrl: 'https://town.example.test/contact',
      checkedOn: '2026-12-20',
    });
    if (target === null) throw new Error('expected a target');
    return target;
  };

  it('a contact point of an office is dialled or written to', async () => {
    const phoneTarget = contactOf('phone', '(336) 555-2368');
    const mailTarget = contactOf('office_mailbox', 'clerk@town.example.test');
    for (const os of ['ios', 'android']) {
      rn.Platform.OS = os;
      expect(await phone.openContact(phoneTarget)).toBe('opened');
      expect(openURL).toHaveBeenLastCalledWith('tel:+13365552368');
      expect(await phone.openContact(mailTarget)).toBe('opened');
      expect(openURL).toHaveBeenLastCalledWith('mailto:clerk@town.example.test');
    }
    // Inside the press handler, before the promise settles, and in no new tab.
    void web.openContact(phoneTarget);
    expect(page.location.href).toBe('tel:+13365552368');
    expect(await web.openContact(mailTarget)).toBe('opened');
    expect(page.location.href).toBe('mailto:clerk@town.example.test');
    expect(page.open).not.toHaveBeenCalled();

    openURL.mockRejectedValue(new Error('no app for it'));
    expect(await phone.openContact(phoneTarget)).toBe('failed');
  });

  it('a target no contact point made opens nothing', async () => {
    const copy = { ...contactOf('phone', '(336) 555-2368') };
    const handMade = { kind: 'phone', url: 'tel:+13365552368' } as unknown as ContactTarget;
    for (const target of [copy, handMade]) {
      expect(await phone.openContact(target)).toBe('refused');
      expect(await web.openContact(target)).toBe('refused');
      expect(await fakeLinks.openContact(target)).toBe('refused');
    }
    expect(openURL).not.toHaveBeenCalled();
    expect(page.location.href).toBe('');
    expect(linksFake.calls).toEqual([]);
  });

  it('no other way opens a telephone or a mailbox', async () => {
    for (const url of ['tel:+13365552368', 'mailto:clerk@town.example.test', 'sms:+13365552368']) {
      expect(await phone.openExternal(url)).toBe('refused');
      expect(await web.openExternal(url)).toBe('refused');
      expect(await phone.openIssuedUrl(url)).toBe('refused');
      expect(await web.openIssuedUrl(url)).toBe('refused');
    }
    expect(openURL).not.toHaveBeenCalled();
    expect(page.open).not.toHaveBeenCalled();
    // Only the office page's view-model makes a target, and only these files write such an address.
    const using = (pattern: RegExp): string[] =>
      Object.entries(SOURCES)
        .filter(([file, text]) => !/\.test\.tsx?$/.test(file) && pattern.test(text))
        .map(([file]) => file.replace(/^\.\//, 'platform/links/').replace('../../', ''))
        .sort();
    expect(using(/\bcontactTargetOf\(/)).toEqual([
      'features/office/view-models/office-contact.ts',
      'lib/contact-target.ts',
      'ui/present/present-election-office.ts',
    ]);
    expect(using(/['"`](?:tel|sms|mailto):/)).toEqual([
      'lib/contact-target.ts',
      'platform/links/index.native.ts',
      'platform/links/index.web.ts',
    ]);
    expect(using(/\.openMail\(/)).toEqual([
      'features/settings/view-models/use-settings-view-model.ts',
      'features/system/view-models/use-root-view-model.ts',
    ]);
  });

  it('app settings', async () => {
    expect(await phone.openAppSettings()).toBe(true);
    expect(openSettings).toHaveBeenCalledTimes(1);
    openSettings.mockRejectedValue(new Error('fixture'));
    expect(await phone.openAppSettings()).toBe(false);
    openSettings.mockClear();
    expect(await web.openAppSettings()).toBe(false);
    expect(openSettings).not.toHaveBeenCalled();
    expect(openURL).not.toHaveBeenCalled();
  });

  it('only a page has keys to move by', () => {
    expect(web.keysSupported).toBe(true);
    expect(phone.keysSupported).toBe(false);
    expect(fakeLinks.keysSupported).toBe(true);
    linksFake.setKeysSupported(false);
    expect(fakeLinks.keysSupported).toBe(false);
    linksFake.reset();
    expect(fakeLinks.keysSupported).toBe(true);
  });

  it('a mouse or a trackpad is told from a touch screen, whatever its size', () => {
    const asked: string[] = [];
    const screen = { fine: true };
    vi.stubGlobal('window', {
      matchMedia: (query: string) => {
        asked.push(query);
        return { matches: screen.fine };
      },
    });
    expect(web.hasFinePointer()).toBe(true);
    screen.fine = false;
    expect(web.hasFinePointer()).toBe(false);
    expect(asked.at(-1)).toBe('(hover: hover) and (pointer: fine)');
    expect(phone.hasFinePointer()).toBe(false);
    expect(fakeLinks.hasFinePointer()).toBe(true);
    linksFake.setFinePointer(false);
    expect(fakeLinks.hasFinePointer()).toBe(false);
    linksFake.reset();
    expect(fakeLinks.hasFinePointer()).toBe(true);
  });

  it('a route that is a sheet is the system sheet on a phone, and leaves the page in place on the web', () => {
    expect(phone.routeSheet).toEqual({ presentation: 'formSheet' });
    expect(web.routeSheet).toEqual({ presentation: 'transparentModal' });
    expect(fakeLinks.routeSheet).toEqual({ presentation: 'formSheet' });
    linksFake.setRouteSheet('transparentModal');
    expect(fakeLinks.routeSheet).toEqual({ presentation: 'transparentModal' });
    linksFake.reset();
    expect(fakeLinks.routeSheet).toEqual({ presentation: 'formSheet' });
  });

  it('the settings flag', () => {
    expect(phone.appSettingsSupported).toBe(true);
    expect(web.appSettingsSupported).toBe(false);
  });

  it('the fake settings flag is settable and resets to true', () => {
    expect(fakeLinks.appSettingsSupported).toBe(true);
    linksFake.setAppSettingsSupported(false);
    expect(fakeLinks.appSettingsSupported).toBe(false);
    linksFake.reset();
    expect(fakeLinks.appSettingsSupported).toBe(true);
  });

  it('store listing follows the store URL', async () => {
    for (const os of ['ios', 'android']) {
      rn.Platform.OS = os;
      expect(phone.storeListingSupported).toBe(false);
      expect(await phone.openStoreListing()).toBe(false);
    }
    expect(openURL).not.toHaveBeenCalled();

    rn.Platform.OS = 'ios';
    env.value = {
      appStoreUrl: 'https://apps.example.test/app/id1',
      playStoreUrl: null,
      ...NO_SIGN_IN,
    };
    expect(phone.storeListingSupported).toBe(true);
    expect(await phone.openStoreListing()).toBe(true);
    expect(openURL).toHaveBeenLastCalledWith('https://apps.example.test/app/id1');

    rn.Platform.OS = 'android';
    expect(phone.storeListingSupported).toBe(false);
    expect(await phone.openStoreListing()).toBe(false);
    env.value = {
      appStoreUrl: 'https://apps.example.test/app/id1',
      playStoreUrl: 'https://play.example.test/store/apps',
      ...NO_SIGN_IN,
    };
    expect(phone.storeListingSupported).toBe(true);
    expect(await phone.openStoreListing()).toBe(true);
    expect(openURL).toHaveBeenLastCalledWith('https://play.example.test/store/apps');

    openURL.mockRejectedValue(new Error('fixture'));
    expect(await phone.openStoreListing()).toBe(false);

    expect(web.storeListingSupported).toBe(false);
    expect(await web.openStoreListing()).toBe(false);
  });

  it('load a page again', () => {
    expect(web.loadAgain('/office/wren-county-clerk')).toBe(true);
    expect(page.location.replace.mock.calls).toEqual([['/office/wren-county-clerk']]);
    expect(phone.loadAgain('/office/wren-county-clerk')).toBe(false);
    expect(page.location.replace).toHaveBeenCalledTimes(1);
  });

  it('reload once', () => {
    expect(web.reloadOnce('chunk_error')).toBe(true);
    expect(page.location.reload).toHaveBeenCalledTimes(1);
    expect(storage.get('reload.chunkReloaded')).toBe(true);
    expect(web.reloadOnce('chunk_error')).toBe(false);
    expect(page.location.reload).toHaveBeenCalledTimes(1);
    expect(web.reloadOnce('upgrade_required')).toBe(true);
    expect(page.location.reload).toHaveBeenCalledTimes(2);
    expect(web.reloadOnce('upgrade_required')).toBe(false);
    expect(page.location.reload).toHaveBeenCalledTimes(2);

    storage.remove('reload.chunkReloaded');
    vi.spyOn(storage, 'get').mockImplementation(() => {
      throw new Error('fixture: not hydrated');
    });
    expect(web.reloadOnce('chunk_error')).toBe(false);
    expect(page.location.reload).toHaveBeenCalledTimes(2);

    expect(phone.reloadOnce('chunk_error')).toBe(false);
    expect(phone.reloadOnce('upgrade_required')).toBe(false);
    expect(page.location.reload).toHaveBeenCalledTimes(2);
  });
});

// The user agents of L-ua-target's tests.
const IPHONE_SAFARI =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1';
const ANDROID_CHROME =
  'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36';
const DESKTOP_CHROME =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
const MAC_SAFARI =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15';

const OFFICE_PATH = '/office/wren-county-clerk';
const APPLE_STORE = 'https://store.example.test/apple-app';
const GOOGLE_STORE = 'https://store.example.test/google-app';

const browser = {
  navigator: { userAgent: DESKTOP_CHROME } as { userAgent: string; sendBeacon?: unknown },
  location: { host: 'localhost:8080' },
  fetch: vi.fn((_url: string, _init: RequestInit) => Promise.resolve(new Response(null))),
  getElementById: vi.fn((_id: string): unknown => null),
};

function stubBrowser(): void {
  vi.stubGlobal('navigator', browser.navigator);
  vi.stubGlobal('location', browser.location);
  vi.stubGlobal('fetch', browser.fetch);
  vi.stubGlobal('document', { getElementById: browser.getElementById });
}

function withAgent(agent: string): void {
  browser.navigator.userAgent = agent;
}

/** A fresh copy of the web file, so its once-per-page-load state starts over. */
async function freshWeb(): Promise<typeof web> {
  vi.resetModules();
  return (await vi.importActual<typeof WebIndex>('./index.web')).links;
}

/** An element as getElementById answers it: its text and a remove spy. */
function element(text: string): { textContent: string; remove: Mock<() => void> } {
  return { textContent: text, remove: vi.fn<() => void>() };
}

function pageWith(id: string, el: unknown): void {
  browser.getElementById.mockImplementation((asked: string) => (asked === id ? el : null));
}

const LANDING_DATA = {
  v: 1,
  route: 'landing',
  params: {},
  mode: 'initial',
  data: {
    offices: [fixtureOfficeSummary(), officeSummaryPayUpTo],
    open: { dms: true, rooms: false, activity: false },
  },
} satisfies Shared.PublicPageData;

describe('app hand-over', () => {
  beforeEach(() => {
    constants.extra = { variant: 'staging' };
    brandHost.value = 'example.test';
    browser.navigator = { userAgent: DESKTOP_CHROME };
    browser.location.host = 'localhost:8080';
    browser.fetch.mockReset().mockResolvedValue(new Response(null));
    browser.getElementById.mockReset().mockReturnValue(null);
    vi.mocked(goHost).mockClear();
    stubBrowser();
  });

  it('app targets', () => {
    const pkg = brandVariant('staging').androidPackage;
    withAgent(IPHONE_SAFARI);
    expect(web.appTarget(OFFICE_PATH)).toStrictEqual({
      kind: 'link',
      href: 'https://go.example.test/office/wren-county-clerk',
      device: 'ios',
    });
    withAgent(ANDROID_CHROME);
    expect(web.appTarget(OFFICE_PATH)).toStrictEqual({
      kind: 'link',
      href:
        'intent://example.test/office/wren-county-clerk#Intent;scheme=https;package=' +
        pkg +
        ';S.browser_fallback_url=https%3A%2F%2Fexample.test%2Foffice%2Fwren-county-clerk;end',
      device: 'android',
    });
    withAgent(DESKTOP_CHROME);
    expect(web.appTarget(OFFICE_PATH)).toStrictEqual({
      kind: 'qr',
      qrValue: 'https://go.example.test/office/wren-county-clerk',
      appStoreUrl: null,
      playStoreUrl: null,
      device: 'desktop',
    });
  });

  it('app targets with store URLs', () => {
    env.value = { appStoreUrl: APPLE_STORE, playStoreUrl: GOOGLE_STORE, ...NO_SIGN_IN };
    const pkg = brandVariant('staging').androidPackage;
    withAgent(ANDROID_CHROME);
    expect(web.appTarget(OFFICE_PATH)).toStrictEqual({
      kind: 'link',
      href:
        'intent://example.test/office/wren-county-clerk#Intent;scheme=https;package=' +
        pkg +
        ';S.browser_fallback_url=' +
        encodeURIComponent(GOOGLE_STORE) +
        ';end',
      device: 'android',
    });
    withAgent(DESKTOP_CHROME);
    expect(web.appTarget(OFFICE_PATH)).toStrictEqual({
      kind: 'qr',
      qrValue: 'https://go.example.test/office/wren-county-clerk',
      appStoreUrl: APPLE_STORE,
      playStoreUrl: GOOGLE_STORE,
      device: 'desktop',
    });
    withAgent(IPHONE_SAFARI);
    expect(web.appTarget(OFFICE_PATH)).toStrictEqual({
      kind: 'link',
      href: 'https://go.example.test/office/wren-county-clerk',
      device: 'ios',
    });
  });

  it('offers the app only where this visitor can get it', () => {
    const offered = (): boolean[] =>
      [IPHONE_SAFARI, ANDROID_CHROME, DESKTOP_CHROME].map((agent) => {
        withAgent(agent);
        return web.appOffered;
      });
    expect(offered()).toEqual([false, false, false]);
    env.value = { appStoreUrl: APPLE_STORE, playStoreUrl: null, ...NO_SIGN_IN };
    expect(offered()).toEqual([true, false, true]);
    env.value = { appStoreUrl: null, playStoreUrl: GOOGLE_STORE, ...NO_SIGN_IN };
    expect(offered()).toEqual([false, true, true]);
    // A build with no domain of its own is no visitor's: there the offers stand for the local stack.
    env.value = { appStoreUrl: null, playStoreUrl: null, ...NO_SIGN_IN };
    brandHost.value = null;
    expect(offered()).toEqual([true, true, true]);
    expect(phone.appOffered).toBe(false);
  });

  it('app targets without a host', () => {
    brandHost.value = null;
    const pkg = brandVariant('staging').androidPackage;
    withAgent(IPHONE_SAFARI);
    expect(web.appTarget(OFFICE_PATH)).toStrictEqual({
      kind: 'link',
      href: 'https://localhost:8080/office/wren-county-clerk',
      device: 'ios',
    });
    withAgent(ANDROID_CHROME);
    expect(web.appTarget(OFFICE_PATH)).toStrictEqual({
      kind: 'link',
      href:
        'intent://localhost:8080/office/wren-county-clerk#Intent;scheme=https;package=' +
        pkg +
        ';S.browser_fallback_url=https%3A%2F%2Flocalhost%3A8080%2Foffice%2Fwren-county-clerk;end',
      device: 'android',
    });
    withAgent(DESKTOP_CHROME);
    expect(web.appTarget(OFFICE_PATH)).toMatchObject({
      kind: 'qr',
      qrValue: 'https://localhost:8080/office/wren-county-clerk',
      device: 'desktop',
    });
    expect(goHost).not.toHaveBeenCalled();
  });

  it('an absent or unknown variant is development', () => {
    brandHost.value = undefined; // brand.json's own hosts: development has none
    const devPackage = brandVariant('development').androidPackage;
    for (const extra of [undefined, {}, { variant: 'fixture-variant' }, { variant: 3 }]) {
      constants.extra = extra;
      withAgent(ANDROID_CHROME);
      expect(web.appTarget('/x')).toStrictEqual({
        kind: 'link',
        href:
          'intent://localhost:8080/x#Intent;scheme=https;package=' +
          devPackage +
          ';S.browser_fallback_url=https%3A%2F%2Flocalhost%3A8080%2Fx;end',
        device: 'android',
      });
    }
    expect(goHost).not.toHaveBeenCalled();
  });

  it('app target paths are made safe', () => {
    for (const path of ['//evil.example/x', 'office/x', '']) {
      withAgent(IPHONE_SAFARI);
      expect(web.appTarget(path)).toStrictEqual({
        kind: 'link',
        href: 'https://go.example.test/',
        device: 'ios',
      });
      withAgent(DESKTOP_CHROME);
      expect(web.appTarget(path)).toMatchObject({ qrValue: 'https://go.example.test/' });
      withAgent(ANDROID_CHROME);
      expect(web.appTarget(path)).toMatchObject({
        href: expect.stringMatching(/^intent:\/\/example\.test\/#Intent;/) as unknown,
      });
    }
  });

  it('an iPad with a desktop agent is desktop', () => {
    withAgent(MAC_SAFARI);
    expect(web.appTarget(OFFICE_PATH)).toMatchObject({ kind: 'qr', device: 'desktop' });
  });

  it('page data read once', async () => {
    const fresh = await freshWeb();
    const el = element(JSON.stringify(LANDING_DATA));
    pageWith('os-page-data', el);
    expect(fresh.readPublicPageData()).toEqual(LANDING_DATA);
    expect(el.remove).toHaveBeenCalledTimes(1);
    browser.getElementById.mockClear();
    expect(fresh.readPublicPageData()).toBeNull();
    expect(browser.getElementById).not.toHaveBeenCalled();
  });

  it('the first page of Explore is read with its list, and refused without it', async () => {
    const block = {
      v: 1,
      route: 'explore',
      params: {},
      mode: 'initial',
      data: { items: [], nextCursor: null },
      issues: [],
    };
    pageWith('os-page-data', element(JSON.stringify(block)));
    expect((await freshWeb()).readPublicPageData()).toEqual(block);
    pageWith('os-page-data', element(JSON.stringify({ ...block, data: { offices: [] } })));
    expect((await freshWeb()).readPublicPageData()).toBeNull();
  });

  it('invalid page data answers null', async () => {
    const notJson = element('not json');
    pageWith('os-page-data', notJson);
    expect((await freshWeb()).readPublicPageData()).toBeNull();
    expect(notJson.remove).toHaveBeenCalledTimes(1);

    const wrongVersion = element(JSON.stringify({ ...LANDING_DATA, v: 2 }));
    pageWith('os-page-data', wrongVersion);
    expect((await freshWeb()).readPublicPageData()).toBeNull();
    expect(wrongVersion.remove).toHaveBeenCalledTimes(1);

    pageWith('os-page-data', null);
    expect((await freshWeb()).readPublicPageData()).toBeNull();
    expect(browser.getElementById).toHaveBeenLastCalledWith('os-page-data');
  });

  it('page data of a route this version does not know, or not in its shape, answers null', async () => {
    const office = {
      v: 1,
      route: 'office',
      params: { slug: 'wren-county-clerk' },
      mode: 'placeholder',
      data: { slug: 'wren-county-clerk' },
    };
    const read = async (block: unknown): Promise<unknown> => {
      pageWith('os-page-data', element(JSON.stringify(block)));
      return (await freshWeb()).readPublicPageData();
    };
    expect(await read(office)).toEqual(office);
    for (const wrong of [
      null,
      [],
      'office',
      { ...office, route: 'county' },
      { ...office, route: 'toString' },
      { ...office, mode: 'initial' },
      { ...office, params: {} },
      { ...office, params: { slug: 7 } },
      { ...office, params: null },
      { ...office, data: null },
      { ...LANDING_DATA, data: {} },
      { ...LANDING_DATA, data: { offices: 'none' } },
    ]) {
      expect(await read(wrong), JSON.stringify(wrong)).toBeNull();
    }
  });

  it("a page written for an account this browser has logged out of is read as a visitor's", async () => {
    storage.set('session.ending', { signedInAt: null });
    pageWith('os-viewer', { getAttribute: () => 'account' });
    expect(web.pageViewer()).toBe('visitor');
    const el = element(JSON.stringify(LANDING_DATA));
    pageWith('os-page-data', el);
    const fresh = await freshWeb();
    (await import('@/platform/storage')).storage.set('session.ending', { signedInAt: null });
    expect(fresh.readPublicPageData()).toBeNull();
    expect(el.remove).toHaveBeenCalledTimes(1);
    storage.remove('session.ending');
    pageWith('os-viewer', { getAttribute: () => 'account' });
    expect(web.pageViewer()).toBe('account');
  });

  it('the page says who asked for it, and a word it does not know is none', () => {
    const said = (content: string | null): unknown => ({ getAttribute: () => content });
    for (const viewer of ['account', 'visitor'] as const) {
      pageWith('os-viewer', said(viewer));
      expect(web.pageViewer()).toBe(viewer);
    }
    pageWith('os-viewer', said('someone'));
    expect(web.pageViewer()).toBeNull();
    pageWith('os-viewer', null);
    expect(web.pageViewer()).toBeNull();
    expect(phone.pageViewer()).toBeNull();
    linksFake.scriptPageViewer('account');
    expect(fakeLinks.pageViewer()).toBe('account');
    linksFake.reset();
    expect(fakeLinks.pageViewer()).toBeNull();
  });

  it('remove the hero', () => {
    let isBarAlone = true;
    const hero = { ...element(''), contains: () => false, hasAttribute: () => isBarAlone };
    pageWith('os-hero', hero);
    // Its announcement bar alone, over the app's page.
    expect(web.hasPublicHero()).toBe(false);
    isBarAlone = false;
    expect(web.hasPublicHero()).toBe(true);
    web.removePublicHero();
    expect(hero.remove).toHaveBeenCalledTimes(1);
    pageWith('os-hero', null);
    expect(web.hasPublicHero()).toBe(false);
    expect(() => {
      web.removePublicHero();
    }).not.toThrow();
    expect(hero.remove).toHaveBeenCalledTimes(1);
  });

  it('beacon', async () => {
    const sendBeacon = vi.fn((_url: string, _body: Blob) => true);
    browser.navigator.sendBeacon = sendBeacon;
    web.sendBeacon('after_run', 'desktop');
    expect(sendBeacon).toHaveBeenCalledTimes(1);
    const [url, body] = sendBeacon.mock.calls[0] ?? [];
    expect(url).toBe('/r/after_run');
    expect(body).toBeInstanceOf(Blob);
    expect(body?.type).toBe('application/json');
    const text = (await body?.text()) ?? '';
    expect(text).toBe('{"target":"desktop"}');
    expect(text.length).toBeLessThanOrEqual(200);
    expect(browser.fetch).not.toHaveBeenCalled();

    web.sendBeacon('public_page', null);
    expect(await sendBeacon.mock.calls[1]?.[1].text()).toBe('{}');
    expect(browser.fetch).not.toHaveBeenCalled();
  });

  it('beacon falls back to fetch', async () => {
    const setups: (() => void)[] = [
      () => {
        delete browser.navigator.sendBeacon;
      },
      () => {
        browser.navigator.sendBeacon = vi.fn(() => {
          throw new TypeError('fixture: blob type refused');
        });
      },
      () => {
        browser.navigator.sendBeacon = vi.fn(() => false);
      },
    ];
    for (const setup of setups) {
      setup();
      browser.fetch.mockClear();
      web.sendBeacon('public_page', 'ios');
      expect(browser.fetch).toHaveBeenCalledTimes(1);
      expect(browser.fetch).toHaveBeenCalledWith('/r/public_page', {
        method: 'POST',
        keepalive: true,
        headers: { 'Content-Type': 'application/json' },
        body: '{"target":"ios"}',
      });
    }
    browser.fetch.mockRejectedValue(new TypeError('fixture: network down'));
    expect(() => {
      web.sendBeacon('public_page', 'android');
    }).not.toThrow();
    // the rejection is dropped: nothing reaches the test as an unhandled rejection
    await new Promise((resolve) => setTimeout(resolve, 0));
  });

  it('follow a link target', () => {
    web.followAppTarget({ kind: 'link', href: 'https://go.example.test/office/x' });
    expect(page.location.assign).toHaveBeenCalledWith('https://go.example.test/office/x');
    web.followAppTarget({ kind: 'link', href: '/terms' });
    expect(page.location.assign).toHaveBeenLastCalledWith('/terms');
  });

  it('phones hand nothing over', () => {
    const sendBeacon = vi.fn(() => true);
    browser.navigator.sendBeacon = sendBeacon;
    const hero = element('');
    pageWith('os-hero', hero);
    expect(phone.appPromotionSupported).toBe(false);
    expect(phone.appTarget('/office/x')).toBeNull();
    expect(phone.readPublicPageData()).toBeNull();
    phone.followAppTarget({ kind: 'link', href: 'https://go.example.test/office/x' });
    phone.removePublicHero();
    expect(phone.hasPublicHero()).toBe(false);
    phone.sendBeacon('after_run', 'ios');
    expect(page.location.assign).not.toHaveBeenCalled();
    expect(browser.getElementById).not.toHaveBeenCalled();
    expect(hero.remove).not.toHaveBeenCalled();
    expect(sendBeacon).not.toHaveBeenCalled();
    expect(browser.fetch).not.toHaveBeenCalled();
    expect(web.appPromotionSupported).toBe(true);
  });

  it('the fake hands over what it is scripted with', () => {
    expect(fakeLinks.appPromotionSupported).toBe(false);
    expect(fakeLinks.storeListingSupported).toBe(false);
    expect(fakeLinks.appTarget('/office/x')).toBeNull();
    expect(fakeLinks.readPublicPageData()).toBeNull();

    linksFake.appPromotionSupported = true;
    linksFake.storeListingSupported = true;
    expect(fakeLinks.appPromotionSupported).toBe(true);
    expect(fakeLinks.appOffered).toBe(true);
    linksFake.appOffered = false;
    expect(fakeLinks.appOffered).toBe(false);
    expect(fakeLinks.appPromotionSupported).toBe(true);
    expect(fakeLinks.storeListingSupported).toBe(true);
    const target = { kind: 'link', href: 'https://go.example.test/x', device: 'ios' } as const;
    linksFake.scriptAppTarget(target);
    expect(fakeLinks.appTarget('/x')).toBe(target);
    const asked: string[] = [];
    linksFake.scriptAppTarget((path) => {
      asked.push(path);
      return null;
    });
    expect(fakeLinks.appTarget('/office/y')).toBeNull();
    expect(asked).toEqual(['/office/y']);
    linksFake.scriptPublicPageData(LANDING_DATA);
    expect(fakeLinks.readPublicPageData()).toBe(LANDING_DATA);

    fakeLinks.followAppTarget({ kind: 'link', href: '/terms' });
    fakeLinks.sendBeacon('after_post', null);
    fakeLinks.removePublicHero();
    expect(linksFake.calls).toEqual([
      { op: 'followAppTarget', href: '/terms' },
      { op: 'sendBeacon', nudgeId: 'after_post', target: null },
      { op: 'removePublicHero' },
    ]);

    linksFake.reset();
    expect(fakeLinks.appPromotionSupported).toBe(false);
    expect(fakeLinks.appOffered).toBe(false);
    expect(fakeLinks.storeListingSupported).toBe(false);
    expect(fakeLinks.appTarget('/x')).toBeNull();
    expect(fakeLinks.readPublicPageData()).toBeNull();
    expect(linksFake.calls).toEqual([]);
  });
});
