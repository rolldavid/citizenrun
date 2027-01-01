// The page of the link "This wasn't me" in the email about a new way in (D-1251). The secret of the link
// stands after the `#` of the address, so no browser sends it with a request or names it to another site:
// the page's script posts it here. Nothing on the page comes from anywhere else.
import type { OpenAPIHono } from '@hono/zod-openapi';
import type { Context, Handler, MiddlewareHandler } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { compress } from 'hono/compress';
import {
  DOCUMENT_PAGE_CSS,
  brandVariant,
  createI18n,
  formatDate,
  variantForAppEnv,
} from '@citizenrun/shared';
import { NOT_ME_PATH } from '@citizenrun/shared/crypto';
import { z } from 'zod';
import { sha256Source } from '../config/csp.ts';
import type { Deps } from '../deps.ts';
import { limit } from '../middleware/rate-limit.ts';
import { readSessionCookie, writeSessionCookie } from '../middleware/session-cookie.ts';
import type { SessionOptions } from '../middleware/session-cookie.ts';
import type { ApiEnv } from '../router.ts';
import { NOT_ME_CODES_MS, isNotMeLink, pressNotMe, viewNotMe } from '../services/auth/not-me.ts';
import type { NotMeView, Way } from '../services/auth/not-me.ts';
import { brandHeader } from './brand-header.ts';
import type { TFunction } from './documents/load.ts';
import { escapeHtml } from './escape.ts';

/** Where the page asks what its link is about. */
export const NOT_ME_VIEW_PATH = `${NOT_ME_PATH}/view`;
const BODY_MAX_BYTES = 1024;
const TOKEN_MAX = 600;
const LOCALE = 'en';

/**
 * The page's script. It shows what the server says of the link, and posts the button. It holds no text,
 * and its exact bytes are in the policy of the page. After the press the secret leaves the address; the
 * cookie of the answer then says who may ask for codes, also once the page is loaded again.
 */
export const NOT_ME_JS =
  "(function(){var d=document,g=function(i){return d.getElementById('os-not-me-'+i);}," +
  "k=location.hash.slice(1),b=g('go'),n=g('failed');" +
  "var show=function(s){['ask','done','gone'].forEach(function(i){g(i).hidden=i!==s;});n.hidden=true;" +
  "if(s==='done'){history.replaceState(null,'',location.pathname);}};" +
  "var send=function(p,then){fetch(p,{method:'POST',credentials:'same-origin'," +
  "headers:{'Content-Type':'application/json'},body:JSON.stringify({token:k})})" +
  '.then(function(r){if(!r.ok){throw r;}return r.json();})' +
  '.then(then).catch(function(){n.hidden=false;b.disabled=false;});};' +
  "var list=function(l,a){l.textContent='';(a||[]).forEach(function(w){" +
  "var e=d.createElement('li');e.textContent=w;l.appendChild(e);});l.hidden=!l.firstChild;};" +
  "var all=function(v){var l=g('ways'),s=g('staying');if(v.ways){list(l,v.ways);}list(s,v.stays);" +
  "g('stays').hidden=!s.firstChild;g(l.firstChild?'none':'some').hidden=true;show(v.state);};" +
  `send('${NOT_ME_VIEW_PATH}',all);` +
  `b.addEventListener('click',function(){b.disabled=true;send('${NOT_ME_PATH}',all);});})();`;

/** The page's own policy: its style, its script, and this address alone. */
export const NOT_ME_CSP = [
  "default-src 'none'",
  `script-src ${sha256Source(NOT_ME_JS)}`,
  `style-src ${sha256Source(DOCUMENT_PAGE_CSS)}`,
  "font-src 'self'",
  "connect-src 'self'",
  "form-action 'none'",
  "base-uri 'none'",
  "frame-ancestors 'none'",
].join('; ');

const BodySchema = z.object({ token: z.string().max(TOKEN_MAX) }).strict();

/** The cookie of a pressed link: this browser's own, sent to this address alone. */
function cookieOptions(publicUrl: string): SessionOptions {
  return {
    cookieBase: 'os_not_me',
    sameSite: 'Strict',
    cookieOrigin: publicUrl,
    acceptBearer: false,
  };
}

/** The link that was pressed in this browser, or null. */
export function readPressedLink(c: Context, publicUrl: string): string | null {
  const token = readSessionCookie(c, cookieOptions(publicUrl)) ?? '';
  return token === '' || token.length > TOKEN_MAX ? null : token;
}

/** The whole page; what does not fit the link is hidden until the script has asked. */
export function buildNotMePage(input: { appName: string; t: TFunction }): string {
  const { appName, t } = input;
  const title = t('common:notMe.title');
  const line = (text: string): string => `<p>${escapeHtml(text)}</p>`;
  return [
    '<!doctype html>',
    `<html lang="${LOCALE}">`,
    '<head>',
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    '<meta name="referrer" content="same-origin">',
    `<title>${escapeHtml(t('common:legalPages.documentTitle', { title, appName }))}</title>`,
    `<style>${DOCUMENT_PAGE_CSS}</style>`,
    '</head>',
    '<body>',
    brandHeader(appName),
    '<main><article>',
    `<h1>${escapeHtml(title)}</h1>`,
    `<noscript>${line(t('common:notMe.noScript'))}</noscript>`,
    '<div id="os-not-me-ask" hidden>',
    `<p id="os-not-me-some">${escapeHtml(t('common:notMe.ask'))}</p>`,
    `<p id="os-not-me-none">${escapeHtml(t('common:notMe.askNone'))}</p>`,
    '<ul id="os-not-me-ways"></ul>',
    `<button type="button" id="os-not-me-go">${escapeHtml(t('common:notMe.button'))}</button>`,
    '</div>',
    '<div id="os-not-me-done" role="status" hidden>',
    line(t('common:notMe.done')),
    `<p><a href="/sign-in">${escapeHtml(t('common:notMe.signIn'))}</a></p>`,
    '</div>',
    '<div id="os-not-me-stays" hidden>',
    line(t('common:notMe.stays')),
    '<ul id="os-not-me-staying"></ul>',
    line(t('common:notMe.notYours')),
    '</div>',
    `<div id="os-not-me-gone" role="status" hidden>${line(t('common:notMe.gone'))}</div>`,
    `<p id="os-not-me-failed" role="alert" hidden>${escapeHtml(t('errors:generic'))}</p>`,
    '</article></main>',
    `<script>${NOT_ME_JS}</script>`,
    '</body>',
    '</html>',
    '',
  ].join('\n');
}

// The English translator, made on the first request and never at registration.
let englishT: TFunction | null = null;

function translator(): TFunction {
  englishT ??= createI18n({ lng: LOCALE }).getFixedT(LOCALE);
  return englishT;
}

function wayText(way: Way, t: TFunction): string {
  const date = formatDate(way.createdAt.toISOString().slice(0, 10), LOCALE, 'long');
  switch (way.kind) {
    case 'passkey':
      return t('common:notMe.passkey', { date });
    case 'google':
      return t('common:notMe.google', { date });
    case 'apple':
      return t('common:notMe.apple', { date });
    case 'email':
      return t('common:notMe.email', { date });
  }
}

const PRIVATE_HEADERS = { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' } as const;

function pageHandler(deps: Deps): Handler<ApiEnv> {
  let html: string | null = null;
  return (c) => {
    html ??= buildNotMePage({
      appName: brandVariant(variantForAppEnv(deps.env.APP_ENV)).displayName,
      t: translator(),
    });
    return c.body(html, 200, {
      ...PRIVATE_HEADERS,
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Security-Policy': NOT_ME_CSP,
    });
  };
}

// The link of the request's body. An empty one is that of a page loaded again after the press, whose
// cookie has it; `isPress` takes none from there.
async function linkOf(
  c: Context<ApiEnv, string>,
  deps: Deps,
  isPress: boolean,
): Promise<string | null> {
  let body: unknown;
  try {
    body = JSON.parse(await c.req.text());
  } catch {
    return null;
  }
  const parsed = BodySchema.safeParse(body);
  if (!parsed.success) {
    return null;
  }
  return parsed.data.token === '' && !isPress
    ? readPressedLink(c, deps.env.PUBLIC_URL)
    : parsed.data.token;
}

/**
 * Answers the page's script. A link of ours is never refused for how often somebody asked: only a
 * request without one counts, so nobody can keep an owner from the button.
 */
function linkHandler(
  deps: Deps,
  act: (deps: Deps, input: { token: string; now: Date }) => Promise<NotMeView>,
  isPress: boolean,
): Handler<ApiEnv> {
  const limiter = limit(deps, 'web_not_me');
  return async (c: Context<ApiEnv, string>) => {
    const now = deps.clock.now();
    const token = await linkOf(c, deps, isPress);
    if (token === null || !isNotMeLink(deps.keyRing, token, now)) {
      const refused = await limiter(c, () => Promise.resolve());
      return refused ?? c.json({ state: 'gone' }, 200, PRIVATE_HEADERS);
    }
    const view = await act(deps, { token, now });
    if (view.state === 'done') {
      const until = new Date(now.getTime() + NOT_ME_CODES_MS);
      writeSessionCookie(c, cookieOptions(deps.env.PUBLIC_URL), token, until, now);
    }
    const named = (ways: readonly Way[]): string[] => ways.map((way) => wayText(way, translator()));
    const answer = {
      state: view.state,
      ...(view.state === 'ask' ? { ways: named(view.ways) } : {}),
      ...(view.state === 'gone' ? {} : { stays: named(view.stays) }),
    };
    return c.json(answer, 200, PRIVATE_HEADERS);
  };
}

const smallBody: MiddlewareHandler<ApiEnv> = bodyLimit({
  maxSize: BODY_MAX_BYTES,
  onError: (c) => {
    c.set('errorCode', 'payload_too_large');
    return c.text('Payload too large', 413);
  },
});

/**
 * Attaches the page and what its script asks. No session is read, and neither the secret nor the body is
 * logged: the request log carries the path alone.
 */
export function registerNotMeRoutes(app: OpenAPIHono<ApiEnv>, deps: Deps): void {
  app.get(NOT_ME_PATH, compress({ encoding: 'gzip' }), pageHandler(deps));
  app.post(NOT_ME_VIEW_PATH, smallBody, linkHandler(deps, viewNotMe, false));
  app.post(NOT_ME_PATH, smallBody, linkHandler(deps, pressNotMe, true));
}
