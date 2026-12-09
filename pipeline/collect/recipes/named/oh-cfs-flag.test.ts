import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { OH_CFS_APP_URL, OH_CFS_MENUS_URL } from '../../../sources/oh-cfs-flag.ts';
import { collectContext, fakeBrowserPath, keysUnder } from './fakes.ts';
import { ohCfsFlagRecipe } from './oh-cfs-flag.ts';

const AT = '2026-12-09T20:00:00.000Z';
const REFUSED = readFileSync(
  join(
    import.meta.dirname,
    '..',
    '..',
    '..',
    'sources',
    '__fixtures__',
    'oh-cfs',
    'get-public-menus-401.txt',
  ),
);
/** Constructed: no captured answer carries the flags (the endpoint answers a plain client 401). */
const FLAGS_OFF = JSON.stringify([{ isFeatureEnable: false }, { isFeatureEnable: false }]);
const FLAGS_ON = JSON.stringify([{ isFeatureEnable: true }]);

describe('the Ohio feature-flag check', () => {
  it('isFeatureEnable false gives not_enabled after one read, and keeps nothing', async () => {
    const { ctx, bucket, fetcher } = collectContext({
      now: AT,
      handler: () => ({ status: 200, body: FLAGS_OFF, contentType: 'application/json' }),
    });
    const outcome = await ohCfsFlagRecipe(() => Promise.resolve('http')).run(ctx);
    expect(outcome).toEqual({ result: 'not_enabled', reason: 'feature_flag_off' });
    expect(fetcher.requests.map((req) => `${req.method ?? 'GET'} ${req.url}`)).toEqual([
      `GET ${OH_CFS_MENUS_URL}`,
    ]);
    expect(await keysUnder(bucket, '')).toEqual([]);
  });

  it('a flag on gives saved with no file', async () => {
    const { ctx } = collectContext({
      now: AT,
      handler: () => ({ status: 200, body: FLAGS_ON, contentType: 'application/json' }),
    });
    expect(await ohCfsFlagRecipe(() => Promise.resolve('http')).run(ctx)).toEqual({
      result: 'saved',
      files: [],
      rows: null,
    });
  });

  it("the endpoint's 401 to a plain client is an error with its status", async () => {
    const { ctx } = collectContext({
      now: AT,
      handler: () => ({ status: 401, body: REFUSED }),
    });
    expect(await ohCfsFlagRecipe(() => Promise.resolve('http')).run(ctx)).toEqual({
      result: 'error',
      reason: 'http_401',
    });
  });

  it('with the host a browser source, the application page asks for the menus', async () => {
    const { ctx: base } = collectContext({ now: AT });
    const path = fakeBrowserPath(base.run.bucket, (req) =>
      req.url === OH_CFS_MENUS_URL
        ? { status: 200, body: FLAGS_OFF, contentType: 'application/json' }
        : { status: 200, body: '<html></html>', contentType: 'text/html' },
    );
    const { ctx, fetcher } = collectContext({ now: AT, bucket: base.run.bucket, browser: path });
    const outcome = await ohCfsFlagRecipe(() => Promise.resolve('browser')).run(ctx);
    expect(outcome.result).toBe('not_enabled');
    expect(fetcher.requests).toEqual([]);
    expect(path.calls.map((call) => [call.op, call.url])).toEqual([
      ['render', OH_CFS_APP_URL],
      ['download', OH_CFS_MENUS_URL],
    ]);
    expect(await keysUnder(base.run.bucket, 'collected/')).toEqual([]);
  });
});
