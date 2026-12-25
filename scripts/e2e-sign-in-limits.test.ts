import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  CLEAR_SIGN_IN_LIMITS_SQL,
  SIGN_IN_LIMITS_PATH,
  SIGN_IN_LIMITS_PORT,
  startSignInLimitsServer,
} from './e2e-sign-in-limits.ts';
import type { SignInLimitsServer } from './e2e-sign-in-limits.ts';
import { repoRoot } from './lib/repo-root.ts';

let server: SignInLimitsServer | null = null;

afterEach(async () => {
  await server?.close();
  server = null;
});

async function serve(clear: () => Promise<unknown>): Promise<string> {
  server = await startSignInLimitsServer({ port: 0, clear });
  return server.origin;
}

describe('the sign-in limits server', () => {
  it('answers once the limits are cleared', async () => {
    let cleared = 0;
    const origin = await serve(() => {
      cleared += 1;
      return Promise.resolve();
    });
    const answer = await fetch(`${origin}${SIGN_IN_LIMITS_PATH}`, { method: 'POST' });
    expect(answer.status).toBe(204);
    expect(cleared).toBe(1);
  });

  it('clears nothing for another method or path', async () => {
    let cleared = 0;
    const origin = await serve(() => {
      cleared += 1;
      return Promise.resolve();
    });
    expect((await fetch(`${origin}${SIGN_IN_LIMITS_PATH}`)).status).toBe(404);
    expect((await fetch(`${origin}/`, { method: 'POST' })).status).toBe(404);
    expect(cleared).toBe(0);
  });

  it('answers 500 when the database refuses', async () => {
    const origin = await serve(() => Promise.reject(new Error('down')));
    const answer = await fetch(`${origin}${SIGN_IN_LIMITS_PATH}`, { method: 'POST' });
    expect(answer.status).toBe(500);
  });

  it('clears the code sends and the sign-ups by the keys the API writes, and no other limit', () => {
    const root = repoRoot();
    const read = (path: string): string => readFileSync(join(root, path), 'utf8');
    expect(read('apps/api/src/middleware/rate-limit-store.ts')).toContain(
      'return `em:${emailHash}:code:1h`;',
    );
    expect(read('apps/api/src/config/rate-limits.ts')).toMatch(
      /'auth\.emailStart': \[\s*\{[^}]*subject: 'ip',\s*action: 'auth_code',[^}]*window: '1h',[^}]*\},\s*\{[^}]*subject: 'ip',\s*action: 'auth_code',[^}]*window: '1d',[^}]*\},\s*\{[^}]*subject: 'network',\s*action: 'auth_code',[^}]*window: '1h',[^}]*\},\s*\{[^}]*subject: 'network',\s*action: 'auth_code',[^}]*window: '1d',[^}]*\},\s*\]/,
    );
    expect(read('apps/api/src/middleware/rate-limit-store.ts')).toContain(
      'return addrKey(networkHash, `network_${action}`, window);',
    );
    expect(read('apps/api/src/services/auth/sign-up.ts')).toContain(
      '`ip:<address hash>:signup:1d`',
    );
    expect([...CLEAR_SIGN_IN_LIMITS_SQL.matchAll(/like '([^']+)'/g)].map(([, key]) => key)).toEqual(
      [
        'em:%:code:1h',
        'ip:%:auth_code:1h',
        'ip:%:auth_code:1d',
        'ip:%:network_auth_code:1h',
        'ip:%:network_auth_code:1d',
        'ip:%:signup:1d',
      ],
    );
  });

  it('is the address the phone flows ask', () => {
    const script = readFileSync(
      join(repoRoot(), 'apps/mobile/.maestro/scripts/clear-sign-in-limits.js'),
      'utf8',
    );
    expect(script).toContain(`http://localhost:${String(SIGN_IN_LIMITS_PORT)}`);
    expect(script).toContain(SIGN_IN_LIMITS_PATH);
  });
});
