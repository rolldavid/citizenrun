// It sets up what fetches the web build's chunks: before it no import() below would work.
import 'expo';

import { openedPath } from '@/platform/links/opened-path';

/** One that does not come, or cannot be asked for yet, is asked for again where it is needed. */
async function ahead(fetchCode: () => Promise<unknown>): Promise<void> {
  try {
    await fetchCode();
  } catch {
    // The app starts without it.
  }
}

// The web build fetches the code of a page once the router asks for it, and what a loaded page draws
// with once the page does: two round trips after the whole app has started. Where the page is known
// before anything of the app has run, both are asked for at once, and arrive while the app starts.
if (openedPath() === '/explore') {
  void ahead(() => import('./app/(tabs)/explore'));
  void ahead(() => import('./src/features/explore/components/explore-ready'));
}
