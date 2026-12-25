/** Where the app can be had: this build's own domain and its store listings, null while there is none. */
export type AppOfferPlaces = {
  host: string | null;
  appStoreUrl: string | null;
  playStoreUrl: string | null;
};

/**
 * Whether a web visitor is offered the app: a phone when its own store has it, a desktop when
 * either has. A build with no domain is the local stack, which offers it to everyone. The server
 * keeps the announcement bar's height by this rule and the app draws the bar by it, so a page the
 * app takes over does not move.
 */
export function appOfferedTo(
  device: 'ios' | 'android' | 'desktop',
  places: AppOfferPlaces,
): boolean {
  const { host, appStoreUrl, playStoreUrl } = places;
  if (host === null) {
    return true;
  }
  switch (device) {
    case 'ios':
      return appStoreUrl !== null;
    case 'android':
      return playStoreUrl !== null;
    case 'desktop':
      return appStoreUrl !== null || playStoreUrl !== null;
  }
}
