import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  RI_PAWTUCKET_COUNCIL,
  RI_PAWTUCKET_COUNCIL_URL,
  parseRiPawtucketCouncilHtml,
  readRiPawtucketCouncil,
} from './ri-pawtucket-council.ts';

function mockContext(
  responses: Readonly<Record<string, { status: number; body: string }>>,
): RunContext {
  const bytesByKey = new Map<string, Uint8Array>();
  return {
    today: '2026-12-23',
    now: new Date('2026-12-23T12:00:00.000Z'),
    bucket: {
      getBytes: (key: string) => Promise.resolve(bytesByKey.get(key) ?? null),
    },
    fetcher: {
      fetch: (req: { url: string }) => {
        const match = responses[req.url];
        if (match === undefined) return Promise.resolve({ kind: 'error', status: 404 });
        const key = `mock:${req.url}`;
        bytesByKey.set(key, new TextEncoder().encode(match.body));
        return Promise.resolve({
          kind: 'ok',
          finalUrl: req.url,
          cacheKey: key,
          contentType: 'text/html',
        });
      },
    },
  } as unknown as RunContext;
}

describe('Pawtucket, RI City Council adapter', () => {
  it('parses At-Large and District Councilors while completely ignoring toggle contact blocks', () => {
    const html = `
      <div class="elementor-image-box-content">
        <h3 class="elementor-image-box-title">Jordan K. Mercer</h3>
      </div>
      <div class="elementor-toggle"><p>100 Main St, Pawtucket, RI 02861 (401) 555-0100</p></div>
      <div class="elementor-image-box-content">
        <h3 class="elementor-image-box-title">Casey R. Vance</h3>
        <p class="elementor-image-box-description">District 1</p>
      </div>
      <div class="elementor-image-box-content">
        <h3 class="elementor-image-box-title">Vacant</h3>
        <p class="elementor-image-box-description">District 2</p>
      </div>
    `;
    const parsed = parseRiPawtucketCouncilHtml(
      html,
      { sourceUrl: RI_PAWTUCKET_COUNCIL_URL, readOn: '2026-12-23' },
      2,
    );
    expect(parsed).not.toBeNull();
    expect(parsed?.rows.map((r) => [r.seat, r.holder?.full, r.quote])).toEqual([
      ['At-Large', 'Jordan K. Mercer', 'Jordan K. Mercer | At-Large'],
      ['District 1', 'Casey R. Vance', 'Casey R. Vance | District 1'],
    ]);
    expect(parsed?.unread).toEqual(['District 2 | Vacant']);
  });

  it('fails closed when fewer than the minimum expected seats parse', async () => {
    const html = `<div class="elementor-image-box-content"><h3 class="elementor-image-box-title">Jordan K. Mercer</h3></div>`;
    const ctx = mockContext({ [RI_PAWTUCKET_COUNCIL_URL]: { status: 200, body: html } });
    expect(await readRiPawtucketCouncil(ctx)).toEqual({
      kind: 'format',
      directory: RI_PAWTUCKET_COUNCIL.key,
      url: RI_PAWTUCKET_COUNCIL_URL,
    });
  });
});
