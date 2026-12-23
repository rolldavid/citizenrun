import type { OfficeSummary } from '@citizenrun/shared';

import type { PublicPageChrome } from '@/features/nudges';
import { noop } from '@/lib/view-models/__fixtures__/common';

import { LANDING_OFFICES } from './__fixtures__/landing-offices';
import { buildLanding } from './landing.build';
import type { LandingViewModel } from './landing.types';

// SCR-landing's states. Every office and place here is invented: jurisdictions named Fixture ..., in
// state codes from ISO 3166's user-assigned range (ZZ, XA to XF), so none is a real state, place,
// office or official. Their figures are made up for the capture and are no one's real data.

const APP_STORE_URL = 'https://store.example.test/apple-app';
const PLAY_STORE_URL = 'https://store.example.test/google-app';

const LANDING_CHROME: PublicPageChrome = {
  signUpHref: '/sign-in',
  onOpenInApp: noop,
  onReady: noop,
  qr: {
    open: false,
    matrix: null,
    appStoreUrl: APP_STORE_URL,
    playStoreUrl: PLAY_STORE_URL,
    onOpenStore: noop,
    onClose: noop,
  },
};

const NO_STORE_CHROME: PublicPageChrome = {
  ...LANDING_CHROME,
  qr: { ...LANDING_CHROME.qr, appStoreUrl: null, playStoreUrl: null },
};

function landing(
  overrides: {
    next?: string | null;
    stores?: boolean;
    offices?: readonly OfficeSummary[] | null;
  } = {},
): LandingViewModel {
  const stores = overrides.stores ?? true;
  const offices = overrides.offices === undefined ? LANDING_OFFICES : overrides.offices;
  return buildLanding({
    data: offices === null ? null : { offices },
    next: overrides.next ?? null,
    appStoreUrl: stores ? APP_STORE_URL : null,
    playStoreUrl: stores ? PLAY_STORE_URL : null,
    publicPage: stores ? LANDING_CHROME : NO_STORE_CHROME,
    askForAccount: noop,
    openStore: noop,
  });
}

/** The header and twelve cards. */
export const landingSample: LandingViewModel = landing();

/** The page carried no sample: the header without the section header, and no cards. */
export const landingNoSample: LandingViewModel = landing({ offices: null });

/** Both store URLs unset: C-StoreBadges draws nothing. */
export const landingNoStores: LandingViewModel = landing({ stores: false });

/** Reached as `/?next=/explore`: both sign-up links carry it. */
export const landingNext: LandingViewModel = landing({ next: '/explore' });

/** The same content as landingSample, a distinct object: the fixture registry draws it with the fonts not ready. */
export const landingFontsPending: LandingViewModel = { ...landingSample };
