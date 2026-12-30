// DS-store-assets: the store screenshots, in the order the listings show them. Each is a fixture of
// the development build's screen registry, so everything a shot shows is invented.

export type StoreShotId = 'home' | 'office' | 'exploreMap' | 'runPlan' | 'campaigns' | 'thread';
export type StorePlatform = 'ios' | 'android';
export type StoreTheme = 'light' | 'dark';

export type StoreShot = {
  order: 1 | 2 | 3 | 4 | 5 | 6;
  id: StoreShotId;
  /** The screen's id in the registry. */
  screen: string;
  /** The fixture's name in the screen's fixtures module. */
  fixture: string;
  /** The key of the shot's title line in the listing copy. */
  titleKey: `shots.${StoreShotId}`;
  /** How long the screen is left to settle after its link opens, before the capture. */
  settleMs: number;
};

export const STORE_SHOTS: readonly StoreShot[] = [
  {
    order: 1,
    id: 'home',
    screen: 'explore',
    fixture: 'exploreGridStore',
    titleKey: 'shots.home',
    settleMs: 4000,
  },
  {
    order: 2,
    id: 'office',
    screen: 'office-slug',
    fixture: 'officeStore',
    titleKey: 'shots.office',
    settleMs: 4000,
  },
  {
    order: 3,
    id: 'exploreMap',
    screen: 'explore',
    fixture: 'exploreMapStore',
    titleKey: 'shots.exploreMap',
    // The map loads its style and tiles.
    settleMs: 12_000,
  },
  {
    order: 4,
    id: 'runPlan',
    screen: 'office-slug-run',
    fixture: 'runPlanStore',
    titleKey: 'shots.runPlan',
    settleMs: 4000,
  },
  {
    order: 5,
    id: 'campaigns',
    screen: 'campaigns',
    fixture: 'campaignsStore',
    titleKey: 'shots.campaigns',
    settleMs: 4000,
  },
  {
    order: 6,
    id: 'thread',
    screen: 'messages-id',
    fixture: 'threadActive',
    titleKey: 'shots.thread',
    settleMs: 4000,
  },
];

/** The pixels a capture must have, and the simulator or emulator whose screen gives them. */
export const CAPTURE_SIZES: Readonly<
  Record<StorePlatform, { width: number; height: number; device: string }>
> = {
  ios: { width: 1320, height: 2868, device: 'iPhone 18 Pro Max' },
  android: { width: 1080, height: 2400, device: 'api34' },
};

/** The development route that draws the shot: `/dev/screens/<screen>/<fixture>`. */
export function shotPath(shot: StoreShot): string {
  return `/dev/screens/${shot.screen}/${shot.fixture}`;
}

/** `<order>-<kebab id>.<platform>.<theme>.png`, for example `3-explore-map.ios.light.png`. */
export function captureFileName(
  shot: StoreShot,
  platform: StorePlatform,
  theme: StoreTheme,
): string {
  const kebab = shot.id.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
  return `${String(shot.order)}-${kebab}.${platform}.${theme}.png`;
}
