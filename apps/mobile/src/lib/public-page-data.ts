// The page data hand-over: the one reader of links.readPublicPageData() in the app (D-569).
import type { PublicPageData } from '@citizenrun/shared';

import { links } from '@/platform/links';

let read = false;
let answer: PublicPageData | null = null;
let handedOut = false;

function readOnce(): PublicPageData | null {
  if (!read) {
    read = true;
    answer = links.readPublicPageData();
  }
  return answer;
}

function paramsMatch(expected: Readonly<Record<string, unknown>>, actual: object): boolean {
  return Object.keys(expected).every((key) => Reflect.get(actual, key) === expected[key]);
}

/** Reads links.readPublicPageData() once per page load and keeps the answer in a module variable. */
export function takePublicPageData<R extends PublicPageData['route']>(
  route: R,
  params: Extract<PublicPageData, { route: R }>['params'],
): Extract<PublicPageData, { route: R }> | null {
  const data = readOnce();
  if (data === null || data.route !== route || !paramsMatch(params, data.params)) {
    return null;
  }
  const matched = data as Extract<PublicPageData, { route: R }>; // its route is R
  if (matched.route === 'landing') {
    return matched; // PC6B-33: the landing sample is kept for the whole page load
  }
  if (handedOut) {
    return null;
  }
  handedOut = true;
  return matched;
}

/** The route of the page data this page load carried, or null; reads it once, hands nothing out. */
export function publicPageDataRoute(): PublicPageData['route'] | null {
  return readOnce()?.route ?? null;
}

/** Test seam: forgets this page load's answer. Production code never calls it. */
export function resetPublicPageDataForTests(): void {
  read = false;
  answer = null;
  handedOut = false;
}
