import { publicPageDataRoute } from '@/lib/public-page-data';
import { usePublicHeroRemoval } from '@/lib/use-public-hero-removal';
import { useViewerPresence } from '@/lib/viewer';
import type { ViewerPresence } from '@/lib/viewer';
import { links } from '@/platform/links';

function showsLanding(presence: ViewerPresence): boolean {
  if (!links.appPromotionSupported) {
    return false; // the phone apps: guard row 3 sends a visitor to /welcome
  }
  if (presence !== 'unknown') {
    return presence === 'signedOut';
  }
  // Unknown: the server inlines the landing data only for a visitor it found logged out.
  return publicPageDataRoute() === 'landing';
}

/** Whether `/` shows SCR-landing in place of Home: only on the web, and only for a visitor with no session. */
export function useShowLanding(): boolean {
  const show = showsLanding(useViewerPresence());
  // The landing removes the first view the server wrote; when Home takes the page instead, it goes here.
  usePublicHeroRemoval({
    tookPageData: publicPageDataRoute() === 'landing',
    chromeShown: show,
    ready: true,
  });
  return show;
}
