// It sets up what fetches the web build's chunks: before it no import() below would work.
import 'expo';

import { loadLiveUpdates } from '@/lib/realtime/live-code';
import { loadJoinedScript } from '@/platform/links/joined-scripts';
import { isOpenedForAccount, openedPath } from '@/platform/links/opened-path';
import { loadSideNavigation } from '@/platform/links/side-code';

/** One that does not come, or cannot be asked for yet, is asked for again where it is needed. */
async function ahead(fetchCode: () => Promise<unknown>): Promise<void> {
  try {
    await fetchCode();
  } catch {
    // The app starts without it.
  }
}

// Only somebody who is signed in has a live connection. Its code leaves before everything else, so that
// it is here when the account is.
if (isOpenedForAccount()) void ahead(loadLiveUpdates);

// A wide window has the navigation at its side, which stands with the page.
loadSideNavigation();

// The server names the file with the code of most pages in the page itself.
loadJoinedScript();

// The web build fetches the code of a page once the router asks for it, and what a loaded page draws
// with once the page does: two round trips after the whole app has started. Where the page is known
// before anything of the app has run, both are asked for at once, and arrive while the app starts.
if (openedPath() === '/explore') {
  void ahead(() => import('./app/(tabs)/explore'));
  void ahead(() => import('./src/features/explore/components/explore-ready'));
}
