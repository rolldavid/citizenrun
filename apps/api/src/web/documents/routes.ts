// E-WEB-06 to E-WEB-08 and E-WEB-26 to E-WEB-33: the document pages, rendered at start and served
// from memory, and the two public forms of L-public-forms.
import type { OpenAPIHono } from '@hono/zod-openapi';
import type { Context, Handler, MiddlewareHandler } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { compress } from 'hono/compress';
import { createI18n } from '@citizenrun/shared';
import { buildShellCsp, cspInputs, shellCspHeaderName } from '../../config/csp.ts';
import type { Deps } from '../../deps.ts';
import { limit } from '../../middleware/rate-limit.ts';
import type { ApiEnv } from '../../router.ts';
import { supportKindsShown } from '../../services/records/support-report.ts';
import { webAssetsFor } from '../assets.ts';
import {
  PUBLIC_FORM_MAX_BYTES,
  issueFormToken,
  renderCeilingNotice,
  renderIntimateImageForm,
  renderReceived,
  renderSupportForm,
  requestBlock,
  submitPublicForm,
} from './forms.ts';
import type { FormErrors, FormValues, PublicFormName } from './forms.ts';
import { LEGAL_PAGES } from './load.ts';
import type { FormPageId, LegalPageId, TFunction } from './load.ts';

const HTML = 'text/html; charset=utf-8';
const PLAIN_TEXT = 'text/plain; charset=utf-8';
const CACHE_CONTROL = 'public, max-age=300'; // E-WEB-06
const NO_STORE = 'no-store'; // E-WEB-30 to E-WEB-33: each page holds a fresh token
const FORM_MEDIA_TYPE = 'application/x-www-form-urlencoded';

/** The two form pages: the path, the form's token name and the page its document is. */
const FORMS: readonly { path: string; form: PublicFormName; page: FormPageId }[] = [
  { path: '/support', form: 'support', page: 'support' },
  { path: '/report-intimate-image', form: 'intimate_image', page: 'report-intimate-image' },
];
const FORM_PAGE_IDS: ReadonlySet<LegalPageId> = new Set(FORMS.map((entry) => entry.page));

const t: TFunction = createI18n({ lng: 'en' }).getFixedT('en');

type Policy = { header: string; value: string };

// The one policy of L-csp, read once per dependencies object: the shell's when the web export
// exists, otherwise the same directives without the shell template's hashes. Either way style-src
// holds the document stylesheet's hash from pageHashes.
const policies = new WeakMap<Deps, Promise<Policy>>();

async function loadPolicy(deps: Deps): Promise<Policy> {
  const assets = await webAssetsFor(deps);
  if (assets !== null) {
    return assets.csp;
  }
  return {
    header: shellCspHeaderName(),
    value: buildShellCsp(cspInputs(deps.env, { scriptHashes: [], styleHashes: [] })),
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

async function htmlResponse(
  c: Context<ApiEnv>,
  deps: Deps,
  html: string,
  status: 200 | 400 | 422 | 503,
  cacheControl: string,
): Promise<Response> {
  const policy = await policyFor(deps);
  return c.body(html, status, {
    'Content-Type': HTML,
    'Content-Length': String(Buffer.byteLength(html, 'utf8')),
    'Cache-Control': cacheControl,
    [policy.header]: policy.value,
  });
}

function plainRefusal(
  c: Context<ApiEnv>,
  status: 403 | 413 | 429,
  text: string,
  errorCode: string,
  headers: Record<string, string> = {},
): Response {
  c.set('errorCode', errorCode);
  return c.text(text, status, {
    'Content-Type': PLAIN_TEXT,
    'Cache-Control': NO_STORE,
    ...headers,
  });
}

// Reads deps.documents only when a request arrives: building the OpenAPI document reads no member.
function documentHandler(deps: Deps, id: LegalPageId): Handler<ApiEnv> {
  return (c) => htmlResponse(c, deps, deps.documents.html[id], 200, CACHE_CONTROL);
}

/** The form's HTML with a fresh token, the values sent back, their errors and a notice. */
async function formHtml(
  deps: Deps,
  form: PublicFormName,
  input: { values: FormValues; errors: FormErrors; notice: string | null },
  now: Date,
): Promise<string> {
  const token = issueFormToken(deps.keyRing, form, now);
  if (form === 'intimate_image') {
    return renderIntimateImageForm({ token, ...input }, t);
  }
  const itemKinds = await supportKindsShown(deps, now);
  return renderSupportForm({ token, ...input, itemKinds }, t);
}

function formPageHandler(deps: Deps, entry: (typeof FORMS)[number]): Handler<ApiEnv> {
  return async (c) => {
    const now = deps.clock.now();
    const form = await formHtml(deps, entry.form, { values: {}, errors: {}, notice: null }, now);
    return htmlResponse(
      c,
      deps,
      deps.documents.withForm(entry.page, requestBlock(form)),
      200,
      NO_STORE,
    );
  };
}

// Writes come only from this site's own pages; a missing Origin is refused too (L-public-forms).
function originCheck(deps: Deps): MiddlewareHandler<ApiEnv> {
  return async (c, next) => {
    if (c.req.header('Origin') !== deps.env.PUBLIC_URL) {
      return plainRefusal(c, 403, 'Forbidden', 'origin_rejected');
    }
    await next();
  };
}

const formBodyLimit = bodyLimit({
  maxSize: PUBLIC_FORM_MAX_BYTES,
  onError: (c) => {
    c.set('errorCode', 'payload_too_large');
    return c.text('Payload too large', 413, {
      'Content-Type': PLAIN_TEXT,
      'Cache-Control': NO_STORE,
    });
  },
});

function isFormPost(contentType: string | undefined): boolean {
  const mediaType = (contentType ?? '').split(';')[0]?.trim().toLowerCase() ?? '';
  return mediaType === FORM_MEDIA_TYPE;
}

function submitHandler(deps: Deps, entry: (typeof FORMS)[number]): Handler<ApiEnv> {
  return async (c) => {
    const now = deps.clock.now();
    // Read whole under the body limit; a body of another type is answered as an empty form.
    const text = await c.req.text();
    const body = isFormPost(c.req.header('Content-Type')) ? new URLSearchParams(text) : null;
    const outcome = await submitPublicForm(deps, deps.env, entry.form, body, now);
    const page = (afterArticle: string): string =>
      deps.documents.withForm(entry.page, requestBlock(afterArticle));
    switch (outcome.kind) {
      case 'received':
        if (outcome.number === null) {
          c.set('errorCode', 'honeypot');
        }
        return htmlResponse(
          c,
          deps,
          page(renderReceived(entry.form, outcome.number, t)),
          200,
          NO_STORE,
        );
      case 'invalid': {
        c.set('errorCode', 'invalid_request');
        const form = await formHtml(
          deps,
          entry.form,
          { values: outcome.values, errors: outcome.errors, notice: null },
          now,
        );
        return htmlResponse(c, deps, page(form), 400, NO_STORE);
      }
      case 'expired': {
        c.set('errorCode', 'form_expired');
        const form = await formHtml(
          deps,
          entry.form,
          { values: outcome.values, errors: {}, notice: t('common:legalPages.formExpired') },
          now,
        );
        return htmlResponse(c, deps, page(form), 422, NO_STORE);
      }
      case 'ceiling':
        c.set('errorCode', 'unavailable');
        return htmlResponse(
          c,
          deps,
          page(renderCeilingNotice(deps.documents.supportEmail, t)),
          503,
          NO_STORE,
        );
      case 'limited':
        return plainRefusal(c, 429, 'Too many requests', 'rate_limited', {
          'Retry-After': String(outcome.retryAfterSeconds),
        });
    }
  };
}

/**
 * Attaches `GET` (and so `HEAD`) for each document page: level `none`, no session read, the
 * `web_page` limiter in memory, gzip when accepted (E-WEB-06 to E-WEB-08, E-WEB-26 to E-WEB-30,
 * E-WEB-32). The two form pages answer `no-store` with a fresh token; their `POST` runs the
 * Origin check, the 16,384-byte body limit and the `web_form` limiter, in that order, before the
 * submission (E-WEB-31, E-WEB-33).
 */
export function registerDocumentRoutes(app: OpenAPIHono<ApiEnv>, deps: Deps): void {
  for (const page of LEGAL_PAGES) {
    if (FORM_PAGE_IDS.has(page.id)) {
      continue;
    }
    app.get(
      page.path,
      limit(deps, 'web_page'),
      compress({ encoding: 'gzip' }),
      documentHandler(deps, page.id),
    );
  }
  for (const entry of FORMS) {
    app.get(
      entry.path,
      limit(deps, 'web_page'),
      compress({ encoding: 'gzip' }),
      formPageHandler(deps, entry),
    );
    app.post(
      entry.path,
      originCheck(deps),
      formBodyLimit,
      limit(deps, 'web_form'),
      submitHandler(deps, entry),
    );
  }
}
