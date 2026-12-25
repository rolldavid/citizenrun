import { afterEach, describe, expect, it } from 'vitest';
import { loadEnv, nycLegistarToken } from '../../env.ts';
import { captureLogger } from '../../testing/capture-log.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { bucketKeys } from '../bucket.ts';
import { repoRoot } from '../paths.ts';
import { createFetcher } from './fetcher.ts';
import { HostRegistrySchema } from './hosts.ts';
import { nyOpenLegTransport } from './ny-openleg.ts';
import { nycLegistarRequest, nycLegistarTransport } from './nyc-legistar.ts';
import {
  EMPTY_RULES,
  FakeTransport,
  TestClock,
  removeStateDirs,
  tempStateDir,
} from './test-fakes.ts';
import type { TransportRequest } from './transport.ts';
import { userAgent } from './user-agent.ts';

const token = 'fixture-only.opaque_value';
const root = 'https://webapi.legistar.com/v1/nyc/';
const url = root + 'Bodies?$top=1';
function request(raw = url): TransportRequest {
  return {
    url: new URL(raw).href,
    method: 'GET',
    headers: nycLegistarRequest(raw).headers ?? {},
    signal: new AbortController().signal,
  };
}

afterEach(removeStateDirs);

describe('NYC Legistar read credential', () => {
  it('does not serialize or log the optional value and rejects unsafe configuration by name', () => {
    const base = {
      DATA_BUCKET: 'fixture',
      DATA_ENDPOINT: 'https://example.invalid',
      DATA_REGION: 'fixture',
      DATA_ACCESS_KEY_ID: 'fixture',
      DATA_SECRET_ACCESS_KEY: 'fixture',
    };
    const { log, lines } = captureLogger();
    const input = { ...base, NYC_LEGISTAR_TOKEN: token };
    const env = loadEnv(input, log);
    expect(nycLegistarToken(env)).toBe(token);
    expect(nycLegistarToken({ ...env })).toBeUndefined();
    expect(nycLegistarToken(loadEnv(base, log))).toBeUndefined();
    for (const bad of [
      { NODE_USE_ENV_PROXY: '1' },
      { NODE_OPTIONS: '--use-env-proxy' },
      { NODE_DEBUG: 'undici' },
      { NODE_TLS_REJECT_UNAUTHORIZED: '0' },
      { NYC_LEGISTAR_TOKEN: token + '&x=1' },
    ]) {
      expect(() => loadEnv({ ...input, ...bad }, log)).toThrow(
        /^Invalid environment variables: NYC_LEGISTAR_TOKEN$/u,
      );
    }
    expect(JSON.stringify({ env, lines })).not.toContain(token);
  });

  it('keeps robots, adapter URLs, cached responses, logs and final URLs credential-free', async () => {
    const clock = new TestClock(),
      bucket = createMemoryBucket(),
      { log, lines } = captureLogger();
    const wire = new FakeTransport(clock, (_, u) =>
      u.pathname === '/robots.txt'
        ? { status: 404 }
        : {
            status: 200,
            headers: { 'content-type': 'application/json', 'x-request': token, etag: token },
            body: '[]',
          },
    );
    const fetcher = createFetcher({
      clock,
      bucket,
      log,
      transport: nycLegistarTransport(wire, token),
      repoRoot: repoRoot(),
      stateDir: await tempStateDir(),
      isCi: false,
      userAgent: userAgent('0.0.0'),
      hostRules: EMPTY_RULES,
      apiKeys: {},
      zoneForState: () => null,
      electionDatesForState: () => [],
    });
    try {
      const req = { url, class: 'api' as const, ...nycLegistarRequest(url) };
      const result = await fetcher.fetch(req);
      expect(result).toMatchObject({ kind: 'ok', finalUrl: url, etag: null });
      expect(wire.robots()).toHaveLength(1);
      expect(wire.robots()[0]?.url).not.toContain(token);
      expect(wire.robots()[0]?.headers['User-Agent']).toBe(userAgent('0.0.0'));
      expect(wire.pages()[0]?.headers['User-Agent']).toBe('GovMeetingsLegistarAPI');
      expect(wire.pages()[0]?.url).toBe(url + '&token=' + token);
      expect(Object.keys(wire.pages()[0]?.headers ?? {}).sort()).toEqual(['Accept', 'User-Agent']);
      expect(req.followRedirect?.(url)).toBe(false);
      expect(JSON.stringify({ req, lines, result })).not.toContain(token);
      for (const key of bucket.keys()) {
        expect(key).not.toContain(token);
        expect(Buffer.from((await bucket.getBytes(key)) ?? []).toString()).not.toContain(token);
      }
    } finally {
      await fetcher.close();
    }
  });

  it('limits injection to explicitly marked read endpoints, never redirects, proxies or pre-authenticated requests', async () => {
    const wire = new FakeTransport(new TestClock(), () => ({ status: 200, body: '[]' }));
    const transport = nycLegistarTransport(wire, token);
    const req = request();
    for (const key of [
      'Authorization',
      'Cookie',
      'X-Api-Key',
      'Proxy-Authorization',
      'X-Forwarded-Host',
    ]) {
      await expect(
        transport.send({ ...req, headers: { ...req.headers, [key]: 'other' } }),
      ).rejects.toThrow('Invalid NYC');
    }
    for (const changed of [
      { method: 'POST' as const },
      { method: 'HEAD' as const },
      { body: new Uint8Array() },
      { url: root + 'Events' },
    ]) {
      await expect(transport.send({ ...req, ...changed })).rejects.toThrow('Invalid NYC');
    }
    expect(wire.requests).toHaveLength(0);
    await nycLegistarTransport(wire, undefined).send(req);
    expect(wire.requests[0]?.headers).toEqual({
      Accept: 'application/json',
      'User-Agent': 'GovMeetingsLegistarAPI',
    });
    await transport.send({ ...req, headers: { Accept: 'application/json' } });
    for (const other of [
      root + 'Other',
      root + 'Bodies?%54oken=other',
      root + 'Bodies?api_key=other',
      root + 'Bodies?$top=1&$top=2',
      root + '../nyc/Bodies',
      root + '%2e%2e/nyc/Bodies',
      root + 'Bodies#x',
      root + 'Bodies/1/Details',
      url.replace('/nyc/', '/other/'),
      url.replace('https:', 'http:'),
      url.replace('.com/', '.com:8080/'),
      url.replace('webapi', 'user@webapi'),
      url.replace('.com/', '.com.example/'),
    ])
      await transport.send(request(other));
    expect(JSON.stringify(wire.requests)).not.toContain(token);
    expect(JSON.stringify(wire.requests.slice(1))).not.toContain('GovMeetingsLegistarAPI');
  });

  it('preserves the generated filter and accepts the existing NYC API reads', async () => {
    const wire = new FakeTransport(new TestClock(), () => ({ status: 200, body: '[]' }));
    const transport = nycLegistarTransport(wire, token);
    const endpoints = [
      'Bodies/1/OfficeRecords',
      'Persons/2',
      "Events?$filter=EventDate%20ge%20datetime'2026-01-01'&$orderby=EventId&$skip=0&$top=1000",
      'Events/3/EventItems?AgendaNote=0&MinutesNote=0&Attachments=0',
      'EventItems/4/Votes',
      'matterstatuses',
      'matters',
      'matters/5/histories',
      'Matters/6/Versions',
      'Matters/6/Texts/7',
    ];
    for (const part of endpoints) {
      const req = request(root + part);
      await transport.send(req);
      expect(wire.requests.at(-1)?.headers['User-Agent']).toBe('GovMeetingsLegistarAPI');
      expect(wire.requests.at(-1)?.url).toBe(
        req.url + (part.includes('?') ? '&' : '?') + 'token=' + token,
      );
    }
  });

  it('withholds redirects and echoes across chunks, retaining back-off signals', async () => {
    for (const status of [302, 403, 429, 503]) {
      const wire = new FakeTransport(new TestClock(), (r) => ({
        status,
        headers: {
          location: r.url,
          'retry-after': '17',
          'set-cookie': token,
          'content-type': 'application/json; echo=' + token,
        },
        body: r.url,
        chunkSize: 1,
      }));
      const response = await nycLegistarTransport(wire, token).send(request());
      expect(response.status).toBe(status);
      expect(response.headers.get('retry-after')).toBe('17');
      expect(response.headers.has('location')).toBe(false);
      expect(JSON.stringify([...response.headers.entries()])).not.toContain(token);
      expect(response.body).toBeNull();
    }
    for (const echo of [
      token,
      token.replace('.', '%2E'),
      token.replace('.', '%252E'),
      token.replace('.', '\\u002e'),
    ]) {
      const wire = new FakeTransport(new TestClock(), () => ({
        status: 200,
        body: '["' + echo + '"]',
        chunkSize: 1,
      }));
      await expect(nycLegistarTransport(wire, token).send(request())).rejects.toThrow(
        /^NYC Legistar request failed$/u,
      );
    }
  });

  it('discards both transport and response stream exception details', async () => {
    for (const streaming of [false, true]) {
      const transport = nycLegistarTransport(
        {
          async send(req) {
            await Promise.resolve();
            if (!streaming) throw new Error(req.url);
            return {
              status: 200,
              headers: new Headers(),
              body: (async function* () {
                yield await Promise.resolve(Buffer.from('['));
                throw new Error(req.url);
              })(),
            };
          },
        },
        token,
      );
      await expect(transport.send(request())).rejects.toThrow(/^NYC Legistar request failed$/u);
    }
  });

  it('proceeds in CI and locally when webapi.legistar.com is blocked for the default crawler, while unauthenticated requests remain blocked', async () => {
    const seattleUrl = 'https://webapi.legistar.com/v1/seattle/Bodies?$top=1';
    for (const isCi of [true, false]) {
      const clock = new TestClock('2026-12-21T12:00:00.000Z');
      const bucket = createMemoryBucket();
      const { log, lines } = captureLogger();
      const wire = new FakeTransport(clock, (r, u) => {
        if (u.pathname === '/robots.txt') return { status: 404 };
        if (
          u.pathname === '/v1/nyc/Bodies' &&
          r.headers['User-Agent'] === 'GovMeetingsLegistarAPI' &&
          u.searchParams.get('token') === token
        ) {
          return { status: 200, headers: { 'content-type': 'application/json' }, body: '[]' };
        }
        return { status: 403, body: 'Just a moment...' };
      });
      const fetcher = createFetcher({
        clock,
        bucket,
        log,
        transport: nyOpenLegTransport(nycLegistarTransport(wire, token), undefined),
        repoRoot: repoRoot(),
        stateDir: await tempStateDir(),
        isCi,
        userAgent: userAgent('0.0.0'),
        hostRules: EMPTY_RULES,
        apiKeys: {},
        zoneForState: () => null,
        electionDatesForState: () => [],
      });
      try {
        // 1. An unauthenticated probe on Seattle receives a 403 and blocks webapi.legistar.com.
        expect(await fetcher.fetch({ url: seattleUrl, class: 'api' })).toEqual({
          kind: 'challenge',
          status: 403,
        });
        // 2. Subsequent unauthenticated requests are strictly blocked before hitting the wire.
        const beforeBlocked = wire.pages().length;
        expect(await fetcher.fetch({ url: seattleUrl, class: 'api' })).toEqual({
          kind: 'disallowed',
          reason: 'blocked_host',
        });
        expect(wire.pages()).toHaveLength(beforeBlocked);
        // 3. Authenticated NYC Legistar still proceeds with its approved identity and credential.
        const nycResult = await fetcher.fetch({
          url,
          class: 'api',
          ...nycLegistarRequest(url),
        });
        expect(nycResult).toMatchObject({ kind: 'ok', finalUrl: url, status: 200 });
        expect(wire.pages().at(-1)?.headers['User-Agent']).toBe('GovMeetingsLegistarAPI');
        expect(wire.pages().at(-1)?.url).toBe(url + '&token=' + token);
        // 4. D-326's 30-day CI block (and local stop) stays intact for unauthenticated requests.
        if (isCi) {
          const registry = await bucket.getJson(bucketKeys.hosts(), HostRegistrySchema);
          expect(registry?.['webapi.legistar.com']?.status).toBe('blocked_from_ci');
        }
        const beforeUnauth = wire.pages().length;
        expect(await fetcher.fetch({ url: seattleUrl, class: 'api' })).toEqual({
          kind: 'disallowed',
          reason: 'blocked_host',
        });
        expect(wire.pages()).toHaveLength(beforeUnauth);
        expect(JSON.stringify(lines)).not.toContain(token);
      } finally {
        await fetcher.close();
      }
      // 5. Without NYC_LEGISTAR_TOKEN set, even a marked NYC request remains blocked in CI.
      if (isCi) {
        const noTokenWire = new FakeTransport(clock, () => ({ status: 200, body: '[]' }));
        const unauthFetcher = createFetcher({
          clock,
          bucket,
          log,
          transport: nycLegistarTransport(noTokenWire, undefined),
          repoRoot: repoRoot(),
          stateDir: await tempStateDir(),
          isCi: true,
          userAgent: userAgent('0.0.0'),
          hostRules: EMPTY_RULES,
          apiKeys: {},
          zoneForState: () => null,
          electionDatesForState: () => [],
        });
        try {
          expect(
            await unauthFetcher.fetch({ url, class: 'api', ...nycLegistarRequest(url) }),
          ).toEqual({
            kind: 'disallowed',
            reason: 'blocked_host',
          });
          expect(noTokenWire.requests).toHaveLength(0);
        } finally {
          await unauthFetcher.close();
        }
      }
    }
  });
});
