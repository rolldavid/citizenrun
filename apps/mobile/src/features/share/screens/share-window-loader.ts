import type * as Window from './share-window';

/**
 * Loads the share window. An `import()` holds the name of every file its code is spread over; from
 * here that list is fetched with the window, not with every page.
 */
export function loadShareWindow(): Promise<typeof Window> {
  return import('./share-window');
}
