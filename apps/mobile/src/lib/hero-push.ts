// A push that arrives with no native animation (D-036, MO-card-to-page). The router takes no animation
// per call and a stack asks every route for its options on each render, so the push leaves a mark on its
// path and the new route that shows the path claims it. Memory only.

/** The marks not claimed yet, by path. */
const armed = new Map<string, number>();
/** The keys of the routes that claimed a mark. */
const claimed = new Set<string>();
/** The keys of every route that has asked for its animation. */
const seen = new Set<string>();

/** The path of a link, without its query and its hash. */
export function hrefPath(href: string): string {
  const cut = /[?#]/.exec(href);
  return cut === null ? href : href.slice(0, cut.index);
}

function pathWith(prefix: string, param: unknown): string | null {
  return typeof param === 'string' && param !== '' ? prefix + param : null;
}

/** The path a route of the root stack shows; null for a route no shared transition opens, or without its param. */
export function routePathOf(
  routeName: string,
  params: Readonly<Record<string, unknown>> | undefined,
): string | null {
  switch (routeName) {
    case 'office/[slug]':
      return pathWith('/office/', params?.slug);
    case 'p/[id]':
      return pathWith('/p/', params?.id);
    default:
      return null;
  }
}

/** The next new route that shows this path arrives with no native animation, for its whole life. */
export function armHeroPush(path: string): void {
  armed.set(path, (armed.get(path) ?? 0) + 1);
}

/** Drops one unclaimed mark of this path: a transition ended without its page. */
export function disarmHeroPush(path: string): void {
  const marks = armed.get(path) ?? 0;
  if (marks > 1) {
    armed.set(path, marks - 1);
  } else {
    armed.delete(path);
  }
}

/**
 * The root stack's animation for a route. Only a key never asked about before may claim a mark, so an
 * older route of the same path keeps its own animation.
 */
export function heroAnimationFor(routeKey: string, path: string | null): 'none' | 'default' {
  if (claimed.has(routeKey)) {
    return 'none';
  }
  if (seen.has(routeKey)) {
    return 'default';
  }
  seen.add(routeKey);
  if (path === null || !armed.has(path)) {
    return 'default';
  }
  disarmHeroPush(path);
  claimed.add(routeKey);
  return 'none';
}

/** Forgets the routes that left the root stack. */
export function pruneHeroClaims(presentRouteKeys: readonly string[]): void {
  const present = new Set(presentRouteKeys);
  for (const key of [...seen]) {
    if (!present.has(key)) {
      seen.delete(key);
      claimed.delete(key);
    }
  }
}

/** As much of the router's root state as the lookup below reads. */
type RootState = {
  routes: readonly { state?: { routes: readonly { key?: string }[] } | undefined }[];
};

/**
 * The keys of the root stack's routes. The router's root state holds one route, the root layout's, and
 * the stack is the state nested in it; null while the stack has none.
 */
export function rootStackRouteKeys(rootState: RootState): readonly string[] | null {
  const stack = rootState.routes[0]?.state;
  if (stack === undefined) {
    return null;
  }
  return stack.routes.flatMap((route) => (route.key === undefined ? [] : [route.key]));
}
