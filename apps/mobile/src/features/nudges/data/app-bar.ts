import { publicPageDataRoute } from '@/lib/public-page-data';
import { links } from '@/platform/links';
import { storage } from '@/platform/storage';

import { readStored } from './storage-read';
import { notifyVisit, visit } from './visit-state';

/** The page data routes whose page keeps the place of a closed bar, with or without a view of the server. */
const TAKEN_OVER_ROUTES: ReadonlySet<string> = new Set(['office', 'person', 'user', 'post']);

function hydrated(): boolean {
  return readStored('appBar.closedAt').hydrated;
}

/** True where the app is offered while appBar.closedAt is absent (it expires 14 days after the close); false before hydration. */
export function isAppBarShowing(): boolean {
  if (!links.appOffered) {
    return false;
  }
  const read = readStored('appBar.closedAt');
  return read.hydrated && read.value === null;
}

/** The close button: writes the instant; the bar returns when the key expires. */
export function closeAppBar(): void {
  storage.set('appBar.closedAt', new Date().toISOString());
  notifyVisit();
}

/** The bar was closed on the server's view: closed as by its own button, and its place stays for this page. */
export function closeAppBarOnView(): void {
  visit().bar.closedAtLoad = true;
  closeAppBar();
}

/** Fixes, once per visit after hydration, whether the bar was closed when this page load first read it. */
function fixBarAtLoad(pathname: string): void {
  const { bar } = visit();
  if (bar.closedAtLoad === null) {
    bar.closedAtLoad = !isAppBarShowing();
    bar.firstPath = pathname;
    bar.hadView = links.hasPublicHero();
  }
}

/** True on the first path of a page the server drew, whose bar was closed before this load; the landing
 *  has no place for one. Where the
 *  app is not offered the server's page has no place for a bar, so none is kept (PC6B-37). */
export function appBarReserveSlot(pathname: string): boolean {
  if (!hydrated()) {
    return false;
  }
  fixBarAtLoad(pathname);
  const { bar } = visit();
  const route = publicPageDataRoute();
  return (
    links.appPromotionSupported &&
    links.appOffered &&
    bar.closedAtLoad === true &&
    route !== 'landing' &&
    (bar.hadView || (route !== null && TAKEN_OVER_ROUTES.has(route))) &&
    !bar.reserveSpent &&
    pathname === bar.firstPath
  );
}

/** Spends the reserved slot on the first navigation away from the first path. */
export function noteAppBarPath(pathname: string): void {
  if (!hydrated()) {
    return;
  }
  fixBarAtLoad(pathname);
  const { bar } = visit();
  if (!bar.reserveSpent && pathname !== bar.firstPath) {
    bar.reserveSpent = true;
    notifyVisit();
  }
}
