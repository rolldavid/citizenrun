import { describe, expect, it } from 'vitest';
import { RATE_LIMIT_POLICIES } from '../config/rate-limits.ts';
import { createDocDeps } from '../openapi.ts';
import { createRouter } from '../router.ts';
import {
  WS_ROUTE_META,
  createWsServer,
  readClientValue,
  readCredential,
  registerWsRoute,
} from './ws-route.ts';

// E-WS-01's pure helpers and its registration (TEST-ws-replicas holds the route's own cases).
const TOKEN = 'A'.repeat(43);
const OTHER_TOKEN = 'b-_'.repeat(14) + 'c';

describe('readClientValue', () => {
  it('the header wins over the client query', () => {
    expect(readClientValue('ios/1.4.0', 'web/1.4.0')).toBe('ios/1.4.0');
  });

  it('the client query is used without a header', () => {
    expect(readClientValue(undefined, 'web/1.4.0')).toBe('web/1.4.0');
  });

  it('no value gives null', () => {
    expect(readClientValue(undefined, undefined)).toBeNull();
  });
});

describe('readCredential', () => {
  it('Bearer with 43 token characters is a bearer credential', () => {
    expect(OTHER_TOKEN).toHaveLength(43);
    expect(readCredential(`Bearer ${TOKEN}`, undefined)).toEqual({ kind: 'bearer', token: TOKEN });
    expect(readCredential(`Bearer ${OTHER_TOKEN}`, TOKEN)).toEqual({
      kind: 'bearer',
      token: OTHER_TOKEN,
    });
  });

  it('any other Authorization value is invalid and never falls back to the cookie', () => {
    for (const authorization of [
      'Bearer abc',
      'Basic x',
      `bearer ${TOKEN}`,
      `Bearer ${TOKEN}x`,
      `Bearer  ${TOKEN}`,
      '',
    ]) {
      expect(readCredential(authorization, TOKEN), authorization).toEqual({ kind: 'invalid' });
    }
  });

  it('a cookie of the right shape is a cookie credential', () => {
    expect(readCredential(undefined, TOKEN)).toEqual({ kind: 'cookie', token: TOKEN });
  });

  it('a malformed cookie is invalid', () => {
    for (const cookie of ['short', `${TOKEN}=`, 'A'.repeat(44), '', `${'A'.repeat(42)}!`]) {
      expect(readCredential(undefined, cookie), cookie).toEqual({ kind: 'invalid' });
    }
  });

  it('nothing is none', () => {
    expect(readCredential(undefined, undefined)).toEqual({ kind: 'none' });
  });
});

describe('the route', () => {
  it('WS_ROUTE_META is user, ws.upgrade and exempt from the client-header and origin middleware', () => {
    expect(WS_ROUTE_META).toEqual({
      auth: 'user',
      rateLimit: 'ws.upgrade',
      clientHeader: 'exempt',
      originCheck: 'exempt',
    });
    expect(RATE_LIMIT_POLICIES[WS_ROUTE_META.rateLimit]).toEqual([
      { subject: 'user', action: 'ws', limit: 30, window: '1m', store: 'db' },
    ]);
  });

  it('createWsServer has maxPayload 512, no deflate, no client tracking and no server of its own', () => {
    const wss = createWsServer();
    try {
      expect(wss.options.maxPayload).toBe(512);
      expect(wss.options.perMessageDeflate).toBe(false);
      expect(wss.options.clientTracking).toBe(false);
      expect(wss.options.noServer).toBe(true);
      expect(wss.options.server ?? null).toBeNull();
      expect(wss.options.port ?? null).toBeNull();
      expect(wss.clients).toBeUndefined();
    } finally {
      wss.close();
    }
  });

  it('registering the route reads nothing from deps', () => {
    const app = createRouter();
    expect(() => {
      registerWsRoute(app, createDocDeps());
    }).not.toThrow();
    expect(
      app.routes.filter((route) => route.path === '/v1/ws').map((route) => route.method),
    ).toEqual(['GET', 'GET']);
  });
});
