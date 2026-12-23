// E-WEB-12 and E-WEB-13: the email unsubscribe page and its one-click form.
import type { OpenAPIHono } from '@hono/zod-openapi';
import type { Context, Handler, MiddlewareHandler } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { compress } from 'hono/compress';
import { users } from '@citizenrun/db';
import type { Db } from '@citizenrun/db';
import {
  DOCUMENT_PAGE_CSS,
  EMAIL_CHANNEL_TYPES,
  applyNotificationSettingsUpdate,
  brandVariant,
  createI18n,
  variantForAppEnv,
} from '@citizenrun/shared';
import { verifyToken } from '@citizenrun/shared/crypto';
import type { KeyRing } from '@citizenrun/shared/crypto';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import type { Deps } from '../deps.ts';
import { limit } from '../middleware/rate-limit.ts';
import type { ApiEnv } from '../router.ts';
import { brandHeader } from './brand-header.ts';
import type { TFunction } from './documents/load.ts';
import { escapeHtml } from './escape.ts';

/** The longest token the routes read (E-WEB-12). */
export const UNSUBSCRIBE_TOKEN_MAX = 600; // E-WEB-12
/** The largest body the one-click route accepts; the body is otherwise ignored (E-WEB-13). */
export const UNSUBSCRIBE_BODY_MAX_BYTES = 1024; // E-WEB-13
/** The kinds an `unsubscribe` token may name. */
export const UNSUBSCRIBE_KINDS = [
  'deadline_reminder',
  'deadline_changed',
  'account_notice',
  'all',
] as const;
export type UnsubscribeKind = (typeof UNSUBSCRIBE_KINDS)[number];

/**
 * The page's one script: posts the form with `fetch` and shows the pre-rendered done or failed
 * element. It holds no text, and its exact bytes are hashed into the policy's `script-src`.
 */
export const UNSUBSCRIBE_PAGE_JS =
  "(function(){var f=document.getElementById('os-unsub');if(!f){return;}f.addEventListener('submit',function(e){e.preventDefault();var b=f.querySelector('button');if(b){b.disabled=true;}var show=function(id){f.hidden=true;var el=document.getElementById(id);if(el){el.hidden=false;}};fetch(f.action,{method:'POST',credentials:'omit'}).then(function(r){show(r.status===200?'os-unsub-done':'os-unsub-failed');},function(){show('os-unsub-failed');});});})();";

const HTML = 'text/html; charset=utf-8';
const PLAIN_TEXT = 'text/plain; charset=utf-8';
const NO_STORE = 'no-store';
const PATH = '/unsubscribe';
const UUID = z.uuid();
const KIND_SET: ReadonlySet<string> = new Set(UNSUBSCRIBE_KINDS);

/** What the page shows: the question and the button, the done sentence, or the link-expired one. */
type PageState = 'ask' | 'done' | 'invalid';
// The page of a token that is missing, malformed, refused or names no kind.
const REFUSED_PAGE = { state: 'invalid', kind: null, token: null } as const;

function isUnsubscribeKind(value: unknown): value is UnsubscribeKind {
  return typeof value === 'string' && KIND_SET.has(value);
}

/** The user and kind of a valid token, or null (never throws). */
export function readUnsubscribeToken(
  keyRing: KeyRing,
  token: string,
  now: Date,
): { userId: string; kind: UnsubscribeKind } | null {
  try {
    const data = verifyToken(keyRing, 'unsubscribe', token, now);
    if (data === null) {
      return null;
    }
    const userId = data['u'];
    const kind = data['t'];
    if (typeof userId !== 'string' || !UUID.safeParse(userId).success) {
      return null;
    }
    if (!isUnsubscribeKind(kind)) {
      return null;
    }
    return { userId, kind };
  } catch {
    return null;
  }
}

function kindSentence(t: TFunction, kind: UnsubscribeKind): string {
  switch (kind) {
    case 'deadline_reminder':
      return t('common:legalPages.unsubscribeTypeDeadlineReminder');
    case 'deadline_changed':
      return t('common:legalPages.unsubscribeTypeDeadlineChanged');
    case 'account_notice':
      return t('common:legalPages.unsubscribeTypeAccountNotice');
    case 'all':
      return t('common:legalPages.unsubscribeTypeAll');
  }
}

function link(href: string, label: string): string {
  return `<a href="${escapeHtml(href)}">${escapeHtml(label)}</a>`;
}

/**
 * The page of E-WEB-12 and E-WEB-13: every value through escapeHtml, the
 * stylesheet and the script written byte for byte so their hashes in the policy match, no class and
 * no inline style attribute. Only the `ask` state has the form and the script.
 */
export function buildUnsubscribePage(input: {
  state: PageState;
  kind: UnsubscribeKind | null;
  token: string | null;
  appName: string;
  t: TFunction;
}): string {
  const { t, appName } = input;
  const title = t('common:legalPages.unsubscribeTitle');
  const body: string[] = [];
  const ask =
    input.state === 'ask' && input.kind !== null && input.token !== null
      ? { kind: input.kind, token: input.token }
      : null;
  if (ask !== null) {
    const action = `${PATH}?token=${encodeURIComponent(ask.token)}`;
    body.push(
      `<p>${escapeHtml(t('common:legalPages.unsubscribeAsk'))}</p>`,
      `<p>${escapeHtml(kindSentence(t, ask.kind))}</p>`,
      `<form id="os-unsub" method="post" action="${escapeHtml(action)}"><button type="submit">${escapeHtml(t('common:legalPages.unsubscribeButton'))}</button></form>`,
      `<p id="os-unsub-done" role="status" hidden>${escapeHtml(t('common:legalPages.unsubscribeDone'))}</p>`,
      `<p id="os-unsub-failed" role="status" hidden>${escapeHtml(t('common:legalPages.unsubscribeInvalid'))}</p>`,
    );
  } else if (input.state === 'done') {
    body.push(`<p role="status">${escapeHtml(t('common:legalPages.unsubscribeDone'))}</p>`);
  } else {
    body.push(`<p role="status">${escapeHtml(t('common:legalPages.unsubscribeInvalid'))}</p>`);
  }
  const footer = [
    link('/privacy', t('common:legalPages.footerPrivacy')),
    link('/terms', t('common:legalPages.footerTerms')),
    link('/content-policy', t('common:legalPages.footerContentPolicy')),
  ].join('');
  return [
    '<!doctype html>',
    '<html lang="en">',
    '<head>',
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    `<title>${escapeHtml(t('common:legalPages.documentTitle', { title, appName }))}</title>`,
    `<style>${DOCUMENT_PAGE_CSS}</style>`,
    '</head>',
    '<body>',
    brandHeader(appName),
    '<main><article>',
    `<h1>${escapeHtml(title)}</h1>`,
    ...body,
    '</article></main>',
    `<footer>${footer}</footer>`,
    ...(ask === null ? [] : [`<script>${UNSUBSCRIBE_PAGE_JS}</script>`]),
    '</body>',
    '</html>',
    '',
  ].join('\n');
}

/**
 * E-WEB-13 step 2: email off for the kind (or the three kinds for 'all'), written through the merge
 * of E-ME-16 (D-420); a missing user changes nothing. No job, notification or admin action.
 */
export async function applyUnsubscribe(
  db: Db,
  userId: string,
  kind: UnsubscribeKind,
): Promise<void> {
  const types = kind === 'all' ? [...EMAIL_CHANNEL_TYPES] : [kind];
  await db.transaction(async (tx) => {
    // index: users_pkey
    const [row] = await tx
      .select({ stored: users.notificationSettings })
      .from(users)
      .where(eq(users.id, userId))
      .for('update');
    if (row === undefined) {
      return;
    }
    const next = applyNotificationSettingsUpdate(row.stored, {
      items: types.map((type) => ({ type, email: false })),
    });
    await tx.update(users).set({ notificationSettings: next }).where(eq(users.id, userId));
  });
}

type Policy = { header: string; value: string };

// The policy header the document routes send: the shell's when the web export exists, otherwise
// the same directives without the shell template's hashes. The policy module imports this one for
// UNSUBSCRIBE_PAGE_JS, so it is reached only when a request arrives (a static import would make an
// import cycle that runs before the constant exists). Read once per dependencies object.
const policies = new WeakMap<Deps, Promise<Policy>>();

async function loadPolicy(deps: Deps): Promise<Policy> {
  const [{ webAssetsFor }, csp] = await Promise.all([
    import('./assets.ts'),
    import('../config/csp.ts'),
  ]);
  const assets = await webAssetsFor(deps);
  if (assets !== null) {
    return assets.csp;
  }
  return {
    header: csp.shellCspHeaderName(),
    value: csp.buildShellCsp(csp.cspInputs(deps.env, { scriptHashes: [], styleHashes: [] })),
  };
}

function policyFor(deps: Deps): Promise<Policy> {
  let policy = policies.get(deps);
  if (policy === undefined) {
    policy = loadPolicy(deps);
    policies.set(deps, policy);
  }
  return policy;
}

// The English translator, made on the first request and never at registration.
let englishT: TFunction | null = null;

function translator(): TFunction {
  englishT ??= createI18n({ lng: 'en' }).getFixedT('en');
  return englishT;
}

async function pageResponse(
  c: Context<ApiEnv>,
  deps: Deps,
  status: 200 | 400,
  input: { state: PageState; kind: UnsubscribeKind | null; token: string | null },
): Promise<Response> {
  const html = buildUnsubscribePage({
    ...input,
    appName: brandVariant(variantForAppEnv(deps.env.APP_ENV)).displayName,
    t: translator(),
  });
  const policy = await policyFor(deps);
  return c.body(html, status, {
    'Content-Type': HTML,
    'Cache-Control': NO_STORE,
    'X-Robots-Tag': 'noindex',
    [policy.header]: policy.value,
  });
}

/** The query's token when it is 1 to UNSUBSCRIBE_TOKEN_MAX characters, otherwise null. */
function queryToken(c: Context<ApiEnv>): string | null {
  const token = c.req.query('token');
  if (token === undefined || token.length === 0 || token.length > UNSUBSCRIBE_TOKEN_MAX) {
    return null;
  }
  return token;
}

function invalidRequest(c: Context<ApiEnv>, deps: Deps): Promise<Response> {
  c.set('errorCode', 'invalid_request');
  return pageResponse(c, deps, 400, REFUSED_PAGE);
}

function payloadTooLarge(c: Context<ApiEnv>): Response {
  c.set('errorCode', 'payload_too_large');
  return c.text('Payload too large', 413, { 'Content-Type': PLAIN_TEXT });
}

/** E-WEB-12: verifies the token only to choose the page; reads and writes nothing in the database. */
function unsubscribePageHandler(deps: Deps): Handler<ApiEnv> {
  return async (c) => {
    const token = queryToken(c);
    if (token === null) {
      return invalidRequest(c, deps);
    }
    const data = readUnsubscribeToken(deps.keyRing, token, deps.clock.now());
    if (data === null) {
      return pageResponse(c, deps, 200, REFUSED_PAGE);
    }
    return pageResponse(c, deps, 200, { state: 'ask', kind: data.kind, token });
  };
}

/** E-WEB-13: turns the token's email kind off; the body is read only to hold it to its limit. */
function unsubscribeWriteHandler(deps: Deps): Handler<ApiEnv> {
  return async (c) => {
    try {
      // A body without Content-Length is measured while it is read.
      await c.req.arrayBuffer();
    } catch {
      return payloadTooLarge(c);
    }
    const token = queryToken(c);
    if (token === null) {
      return invalidRequest(c, deps);
    }
    const data = readUnsubscribeToken(deps.keyRing, token, deps.clock.now());
    if (data === null) {
      return invalidRequest(c, deps);
    }
    await applyUnsubscribe(deps.db, data.userId, data.kind);
    return pageResponse(c, deps, 200, { state: 'done', kind: data.kind, token: null });
  };
}

const unsubscribeBodyLimit: MiddlewareHandler<ApiEnv> = bodyLimit({
  maxSize: UNSUBSCRIBE_BODY_MAX_BYTES,
  onError: payloadTooLarge,
});

/**
 * Attaches the unsubscribe routes (E-WEB-12, E-WEB-13): level `none`, no session or cookie read, the
 * `web_unsub` and `web_unsub_post` limiters in memory, gzip when accepted. Neither the token nor the
 * user id is logged: the request log carries the route pattern, never the query. Registration reads
 * nothing from `deps`.
 */
export function registerUnsubscribeRoutes(app: OpenAPIHono<ApiEnv>, deps: Deps): void {
  app.get(
    PATH,
    limit(deps, 'web_unsub'),
    compress({ encoding: 'gzip' }),
    unsubscribePageHandler(deps),
  );
  app.post(
    PATH,
    limit(deps, 'web_unsub_post'),
    unsubscribeBodyLimit,
    compress({ encoding: 'gzip' }),
    unsubscribeWriteHandler(deps),
  );
}
