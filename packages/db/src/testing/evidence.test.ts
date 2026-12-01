import { existsSync } from 'node:fs';
import { mkdtemp, readdir, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { saveExchange } from './evidence.ts';
import type { ExchangeRequest, ExchangeResponse } from './evidence.ts';

const REQUEST: ExchangeRequest = { method: 'GET', path: '/v1/declarations/x' };

function response(): ExchangeResponse {
  return {
    status: 404,
    headers: new Headers({
      'x-request-id': 'r1',
      'content-type': 'application/json',
      'set-cookie': 's=1',
    }),
  };
}

function caseDir(): Promise<string> {
  return mkdtemp(join(tmpdir(), 'evidence-'));
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('saveExchange', () => {
  it('writes the exchange', async () => {
    const dir = await caseDir();
    vi.stubEnv('TEST_EVIDENCE_DIR', dir);
    await saveExchange('declaration-unknown-id', REQUEST, response(), '{"error":{}}');
    expect(await readdir(dir)).toEqual(['declaration-unknown-id.http']);
    expect(await readFile(join(dir, 'declaration-unknown-id.http'), 'utf8')).toBe(
      'GET /v1/declarations/x\nHTTP 404\ncontent-type: application/json\nx-request-id: r1\n\n{"error":{}}',
    );
  });

  it('replaces an earlier file', async () => {
    const dir = await caseDir();
    vi.stubEnv('TEST_EVIDENCE_DIR', dir);
    await saveExchange('declaration-unknown-id', REQUEST, response(), '{"error":{}}');
    await saveExchange('declaration-unknown-id', REQUEST, response(), '{}');
    expect(await readdir(dir)).toEqual(['declaration-unknown-id.http']);
    const text = await readFile(join(dir, 'declaration-unknown-id.http'), 'utf8');
    expect(text.endsWith('\n\n{}')).toBe(true);
    expect(text).not.toContain('"error"');
  });

  it('writes nothing without the variable', async () => {
    const dir = await caseDir();
    vi.stubEnv('TEST_EVIDENCE_DIR', '');
    await expect(
      saveExchange('declaration-unknown-id', REQUEST, response(), '{"error":{}}'),
    ).resolves.toBeUndefined();
    expect(await readdir(dir)).toEqual([]);
    expect(existsSync(join(process.cwd(), 'declaration-unknown-id.http'))).toBe(false);
  });

  it('refuses a bad name', async () => {
    const dir = await caseDir();
    for (const value of [dir, undefined]) {
      vi.stubEnv('TEST_EVIDENCE_DIR', value);
      for (const name of ['Bad', 'a_b', '-a', 'a--b']) {
        await expect(saveExchange(name, REQUEST, response(), '{}'), name).rejects.toThrow(
          'bad evidence name',
        );
      }
    }
    expect(await readdir(dir)).toEqual([]);
  });

  it('refuses the feed path and the token route', async () => {
    const dir = await caseDir();
    for (const value of [dir, undefined]) {
      vi.stubEnv('TEST_EVIDENCE_DIR', value);
      for (const path of ['/v1/calendar/abc.ics', '/v1/me/calendar-token']) {
        await expect(
          saveExchange('feed', { method: 'GET', path }, response(), '{}'),
          path,
        ).rejects.toThrow('evidence path not allowed');
      }
    }
    expect(await readdir(dir)).toEqual([]);
  });

  it('refuses a relative directory', async () => {
    vi.stubEnv('TEST_EVIDENCE_DIR', 'rel/dir');
    await expect(saveExchange('declaration-unknown-id', REQUEST, response(), '{}')).rejects.toThrow(
      'TEST_EVIDENCE_DIR must be absolute',
    );
    expect(existsSync(join(process.cwd(), 'rel'))).toBe(false);
  });
});
