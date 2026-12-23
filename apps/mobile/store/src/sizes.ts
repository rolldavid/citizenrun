// DS-store-assets: the pixels each piece of store art must have, and the page that draws them.
import { CAPTURE_SIZES } from '../shots.ts';
import type { StorePlatform } from '../shots.ts';

export type StoreArt =
  'icon1024' | 'icon512' | 'featureGraphic' | 'iosShot' | 'iosShotMedium' | 'androidShot';

export type StoreSize = {
  width: number;
  height: number;
  viewport: { width: number; height: number };
  scale: number;
};

/** The device scale every framed screenshot is drawn at. */
const SHOT_SCALE = 3;

function shotSize(width: number, height: number): StoreSize {
  return {
    width,
    height,
    viewport: { width: width / SHOT_SCALE, height: height / SHOT_SCALE },
    scale: SHOT_SCALE,
  };
}

function square(side: number): StoreSize {
  return { width: side, height: side, viewport: { width: side, height: side }, scale: 1 };
}

/** Output pixels, and the CSS viewport and device scale that produce them. */
export const STORE_SIZES: Readonly<Record<StoreArt, StoreSize>> = {
  icon1024: square(1024),
  icon512: square(512),
  featureGraphic: { width: 1024, height: 500, viewport: { width: 1024, height: 500 }, scale: 1 },
  // The App Store's large iPhone size: the size of the capture itself.
  iosShot: shotSize(CAPTURE_SIZES.ios.width, CAPTURE_SIZES.ios.height),
  // The App Store's medium iPhone size, framed from the same capture.
  iosShotMedium: shotSize(1206, 2622),
  // Google Play's 9:16 phone screenshot.
  androidShot: shotSize(1080, 1920),
};

export type ShotArt = 'iosShot' | 'iosShotMedium' | 'androidShot';

/** One folder of framed screenshots: the size it is drawn at and the captures it frames. */
export type ShotSet = { folder: string; art: ShotArt; platform: StorePlatform };

/** The framed sets under `screenshots/`; a dark set's folder ends `-dark`. */
export const SHOT_SETS: readonly ShotSet[] = [
  { folder: 'ios', art: 'iosShot', platform: 'ios' },
  { folder: 'ios-medium', art: 'iosShotMedium', platform: 'ios' },
  { folder: 'android', art: 'androidShot', platform: 'android' },
];
