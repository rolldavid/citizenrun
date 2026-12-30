import { movedPath, RETIRED_CREATE_PATH } from '@citizenrun/shared';

import { noteRetiredPage } from './retired-page';

const SIGN_IN_PATH = '/sign-in';

function namesAppleReturn(pathname: string, prefix: string): boolean {
  return pathname === prefix || pathname.startsWith(prefix + '/');
}

function pathOnly(path: string): string {
  const end = path.search(/[?#]/);
  return end === -1 ? path : path.slice(0, end);
}

function isAppleReturn(path: string): boolean {
  if (path.startsWith('/')) {
    return namesAppleReturn(pathOnly(path), '/auth/apple');
  }
  try {
    const url = new URL(path);
    if (url.host === 'auth') {
      return namesAppleReturn(url.pathname, '/apple');
    }
    return url.host === '' && namesAppleReturn(url.pathname, '/auth/apple');
  } catch {
    return false;
  }
}

const WEB = /^https?:$/;

/** The page and query a link names: its path on the site, or all after the scheme of the app's own. */
function routeOf(link: string): string | null {
  if (link.startsWith('/')) {
    return link;
  }
  try {
    const url = new URL(link);
    const page = WEB.test(url.protocol) ? url.pathname : `/${url.host}${url.pathname}`;
    return `${page.replace(/^\/+/, '/')}${url.search}${url.hash}`;
  } catch {
    return null;
  }
}

/** Where the page of a link is now, or null where it stayed. What is gone is said by the shell. */
function movedLink(link: string): string | null {
  const route = routeOf(link);
  const moved = route === null ? null : movedPath(route);
  if (moved !== null && pathOnly(route ?? '') === RETIRED_CREATE_PATH) {
    noteRetiredPage();
  }
  return moved;
}

/**
 * Sends the Apple return path to the sign-in screen and an old address to the page it leads to, so
 * neither is ever drawn; every other path is returned unchanged.
 */
export function rewriteSystemPath(path: string): string {
  try {
    return isAppleReturn(path) ? SIGN_IN_PATH : (movedLink(path) ?? path);
  } catch {
    return path;
  }
}
