import {
  BRAND,
  brandVariant,
  movedPath,
  RETIRED_CREATE_PATH,
  routeClassOf,
  safeInternalPath,
  signInPath,
  siteOrigin,
  START_PATH,
} from '@citizenrun/shared';
import type {
  BrandVariantName,
  FeedEventInput as FeedBatchEventInput,
  OnboardingStep,
  RouteClass,
} from '@citizenrun/shared';
import Constants from 'expo-constants';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';

import { currentPath, trackCurrentPath } from '@/lib/current-path';
import { NAV_ITEMS, navItemAt } from '@/lib/nav-items';
import type { NavItemId } from '@/lib/nav-items';
import { noteOpener } from '@/lib/opener';
import { noteRetiredPage } from '@/lib/retired-page';
import { assertRouterPath } from '@/lib/router-path';
import type { Href } from '@/lib/view-models/common.types';
import { links } from '@/platform/links';
import { session } from '@/platform/session';

export { currentPath, trackCurrentPath };
export type { NavItemId } from '@/lib/nav-items';

export type Breakpoint = 'compact' | 'medium' | 'expanded';
export type GuardSystemScreen = 'update';
export type GuardSession =
  | { kind: 'none' } // no session
  | { kind: 'pending' } // a session may exist; Me not loaded
  | { kind: 'ready'; onboardingStep: OnboardingStep; role: 'user' | 'admin' };
export type GuardInput = {
  path: string; // the target's path, no query string, no hash
  query?: string; // the target's query with its '?', where a moved page reads it
  next: string | null; // the target's raw `next` query parameter
  rememberedNext: string | null; // rule N3
  session: GuardSession;
  upgradeBlocked: boolean; // the last /v1 answer was 426 and links.reloadOnce answered false
  revealShowing: boolean; // SCR-onboarding-reveal
  devRoutesAllowed: boolean; // SCR-root-layout
};
export type GuardResult =
  { kind: 'stay' } | { kind: 'redirect'; to: Href } | { kind: 'system'; screen: GuardSystemScreen };

export const ONBOARDING_STEPS = ['photo', 'handle', 'issues', 'location'] as const;
type OnboardingStepName = (typeof ONBOARDING_STEPS)[number];

// SCR-root-layout, SCR-not-found
const BARE_CLASSES: ReadonlySet<RouteClass> = new Set(['auth', 'onboarding', 'dev', 'unknown']);
const NOT_FOLLOWED_BY_NEXT: ReadonlySet<RouteClass> = new Set(['auth', 'onboarding']);
const ONBOARDING_PREFIX = '/onboarding/';

// 06a 4.6, rule N1
export { safeInternalPath };

// A route's query parameter: the router answers an array for a name the address repeats, and the
// first value counts.
export function searchParamOf(value: string | readonly string[] | undefined): string | null {
  if (value === undefined) {
    return null;
  }
  return typeof value === 'string' ? value : (value[0] ?? null);
}

// Rules N1, N3
export function nextPathOf(raw: string | null): string | null {
  if (raw === null || raw === '') {
    return null;
  }
  // Preserve only the canonical public district link across sign-in.
  if (/^\/explore\?view=map&office=[a-z0-9-]{1,200}$/.test(raw)) return raw;
  const cut = /[?#]/.exec(raw);
  const path = safeInternalPath(cut === null ? raw : raw.slice(0, cut.index));
  if (path === '/' || NOT_FOLLOWED_BY_NEXT.has(routeClassOf(path))) return null;
  return movedPath(path) ?? path;
}

// SCR-welcome
export function welcomeHref(next: string | null): Href {
  const path = nextPathOf(next);
  return path === null ? '/welcome' : `/welcome?next=${encodeURIComponent(path)}`;
}

// Rule N4
export function signInHref(path: string): Href {
  return signInPath(path);
}

export function onboardingHref(step: OnboardingStepName): Href {
  return `${ONBOARDING_PREFIX}${step}`;
}

function stepOfPath(path: string): OnboardingStepName | null {
  const segment = path.slice(ONBOARDING_PREFIX.length).split('/')[0] ?? '';
  return ONBOARDING_STEPS.find((step) => step === segment) ?? null;
}

const STAY: GuardResult = { kind: 'stay' };

/** SCR-root-layout; L-route-classes */
export function visitorMayStay(cls: RouteClass): boolean {
  switch (cls) {
    case 'public':
    case 'auth':
    case 'record_page':
    case 'unknown': // the not-found page, never sign-in (D-1088)
      return true;
    case 'onboarding':
    case 'session':
    case 'dev':
      return false;
    default: {
      const unplaced: never = cls;
      return unplaced;
    }
  }
}

function redirect(to: Href): GuardResult {
  return { kind: 'redirect', to };
}

/** Where the page the guard is asked about is now; null for one that stayed. */
function movedTarget({ path, query = '', next }: GuardInput): string | null {
  if (path === '/') {
    return movedPath(next === null ? '/' : `/?next=${encodeURIComponent(next)}`);
  }
  return movedPath(`${path}${query}`);
}

// SCR-root-layout guards, rows D and 1 to 13
export function resolveGuard(input: GuardInput): GuardResult {
  const cls = routeClassOf(input.path.split('?')[0] ?? input.path);
  const { session: current } = input;

  if (cls === 'dev') {
    return input.devRoutesAllowed ? STAY : redirect(START_PATH);
  }
  if (input.upgradeBlocked) {
    return { kind: 'system', screen: 'update' };
  }

  // A page that has moved: straight to where the guard lets the person in its new place (D-1175).
  const moved = movedTarget(input);
  if (moved !== null) {
    const there = resolveGuard({ ...input, path: moved, query: '', next: null });
    return there.kind === 'stay' ? redirect(moved) : there;
  }

  if (current.kind === 'none') {
    if (visitorMayStay(cls)) {
      return STAY;
    }
    if (cls === 'onboarding') {
      return redirect('/welcome');
    }
    if (cls === 'session') {
      return redirect(signInHref(input.path));
    }
    return STAY;
  }

  if (current.kind === 'pending') {
    return STAY;
  }

  const step = current.onboardingStep;
  if (step !== 'done') {
    if (cls !== 'onboarding') {
      return redirect(onboardingHref(step));
    }
    const pathStep = stepOfPath(input.path);
    if (pathStep !== null && ONBOARDING_STEPS.indexOf(pathStep) > ONBOARDING_STEPS.indexOf(step)) {
      return redirect(onboardingHref(step));
    }
    return STAY;
  }

  if ((cls === 'auth' || cls === 'onboarding') && !input.revealShowing) {
    return redirect(nextPathOf(input.next) ?? nextPathOf(input.rememberedNext) ?? START_PATH);
  }
  return STAY;
}

// AppShellProps.mode
export function shellModeFor(path: string, systemReplacesNavigator: boolean): 'app' | 'bare' {
  return systemReplacesNavigator || BARE_CLASSES.has(routeClassOf(path)) ? 'bare' : 'app';
}

export function tabItemOf(path: string): NavItemId | null {
  return navItemAt(path)?.id ?? null;
}

let rememberedTab: NavItemId | null = null;

function isAt(path: string, root: string): boolean {
  return path === root || path.startsWith(`${root}/`);
}

// AppShellProps.active, PC6B-11
export function activeItemFor(path: string): NavItemId | null {
  // The start leads on to Explore, so its place in the menu is marked before it is there.
  const tab = tabItemOf(path === '/' ? START_PATH : path);
  if (tab !== null) {
    return tab;
  }
  if (isAt(path, '/chats')) {
    return 'chats';
  }
  if (isAt(path, '/settings')) {
    return 'profile';
  }
  if (BARE_CLASSES.has(routeClassOf(path))) {
    return null;
  }
  return rememberedTab;
}

export function rememberTabItem(item: NavItemId): void {
  rememberedTab = item;
}

// D-1088: a visitor opens Explore; every other destination asks for an account.
const VISITOR_ITEM: NavItemId = 'explore';

// AppShellProps.onNavigate
export function navTargetFor(item: NavItemId, signedIn: boolean): Href {
  const target = tabRootFor(item);
  return signedIn || item === VISITOR_ITEM ? target : signInHref(target);
}

// AppShellProps.onReselect
export function tabRootFor(item: NavItemId): Href {
  return NAV_ITEMS.find(({ id }) => id === item)?.path ?? START_PATH;
}

export function isAtLocation(to: Href, path: string, next: string | null): boolean {
  const mark = to.indexOf('?');
  const toPath = mark === -1 ? to : to.slice(0, mark);
  const query = mark === -1 ? '' : to.slice(mark + 1);
  return toPath === path && new URLSearchParams(query).get('next') === next;
}

// Rule N3
let rememberedNext: string | null = null;

export function rememberNext(raw: string | null): void {
  rememberedNext = nextPathOf(raw);
}

export function peekRememberedNext(): string | null {
  return rememberedNext;
}

export function clearRememberedNext(): void {
  rememberedNext = null;
}

type RouterOp = 'push' | 'replace' | 'dismissTo';

let navigationReady = false;
let heldNavigation: { op: RouterOp; path: string } | null = null;

/**
 * True where the app draws the sheet of a route itself, over the page the route was opened from: the
 * web. A phone's navigator draws it.
 */
export function drawsRouteSheet(): boolean {
  return links.routeSheet.presentation === 'transparentModal';
}

const RUN_PLAN_PATH = /^(\/office\/[^/?#]+)\/run$/;

/**
 * The office of the plan at `path`, where the plan's sheet is the app's own and has to stand over a
 * page. A plan that comes in the place of another route, as after sign-in, has none under it: its
 * office takes that place, and the plan opens over it, as a plan opened by its address does.
 */
function officeUnder(path: string): string | null {
  return drawsRouteSheet() ? (RUN_PLAN_PATH.exec(path)?.[1] ?? null) : null;
}

function perform(op: RouterOp, path: string): void {
  const safe = safeInternalPath(path);
  const target = movedPath(safe) ?? safe;
  if (safe === RETIRED_CREATE_PATH) noteRetiredPage();
  assertRouterPath(target); // checked by safeInternalPath; typed routes do not list every path
  noteOpener();
  const office = op === 'push' ? null : officeUnder(target);
  if (office !== null) {
    perform(op, office);
    router.push(target);
    return;
  }
  switch (op) {
    case 'push':
      router.push(target);
      return;
    case 'replace':
      router.replace(target);
      return;
    case 'dismissTo':
      router.dismissTo(target);
      return;
  }
}

function request(op: RouterOp, path: string): void {
  if (!navigationReady) {
    heldNavigation = { op, path };
    return;
  }
  perform(op, path);
}

export function navigateTo(path: string): void {
  request('push', path);
}

/**
 * Opens a destination of the menu. Between the tabs it is a change of tab. From a page that stands
 * over them it goes back to the tabs that are there, so there is never a second set, nor a second
 * map; Chats, which stands over the tabs itself, takes the place of that page.
 */
export function openDestination(item: NavItemId): void {
  const here = navItemAt(currentPath());
  request(here === null || here.id === 'chats' ? 'dismissTo' : 'push', tabRootFor(item));
}

export function replaceWith(path: string): void {
  request('replace', path);
}

export function dismissTo(path: string): void {
  request('dismissTo', path);
}

// The page a session ended on, until the router has left it.
let leftPath: string | null = null;

/**
 * Opens Explore for a person whose session ends here and dismisses the pages over it: Back would lead the
 * next person to their addresses. Tabs opened twice, as a wide window can, keep the lower ones. Nobody is
 * asked to sign in for the page they leave.
 */
export function leaveForStart(): void {
  leftPath = currentPath();
  dismissTo(START_PATH);
}

/** Whether the app still shows the page `leaveForStart` is leaving: the router goes a moment later. */
export function isLeaving(path: string): boolean {
  if (path === START_PATH || path !== leftPath) leftPath = null;
  return leftPath !== null;
}

// SCR-office-slug-run: the office path under the plan while the plan is a sheet. Memory only.
let sheetOver: string | null = null;

/** Says that the plan of the office at `officePath` stands as a sheet; the answer takes it back. */
export function holdRunPlanSheet(officePath: string): () => void {
  sheetOver = officePath;
  return () => {
    if (sheetOver === officePath) {
      sheetOver = null;
    }
  };
}

/**
 * Closes the plan's sheet before a link or a push opens `target`. iOS keeps a sheet above every page
 * opened after it, so the page would wait unseen under the plan. A target that is the open plan
 * itself keeps it.
 */
export function closeRunPlanSheet(target: string): void {
  if (sheetOver === null || !navigationReady || currentPath() !== `${sheetOver}/run`) {
    return;
  }
  const end = target.search(/[?#]/);
  // A link has its scheme and host before the path, a push the path alone.
  if (!(end === -1 ? target : target.slice(0, end)).endsWith(currentPath())) {
    perform('dismissTo', sheetOver);
  }
}

/** Whether the current route was pushed from another screen of the app: false on a direct load. */
export function canGoBack(): boolean {
  return navigationReady && router.canGoBack();
}

export function goBack(fallback: string): void {
  if (!navigationReady) {
    heldNavigation = { op: 'replace', path: fallback };
    return;
  }
  if (router.canGoBack()) {
    router.back();
    return;
  }
  replaceWith(fallback);
}

export function markNavigationReady(): void {
  navigationReady = true;
  const held = heldNavigation;
  heldNavigation = null;
  if (held !== null) {
    perform(held.op, held.path);
  }
}

export function isNavigationReady(): boolean {
  return navigationReady;
}

function isVariantName(value: unknown): value is BrandVariantName {
  return typeof value === 'string' && Object.hasOwn(BRAND.variants, value);
}

/** The app's own public page paths: the legal pages and the shareable post, user, person and office pages. */
export type PublicPagePath =
  | '/privacy'
  | '/terms'
  | '/content-policy'
  | `/p/${string}`
  | `/u/${string}`
  | `/c/${string}`
  | `/office/${string}`;

// 06b 1.4 "Links to the public pages"; E-WEB-06 to E-WEB-08
export function publicPageUrl(path: PublicPagePath): string {
  const variant: unknown = Constants.expoConfig?.extra?.variant;
  if (isVariantName(variant) && brandVariant(variant).host !== null) {
    return `${siteOrigin(variant)}${path}`;
  }
  try {
    return `${session.apiOrigin}${path}`;
  } catch {
    return path;
  }
}

export function mapOfficeSlug(value: string | readonly string[] | undefined): string | null {
  const slug = searchParamOf(value);
  return slug !== null && /^[a-z0-9-]{1,200}$/.test(slug) ? slug : null;
}

export function exploreMapHref(slug: string): Href {
  const href = `/explore?view=map&office=${encodeURIComponent(slug)}`;
  assertRouterPath(href);
  return href;
}

export function openExploreOnOffice(slug: string): void {
  navigateTo(exploreMapHref(slug));
}

export function clearExploreOfficeParam(): void {
  router.setParams({ office: undefined });
}

/** Whether the route asks for the viewer's own Following list (FOLLOWING_PATH). */
export function asksForFollowing(list: string | readonly string[] | undefined): boolean {
  return searchParamOf(list) === 'following';
}

export function clearProfileListParam(): void {
  router.setParams({ list: undefined });
}

// SCR-onboarding-reveal. Memory only.
let revealShowing = false;
const revealListeners = new Set<() => void>();

function subscribeRevealShowing(listener: () => void): () => void {
  revealListeners.add(listener);
  return () => {
    revealListeners.delete(listener);
  };
}

function readRevealShowing(): boolean {
  return revealShowing;
}

/** True while SCR-onboarding-reveal is drawn. Memory only. */
export function setRevealShowing(showing: boolean): void {
  if (revealShowing === showing) return;
  revealShowing = showing;
  for (const listener of [...revealListeners]) {
    listener();
  }
}

export function useRevealShowing(): boolean {
  return useSyncExternalStore(subscribeRevealShowing, readRevealShowing, readRevealShowing);
}

// SCR-root-layout's / default: a one-shot flag held in memory only.
let searchFocusRequested = false;

/** The / default of SCR-root-layout: a one-shot flag held in memory only. It navigates nowhere. */
export function requestSearchFocus(): void {
  searchFocusRequested = true;
}

/** Whether a search-focus request was pending; clears it. SCR-explore calls it each time it gains focus. */
export function takeSearchFocusRequest(): boolean {
  const requested = searchFocusRequested;
  searchFocusRequested = false;
  return requested;
}

// The person page's claim dialog, asked for from another screen (D-798). Memory only.
let claimDialogPersonId: string | null = null;

/** Asks the person page of this person to open its claim dialog when it next draws. Memory only. */
export function requestClaimDialog(personId: string): void {
  claimDialogPersonId = personId;
}

/** True once when the kept request names this person, which clears it; false otherwise. */
export function takeClaimDialogRequest(personId: string): boolean {
  if (claimDialogPersonId === null || claimDialogPersonId !== personId) {
    return false;
  }
  claimDialogPersonId = null;
  return true;
}

/** True where keys move through a page (J and K in Home's feed): the web. Never on a phone. */
export function movesByKeys(): boolean {
  return links.keysSupported;
}

/** Whether the screen it is called in is the one in front. False until the first focus effect. */
export function useScreenFocused(): boolean {
  const [focused, setFocused] = useState(false);
  useFocusEffect(
    useCallback(() => {
      setFocused(true);
      return () => {
        setFocused(false);
      };
    }, []),
  );
  return focused;
}

// SCR-home: the origin of the feed item a page was opened from, held in memory only, never in a URL
// or on the device (INV-40).
export type FeedOrigin = { snapshotId: string; position: number; itemKey: string };
// FeedBatchEventName: the app entry of the shared package carries the feed schemas as types only.
type FeedBatchEventName = FeedBatchEventInput['event'];
export type FeedOriginEvent = Exclude<FeedBatchEventName, 'impression' | 'dwell'>;
export type FeedEventSink = (origin: FeedOrigin, event: FeedOriginEvent) => void;
export const FEED_ORIGIN_CLAIM_MS = 10_000; // feed origin: a page opened from a feed item claims it within this

let pendingOrigin: { pathKey: string | null; origin: FeedOrigin; at: number } | null = null;
let feedEventSink: FeedEventSink | null = null;

/** The path without '#…', '?…' and a trailing '/', so '/office/x#filing' and '/office/x' match. */
export function originPathKey(path: string): string {
  const cut = /[?#]/.exec(path);
  let key = cut === null ? path : path.slice(0, cut.index);
  while (key.length > 1 && key.endsWith('/')) {
    key = key.slice(0, -1);
  }
  return key;
}

/** Records the origin of the feed item being opened; with path, only that page may claim it. */
export function rememberFeedOrigin(origin: FeedOrigin, path?: string, now?: number): void {
  pendingOrigin = {
    pathKey: path === undefined ? null : originPathKey(path),
    origin,
    at: now ?? Date.now(),
  };
}

/** The origin a page at path may claim at now, if any. Reads only. */
export function peekFeedOrigin(path: string, now: number): FeedOrigin | null {
  const pending = pendingOrigin;
  if (pending === null || now - pending.at > FEED_ORIGIN_CLAIM_MS) {
    return null;
  }
  return pending.pathKey === null || pending.pathKey === originPathKey(path)
    ? pending.origin
    : null;
}

/** Clears the remembered origin when it is still this one. */
export function releaseFeedOrigin(origin: FeedOrigin): void {
  if (pendingOrigin !== null && pendingOrigin.origin === origin) {
    pendingOrigin = null;
  }
}

/** Sets the one sink of feed-origin events; the returned function clears it while it is still this sink. */
export function setFeedEventSink(sink: FeedEventSink): () => void {
  const registration: FeedEventSink = (origin, event) => {
    sink(origin, event);
  };
  feedEventSink = registration;
  return () => {
    if (feedEventSink === registration) {
      pendingOrigin = null;
      feedEventSink = null;
    }
  };
}

export function reportFeedOriginEvent(origin: FeedOrigin | null, event: FeedOriginEvent): void {
  const sink = feedEventSink;
  if (origin === null || sink === null) {
    return;
  }
  sink(origin, event);
}

/** A delayed action belongs to the tracker that was active when it began. */
export function captureFeedReporter(origin: FeedOrigin | null): (event: FeedOriginEvent) => void {
  const sink = feedEventSink;
  return (event) => {
    if (sink === feedEventSink) reportFeedOriginEvent(origin, event);
  };
}

/** The origin the page at path claimed when it mounted; held while it stays mounted. */
export function useFeedOrigin(path: string): FeedOrigin | null {
  const [origin] = useState(() => peekFeedOrigin(path, Date.now()));
  useEffect(() => {
    if (origin !== null) {
      releaseFeedOrigin(origin);
    }
  }, [origin]);
  return origin;
}

/** The page's origin and a reporter of the actions taken on its own subject. Reports nothing by itself. */
export function useFeedOriginReporter(path: string): {
  origin: FeedOrigin | null;
  report: (event: FeedOriginEvent) => void;
} {
  const origin = useFeedOrigin(path);
  const [report] = useState(() => captureFeedReporter(origin));
  return { origin, report };
}

/**
 * Restores every module default: the remembered next and tab, the tracked path, readiness, the held
 * navigation, the open sheet, the reveal flag, the search-focus request and the remembered feed
 * origin.
 */
export function resetNavigationState(): void {
  sheetOver = null;
  leftPath = null;
  pendingOrigin = null;
  revealShowing = false;
  searchFocusRequested = false;
  rememberedNext = null;
  rememberedTab = null;
  trackCurrentPath('/');
  navigationReady = false;
  heldNavigation = null;
}
