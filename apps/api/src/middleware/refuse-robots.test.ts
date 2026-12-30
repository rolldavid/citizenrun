import { BRAND } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { createRouter } from '../router.ts';
import { createUnitDeps } from '../testing/unit-deps.ts';
import { isKnownRobot, refuseRobots } from './refuse-robots.ts';
import { secureHeaders } from './secure-headers.ts';
import { requestVariables } from './variables.ts';

// Fixture owner values a deployed environment requires; never a real key.
const DEPLOYED_FIXTURE = {
  RESEND_API_KEY: 're_fixture_0000000000',
  EMAIL_FROM: 'Fixture <alerts@mail.example.test>',
};

const ROBOTS = [
  'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)',
  'Mozilla/5.0 (compatible; bingbot/2.0; +http://www.bing.com/bingbot.htm)',
  'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; GPTBot/1.2; +https://openai.com/gptbot)',
  'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; ChatGPT-User/1.0; +https://openai.com/bot)',
  'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; OAI-SearchBot/1.0)',
  'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; ClaudeBot/1.0)',
  'Claude-User/1.0',
  'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; Perplexity-User/1.0)',
  'PerplexityBot/1.0',
  'CCBot/2.0 (https://commoncrawl.org/faq/)',
  'Mozilla/5.0 (Linux; Android 5.0) AppleWebKit/537.36 (KHTML, like Gecko; compatible; Bytespider)',
  'meta-externalagent/1.1',
  'facebookexternalhit/1.1',
  'Slackbot-LinkExpanding 1.0 (+https://api.slack.com/robots)',
  'WhatsApp/2.23.20.0',
  'GoogleOther',
  'AdsBot-Google (+http://www.google.com/adsbot.html)',
  'Mozilla/5.0 (compatible; archive.org_bot)',
  'python-requests/2.32.0',
];

const PEOPLE = [
  undefined,
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15',
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) GSA/340.0 Mobile/15E148 Safari/604.1',
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36 Edg/143.0.0.0',
  'Mozilla/5.0 (Linux; Android 10; CUBOT_X30) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36',
  'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/143.0.0.0 Safari/537.36',
  'okhttp/4.12.0',
  `${BRAND.displayName}/1 CFNetwork/1568.100.1 Darwin/24.0.0`,
  'Mozilla/5.0 (Linux; Android 11; moto g power (2022)) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36 Chrome-Lighthouse',
  'node',
  'curl/8.7.1',
];

function buildApp(appEnv: string) {
  const deps = createUnitDeps({ env: { ...DEPLOYED_FIXTURE, APP_ENV: appEnv } });
  const app = createRouter();
  app.use('*', requestVariables(deps));
  app.use('*', secureHeaders(deps));
  app.use('*', refuseRobots(deps));
  app.get('*', (c) => c.text('page'));
  return app;
}

const from = (agent: string | undefined): RequestInit =>
  agent === undefined ? {} : { headers: { 'User-Agent': agent } };

describe('refuseRobots', () => {
  it('knows search engines, AI crawlers and link previews', () => {
    expect(ROBOTS.filter((agent) => !isKnownRobot(agent))).toEqual([]);
  });

  it('takes no browser and no request of the app for a robot', () => {
    expect(PEOPLE.filter((agent) => isKnownRobot(agent))).toEqual([]);
  });

  it('refuses a known robot on staging on every page', async () => {
    const app = buildApp('staging');
    for (const path of ['/', '/explore', '/v1/openapi.json', '/og/default/site.png']) {
      const response = await app.request(path, from(ROBOTS[2]));
      expect(response.status, path).toBe(403);
      expect(response.headers.get('x-robots-tag'), path).toBe('noindex');
      expect(response.headers.get('cache-control'), path).toBe('no-store');
      expect(await response.text(), path).not.toContain('page');
    }
  });

  it('lets a robot read the robots text, the health checks and the app-link files', async () => {
    const app = buildApp('staging');
    for (const path of ['/robots.txt', '/healthz', '/readyz', '/.well-known/assetlinks.json']) {
      expect((await app.request(path, from(ROBOTS[0]))).status, path).toBe(200);
    }
  });

  it('answers people on staging', async () => {
    const app = buildApp('staging');
    for (const agent of PEOPLE) {
      expect((await app.request('/', from(agent))).status, agent).toBe(200);
    }
  });

  it('refuses nobody in production', async () => {
    const app = buildApp('production');
    for (const agent of ROBOTS) {
      expect((await app.request('/', from(agent))).status, agent).toBe(200);
    }
  });
});
