import type { ContactTarget } from '@/lib/contact-target';
import type { NudgeId, PublicPageData } from '@citizenrun/shared';

import type { Unsubscribe } from '../shared';
export type { Unsubscribe } from '../shared';

export type OpenOutcome = 'opened' | 'refused' | 'failed';
export type ReloadReason = 'chunk_error' | 'upgrade_required' | 'person_changed';

/** A key press on the web page, the shape of the shortcut registry's KeyEventLike, so the root layout passes
 *  links.subscribeKeyDown to ShortcutProvider as it is. */
export type PageKeyEvent = {
  key: string;
  altKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
  /** The event's target is a text input, a text area, a select or an editable element. */
  inTextField: boolean;
  preventDefault: () => void;
};

/** A face to wait for, as the design system's font list names it (family plus weight). */
export type PageFontFace = { family: string; weight: number };

/** Where "Get the app" or "Open in app" sends a web visitor (D-167). */
export type AppTarget =
  | { kind: 'link'; href: string; device: 'ios' | 'android' } // a phone browser: the go host on iOS, an intent URL with a Play Store fallback on Android
  | {
      kind: 'qr';
      qrValue: string;
      appStoreUrl: string | null;
      playStoreUrl: string | null;
      device: 'desktop';
    }; // a desktop browser: the QR popover

/** The device class E-WEB-34 records with a logged-out click. */
export type BeaconTarget = 'ios' | 'android' | 'desktop';

export type LinksErrorCode = 'links.open_failed';

// ---- PM-links: View Transitions (D-036, MO-card-to-page) ----
/** One same-document View Transition with at most one shared element; the shape HeroTransitionProvider takes. */
export type ViewTransitionRequest = {
  /** The view-transition-name the source and the target share; null for the page crossfade only. */
  name: string | null;
  /** The source view's host node (a react-native-web View's DOM element); named before the old state is captured. */
  source: unknown;
  /** Navigates, then resolves with the target's host node, or null. */
  update: () => Promise<unknown>;
  /** From the motion tokens: the shared element's move, the page crossfade, the easing's control points. */
  timing: { moveMs: number; fadeMs: number; easing: readonly [number, number, number, number] };
};
export type ViewTransitionOutcome = 'transitioned' | 'unsupported' | 'skipped';
/** One step through the browser's history, offered before the router hears of it. */
export type HistoryStep = {
  /** The path the page's address shows now, after the step. */
  pathname: string;
  /** Lets the router hear of the step. A listener that held the step calls it, once. */
  proceed: () => void;
};

/** How a route that is a sheet at compact is presented to the navigator. */
export type RouteSheetPresentation = 'formSheet' | 'transparentModal';

/** Who asked the server for the page: a person with a session, or a visitor. */
export type PageViewer = 'account' | 'visitor';

export interface Links {
  // PM-links
  /** Opens an https URL outside the app: the system browser on phones, a new tab on the web.
   *  'refused' when parseSafeUrl(url, SOURCE_URL_MAX) (L-links) returns null, and nothing is opened. */
  openExternal(url: string): Promise<OpenOutcome>;
  /** Opens a URL the API issued in the response being handled (the data export's presigned
   *  download, E-ME-06). Not for a stored or user-entered link: those go through openExternal.
   *  'refused' unless the URL parses and is https, or is http on the host 'localhost' or '127.0.0.1'. */
  openIssuedUrl(url: string): Promise<OpenOutcome>;
  /** Opens the mail app on an address (support contact, suspension appeal, deletion fallback). */
  openMail(address: string): Promise<OpenOutcome>;
  /** Opens the phone app on an official number, or the mail app on an office mailbox, of an office's page
   *  (D-1125). 'refused', and nothing is opened, for a target contactTargetOf did not make from a contact
   *  point. 'failed' where the device has no app for it; a browser that has none says nothing. */
  openContact(target: ContactTarget): Promise<OpenOutcome>;
  /** Phones: the system settings page of this app (for a 'blocked' permission). Web: false, nothing opens. */
  openAppSettings(): Promise<boolean>;
  /** True where `openAppSettings` opens the app's system settings: phones. */
  readonly appSettingsSupported: boolean;
  /** True on a phone whose store URL is configured; false on the web. */
  readonly storeListingSupported: boolean;
  /** Phones: opens this app's store page (the blocking update screen of 426). Web: false. */
  openStoreListing(): Promise<boolean>;
  /** Web: reloads the page once per visit for this reason (D-163) and returns true; returns false when
   *  this visit already reloaded for it. Phones: returns false and does nothing. */
  reloadOnce(reason: ReloadReason): boolean;
  /** Web: loads a page of the site again from the server, in place of the one that is open, and returns
   *  true; for a press of the person's own, since nothing limits it. `path` is one safeInternalPath
   *  answered. Phones: returns false and does nothing. */
  loadAgain(path: string): boolean;
  /** Web: true while what the person points with first is a mouse or a trackpad, which is where a real
   *  keyboard is, and false on a touch screen of any size. Phones and tablets of the apps: false. */
  hasFinePointer(): boolean;
  /** True on the web, where `subscribeKeyDown` hears the page's keys; false on phones. */
  readonly keysSupported: boolean;
  /** Web: adds one `keydown` listener on `document`; the returned function removes it. Phones: never calls the
   *  listener and returns a function that does nothing. */
  subscribeKeyDown(listener: (event: PageKeyEvent) => void): Unsubscribe;
  /** Web: true once every face has loaded; false when a face fails to load or matches no `@font-face` rule.
   *  Phones: true at once (the faces are in the binary). */
  fontsReady(faces: readonly PageFontFace[]): Promise<boolean>;

  // ---- PM-links-handoff ----
  /** True on the web, where the visitor is not in the app; false in the phone apps, where the announcement bar
   *  and the app nudges never render. */
  readonly appPromotionSupported: boolean;
  /** True on the web while this visitor can get the app: a phone whose own store has it, a desktop when either
   *  store does; always in a build with no domain of its own. False in the phone apps. Nothing offers the app
   *  where it is false. */
  readonly appOffered: boolean;
  /** The target for a path of this app ('/office/x'); null in the phone apps. */
  appTarget(path: string): AppTarget | null;
  /** Web: navigates the page to a 'link' target, or to a server page of this origin by its path (a full page load).
   *  Phones: does nothing. */
  followAppTarget(target: { kind: 'link'; href: string }): void;
  /** Web: the page data the API inlined in #os-page-data, once per page load; null when absent,
   *  already read, or invalid. Phones: null. */
  readPublicPageData(): PublicPageData | null;
  /** Web: whether the server read a session with this page load's request; null where the page does not say.
   *  It is for the first frame: E-ME-01 decides who is here, but for a visitor in a browser that knows of no
   *  sign-in, who is not asked for. Phones: null. */
  pageViewer(): PageViewer | null;
  /** Web: removes #os-hero, and gives the focus a link in it had to the same link of the app, or else to the
   *  list whose test id is given. With a list, what was pressed and typed on it is done on the app's own
   *  controls, and it stays a moment until those are drawn. Idempotent. Phones: does nothing. */
  removePublicHero(list?: string): void;
  /** Web: whether a view the server drew still stands on the page, so what the app draws under it is not seen to
   *  come in. Phones: false. */
  hasPublicHero(): boolean;
  /** Web: until the returned function is called, what the router writes over the current history entry
   *  leaves the address as it stands; for the time the navigator is gone and starts again on its first
   *  route. Phones: returns a function that does nothing. */
  keepAddress(): Unsubscribe;
  /** Web: records a logged-out nudge click through POST /r/:nudgeId (E-WEB-34) without delaying navigation.
   *  Phones: does nothing. */
  sendBeacon(nudgeId: NudgeId, target: BeaconTarget | null): void;

  // ---- PM-links: View Transitions ----
  /** Web: true when document.startViewTransition exists, read at each access. Phones: false. */
  readonly viewTransitionsSupported: boolean;
  /** Web: runs request.update inside document.startViewTransition with the shared name on the source, then on the
   *  target, and the durations of request.timing; 'unsupported' after running update alone when the browser has no
   *  View Transitions; 'skipped' when the browser skipped or aborted it (the update has still run). Phones: runs update
   *  and answers 'unsupported'. Never rejects. */
  readonly runViewTransition: (request: ViewTransitionRequest) => Promise<ViewTransitionOutcome>;
  /** Web: `listener` hears each step through the browser's history (Back, Forward) before the router does, and
   *  answers true to hold it: the router then hears of the step when the listener calls `proceed`. A step the
   *  browser drew itself, as a swipe between pages, is not offered. The returned function removes the listener.
   *  Phones: never calls the listener and returns a function that does nothing. */
  readonly subscribeHistoryStep: (listener: (step: HistoryStep) => boolean) => Unsubscribe;
  /** Takes the system's Back for a screen that has a step of its own to go back: until the returned function is
   *  called, `onBack` runs in place of the navigation. Android: the back button and gesture. Web: a step through
   *  the browser's history, which is undone, a swipe between pages included. iOS has no such Back. */
  readonly holdBack: (onBack: () => void) => Unsubscribe;
  /** Phones: the newest link the system opened the app with since its process began, one that came before any of
   *  the app's code ran included; null without one. Web: null, the page's address is its link. */
  readonly newestLink: () => string | null;

  /** Runs `work` once, when the page has loaded and has nothing to do; the returned function calls it off. For
   *  code that is fetched before it is asked for. Web: never where the browser is told to save data, and with
   *  `onlyFast`, for much of it, only where the browser says that the connection is fast. */
  readonly whenQuiet: (work: () => void, options?: { onlyFast?: boolean }) => Unsubscribe;

  // ---- PM-links: the sheet of a route (D-972) ----
  /** Phones: 'formSheet', the system's own sheet. Web: 'transparentModal', which leaves the page under the route
   *  in place; the navigator draws no sheet there, so the route draws its own (06a RouteSheet). */
  readonly routeSheet: { readonly presentation: RouteSheetPresentation };

  // ---- PM-links: the screen that starts again ----
  /** Android: keeps the page the app shows, in memory only, for a screen the system's view layer has given up
   *  on: it starts again there instead of staying blank. iOS and web: does nothing. */
  readonly keepPlace: (path: string, route: string | null) => void;
  /** Android: the restart that brought this screen, once; null when the app simply started. iOS and web: null. */
  readonly takeRestart: () => ScreenRestart | null;
}

/** The class of the failure and the route pattern it happened on; never its message. */
export type ScreenRestart = { name: string; route: string | null };
