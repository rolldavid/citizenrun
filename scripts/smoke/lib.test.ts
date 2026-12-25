import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  SmokeArgsError,
  SmokeTransportError,
  assertAllowedBaseUrl,
  assertLocalDatabaseUrl,
  clientAddress,
  createApi,
  formatReport,
  psqlArgs,
  randomPushToken,
} from './lib.ts';
import type { SmokeReport } from './lib.ts';

const STANDIN_DB = 'postgresql://citizenrun:citizenrun@localhost:5432/citizenrun_standin';

function report(facts: Record<string, unknown>): SmokeReport {
  return {
    tool: 'run-alerts',
    mode: 'seeded',
    dryRun: true,
    startedAt: '2027-03-02T03:30:00.000Z',
    gitSha: '0'.repeat(40),
    environment: 'local',
    checks: [{ name: 'zones', ok: true, facts, failures: [] }],
  };
}

describe('lib', () => {
  it('refuses a query parameter that sends the connection to another host, port or database', () => {
    for (const query of [
      'host=db.example.test',
      'hostaddr=192.0.2.10',
      'port=6543',
      'dbname=citizenrun',
    ]) {
      expect(() => {
        assertLocalDatabaseUrl(`${STANDIN_DB}?${query}`, 'standin');
      }).toThrow(SmokeArgsError);
    }
  });

  it('refuses a database that is not local', () => {
    expect(() => {
      assertLocalDatabaseUrl(
        'postgresql://citizenrun:x@db.example.test:5432/citizenrun_standin',
        'standin',
      );
    }).toThrow(SmokeArgsError);
    expect(() => {
      assertLocalDatabaseUrl(
        'postgresql://citizenrun:citizenrun@localhost:5432/citizenrun',
        'standin',
      );
    }).toThrow(SmokeArgsError);
    expect(() => {
      assertLocalDatabaseUrl(
        'postgresql://citizenrun:citizenrun@localhost:5432/citizenrun_e2e',
        'standin',
      );
    }).toThrow(SmokeArgsError);
    expect(() => {
      assertLocalDatabaseUrl(
        'mysql://citizenrun:citizenrun@localhost:5432/citizenrun_standin',
        'standin',
      );
    }).toThrow(SmokeArgsError);
    expect(() => {
      assertLocalDatabaseUrl(STANDIN_DB, 'standin');
    }).not.toThrow();
    expect(() => {
      assertLocalDatabaseUrl(
        'postgresql://citizenrun:citizenrun@127.0.0.1:55432/citizenrun_e2e',
        'seeded',
      );
    }).not.toThrow();
  });

  it('allows only the local stack or the staging host', () => {
    expect(assertAllowedBaseUrl('http://localhost:8080', null)).toBe('local');
    expect(assertAllowedBaseUrl('https://staging.example.test', 'staging.example.test')).toBe(
      'staging',
    );
    expect(() => assertAllowedBaseUrl('https://staging.example.test', null)).toThrow(
      SmokeArgsError,
    );
    expect(() => assertAllowedBaseUrl('http://localhost:8081', null)).toThrow(SmokeArgsError);
    expect(() =>
      assertAllowedBaseUrl('http://staging.example.test', 'staging.example.test'),
    ).toThrow(SmokeArgsError);
  });

  it('client addresses', () => {
    expect(clientAddress(206)).toBe('198.51.100.206');
    expect(() => clientAddress(0)).toThrow(SmokeArgsError);
    expect(() => clientAddress(255)).toThrow(SmokeArgsError);
    expect(() => clientAddress(1.5)).toThrow(SmokeArgsError);
  });

  it('psql gets its values as variables', () => {
    const args = psqlArgs(STANDIN_DB, { uid: '00000000-0000-7000-8000-000000000001' });
    expect(args).toContain('-v');
    expect(args).toContain('uid=00000000-0000-7000-8000-000000000001');
    expect(args.slice(-2)).toEqual(['-f', '-']);
    expect(args).not.toContain('-c');
    expect(args).toContain('ON_ERROR_STOP=1');
    expect(() => psqlArgs(STANDIN_DB, { 'u;id': 'x' })).toThrow(SmokeTransportError);
  });

  it('no write statement in the tool', async () => {
    // Built from parts, so this list is not itself a match.
    const words = [
      ['insert', ' into'],
      ['update', ' '],
      ['delete', ' from'],
      ['alter', ' '],
      ['drop', ' '],
      ['create', ' '],
      ['trunc', 'ate'],
    ].map((parts) => parts.join(''));
    const folder = import.meta.dirname;
    const files = (await readdir(folder)).filter((name) => name.endsWith('.ts'));
    expect(files).toContain('run-alerts.ts');
    for (const name of files) {
      const text = (await readFile(join(folder, name), 'utf8')).toLowerCase();
      for (const word of words) {
        expect(text.includes(word), `${name} holds "${word}"`).toBe(false);
      }
    }
  });

  it('the report refuses a secret', () => {
    const secret = 'ExponentPushToken[smoke-abc]';
    expect(() => formatReport(report({ token: secret }), [secret])).toThrow();
    expect(() => formatReport(report({ uid: 'x-deadline@localhost' }), [])).toThrow();
    const text = formatReport(report({ quiet: 'Asia/Tokyo' }), [secret]);
    expect(text).toContain('\n  "tool": "run-alerts"');
    expect(JSON.parse(text)).toEqual(report({ quiet: 'Asia/Tokyo' }));
  });

  it('push tokens have the shape E-ME-15 takes', () => {
    const tokens = Array.from({ length: 100 }, () => randomPushToken());
    for (const token of tokens) {
      expect(token).toMatch(/^Expo(nent)?PushToken\[[^\]]{1,200}\]$/);
    }
    expect(new Set(tokens).size).toBe(100);
  });

  it('errors never carry a value', async () => {
    const fakeFetch = (() =>
      Promise.resolve(
        new Response('{"email":"a@example.test"}', {
          status: 500,
          headers: { 'Content-Type': 'application/json' },
        }),
      )) as typeof fetch;
    const api = createApi('http://localhost:8080', '198.51.100.211', fakeFetch);
    const error: unknown = await api
      .request('POST', '/v1/auth/email/start?x=1', {
        body: { email: 'a@example.test' },
        expect: [200],
      })
      .catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(SmokeTransportError);
    const message = (error as Error).message;
    expect(message).toContain('POST');
    expect(message).toContain('/v1/auth/email/start');
    expect(message).toContain('500');
    expect(message).not.toContain('?x=1');
    expect(message).not.toContain('example.test');
  });

  it('a token in a path never reaches an error', async () => {
    const fakeFetch = (() => Promise.resolve(new Response('', { status: 404 }))) as typeof fetch;
    const api = createApi('http://localhost:8080', '198.51.100.211', fakeFetch);
    const file = `${'A'.repeat(43)}.ics`;
    const error: unknown = await api
      .request('GET', `/v1/calendar/${file}`, { noClientHeader: true, expect: [200] })
      .catch((caught: unknown) => caught);
    expect((error as Error).message).toBe('GET /v1/calendar/:token.ics answered 404');
  });

  it('sends a phone client request', async () => {
    const seen: { url: string; headers: Record<string, string> }[] = [];
    const fakeFetch = ((url: string, init: RequestInit) => {
      seen.push({ url, headers: init.headers as Record<string, string> });
      return Promise.resolve(new Response('{"ok":true}', { status: 200 }));
    }) as typeof fetch;
    const api = createApi('http://localhost:8080', '198.51.100.212', fakeFetch);
    const answer = await api.request<{ ok: boolean }>('GET', '/v1/me', {
      token: 'sessionFixture',
      expect: [200],
    });
    expect(answer.json).toEqual({ ok: true });
    expect(seen[0]?.url).toBe('http://localhost:8080/v1/me');
    expect(seen[0]?.headers).toEqual({
      'x-real-ip': '198.51.100.212',
      'X-OS-Client': 'ios/1.0.0',
      Authorization: 'Bearer sessionFixture',
    });
    await api.request('GET', '/unsubscribe', { noClientHeader: true, expect: [200] });
    expect(seen[1]?.headers).toEqual({ 'x-real-ip': '198.51.100.212' });
  });
});
