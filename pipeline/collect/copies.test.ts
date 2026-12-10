import { describe, expect, it } from 'vitest';
import { BrowserManifestRowSchema } from '../lib/fetch/browser-manifest.ts';
import { collectContext, keysUnder } from './recipes/named/fakes.ts';
import { collectStamp, latestCopy, outcomeOfResult, writeCopy } from './copies.ts';
import type { CopyInput } from './copies.ts';

const AT = '2026-12-13T02:37:05.123Z';
const PAGE = '<!doctype html><html><body><h1>Fixture board</h1></body></html>';

function input(body: string, overrides: Partial<CopyInput> = {}): CopyInput {
  return {
    sourceId: 'zz-page',
    url: 'https://a.example.test/board',
    finalUrl: 'https://a.example.test/board/',
    status: 200,
    bytes: new Uint8Array(Buffer.from(body, 'utf8')),
    contentType: 'text/html',
    via: 'browser',
    capture: null,
    fetchedAt: AT,
    ...overrides,
  };
}

describe('collected copies', () => {
  it('the stamp is the run start to the second', () => {
    expect(collectStamp(new Date(AT))).toBe('20261213T023705Z');
  });

  it('a copy writes collected/<source>/<stamp> with its manifest row as the sidecar', async () => {
    const { ctx, bucket, manifest } = collectContext({ now: AT });
    const copy = await writeCopy(ctx, input(PAGE));
    expect(copy).toMatchObject({
      result: 'saved',
      file: {
        key: 'collected/zz-page/20261213T023705Z.html',
        contentType: 'text/html',
        via: 'browser',
        capture: null,
      },
    });
    expect(await keysUnder(bucket, 'collected/')).toEqual([
      'collected/zz-page/20261213T023705Z.html',
      'collected/zz-page/20261213T023705Z.meta.json',
    ]);
    const sidecar = await bucket.getJson(
      'collected/zz-page/20261213T023705Z.meta.json',
      BrowserManifestRowSchema,
    );
    expect(sidecar).toMatchObject({
      source_id: 'zz-page',
      url: 'https://a.example.test/board',
      final_url: 'https://a.example.test/board/',
      via: 'browser',
      key: 'collected/zz-page/20261213T023705Z.html',
      run_id: 'fixture-run',
      capture: null,
    });
    expect(manifest.rows).toEqual([sidecar]);
    expect(await latestCopy(bucket, 'zz-page')).toEqual(sidecar);
  });

  it('the same bytes again are unchanged and write nothing new', async () => {
    const first = collectContext({ now: AT });
    await writeCopy(first.ctx, input(PAGE));
    const later = collectContext({ now: '2026-12-20T02:37:00.000Z', bucket: first.bucket });
    const copy = await writeCopy(later.ctx, input(PAGE, { fetchedAt: '2026-12-20T02:37:00.000Z' }));
    expect(copy).toMatchObject({
      result: 'unchanged',
      file: { key: 'collected/zz-page/20261213T023705Z.html' },
    });
    expect(await keysUnder(first.bucket, 'collected/')).toHaveLength(2);
    expect(later.manifest.rows).toEqual([]);
    const changed = await writeCopy(later.ctx, input(`${PAGE}\n<p>changed</p>`));
    expect(changed).toMatchObject({
      result: 'saved',
      file: { key: 'collected/zz-page/20261220T023700Z.html' },
    });
  });

  it('a mirror copy cites the original URL and carries its capture (D-1005)', async () => {
    const { ctx, manifest } = collectContext({ now: AT });
    await writeCopy(
      ctx,
      input(PAGE, {
        via: 'wayback',
        finalUrl: 'https://web.archive.org/web/20240101000000id_/https://a.example.test/board',
        capture: {
          url: 'https://web.archive.org/web/20240101000000id_/https://a.example.test/board',
          capturedAt: '2024-01-01T00:00:00.000Z',
        },
      }),
    );
    expect(manifest.rows[0]).toMatchObject({
      url: 'https://a.example.test/board',
      via: 'wayback',
      capture: {
        url: 'https://web.archive.org/web/20240101000000id_/https://a.example.test/board',
        captured_at: '2024-01-01T00:00:00.000Z',
      },
    });
  });

  it('a table with a voter-file column is refused and nothing is written (D-1005)', async () => {
    const { ctx, bucket, manifest } = collectContext({ now: AT });
    const copy = await writeCopy(
      ctx,
      input('County,Voter ID,Name\nFixture,1,Fixture Person\n', { contentType: 'text/csv' }),
    );
    expect(copy).toEqual({ result: 'refused', reason: 'voter_file' });
    expect(await keysUnder(bucket, '')).toEqual([]);
    expect(manifest.rows).toEqual([]);
  });

  it('bytes that are not what they were declared are kept as bin', async () => {
    const { ctx } = collectContext({ now: AT });
    const copy = await writeCopy(ctx, input('%PDF-1.7\n%fixture\n', { contentType: 'text/csv' }));
    expect(copy).toMatchObject({
      result: 'saved',
      file: { key: 'collected/zz-page/20261213T023705Z.bin' },
    });
  });

  it('maps a fetch result that is not ok to an outcome', () => {
    expect(outcomeOfResult({ kind: 'challenge', status: 403, marker: 'cloudflare' }, 'h')).toEqual({
      result: 'challenge',
      host: 'h',
      marker: 'cloudflare',
    });
    expect(outcomeOfResult({ kind: 'challenge', status: 403 }, 'h')).toEqual({
      result: 'challenge',
      host: 'h',
      marker: null,
    });
    expect(outcomeOfResult({ kind: 'disallowed', reason: 'host_cap' }, 'h')).toEqual({
      result: 'disallowed',
      reason: 'host_cap',
    });
    expect(outcomeOfResult({ kind: 'error', status: 500, reason: 'http_status' }, 'h')).toEqual({
      result: 'error',
      reason: 'http_500',
    });
    expect(outcomeOfResult({ kind: 'error', status: null, reason: 'timeout' }, 'h')).toEqual({
      result: 'error',
      reason: 'timeout',
    });
  });
});
