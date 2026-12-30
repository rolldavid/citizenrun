import { parseSafeUrl, SOURCE_URL_MAX } from '@citizenrun/shared';
import { requireOptionalNativeModule } from 'expo';
import { createURL, getLinkingURL } from 'expo-linking';
import { BackHandler, Linking, Platform } from 'react-native';
import { z } from 'zod';

import { contactTargetUrl } from '@/lib/contact-target';
import { isEmailAddress } from '@/lib/email-address';
import { getAppEnv } from '@/lib/env';

import { isIssuedUrlAllowed } from './issued-url';
import type { Links, OpenOutcome } from './types';

/** The local Expo module of modules/screen-restart. Its answer is checked, not trusted. */
type NativeScreenRestart = {
  keepPlace(url: string, route: string | null): void;
  takeRestart(): unknown;
};

// null on iOS, which has no such module, and in a build made before it.
const screenRestart = requireOptionalNativeModule<NativeScreenRestart>('ScreenRestart');
const ScreenRestartSchema = z.object({ name: z.string(), route: z.string().nullable() });

async function openUrl(url: string): Promise<OpenOutcome> {
  try {
    await Linking.openURL(url);
    return 'opened';
  } catch {
    return 'failed';
  }
}

function storeUrl(): string | null {
  const env = getAppEnv();
  return Platform.OS === 'ios' ? env.appStoreUrl : env.playStoreUrl;
}

export const links: Links = {
  openExternal: async (url) => {
    const safe = parseSafeUrl(url, SOURCE_URL_MAX);
    if (safe === null) {
      return 'refused';
    }
    return openUrl(safe.url);
  },
  openIssuedUrl: async (url) => {
    if (!isIssuedUrlAllowed(url)) {
      return 'refused';
    }
    return openUrl(url);
  },
  openMail: async (address) => {
    if (!isEmailAddress(address)) {
      return 'refused';
    }
    return openUrl('mailto:' + address);
  },
  openContact: async (target) => {
    const url = contactTargetUrl(target);
    return url === null ? 'refused' : openUrl(url);
  },
  openAppSettings: async () => {
    try {
      await Linking.openSettings();
      return true;
    } catch {
      return false;
    }
  },
  appSettingsSupported: true,
  routeSheet: { presentation: 'formSheet' },
  get storeListingSupported() {
    return storeUrl() !== null;
  },
  openStoreListing: async () => {
    const url = storeUrl();
    if (url === null) {
      return false;
    }
    return (await openUrl(url)) === 'opened';
  },
  reloadOnce: () => false,
  loadAgain: () => false,
  hasFinePointer: () => false,
  keysSupported: false,
  subscribeKeyDown: () => () => undefined,
  fontsReady: () => Promise.resolve(true), // the faces are in the binary
  // The phone apps hand nothing over: the visitor is already in the app.
  appPromotionSupported: false,
  appOffered: false,
  appTarget: () => null,
  followAppTarget: () => undefined,
  readPublicPageData: () => null,
  pageViewer: () => null,
  publicHeroPart: () => null,
  removePublicHero: () => undefined,
  keepAddress: () => () => undefined,
  sendBeacon: () => undefined,
  viewTransitionsSupported: false,
  runViewTransition: async (request) => {
    try {
      await request.update();
    } catch {
      // the caller's own failure: nothing is reported here
    }
    return 'unsupported';
  },
  subscribeHistoryStep: () => () => undefined,
  holdBack: (onBack) => {
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      onBack();
      return true;
    });
    return () => {
      subscription.remove();
    };
  },
  newestLink: () => {
    const url = getLinkingURL();
    // The development build's launcher opens the app with a link of its own.
    return url === null || url.includes('expo-development-client') ? null : url;
  },
  // The code is in the binary, so nothing is saved by leaving it out.
  whenQuiet: (work) => {
    const wait = requestIdleCallback(work);
    return () => {
      cancelIdleCallback(wait);
    };
  },
  keepPlace: (path, route) => {
    screenRestart?.keepPlace(createURL(path), route);
  },
  takeRestart: () => ScreenRestartSchema.safeParse(screenRestart?.takeRestart()).data ?? null,
};

export type * from './types';
