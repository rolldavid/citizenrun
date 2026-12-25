import { links } from '@/platform/links';

import { rewriteSystemPath } from './native-intent';

// A link opened while the app starts. The router reads the link that started the app, and after that
// hears each new one; but it can show none before its screens exist, and drops what it hears until
// then. So the newest link of the start is kept here, and opened once the app is ready for it. The
// link goes to the router alone: it is never logged and never stored.

type OpenLink = (url: string) => void;

let startedFrom: string | null = null;
let heard: string | null = null;
let openLink: OpenLink | null = null;
let ready = false;
/** The start is over: the router opens each link itself. */
let over = false;

function finish(): void {
  if (over || !ready || openLink === null) {
    return;
  }
  over = true;
  // One that came before anything here listened is known to the phone alone.
  const newest = heard ?? links.newestLink();
  heard = null;
  if (newest !== null && newest !== startedFrom) {
    openLink(rewriteSystemPath(newest));
  }
}

/** What the router is told of a link it hears: nothing while the app starts, for it would lose it. */
export function routeSystemLink(path: string, initial: boolean): string {
  if (initial) {
    startedFrom = path;
  } else if (!over) {
    heard = path;
    return '';
  }
  return rewriteSystemPath(path);
}

/** Keeps the router's own way to open a link; the returned function lets go of it. */
export function keepLinkOpener(open: OpenLink): () => void {
  openLink = open;
  finish();
  return () => {
    if (openLink === open) openLink = null;
  };
}

/**
 * The app has started and stands where its guard lets it: the link kept from the start opens over
 * that screen, as any link does, so a page that needs an account asks for one first. Once only.
 */
export function openStartLink(): void {
  ready = true;
  finish();
}

/** Restores the state of a process that has just started. */
export function resetStartLink(): void {
  startedFrom = null;
  heard = null;
  openLink = null;
  ready = false;
  over = false;
}
