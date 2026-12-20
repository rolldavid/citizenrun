import { afterEach, describe, expect, it } from 'vitest';
import { loadEnv, nyOpenLegKey } from '../../env.ts';
import { captureLogger } from '../../testing/capture-log.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { repoRoot } from '../paths.ts';
import { createFetcher } from './fetcher.ts';
import { nyLawRequest, nyOpenLegTransport } from './ny-openleg.ts';
import {
  EMPTY_RULES,
  FakeTransport,
  TestClock,
  removeStateDirs,
  tempStateDir,
} from './test-fakes.ts';
import type { TransportRequest } from './transport.ts';
import { userAgent } from './user-agent.ts';

const key = 'test-only-credential';
const spec = nyLawRequest('ELN', '6-158');
function request(): TransportRequest {
  return {
    url: spec.url,
    method: 'GET',
    headers: spec.headers ?? {},
    signal: new AbortController().signal,
  };
}
afterEach(removeStateDirs);

describe('Senate read credential', () => {
  it('never serializes or traces a credential and refuses insecure settings by name', () => {
    const base = {
      DATA_BUCKET: 'fixture',
      DATA_ENDPOINT: 'https://example.invalid',
      DATA_REGION: 'fixture',
      DATA_ACCESS_KEY_ID: 'fixture',
      DATA_SECRET_ACCESS_KEY: 'fixture',
    };
    const { log, lines } = captureLogger();
    const input = { ...base, NY_OPENLEG_API_KEY: key };
    const env = loadEnv(input, log);
    expect(nyOpenLegKey(env)).toBe(key);
    expect(nyOpenLegKey({ ...env })).toBeUndefined();
    expect(nyOpenLegKey(loadEnv({ ...base, NY_OPENLEG_API_KEY: '' }, log))).toBeUndefined();
    for (const bad of [
      { NODE_USE_ENV_PROXY: '1' },
      { NODE_OPTIONS: '--use-env-proxy' },
      { NODE_DEBUG: 'undici' },
      { NODE_TLS_REJECT_UNAUTHORIZED: '0' },
      { NY_OPENLEG_API_KEY: key + '&x=1' },
    ])
      expect(() => loadEnv({ ...input, ...bad }, log)).toThrow(
        /^Invalid environment variables: NY_OPENLEG_API_KEY$/u,
      );
    expect(JSON.stringify({ env, lines })).not.toContain(key);
  });

  it('keeps the URL clean in fetch decisions, logs, cached content and receipts', async () => {
    const clock = new TestClock(),
      bucket = createMemoryBucket(),
      { log, lines } = captureLogger();
    const wire = new FakeTransport(clock, (_, u) =>
      u.pathname === '/robots.txt'
        ? { status: 404 }
        : {
            status: 200,
            headers: { 'content-type': 'application/json', etag: key, 'x-url': key },
            body: '{"success":true}',
          },
    );
    const fetcher = createFetcher({
      clock,
      bucket,
      log,
      transport: nyOpenLegTransport(wire, key),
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
      const result = await fetcher.fetch(spec);
      expect(result).toMatchObject({ kind: 'ok', finalUrl: spec.url, etag: null });
      expect(wire.robots()).toHaveLength(1);
      expect(wire.robots()[0]?.url).not.toContain(key);
      expect(wire.requests.filter((r) => r.url.includes(key)).map((r) => r.url)).toEqual([
        spec.url + '?key=' + key,
      ]);
      expect(wire.requests.at(-1)?.headers).toEqual({
        Accept: 'application/json',
        'User-Agent': userAgent('0.0.0'),
      });
      expect(spec.followRedirect?.(spec.url)).toBe(false);
      expect(JSON.stringify({ spec, lines, result })).not.toContain(key);
      for (const name of bucket.keys()) {
        expect(name).not.toContain(key);
        expect(Buffer.from((await bucket.getBytes(name)) ?? []).toString()).not.toContain(key);
      }
    } finally {
      await fetcher.close();
    }
  });

  it('binds a key to a single approved GET without additional credentials, headers or parameters', async () => {
    const wire = new FakeTransport(new TestClock(), () => ({ status: 200, body: '{}' }));
    const sender = nyOpenLegTransport(wire, key);
    const req = request();
    for (const url of [
      spec.url + '?key=x',
      spec.url + '#x',
      spec.url.replace('.gov/', '.gov:443/'),
      spec.url.replace('ELN', 'EDN'),
      spec.url.replace('ELN', 'ELN/../ELN'),
      spec.url.replace('legislation.', 'other.'),
      spec.url.replace('https://', 'https://u@'),
    ])
      await expect(sender.send({ ...req, url })).rejects.toThrow('Invalid NY');
    for (const changed of [
      { method: 'HEAD' as const },
      { body: new Uint8Array() },
      { headers: { ...req.headers, Cookie: 'mine' } },
      { headers: { ...req.headers, 'X-Forwarded-Host': 'other' } },
      { headers: { ...req.headers, 'x-internal-ny-openleg': 'duplicate' } },
    ])
      await expect(sender.send({ ...req, ...changed })).rejects.toThrow('Invalid NY');
    for (const raw of ['6-158?x', '../1', '1#x', '1/', '1%3D'])
      expect(() => nyLawRequest('ELN', raw)).toThrow();
    await expect(nyOpenLegTransport(wire, undefined).send(req)).rejects.toThrow('Invalid NY');
    expect(wire.requests).toHaveLength(0);
    await sender.send({ ...req, headers: {} });
    expect(wire.requests[0]?.url).toBe(spec.url);
  });

  it('drops redirects, token echoes and exception details', async () => {
    const redirect = new FakeTransport(new TestClock(), (req) => ({
      status: 302,
      headers: { location: req.url },
      body: req.url,
    }));
    const refused = await nyOpenLegTransport(redirect, key).send(request());
    expect(refused.body).toBeNull();
    expect(refused.headers.get('location')).toBeNull();
    for (const value of [key, key.replace('t', '%74'), key.replace('t', '\\u0074')]) {
      const echo = new FakeTransport(new TestClock(), () => ({
        status: 200,
        body: JSON.stringify({ value }),
      }));
      await expect(nyOpenLegTransport(echo, key).send(request())).rejects.toThrow(
        /^NY Open Legislation request failed$/u,
      );
    }
    const error = new FakeTransport(new TestClock(), (req) => {
      throw new Error(req.url);
    });
    await expect(nyOpenLegTransport(error, key).send(request())).rejects.toThrow(
      /^NY Open Legislation request failed$/u,
    );
  });
});
