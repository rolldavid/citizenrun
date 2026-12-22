import { publicPageDataRoute } from '@/lib/public-page-data';
import { useViewerPresence } from '@/lib/viewer';
import { links } from '@/platform/links';

/** Whether `/` shows SCR-landing in place of Home: only on the web, and only for a visitor with no session. */
export function useShowLanding(): boolean {
  const presence = useViewerPresence();
  if (!links.appPromotionSupported) {
    return false; // the phone apps: guard row 3 sends a visitor to /welcome
  }
  if (presence === 'signedIn') {
    return false;
  }
  if (presence === 'signedOut') {
    return true;
  }
  // Unknown: the server inlines the landing data only for a visitor it found logged out.
  return publicPageDataRoute() === 'landing';
}
