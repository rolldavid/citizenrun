import type { MiddlewareHandler } from 'hono';
import type { Deps } from '../deps.ts';
import type { ApiEnv as RouterEnv } from '../router.ts';

const PLAIN_TEXT = 'text/plain; charset=utf-8';

// Answered to everyone: the rule robots read, the health checks and the app-link files.
const OPEN_PATHS: ReadonlySet<string> = new Set(['/robots.txt', '/healthz', '/readyz']);
const OPEN_PREFIX = '/.well-known/';

// Names that end in "bot" (Googlebot, GPTBot, Slackbot), but not the phones of the maker Cubot.
const BOT_NAME = /(?<!cu)bot(?![a-z])/i;

// Robots whose name does not end in "bot": search engines, AI crawlers and the fetchers of AI
// assistants, link previews, archives and scraping libraries. No name here is part of a browser's
// or the app's own User-Agent (okhttp, CFNetwork).
const OTHER_NAMES =
  /crawl|spider|slurp|scrap|archiver|archive\.org|heritrix|httrack|google(?:other|-)|(?:apis|adsbot|mediapartners|feedfetcher)-google|bingpreview|yandex(?:images|video|media|blogs|favicons)|chatgpt|openai|anthropic|claude-|perplexity|meta-external|meta-webindexer|facebookexternalhit|facebookcatalog|mistralai|cohere-|omgili|amzn-|whatsapp\/|skypeuripreview|vkshare|embedly|iframely|python-requests|python-urllib|python-httpx|aiohttp|libwww-perl/i;

/** Whether a `User-Agent` names a known robot. A robot that calls itself a browser is not known. */
export function isKnownRobot(userAgent: string | undefined): boolean {
  return userAgent !== undefined && (BOT_NAME.test(userAgent) || OTHER_NAMES.test(userAgent));
}

/**
 * Where the environment is closed to robots, a known robot gets 403 on every path but the open
 * ones. `/robots.txt` stays open, so a robot that asks first reads that everything is disallowed.
 */
export function refuseRobots(deps: Deps): MiddlewareHandler<RouterEnv> {
  return async (c, next) => {
    const path = c.req.path;
    if (
      !deps.env.closedToRobots ||
      OPEN_PATHS.has(path) ||
      path.startsWith(OPEN_PREFIX) ||
      !isKnownRobot(c.req.header('User-Agent'))
    ) {
      await next();
      return;
    }
    return c.text('This site is not open to robots.', 403, {
      'Content-Type': PLAIN_TEXT,
      'Cache-Control': 'no-store',
      Vary: 'User-Agent',
    });
  };
}
