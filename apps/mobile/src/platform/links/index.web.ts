import {
  appOfferedTo,
  BRAND,
  brandVariant,
  goHost,
  parseSafeUrl,
  SOURCE_URL_MAX,
} from '@citizenrun/shared';
import type { BrandVariantName, PublicPageData } from '@citizenrun/shared';
import Constants from 'expo-constants';

import { contactTargetUrl } from '@/lib/contact-target';
import { isEmailAddress } from '@/lib/email-address';
import { getAppEnv } from '@/lib/env';
import { storage } from '@/platform/storage';

import { isIssuedUrlAllowed } from './issued-url';
import type {
  AppTarget,
  BeaconTarget,
  HistoryStep,
  Links,
  OpenOutcome,
  PageKeyEvent,
  PageViewer,
  ReloadReason,
  Unsubscribe,
  ViewTransitionOutcome,
  ViewTransitionRequest,
} from './types';
import { removeView } from './hand-focus';
import { isTransitionName, viewTransitionCss } from './view-transition';

const TEXT_FIELD_TAGS: readonly string[] = ['INPUT', 'TEXTAREA', 'SELECT'];

function reloadKey(reason: ReloadReason): 'reload.chunkReloaded' | 'reload.upgradeReloaded' {
  return reason === 'chunk_error' ? 'reload.chunkReloaded' : 'reload.upgradeReloaded';
}

/** Opens a URL that passed its check in a new tab; called inside the caller's press handler. */
function openTab(url: string): Promise<OpenOutcome> {
  try {
    window.open(url, '_blank', 'noopener,noreferrer'); // returns null with noopener by design
    return Promise.resolve<OpenOutcome>('opened');
  } catch {
    return Promise.resolve<OpenOutcome>('failed');
  }
}

/** Hands an address to the app the browser opens it with; the page itself stays. */
function handOver(url: string): Promise<OpenOutcome> {
  try {
    window.location.href = url;
    return Promise.resolve<OpenOutcome>('opened');
  } catch {
    return Promise.resolve<OpenOutcome>('failed');
  }
}

function isTextField(target: EventTarget | null): boolean {
  if (typeof HTMLElement === 'undefined' || !(target instanceof HTMLElement)) {
    return false;
  }
  // an engine that does not implement isContentEditable leaves it undefined
  const editable: unknown = Reflect.get(target, 'isContentEditable');
  return TEXT_FIELD_TAGS.includes(target.tagName) || editable === true;
}

/** The page's font set, or null when this browser has none. */
function pageFonts(): FontFaceSet | null {
  if (typeof document === 'undefined') {
    return null;
  }
  const fonts: unknown = Reflect.get(document, 'fonts');
  return typeof fonts === 'object' && fonts !== null ? (fonts as FontFaceSet) : null; // the DOM's document.fonts when present
}

/** The build's variant from the app config; 'development' when it is absent or unknown. */
function variantName(): BrandVariantName {
  const extra: unknown = Constants.expoConfig?.extra;
  const variant: unknown =
    typeof extra === 'object' && extra !== null ? Reflect.get(extra, 'variant') : undefined;
  return typeof variant === 'string' && Object.hasOwn(BRAND.variants, variant)
    ? (variant as BrandVariantName) // a key of BRAND.variants
    : 'development';
}

/** L-ua-target: the device class of this browser. An iPad that reports a desktop agent is desktop. */
function deviceClass(): BeaconTarget {
  const agent = navigator.userAgent;
  if (agent.includes('iPhone') || agent.includes('iPad') || agent.includes('iPod')) {
    return 'ios';
  }
  return agent.includes('Android') ? 'android' : 'desktop';
}

/**
 * Whether this visitor can get the app. Without a store listing "Open in app" would lead a phone to
 * the page it stands on, and a desktop's code to a website.
 */
function appOfferedHere(): boolean {
  const { appStoreUrl, playStoreUrl } = getAppEnv();
  const { host } = brandVariant(variantName());
  return appOfferedTo(deviceClass(), { host, appStoreUrl, playStoreUrl });
}

/** PM-links-handoff: the open-in-app target of a path of this app. */
function appTargetFor(path: string): AppTarget {
  const p = path.startsWith('/') && !path.startsWith('//') ? path : '/';
  const device = deviceClass();
  const variant = variantName();
  const brandHost = brandVariant(variant).host;
  // goHost throws on a null host: until the owner's domain exists both targets use this page's host
  const host = brandHost ?? location.host;
  const go = brandHost === null ? location.host : goHost(variant);
  const { appStoreUrl, playStoreUrl } = getAppEnv();
  if (device === 'ios') {
    return { kind: 'link', href: 'https://' + go + p, device: 'ios' };
  }
  if (device === 'android') {
    return {
      kind: 'link',
      href:
        'intent://' +
        host +
        p +
        '#Intent;scheme=https;package=' +
        brandVariant(variant).androidPackage +
        ';S.browser_fallback_url=' +
        encodeURIComponent(playStoreUrl ?? 'https://' + host + p) +
        ';end',
      device: 'android',
    };
  }
  return { kind: 'qr', qrValue: 'https://' + go + p, appStoreUrl, playStoreUrl, device: 'desktop' };
}

/** What the browser says of the connection; not every one says anything. */
function connectionSays(name: 'saveData' | 'effectiveType' | 'downlink'): unknown {
  const connection: unknown = Reflect.get(navigator, 'connection');
  return typeof connection === 'object' && connection !== null
    ? Reflect.get(connection, name)
    : undefined;
}

/** From how many megabits a second a connection is fast: a library of the map's size takes half a second. */
const FAST_MBITS = 5;

/** True where the browser says so; a browser that says nothing of its connection may be on a slow one. */
function isFast(): boolean {
  const mbits = connectionSays('downlink');
  return (
    connectionSays('effectiveType') === '4g' && typeof mbits === 'number' && mbits >= FAST_MBITS
  );
}

/** How long a loaded page is left alone where the browser cannot tell when it is idle. */
const QUIET_MS = 1500;

function whenQuiet(work: () => void, options?: { onlyFast?: boolean }): Unsubscribe {
  if (connectionSays('saveData') === true || (options?.onlyFast === true && !isFast())) {
    return () => undefined;
  }
  let callOff = (): void => undefined;
  const wait = (): void => {
    if (typeof window.requestIdleCallback === 'function') {
      const idle = window.requestIdleCallback(work);
      callOff = () => {
        window.cancelIdleCallback(idle);
      };
    } else {
      const timer = setTimeout(work, QUIET_MS);
      callOff = () => {
        clearTimeout(timer);
      };
    }
  };
  if (document.readyState === 'complete') {
    wait();
  } else {
    window.addEventListener('load', wait, { once: true });
    callOff = () => {
      window.removeEventListener('load', wait);
    };
  }
  return () => {
    callOff();
  };
}

/** What stands under `params`, `mode` and `data` for each route of L-public-page-data. */
const PAGE_DATA_SHAPES = {
  office: { param: 'slug', list: null, mode: 'placeholder' },
  person: { param: 'slug', list: null, mode: 'placeholder' },
  user: { param: 'handle', list: null, mode: 'initial' },
  post: { param: 'id', list: null, mode: 'initial' },
  landing: { param: null, list: 'offices', mode: 'initial' },
  explore: { param: null, list: 'items', mode: 'initial' },
} as const satisfies Record<
  PublicPageData['route'],
  { param: string; list: null; mode: string } | { param: null; list: string; mode: string }
>;

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null;
}

/**
 * Whether the page's block is one this version reads. Its body was checked against its schema by the
 * server that wrote it in the same answer, and is an answer like any other: the app checks none twice.
 */
function isPageData(value: unknown): value is PublicPageData {
  if (!isRecord(value) || value['v'] !== 1 || typeof value['route'] !== 'string') {
    return false;
  }
  const { route, params, mode, data } = value;
  const shape = Object.entries(PAGE_DATA_SHAPES).find(([name]) => name === route)?.[1];
  if (shape === undefined || mode !== shape.mode || !isRecord(params) || !isRecord(data)) {
    return false;
  }
  return shape.param === null
    ? Array.isArray(data[shape.list])
    : typeof params[shape.param] === 'string';
}

/**
 * Whether this browser logged out of a session the server may still know: it then wrote the page for an
 * account nobody here is in. Asked before the first frame, so the store is read here if need be.
 */
function isWrittenForSomeoneGone(): boolean {
  void storage.hydrate();
  try {
    return storage.get('session.ending') !== null;
  } catch {
    return false; // not hydrated
  }
}

let pageDataRead = false;

/** The page data the API inlined, once per page load. Nothing is logged: the block may hold a public profile. */
function readPageData(): PublicPageData | null {
  if (pageDataRead) {
    return null;
  }
  pageDataRead = true;
  const el = document.getElementById('os-page-data');
  if (el === null) {
    return null;
  }
  const text = el.textContent;
  el.remove(); // always, so stale JSON never stays in the page
  if (isWrittenForSomeoneGone()) {
    return null;
  }
  try {
    const block: unknown = JSON.parse(text);
    return isPageData(block) ? block : null;
  } catch {
    return null;
  }
}

/** The viewer the API wrote into the page's head. */
function readPageViewer(): PageViewer | null {
  const said = document.getElementById('os-viewer')?.getAttribute('content');
  if (said === 'account' && isWrittenForSomeoneGone()) {
    return 'visitor';
  }
  return said === 'account' || said === 'visitor' ? said : null;
}

/** POST /r/:nudgeId through sendBeacon, or fetch with keepalive when the beacon is missing or refused. */
function beacon(nudgeId: string, target: BeaconTarget | null): void {
  const url = '/r/' + nudgeId;
  const body = JSON.stringify(target === null ? {} : { target });
  if (typeof navigator.sendBeacon === 'function') {
    try {
      if (navigator.sendBeacon(url, new Blob([body], { type: 'application/json' }))) {
        return;
      }
    } catch {
      // some browsers refuse a Blob whose type is not CORS-safelisted: fall back to fetch
    }
  }
  fetch(url, {
    method: 'POST',
    keepalive: true,
    headers: { 'Content-Type': 'application/json' },
    body,
  }).catch(() => undefined);
}

/** Read at each call: TypeScript declares the function, the browser may not have it. */
function hasViewTransitions(): boolean {
  return typeof document !== 'undefined' && typeof document.startViewTransition === 'function';
}

let timingSheet: CSSStyleSheet | null = null;

/** The transition's durations, in one sheet adopted once through the CSS object model (D-446). */
function applyTiming(css: string): void {
  if (typeof CSSStyleSheet === 'undefined' || !('adoptedStyleSheets' in document)) {
    return; // the browser's own durations apply
  }
  if (timingSheet !== null) {
    timingSheet.replaceSync(css);
    return;
  }
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(css);
  document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
  timingSheet = sheet;
}

const NAME_PROPERTY = 'view-transition-name';

/** The node as an element some part of which is on screen, or null: only such an element is shared. */
function visibleElement(node: unknown): HTMLElement | null {
  if (typeof HTMLElement === 'undefined' || !(node instanceof HTMLElement)) {
    return null;
  }
  const { left, top, right, bottom, width, height } = node.getBoundingClientRect();
  const onScreen =
    width > 0 &&
    height > 0 &&
    right > 0 &&
    bottom > 0 &&
    left < window.innerWidth &&
    top < window.innerHeight;
  return onScreen ? node : null;
}

async function runAlone(update: ViewTransitionRequest['update']): Promise<void> {
  try {
    await update();
  } catch {
    // the caller's own failure: nothing is reported here
  }
}

async function transition(request: ViewTransitionRequest): Promise<ViewTransitionOutcome> {
  if (!hasViewTransitions()) {
    await runAlone(request.update);
    return 'unsupported';
  }
  const name = request.name !== null && isTransitionName(request.name) ? request.name : null;
  const named = new Set<HTMLElement>();
  const share = (node: unknown): void => {
    const element = name === null ? null : visibleElement(node);
    if (element !== null) {
      element.style.setProperty(NAME_PROPERTY, name);
      named.add(element);
    }
  };
  // a name set through the element's style outlives React's renders, so it is always taken back here
  const unshare = (): void => {
    for (const element of named) {
      element.style.removeProperty(NAME_PROPERTY);
    }
    named.clear();
  };
  const run = { updated: false, skipped: false };
  try {
    applyTiming(viewTransitionCss(name, request.timing));
    share(request.source);
    const running = document.startViewTransition(async () => {
      run.updated = true;
      // before the target takes it: two rendered elements with one name make the browser skip
      unshare();
      share(await request.update());
    });
    // a skipped transition rejects ready, at once, while its update goes on and finished resolves
    running.ready.catch(() => {
      run.skipped = true;
    });
    // a failed update rejects this one beside finished
    running.updateCallbackDone.catch(() => undefined);
    await running.finished;
  } catch {
    run.skipped = true;
    if (!run.updated) {
      await runAlone(request.update);
    }
  } finally {
    unshare();
  }
  return run.skipped ? 'skipped' : 'transitioned';
}

type BackHold = { onBack: () => void; pathname: string; index: number | null };

/** The screens that take the browser's Back, the newest last. */
const backHolds: BackHold[] = [];

/** Where the page stands in the browser's history; null in a browser that does not say. */
function historyIndex(): number | null {
  const navigation = (window as { navigation?: Navigation }).navigation;
  return navigation?.currentEntry?.index ?? null;
}

/** Undoes a step a screen holds and runs that screen's own way back; false when no screen holds it. */
function takeHeldStep(event: PopStateEvent): boolean {
  const hold = backHolds.at(-1);
  if (hold === undefined) {
    return false;
  }
  event.stopImmediatePropagation();
  const index = historyIndex();
  if (window.location.pathname === hold.pathname || (index !== null && index === hold.index)) {
    return true; // back where the hold began: the undoing of a step
  }
  // without an index the step is taken for the common one, a single step back
  window.history.go(index === null || hold.index === null ? 1 : hold.index - index);
  hold.onBack();
  return true;
}

function keepAddress(): Unsubscribe {
  const { history } = window;
  const write = history.replaceState.bind(history);
  // the state still goes in: the router finds its place by it. With no address the entry keeps its own
  const keeping = (state: unknown, unused: string): void => {
    write(state, unused);
  };
  history.replaceState = keeping;
  return () => {
    if (history.replaceState === keeping) {
      history.replaceState = write;
    }
  };
}

function holdBack(onBack: () => void): Unsubscribe {
  window.addEventListener('popstate', onHistoryStep, true);
  const hold: BackHold = { onBack, pathname: window.location.pathname, index: historyIndex() };
  backHolds.push(hold);
  return () => {
    const at = backHolds.indexOf(hold);
    if (at !== -1) {
      backHolds.splice(at, 1);
    }
  };
}

type HistoryStepListener = (step: HistoryStep) => boolean;

const historyStepListeners = new Set<HistoryStepListener>();
/** True while a held step is handed on: the router hears it, and no listener is asked again. */
let handingStepOn = false;

function onHistoryStep(event: PopStateEvent): void {
  if (!handingStepOn && takeHeldStep(event)) {
    return;
  }
  // a step the browser animated itself is left alone: a second movement would play over it
  if (handingStepOn || event.hasUAVisualTransition) {
    return;
  }
  const state: unknown = event.state;
  let proceeded = false;
  const proceed = (): void => {
    if (proceeded) {
      return;
    }
    proceeded = true;
    handingStepOn = true;
    // the router reads the address and the history entry as they are now, not the event; what a
    // listener throws is reported by the page and does not come back here
    window.dispatchEvent(new PopStateEvent('popstate', { state }));
    handingStepOn = false;
  };
  for (const listener of [...historyStepListeners]) {
    if (listener({ pathname: window.location.pathname, proceed })) {
      event.stopImmediatePropagation();
      return;
    }
  }
}

function subscribeHistoryStep(listener: HistoryStepListener): Unsubscribe {
  // capturing, so it runs before the router's own listener on the window; added once, however
  // often this is called, and it offers a step to nobody when no listener is left
  window.addEventListener('popstate', onHistoryStep, true);
  historyStepListeners.add(listener);
  return () => {
    historyStepListeners.delete(listener);
  };
}

/** The part of the hero a person reads ends under the first share of the window and starts over the second. */
const PART_READ = { ends: 0.2, starts: 0.5 } as const;

export const links: Links = {
  // Not async: window.open must run inside the caller's press handler.
  openExternal: (url) => {
    const safe = parseSafeUrl(url, SOURCE_URL_MAX);
    if (safe === null) {
      return Promise.resolve<OpenOutcome>('refused');
    }
    return openTab(safe.url);
  },
  // Not async, as openExternal. The URL is a secret (a presigned download): never logged or kept.
  openIssuedUrl: (url) => {
    if (!isIssuedUrlAllowed(url)) {
      return Promise.resolve<OpenOutcome>('refused');
    }
    return openTab(url);
  },
  openMail: (address) => {
    if (!isEmailAddress(address)) {
      return Promise.resolve<OpenOutcome>('refused');
    }
    return handOver('mailto:' + address);
  },
  // Not async, as openExternal.
  openContact: (target) => {
    const url = contactTargetUrl(target);
    return url === null ? Promise.resolve<OpenOutcome>('refused') : handOver(url);
  },
  openAppSettings: () => Promise.resolve(false),
  appSettingsSupported: false,
  routeSheet: { presentation: 'transparentModal' },
  storeListingSupported: false,
  // The website reloads instead.
  openStoreListing: () => Promise.resolve(false),
  reloadOnce: (reason) => {
    const key = reloadKey(reason);
    let done: true | null;
    try {
      done = storage.get(key);
    } catch {
      return false; // storage not hydrated: never risk a reload loop
    }
    if (done === true) {
      return false;
    }
    storage.set(key, true);
    if (!storage.isPersisted(key)) {
      return false; // the flag would not outlive the reload, so the next load would reload again (D-821)
    }
    window.location.reload();
    return true;
  },
  loadAgain: (path) => {
    window.location.replace(path);
    return true;
  },
  hasFinePointer: () => window.matchMedia('(hover: hover) and (pointer: fine)').matches,
  keysSupported: true,
  subscribeKeyDown: (listener) => {
    const handler = (event: KeyboardEvent): void => {
      if (event.isComposing) {
        return;
      }
      const pageEvent: PageKeyEvent = {
        key: event.key,
        altKey: event.altKey,
        ctrlKey: event.ctrlKey,
        metaKey: event.metaKey,
        inTextField: isTextField(event.target),
        preventDefault: () => {
          event.preventDefault();
        },
      };
      listener(pageEvent);
    };
    document.addEventListener('keydown', handler);
    let removed = false;
    return () => {
      if (removed) {
        return;
      }
      removed = true;
      document.removeEventListener('keydown', handler);
    };
  },
  fontsReady: async (faces) => {
    const fonts = pageFonts();
    if (fonts === null) {
      return false;
    }
    try {
      // 16px: the CSS font syntax requires a size; it does not change which face loads and is not a design value
      const loaded = await Promise.all(
        faces.map((f) => fonts.load(String(f.weight) + ' 16px "' + f.family + '"')),
      );
      return loaded.every((list) => list.length > 0);
    } catch {
      return false;
    }
  },
  appPromotionSupported: true,
  get appOffered() {
    return appOfferedHere();
  },
  appTarget: appTargetFor,
  followAppTarget: (target) => {
    window.location.assign(target.href);
  },
  readPublicPageData: readPageData,
  pageViewer: readPageViewer,
  publicHeroPart: () => {
    const hero = document.getElementById('os-hero');
    if (hero === null || hero.scrollTop <= 0) return null;
    const parts = [...hero.querySelectorAll<HTMLElement>('[data-part]')];
    const height = hero.clientHeight;
    const read = parts.find(
      (part) => part.getBoundingClientRect().bottom > height * PART_READ.ends,
    );
    if (read === undefined || read.getBoundingClientRect().top > height * PART_READ.starts) {
      return null;
    }
    return read.dataset['part'] ?? null;
  },
  removePublicHero: (list) => {
    const view = document.getElementById('os-hero');
    if (view !== null) removeView(view, list);
  },
  keepAddress,
  sendBeacon: beacon,
  get viewTransitionsSupported() {
    return hasViewTransitions();
  },
  runViewTransition: transition,
  subscribeHistoryStep,
  holdBack,
  newestLink: () => null,
  whenQuiet,
  keepPlace: () => undefined,
  takeRestart: () => null,
};

export type * from './types';
