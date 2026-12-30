import { contactTargetUrl } from '@/lib/contact-target';
import type { ContactTarget } from '@/lib/contact-target';
import type { NudgeId, PublicPageData } from '@citizenrun/shared';

import type {
  AppTarget,
  BeaconTarget,
  HistoryStep,
  Links,
  OpenOutcome,
  PageFontFace,
  PageKeyEvent,
  PageViewer,
  ReloadReason,
  RouteSheetPresentation,
  ScreenRestart,
} from '@/platform/links/types';

/** openIssuedUrl records no URL (a presigned link is a secret); openMail and openContact record no address; runViewTransition no node. */
export type LinksFakeCall =
  | { op: 'openExternal'; url: string }
  | { op: 'openIssuedUrl' }
  | { op: 'openMail' }
  | { op: 'openContact'; kind: ContactTarget['kind'] }
  | { op: 'openAppSettings' }
  | { op: 'openStoreListing' }
  | { op: 'reloadOnce'; reason: ReloadReason }
  | { op: 'loadAgain'; path: string }
  | { op: 'subscribeKeyDown' }
  | { op: 'fontsReady'; faces: readonly PageFontFace[] }
  | { op: 'followAppTarget'; href: string }
  | { op: 'sendBeacon'; nudgeId: NudgeId; target: BeaconTarget | null }
  | { op: 'removePublicHero'; list?: string }
  | { op: 'keepAddress' }
  | { op: 'releaseAddress' }
  | { op: 'runViewTransition'; name: string | null }
  | { op: 'subscribeHistoryStep' }
  | { op: 'keepPlace'; path: string; route: string | null };

/** A scripted app target: one answer for every path, or a function of the path the code passed. */
export type ScriptedAppTarget = AppTarget | null | ((path: string) => AppTarget | null);

type KeyListener = (event: PageKeyEvent) => void;
type HistoryStepListener = (step: HistoryStep) => boolean;

const calls: LinksFakeCall[] = [];
const keyListeners = new Set<KeyListener>();
const historyStepListeners = new Set<HistoryStepListener>();
const backHolds: (() => void)[] = [];
const quietWork = new Map<() => void, { onlyFast?: boolean } | undefined>();
const reloaded = new Set<ReloadReason>();
const scriptedReloads = new Map<ReloadReason, boolean[]>();
const state: {
  finePointer: boolean;
  keysSupported: boolean;
  appSettingsSupported: boolean;
  routeSheet: RouteSheetPresentation;
  storeListingSupported: boolean;
  appPromotionSupported: boolean;
  appOffered: boolean | null;
  open: OpenOutcome;
  issuedUrl: OpenOutcome;
  fontsReady: boolean;
  appTarget: ScriptedAppTarget;
  publicPageData: PublicPageData | null;
  publicHero: boolean;
  pageViewer: PageViewer | null;
  viewTransitionsSupported: boolean;
  newestLink: string | null;
  restart: ScreenRestart | null;
} = {
  finePointer: true,
  keysSupported: true,
  appSettingsSupported: true,
  routeSheet: 'formSheet',
  storeListingSupported: false,
  appPromotionSupported: false,
  appOffered: null,
  open: 'opened',
  issuedUrl: 'opened',
  fontsReady: true,
  appTarget: null,
  publicPageData: null,
  publicHero: false,
  pageViewer: null,
  viewTransitionsSupported: false,
  newestLink: null,
  restart: null,
};

export const links: Links = {
  openExternal: (url) => {
    calls.push({ op: 'openExternal', url });
    return Promise.resolve(state.open);
  },
  openIssuedUrl: () => {
    calls.push({ op: 'openIssuedUrl' });
    return Promise.resolve(state.issuedUrl);
  },
  openMail: () => {
    calls.push({ op: 'openMail' });
    return Promise.resolve(state.open);
  },
  openContact: (target) => {
    if (contactTargetUrl(target) === null) {
      return Promise.resolve('refused');
    }
    calls.push({ op: 'openContact', kind: target.kind });
    return Promise.resolve(state.open);
  },
  openAppSettings: () => {
    calls.push({ op: 'openAppSettings' });
    return Promise.resolve(true);
  },
  get routeSheet() {
    return { presentation: state.routeSheet };
  },
  get appSettingsSupported() {
    return state.appSettingsSupported;
  },
  get storeListingSupported() {
    return state.storeListingSupported;
  },
  openStoreListing: () => {
    calls.push({ op: 'openStoreListing' });
    return Promise.resolve(state.storeListingSupported);
  },
  reloadOnce: (reason) => {
    calls.push({ op: 'reloadOnce', reason });
    const answer = scriptedReloads.get(reason)?.shift() ?? !reloaded.has(reason);
    if (answer) {
      reloaded.add(reason);
    }
    return answer;
  },
  // As the phones answer; a test of the website mocks it.
  loadAgain: (path) => {
    calls.push({ op: 'loadAgain', path });
    return false;
  },
  hasFinePointer: () => state.finePointer,
  get keysSupported() {
    return state.keysSupported;
  },
  subscribeKeyDown: (listener) => {
    calls.push({ op: 'subscribeKeyDown' });
    keyListeners.add(listener);
    return () => {
      keyListeners.delete(listener);
    };
  },
  fontsReady: (faces) => {
    calls.push({ op: 'fontsReady', faces: [...faces] });
    return Promise.resolve(state.fontsReady);
  },
  get appPromotionSupported() {
    return state.appPromotionSupported;
  },
  get appOffered() {
    return state.appOffered ?? state.appPromotionSupported;
  },
  appTarget: (path) =>
    typeof state.appTarget === 'function' ? state.appTarget(path) : state.appTarget,
  followAppTarget: (target) => {
    calls.push({ op: 'followAppTarget', href: target.href });
  },
  readPublicPageData: () => state.publicPageData,
  pageViewer: () => state.pageViewer,
  removePublicHero: (list) => {
    calls.push({ op: 'removePublicHero', ...(list === undefined ? {} : { list }) });
  },
  hasPublicHero: () => state.publicHero,
  keepAddress: () => {
    calls.push({ op: 'keepAddress' });
    return () => {
      calls.push({ op: 'releaseAddress' });
    };
  },
  sendBeacon: (nudgeId, target) => {
    calls.push({ op: 'sendBeacon', nudgeId, target });
  },
  get viewTransitionsSupported() {
    return state.viewTransitionsSupported;
  },
  runViewTransition: async (request) => {
    calls.push({ op: 'runViewTransition', name: request.name });
    const supported = state.viewTransitionsSupported;
    try {
      await request.update();
    } catch {
      return supported ? 'skipped' : 'unsupported'; // the module never rejects
    }
    return supported ? 'transitioned' : 'unsupported';
  },
  subscribeHistoryStep: (listener) => {
    calls.push({ op: 'subscribeHistoryStep' });
    historyStepListeners.add(listener);
    return () => {
      historyStepListeners.delete(listener);
    };
  },
  holdBack: (onBack) => {
    backHolds.push(onBack);
    return () => {
      const at = backHolds.indexOf(onBack);
      if (at !== -1) backHolds.splice(at, 1);
    };
  },
  newestLink: () => state.newestLink,
  // Runs when the test says that the page is quiet.
  whenQuiet: (work, options) => {
    quietWork.set(work, options);
    return () => {
      quietWork.delete(work);
    };
  },
  keepPlace: (path, route) => {
    calls.push({ op: 'keepPlace', path, route });
  },
  takeRestart: () => {
    const { restart } = state;
    state.restart = null;
    return restart;
  },
};

export const linksFake = {
  calls: calls as readonly LinksFakeCall[],
  /** False is a touch screen: no mouse, and no keyboard but the one on the screen. */
  setFinePointer: (value: boolean): void => {
    state.finePointer = value;
  },
  /** False is a phone, which has no keys to move through a list. */
  setKeysSupported: (value: boolean): void => {
    state.keysSupported = value;
  },
  /** Calls every listener subscribed through subscribeKeyDown. */
  emitKey: (event: PageKeyEvent): void => {
    for (const listener of [...keyListeners]) {
      listener(event);
    }
  },
  /**
   * Offers a step through the browser's history to the listeners of subscribeHistoryStep, in order,
   * until one holds it; answers whether one did.
   */
  emitHistoryStep: (step: HistoryStep): boolean => {
    for (const listener of [...historyStepListeners]) {
      if (listener(step)) return true;
    }
    return false;
  },
  /** The system's Back: runs the newest hold and answers whether one took it. */
  pressBack: (): boolean => {
    const onBack = backHolds.at(-1);
    onBack?.();
    return onBack !== undefined;
  },
  /** The page has nothing to do: runs what waits for it, each once, and answers how many there were. */
  /** The page is quiet, on a connection that is fast or not: how much ran. */
  beQuiet: (isFast = true): number => {
    const waiting = [...quietWork]
      .filter(([, options]) => isFast || options?.onlyFast !== true)
      .map(([work]) => work);
    quietWork.clear();
    for (const work of waiting) {
      work();
    }
    return waiting.length;
  },
  setAppSettingsSupported: (value: boolean): void => {
    state.appSettingsSupported = value;
  },
  /** 'formSheet' by default (the phone apps); a test of the web's sheet sets 'transparentModal'. */
  setRouteSheet: (presentation: RouteSheetPresentation): void => {
    state.routeSheet = presentation;
  },
  setStoreListingSupported: (value: boolean): void => {
    state.storeListingSupported = value;
  },
  /** False by default (the phone apps); a test of a web path sets it to true. */
  get appPromotionSupported(): boolean {
    return state.appPromotionSupported;
  },
  set appPromotionSupported(value: boolean) {
    state.appPromotionSupported = value;
  },
  /** True by default on the web, as where the stores have the app; false says that none has it yet. */
  set appOffered(value: boolean) {
    state.appOffered = value;
  },
  get storeListingSupported(): boolean {
    return state.storeListingSupported;
  },
  set storeListingSupported(value: boolean) {
    state.storeListingSupported = value;
  },
  /** The answer of appTarget (default null); the function form gets the path the code passed. */
  scriptAppTarget: (answer: ScriptedAppTarget): void => {
    state.appTarget = answer;
  },
  /** The answer of readPublicPageData (default null), given on every call. */
  scriptPublicPageData: (answer: PublicPageData | null): void => {
    state.publicPageData = answer;
  },
  /** Whether a view the server drew stands on the page (default false). */
  scriptPublicHero: (stands: boolean): void => {
    state.publicHero = stands;
  },
  /** The answer of pageViewer (default null). */
  scriptPageViewer: (answer: PageViewer | null): void => {
    state.pageViewer = answer;
  },
  /** The next answers of reloadOnce(reason), in order; the default rule applies once they are used. */
  scriptReloadOnce: (reason: ReloadReason, answers: readonly boolean[]): void => {
    scriptedReloads.set(reason, [...answers]);
  },
  /** The answer of openIssuedUrl. */
  scriptIssuedUrl: (outcome: OpenOutcome): void => {
    state.issuedUrl = outcome;
  },
  /** False by default (the phone apps, and a browser without View Transitions). */
  setViewTransitionsSupported: (value: boolean): void => {
    state.viewTransitionsSupported = value;
  },
  /** The link the system opened the app with last (default null). */
  setNewestLink: (url: string | null): void => {
    state.newestLink = url;
  },
  /** The restart takeRestart tells of, once (default null). */
  scriptRestart: (restart: ScreenRestart): void => {
    state.restart = restart;
  },
  scriptFontsReady: (answer: boolean): void => {
    state.fontsReady = answer;
  },
  /** The answer of openExternal, openMail and openContact. */
  scriptOpen: (outcome: OpenOutcome): void => {
    state.open = outcome;
  },
  reset: (): void => {
    calls.length = 0;
    keyListeners.clear();
    historyStepListeners.clear();
    backHolds.length = 0;
    quietWork.clear();
    reloaded.clear();
    scriptedReloads.clear();
    state.appSettingsSupported = true;
    state.routeSheet = 'formSheet';
    state.storeListingSupported = false;
    state.finePointer = true;
    state.keysSupported = true;
    state.appPromotionSupported = false;
    state.appOffered = null;
    state.open = 'opened';
    state.issuedUrl = 'opened';
    state.fontsReady = true;
    state.appTarget = null;
    state.publicPageData = null;
    state.publicHero = false;
    state.pageViewer = null;
    state.viewTransitionsSupported = false;
    state.newestLink = null;
    state.restart = null;
  },
};
