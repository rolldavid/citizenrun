import {
  BRAND,
  brandVariant,
  goHost,
  parseSafeUrl,
  PublicPageDataSchema,
  SOURCE_URL_MAX,
} from '@citizenrun/shared';
import type { BrandVariantName, PublicPageData } from '@citizenrun/shared';
import Constants from 'expo-constants';
import { z } from 'zod';

import { getAppEnv } from '@/lib/env';
import { storage } from '@/platform/storage';

import { isIssuedUrlAllowed } from './issued-url';
import type {
  AppTarget,
  BeaconTarget,
  Links,
  OpenOutcome,
  PageKeyEvent,
  ReloadReason,
} from './types';

const EmailSchema = z.email();

const TEXT_FIELD_TAGS: readonly string[] = ['INPUT', 'TEXTAREA', 'SELECT'];

function reloadKey(reason: ReloadReason): 'reload.chunkReloaded' | 'reload.upgradeReloaded' {
  return reason === 'chunk_error' ? 'reload.chunkReloaded' : 'reload.upgradeReloaded';
}

/** Opens a URL that passed its check in a new tab; called inside the caller's press handler. */
function openTab(url: string): Promise<OpenOutcome> {
  try {
    window.open(url, '_blank', 'noopener,noreferrer'); // returns null with noopener by design
    return Promise.resolve<OpenOutcome>('opened');
  } catch {
    return Promise.resolve<OpenOutcome>('failed');
  }
}

function isTextField(target: EventTarget | null): boolean {
  if (typeof HTMLElement === 'undefined' || !(target instanceof HTMLElement)) {
    return false;
  }
  // an engine that does not implement isContentEditable leaves it undefined
  const editable: unknown = Reflect.get(target, 'isContentEditable');
  return TEXT_FIELD_TAGS.includes(target.tagName) || editable === true;
}

/** The page's font set, or null when this browser has none. */
function pageFonts(): FontFaceSet | null {
  if (typeof document === 'undefined') {
    return null;
  }
  const fonts: unknown = Reflect.get(document, 'fonts');
  return typeof fonts === 'object' && fonts !== null ? (fonts as FontFaceSet) : null; // the DOM's document.fonts when present
}

/** The build's variant from the app config; 'development' when it is absent or unknown. */
function variantName(): BrandVariantName {
  const extra: unknown = Constants.expoConfig?.extra;
  const variant: unknown =
    typeof extra === 'object' && extra !== null ? Reflect.get(extra, 'variant') : undefined;
  return typeof variant === 'string' && Object.hasOwn(BRAND.variants, variant)
    ? (variant as BrandVariantName) // a key of BRAND.variants
    : 'development';
}

/** L-ua-target: the device class of this browser. An iPad that reports a desktop agent is desktop. */
function deviceClass(): BeaconTarget {
  const agent = navigator.userAgent;
  if (agent.includes('iPhone') || agent.includes('iPad') || agent.includes('iPod')) {
    return 'ios';
  }
  return agent.includes('Android') ? 'android' : 'desktop';
}

/** PM-links-handoff: the open-in-app target of a path of this app. */
function appTargetFor(path: string): AppTarget {
  const p = path.startsWith('/') && !path.startsWith('//') ? path : '/';
  const device = deviceClass();
  const variant = variantName();
  const brandHost = brandVariant(variant).host;
  // goHost throws on a null host: until the owner's domain exists both targets use this page's host
  const host = brandHost ?? location.host;
  const go = brandHost === null ? location.host : goHost(variant);
  const { appStoreUrl, playStoreUrl } = getAppEnv();
  if (device === 'ios') {
    return { kind: 'link', href: 'https://' + go + p, device: 'ios' };
  }
  if (device === 'android') {
    return {
      kind: 'link',
      href:
        'intent://' +
        host +
        p +
        '#Intent;scheme=https;package=' +
        brandVariant(variant).androidPackage +
        ';S.browser_fallback_url=' +
        encodeURIComponent(playStoreUrl ?? 'https://' + host + p) +
        ';end',
      device: 'android',
    };
  }
  return { kind: 'qr', qrValue: 'https://' + go + p, appStoreUrl, playStoreUrl, device: 'desktop' };
}

let pageDataRead = false;

/** The page data the API inlined, once per page load. Nothing is logged: the block may hold a public profile. */
function readPageData(): PublicPageData | null {
  if (pageDataRead) {
    return null;
  }
  pageDataRead = true;
  const el = document.getElementById('os-page-data');
  if (el === null) {
    return null;
  }
  const text = el.textContent;
  el.remove(); // always, so stale JSON never stays in the page
  try {
    const result = PublicPageDataSchema.safeParse(JSON.parse(text));
    return result.success ? result.data : null;
  } catch {
    return null;
  }
}

/** POST /r/:nudgeId through sendBeacon, or fetch with keepalive when the beacon is missing or refused. */
function beacon(nudgeId: string, target: BeaconTarget | null): void {
  const url = '/r/' + nudgeId;
  const body = JSON.stringify(target === null ? {} : { target });
  if (typeof navigator.sendBeacon === 'function') {
    try {
      if (navigator.sendBeacon(url, new Blob([body], { type: 'application/json' }))) {
        return;
      }
    } catch {
      // some browsers refuse a Blob whose type is not CORS-safelisted: fall back to fetch
    }
  }
  fetch(url, {
    method: 'POST',
    keepalive: true,
    headers: { 'Content-Type': 'application/json' },
    body,
  }).catch(() => undefined);
}

export const links: Links = {
  // Not async: window.open must run inside the caller's press handler.
  openExternal: (url) => {
    const safe = parseSafeUrl(url, SOURCE_URL_MAX);
    if (safe === null) {
      return Promise.resolve<OpenOutcome>('refused');
    }
    return openTab(safe.url);
  },
  // Not async, as openExternal. The URL is a secret (a presigned download): never logged or kept.
  openIssuedUrl: (url) => {
    if (!isIssuedUrlAllowed(url)) {
      return Promise.resolve<OpenOutcome>('refused');
    }
    return openTab(url);
  },
  openMail: (address) => {
    if (!EmailSchema.safeParse(address).success) {
      return Promise.resolve<OpenOutcome>('refused');
    }
    try {
      window.location.href = 'mailto:' + address;
      return Promise.resolve<OpenOutcome>('opened');
    } catch {
      return Promise.resolve<OpenOutcome>('failed');
    }
  },
  openAppSettings: () => Promise.resolve(false),
  appSettingsSupported: false,
  storeListingSupported: false,
  // The website reloads instead.
  openStoreListing: () => Promise.resolve(false),
  reloadOnce: (reason) => {
    const key = reloadKey(reason);
    let done: true | null;
    try {
      done = storage.get(key);
    } catch {
      return false; // storage not hydrated: never risk a reload loop
    }
    if (done === true) {
      return false;
    }
    storage.set(key, true);
    if (!storage.isPersisted(key)) {
      return false; // the flag would not outlive the reload, so the next load would reload again (D-821)
    }
    window.location.reload();
    return true;
  },
  subscribeKeyDown: (listener) => {
    const handler = (event: KeyboardEvent): void => {
      if (event.isComposing) {
        return;
      }
      const pageEvent: PageKeyEvent = {
        key: event.key,
        altKey: event.altKey,
        ctrlKey: event.ctrlKey,
        metaKey: event.metaKey,
        inTextField: isTextField(event.target),
        preventDefault: () => {
          event.preventDefault();
        },
      };
      listener(pageEvent);
    };
    document.addEventListener('keydown', handler);
    let removed = false;
    return () => {
      if (removed) {
        return;
      }
      removed = true;
      document.removeEventListener('keydown', handler);
    };
  },
  fontsReady: async (faces) => {
    const fonts = pageFonts();
    if (fonts === null) {
      return false;
    }
    try {
      // 16px: the CSS font syntax requires a size; it does not change which face loads and is not a design value
      const loaded = await Promise.all(
        faces.map((f) => fonts.load(String(f.weight) + ' 16px "' + f.family + '"')),
      );
      return loaded.every((list) => list.length > 0);
    } catch {
      return false;
    }
  },
  appPromotionSupported: true,
  appTarget: appTargetFor,
  followAppTarget: (target) => {
    window.location.assign(target.href);
  },
  readPublicPageData: readPageData,
  removePublicHero: () => {
    document.getElementById('os-hero')?.remove();
  },
  sendBeacon: beacon,
};

export type * from './types';
