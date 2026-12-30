// Where a page's old address leads (D-1175, D-1176). The web server, the app's guard, the links the
// system hands over and an opened push all read this one table.
import { routeClassOf } from './route-classes.ts';
import type { RouteClass } from './route-classes.ts';
import { safeInternalPath } from './sign-in-path.ts';

/** The start of the site: the landing for a visitor, Explore for a person who is signed in (D-1184). */
export const LANDING_PATH = '/';

/** The first page of the app. */
export const START_PATH = '/explore';

/** The same page, open on its map. */
export const EXPLORE_MAP_PATH = '/explore?view=map';

/** The pages that have another address now; `:id` is one segment, which is kept. */
export const MOVED_PAGES: readonly { readonly from: string; readonly to: string }[] = [
  { from: '/messages', to: '/chats' },
  { from: '/messages/requests', to: '/chats/requests' },
  { from: '/messages/:id', to: '/chats/dm/:id' },
  // The page is gone, and what it was for: the person is told so where they arrive.
  { from: '/create', to: START_PATH },
];

/** The old address of the page where a post was made. */
export const RETIRED_CREATE_PATH = '/create';

const FOLLOWING_LIST = 'following';
const MAP_LINK = /^\/explore\?view=map&office=[a-z0-9-]{1,200}$/;
// Pages nobody is sent to from an address: the ways in, and what is no page.
const NEVER_NEXT: ReadonlySet<RouteClass> = new Set(['auth', 'onboarding', 'dev', 'unknown']);

function split(path: string): { page: string; rest: string } {
  const cut = path.search(/[?#]/);
  const page = cut === -1 ? path : path.slice(0, cut);
  return {
    page: page.length > 1 && page.endsWith('/') ? page.slice(0, -1) : page,
    rest: cut === -1 ? '' : path.slice(cut),
  };
}

function queryOf(rest: string): URLSearchParams {
  const hash = rest.indexOf('#');
  return new URLSearchParams(hash === -1 ? rest : rest.slice(0, hash));
}

function movedPage(page: string): string | null {
  const exact = MOVED_PAGES.find(({ from }) => from === page);
  if (exact !== undefined) {
    return exact.to;
  }
  const slash = page.lastIndexOf('/');
  const id = page.slice(slash + 1);
  if (id === '') {
    return null;
  }
  const row = MOVED_PAGES.find(({ from }) => from === `${page.slice(0, slash)}/:id`);
  return row === undefined ? null : row.to.replace(':id', id);
}

/** Where an old start address leads: the page its `next` names; null where that is none of the site. */
function fromStart(next: string | null): string | null {
  const target = safeInternalPath(next);
  if (MAP_LINK.test(target)) {
    return target;
  }
  const { page } = split(target);
  if (page === LANDING_PATH || NEVER_NEXT.has(routeClassOf(page))) {
    return null;
  }
  return movedPage(page) ?? page;
}

/** Where the page of `path` is now, with what the address carried; null for a page that stayed. */
export function movedPath(path: string): string | null {
  if (!path.startsWith('/') || path.startsWith('//')) {
    return null;
  }
  const { page, rest } = split(path);
  if (page === LANDING_PATH) {
    return fromStart(queryOf(rest).get('next'));
  }
  if (page === '/profile' && queryOf(rest).get('list') === FOLLOWING_LIST) {
    return '/campaigns';
  }
  const moved = movedPage(page);
  if (moved === null) {
    return null;
  }
  return page === RETIRED_CREATE_PATH ? moved : `${moved}${rest}`;
}
