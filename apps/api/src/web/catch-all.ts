import type { Context, Env, MiddlewareHandler } from 'hono';
import {
  appOfferedTo,
  brandVariant,
  createI18n,
  explorePageMeta,
  LANDING_PATH,
  landingPageMeta,
  movedPath,
  RETIRED_CREATE_PATH,
  routeClassOf,
  signInPath,
  signInPlaceOf,
  START_PATH,
} from '@citizenrun/shared';
import { PAGE_READ_UNITS } from '../config/rate-limits.ts';
import type { Deps } from '../deps.ts';
import { readerOf, spendDailyReads } from '../middleware/daily-reads.ts';
import { isV1Path } from '../middleware/route-meta.ts';
import {
  SESSION_TOKEN_PATTERN,
  publicSessionOptions,
  resolveSession,
} from '../middleware/session.ts';
import type { Viewer } from '../middleware/session.ts';
import { readSessionCookie } from '../middleware/session-cookie.ts';
import type { ApiEnv as RouterEnv } from '../router.ts';
import { landingOpen } from '../services/explore/landing-open.ts';
import { appBar } from './app-bar.ts';
import { webAssetsFor } from './assets.ts';
import type { WebAssets } from './assets.ts';
import {
  buildPublicPageData,
  renderDataBlock,
  renderHeadTags,
  withAppBar,
  withViewer,
} from './inject.ts';
import type { PublicPageResult } from './inject.ts';
import { classifyUserAgent } from './go-host.ts';
import { withGoogleReturn } from './google-return.ts';
import { pageContextOf, pageTranslator } from './public-pages/context.ts';
import { exploreFirstSource } from './public-pages/explore-first.ts';
import { withLightOutlines } from './public-pages/explore-outlines.ts';
import { exploreOwn } from './public-pages/explore-own.ts';
import {
  exploreCells,
  exploreParts,
  exploreTopics,
  exploreView,
  landingCard,
} from './public-pages/explore-view.ts';
import { landingView } from './public-pages/landing-view.ts';
import { listHead, listViewAt } from './public-pages/list-view.ts';
import { officePage } from './public-pages/office.ts';
import { personPage } from './public-pages/person.ts';
import { postPage } from './public-pages/post.ts';
import { signInHead, signInView } from './public-pages/sign-in-view.ts';
import { userPage } from './public-pages/user.ts';
import { resolveRecordPage } from './record-pages.ts';
import {
  closeHeadToRobots,
  fillShell,
  fillShellParts,
  pageDataBlock,
  renderPageHead,
} from './shell.ts';

const PLAIN_TEXT = 'text/plain; charset=utf-8';
const HTML = 'text/html; charset=utf-8';

/**
 * A step of the catch-all row that a `/v1` path skips (D-824): the row's `*` also matches an
 * unclaimed `/v1` `GET` and every `/v1` route mounted after it, which the `web_page` limiter must
 * not count and `compress` must not gzip.
 */
export function webOnly<E extends Env>(step: MiddlewareHandler<E>): MiddlewareHandler<E> {
  return async (c, next) => {
    if (isV1Path(c.req.path)) {
      await next();
      return;
    }
    return step(c, next);
  };
}

// One English translator per process, made on the first not-found page: importing this file
// creates nothing.
let i18n: ReturnType<typeof createI18n> | null = null;

function englishT(): ReturnType<typeof createI18n>['t'] {
  i18n ??= createI18n({ lng: 'en' });
  return i18n.getFixedT('en');
}

/** A shell response: the HTML with its length, `no-cache`, `Vary: Cookie` and the shell's policy. */
function shellResponse(
  c: Context<RouterEnv>,
  assets: WebAssets,
  html: string,
  status: 200 | 404 | 410 | 429,
  extra: Readonly<Record<string, string>> = {},
): Response {
  return c.body(html, status, {
    'Content-Type': HTML,
    'Content-Length': String(Buffer.byteLength(html, 'utf8')),
    'Cache-Control': 'no-cache',
    Vary: 'Cookie',
    [assets.csp.header]: assets.csp.value,
    ...extra,
  });
}

/** The shell for whoever asked for it: it says whether that is a person with a session. */
function shellFor(viewer: Viewer | null, html: string): string {
  return withViewer(html, viewer === null ? 'visitor' : 'account');
}

/** A page's head as this environment sends it: `noindex` where the site is closed to robots. */
function headFor(env: Deps['env'], head: string): string {
  return env.closedToRobots ? closeHeadToRobots(head) : head;
}

/** A public page's body for this visitor: with the announcement bar where the app is offered. */
function bodyFor(c: Context<RouterEnv>, env: Deps['env'], body: string): string {
  const offered = appOfferedTo(classifyUserAgent(c.req.header('user-agent')), {
    host: brandVariant(env.variant).host,
    appStoreUrl: env.APP_STORE_URL,
    playStoreUrl: env.PLAY_STORE_URL,
  });
  return offered ? withAppBar(body, appBar(pageContextOf(env))) : body;
}

/** The `unknown` class's answer: the shell with status 404, the not-found title and `noindex`. */
function notFoundShell(c: Context<RouterEnv>, assets: WebAssets, appName: string): Response {
  c.set('errorCode', 'not_found');
  const html = fillShell(assets.shell, {
    title: englishT()('common:notFound.title', { appName }),
    noindex: true,
  });
  return shellResponse(c, assets, html, 404);
}

/** The answer for every post's address without the feed: 410 with one neutral title, no preview and `noindex`. */
function goneShell(
  c: Context<RouterEnv>,
  assets: WebAssets,
  appName: string,
  viewer: Viewer | null,
): Response {
  c.set('errorCode', 'not_found');
  const title = `${englishT()('post:notFound.title')} | ${appName}`;
  const html = shellFor(viewer, fillShell(assets.shell, { title, noindex: true }));
  return shellResponse(c, assets, html, 410, { 'X-Robots-Tag': 'noindex' });
}

/**
 * The `record_page` class (E-RWEB-01 to E-RWEB-04, D-949): the page with its head and data block, indexed; a 301
 * for an upper-case slug or a merged person; otherwise the not-found shell.
 */
async function recordPageShell(
  c: Context<RouterEnv>,
  deps: Deps,
  assets: WebAssets,
  appName: string,
  viewer: Viewer | null,
): Promise<Response> {
  const origin = new URL(deps.env.PUBLIC_URL).origin;
  const result = await resolveRecordPage(
    {
      deps,
      now: deps.clock.now(),
      t: pageTranslator(appName),
      origin,
    },
    c.req.path,
  );
  if (result.kind === 'redirect') {
    return c.body(null, 301, {
      Location: result.location,
      'Cache-Control': 'no-store',
      Vary: 'Cookie',
    });
  }
  if (result.kind === 'not_found') {
    return notFoundShell(c, assets, appName);
  }
  const html = fillShellParts(
    assets.shellAt(c.req.path),
    headFor(deps.env, renderPageHead(result.meta, appName, origin)),
    pageDataBlock(result.data),
  );
  return shellResponse(c, assets, shellFor(viewer, html), 200);
}

/**
 * The viewer of a valid session cookie, or null (D-461). The cookie is read only through
 * `readSessionCookie`, which picks the `__Host-` name on an https `PUBLIC_URL`; a bearer header is
 * ignored here, and a value that is not a token's shape is no session. Nothing is written.
 */
async function viewerOf(c: Context<RouterEnv>, deps: Deps): Promise<Viewer | null> {
  const token = readSessionCookie(c, publicSessionOptions(deps.env.PUBLIC_URL));
  if (token === undefined || !SESSION_TOKEN_PATTERN.test(token)) {
    return null;
  }
  return resolveSession(deps.db, token, deps.clock.now());
}

// `/office/<seg>`, `/c/<seg>`, `/u/<seg>` and `/p/<seg>`: the four public pages (E-WEB-15 to E-WEB-18).
const PUBLIC_PAGE_PATH = /^\/(office|c|u|p)\/([^/]+)$/;
// A post's address with a slash at the end, which its route class takes too: the same answer (D-1176).
const POST_PATH_WITH_SLASH = /^\/(p)\/([^/]+)\/$/;

/** The page of a public path, for this viewer; null for `/explore`, which is written by itself. */
function publicPageOf(
  deps: Deps,
  path: string,
  viewer: Viewer | null,
): Promise<PublicPageResult> | null {
  const match = PUBLIC_PAGE_PATH.exec(path) ?? POST_PATH_WITH_SLASH.exec(path);
  const kind = match?.[1];
  const segment = match?.[2];
  if (kind === undefined || segment === undefined) {
    return null;
  }
  const now = deps.clock.now();
  switch (kind) {
    case 'office':
      return officePage(deps, deps.env, segment, viewer === null ? 'visitor' : 'account', now);
    case 'c':
      return personPage(deps, deps.env, segment, viewer === null ? 'visitor' : 'account', now);
    case 'u':
      return userPage(deps, deps.env, segment, viewer, now);
    default:
      return postPage(deps, deps.env, segment, viewer, now);
  }
}

// `/office/<seg>` and `/c/<seg>`: the public pages that hold civic data.
const CIVIC_PAGE_PATH = /^\/(office|c)\/[^/]+$/;

/**
 * The answer of a civic page once the day's reading is used up (D-1088): the plain app with status
 * 429 and no page data, so the app says what happened and an account keeps working in it; null
 * while the day has room. A crawler or link preview is counted like anyone: its name proves nothing.
 */
async function dailyLimitShell(
  c: Context<RouterEnv>,
  deps: Deps,
  assets: WebAssets,
  appName: string,
  viewer: Viewer | null,
): Promise<Response | null> {
  const result = await spendDailyReads(
    deps,
    readerOf(c, viewer),
    'page',
    PAGE_READ_UNITS,
    deps.clock.now(),
  );
  if (result.ok) {
    result.finish(0);
    return null;
  }
  c.set('errorCode', 'daily_limit_reached');
  const html = shellFor(viewer, fillShell(assets.shellAt(c.req.path), { title: appName }));
  return shellResponse(c, assets, html, 429, {
    'Cache-Control': 'no-store',
    'Retry-After': String(result.retryAfterSeconds),
  });
}

/**
 * Writes a public page's result: the page fills the shell's two markers with status 200, and
 * `X-Robots-Tag: noindex` when the page asks for it (so it holds where the environment indexes);
 * a redirect answers its status with `no-store`; not found answers the not-found shell, and a page
 * that is gone the shell with 410.
 */
function publicPageResponse(
  c: Context<RouterEnv>,
  deps: Deps,
  assets: WebAssets,
  appName: string,
  viewer: Viewer | null,
  result: PublicPageResult,
): Response {
  switch (result.kind) {
    case 'redirect':
      return c.body(null, result.status, {
        Location: result.location,
        'Cache-Control': 'no-store',
        Vary: 'Cookie',
      });
    case 'not_found':
      return notFoundShell(c, assets, appName);
    case 'gone':
      return goneShell(c, assets, appName, viewer);
    case 'page':
      return shellResponse(
        c,
        assets,
        shellFor(
          viewer,
          fillShellParts(
            assets.shellAt(c.req.path),
            headFor(deps.env, result.head),
            bodyFor(c, deps.env, result.body),
            result.heroImage,
          ),
        ),
        200,
        result.noindexHeader ? { 'X-Robots-Tag': 'noindex' } : {},
      );
  }
}

/**
 * `/explore`, the first page (E-WEB-05): the words and the preview of the site in its head, one
 * address whatever its query, and the page's first view. A visitor gets the first offices, which are
 * the same for every visitor, and with them the list the app then shows; a person with a session gets
 * their own, or the frame alone where it takes too long. An address that opens the map or a place is the plain app, which draws it.
 */
async function exploreShell(
  c: Context<RouterEnv>,
  deps: Deps,
  assets: WebAssets,
  viewer: Viewer | null,
): Promise<Response> {
  const now = deps.clock.now();
  const query = new URL(c.req.url).searchParams;
  const opensPlace = query.has('view') || query.has('office');
  const source = exploreFirstSource(deps, deps.env);
  const own =
    viewer === null || opensPlace ? null : await exploreOwn(deps, viewer, readerOf(c, viewer), now);
  const { page, issues, image, readAt } =
    viewer === null
      ? await source.get(now)
      : {
          page: own?.page ?? null,
          issues: own?.issues ?? null,
          image: await source.image(now),
          readAt: now,
        };
  const ctx = pageContextOf(deps.env);
  const meta = explorePageMeta({
    t: ctx.t,
    origin: ctx.origin,
    appStoreId: ctx.appStoreId,
    image,
  });
  const parts = own === null ? null : exploreParts(own.page, ctx);
  const hero = opensPlace
    ? ''
    : exploreView(
        {
          viewer: viewer === null ? 'visitor' : 'account',
          cells: exploreCells(page?.items ?? null, ctx, readAt, parts?.headings),
          ...(parts === null ? {} : { line: parts.line, asksPlace: parts.asksPlace }),
          // Which topics come first is a person's own, and the app alone draws them.
          topics: issues === null || viewer !== null ? null : exploreTopics(issues, ctx),
        },
        ctx,
      );
  const data =
    page === null || issues === null
      ? ''
      : renderDataBlock(
          buildPublicPageData({
            route: 'explore',
            data: withLightOutlines(page),
            issues,
            ownerId: viewer?.userId ?? null,
          }),
        );
  const head = renderHeadTags(meta, ctx.appName, {
    preloadSrc: null,
    heroCss: opensPlace ? false : 'explore',
  });
  const body = bodyFor(c, deps.env, hero + data);
  return shellResponse(
    c,
    assets,
    shellFor(
      viewer,
      fillShellParts(assets.shellAt(c.req.path, query), headFor(deps.env, head), body),
    ),
    200,
    // Of one person, for this one time: no store keeps it, the browser's included.
    viewer === null ? {} : { 'Cache-Control': 'private, no-store' },
  );
}

/**
 * The landing for a visitor (D-1184): its words, the first office of Explore's list, which is kept, and
 * what is open. It holds nothing of anyone.
 */
async function landingShell(
  c: Context<RouterEnv>,
  deps: Deps,
  assets: WebAssets,
): Promise<Response> {
  const now = deps.clock.now();
  const [{ page, image, readAt }, open] = await Promise.all([
    exploreFirstSource(deps, deps.env).get(now),
    landingOpen(deps),
  ]);
  const ctx = pageContextOf(deps.env);
  const first = page?.items.find((item) => item.kind === 'office')?.office ?? null;
  const meta = landingPageMeta({
    t: ctx.t,
    origin: ctx.origin,
    appStoreId: ctx.appStoreId,
    image,
  });
  const head = renderHeadTags(meta, ctx.appName, { preloadSrc: null, heroCss: 'landing' });
  const data = buildPublicPageData({
    route: 'landing',
    data: { offices: first === null ? [] : [first], open },
  });
  const body = landingView({ open, card: landingCard(first, ctx, readAt) }, ctx);
  // No place for the announcement bar: the app shows none over the landing.
  const html = fillShellParts(
    assets.shellAt(LANDING_PATH),
    headFor(deps.env, head),
    body + renderDataBlock(data),
  );
  return shellResponse(c, assets, shellFor(null, html), 200);
}

/**
 * Sign-in and the welcome address, which draw one screen: a visitor gets its first stage at once, with
 * the line of the private page they asked for. A person with a session gets the plain app, which leads
 * them on.
 */
async function signInShell(
  c: Context<RouterEnv>,
  deps: Deps,
  assets: WebAssets,
  appName: string,
): Promise<Response> {
  const viewer = await viewerOf(c, deps);
  const shell = assets.shellAt(c.req.path);
  if (viewer !== null) {
    return shellResponse(c, assets, shellFor(viewer, fillShell(shell, { title: appName })), 200);
  }
  const view = signInView(
    { place: signInPlaceOf(c.req.query('next') ?? null), otherWays: assets.otherWaysIn },
    pageContextOf(deps.env),
  );
  const html = fillShellParts(shell, signInHead(appName), bodyFor(c, deps.env, view));
  return shellResponse(c, assets, shellFor(null, html), 200);
}

/**
 * Campaigns and Chats for a person with a session: the frame and the head of the page, the same for
 * everybody. Null for every other address, and for one with a
 * query, which asks the app for something of its own.
 */
function listShell(
  c: Context<RouterEnv>,
  deps: Deps,
  assets: WebAssets,
  appName: string,
  viewer: Viewer,
): Response | null {
  const { path } = c.req;
  const view = new URL(c.req.url).search === '' ? listViewAt(path, pageContextOf(deps.env)) : null;
  if (view === null) {
    return null;
  }
  const html = fillShellParts(assets.shellAt(path), listHead(appName), bodyFor(c, deps.env, view));
  return shellResponse(c, assets, shellFor(viewer, html), 200);
}

/** Where a request goes on to; nobody keeps the answer, which may differ for the next person. */
function goOn(c: Context<RouterEnv>, location: string): Response {
  return c.body(null, 302, {
    Location: location,
    'Cache-Control': 'no-store',
    Vary: 'Cookie',
  });
}

/**
 * E-WEB-05: the shell for every `GET` and `HEAD` path no earlier route claimed, with the shell's
 * policy (report-only until enforced). A `/v1` path passes on, so a later `/v1` route still answers
 * and an unclaimed one gets the envelope 404; every other path answers 404 when no export exists.
 * The path is classified with `routeClassOf` (L-route-classes): a `session` path with no valid
 * session cookie answers 302 to `/sign-in?next=<path>`, an `onboarding` path 302 to `/welcome`; an
 * `unknown` path, and a `dev` path while dev routes are off, get the shell with status 404, the
 * not-found title and `noindex`; everything else gets the plain shell with the variant's display
 * name as its title. `/` is the landing for a visitor and answers 302 to `/explore` for a person with
 * a session (D-1184); every address whose page has another one now (`movedPath`, D-1175) answers 302 to it; the old page for a post is the plain app,
 * never indexed, since the app says there that posting has ended.
 * `/sign-in/google` is the plain shell, which first takes Google's answer out of the address.
 * `/sign-in` and `/welcome` have the buttons of their first stage for a visitor, and `/campaigns` and
 * `/chats` the head of their list for a person with a session.
 * A `record_page` path gets its page. The four public pages (E-WEB-15 to E-WEB-18) are filled for
 * the cookie's viewer. The query string never reaches the `next` of a page asked for, and the shell
 * sets no cookie. Where the cookie was read, the shell says whether there is a viewer
 * (`withViewer`). An office, candidate or record page counts in the day's reading and answers 429
 * once that is used up.
 */
export function shellHandler(deps: Deps): MiddlewareHandler<RouterEnv> {
  return async (c, next) => {
    const path = c.req.path;
    if (isV1Path(path)) {
      await next();
      return;
    }
    const assets = await webAssetsFor(deps);
    if (assets === null) {
      c.set('errorCode', 'not_found');
      return c.text('Not found', 404, { 'Content-Type': PLAIN_TEXT });
    }
    const url = new URL(c.req.url);
    const moved = path === RETIRED_CREATE_PATH ? null : movedPath(`${url.pathname}${url.search}`);
    if (moved !== null) {
      return goOn(c, moved);
    }
    const routeClass = routeClassOf(path);
    const appName = brandVariant(deps.env.variant).displayName;
    if (routeClass === 'public') {
      const viewer = await viewerOf(c, deps);
      const refusal = CIVIC_PAGE_PATH.test(path)
        ? await dailyLimitShell(c, deps, assets, appName, viewer)
        : null;
      if (refusal !== null) {
        return refusal;
      }
      if (path === LANDING_PATH) {
        return viewer === null ? landingShell(c, deps, assets) : goOn(c, START_PATH);
      }
      const page = publicPageOf(deps, path, viewer);
      if (page !== null) {
        return publicPageResponse(c, deps, assets, appName, viewer, await page);
      }
      return exploreShell(c, deps, assets, viewer);
    }
    if (path === RETIRED_CREATE_PATH) {
      const html = fillShell(assets.shell, { title: appName, noindex: true });
      return shellResponse(c, assets, shellFor(await viewerOf(c, deps), html), 200, {
        'X-Robots-Tag': 'noindex',
      });
    }
    const needsViewer = routeClass === 'session' || routeClass === 'onboarding';
    const viewer = needsViewer ? await viewerOf(c, deps) : null;
    if (needsViewer && viewer === null) {
      return goOn(c, routeClass === 'session' ? signInPath(path) : '/welcome');
    }
    if (routeClass === 'record_page') {
      const reader = await viewerOf(c, deps);
      return (
        (await dailyLimitShell(c, deps, assets, appName, reader)) ??
        recordPageShell(c, deps, assets, appName, reader)
      );
    }
    if (routeClass === 'unknown' || (routeClass === 'dev' && !deps.env.devRoutes)) {
      return notFoundShell(c, assets, appName);
    }
    if (routeClass === 'auth') {
      return signInShell(c, deps, assets, appName);
    }
    if (routeClass === 'return') {
      const html = fillShell(assets.shell, { title: appName, noindex: true });
      return shellResponse(c, assets, withGoogleReturn(html), 200, { 'X-Robots-Tag': 'noindex' });
    }
    const list = viewer === null ? null : listShell(c, deps, assets, appName, viewer);
    if (list !== null) {
      return list;
    }
    const plain = fillShell(assets.shellAt(c.req.path), { title: appName });
    // A page that needs a session: the viewer was read above.
    return shellResponse(c, assets, needsViewer ? shellFor(viewer, plain) : plain, 200);
  };
}
