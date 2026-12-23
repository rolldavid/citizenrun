import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  NH_NHACD_CONSERVATION_WEBSITES,
  NH_NHACD_DISTRICTS_URL,
  parseNhNhacdWebsitesHtml,
  readNhNhacdConservationWebsites,
} from './nh-nhacd-conservation-websites.ts';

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

describe('New Hampshire NHACD conservation district websites adapter', () => {
  it('parses district domain links, ignores mislinked Website labels and contact info', () => {
    const html = `
      <div data-testid="richTextElement">
        <p><a href="http://www.cooscountyconservation.org/">Website:</a></p>
        <p><a href="http://www.straffordccd.org/">www.straffordccd.org</a></p>
        <p>Telephone: 555-010-1000</p>
        <p><a href="mailto:example@example.invalid">example@example.invalid</a></p>
      </div>
      <div data-testid="richTextElement">
        <p><a href="http://www.belknapccd.org/">www.belknapccd.org</a></p>
      </div>
      <div data-testid="richTextElement">
        <p><a href="https://www.sccdnh.org/">www.sccdnh.org</a></p>
      </div>
    `;
    const parsed = parseNhNhacdWebsitesHtml(
      html,
      { sourceUrl: NH_NHACD_DISTRICTS_URL, readOn: '2026-12-23' },
      3,
    );
    expect(parsed).not.toBeNull();
    expect(parsed?.rows.map((r) => [r.unit.name, r.unit.county, r.unitSite])).toEqual([
      ['Belknap County Conservation District', 'Belknap', 'https://www.belknapccd.org/'],
      ['Strafford County Conservation District', 'Strafford', 'https://www.straffordccd.org/'],
      ['Sullivan County Conservation District', 'Sullivan', 'https://www.sccdnh.org/'],
    ]);
  });

  it('fails closed when fewer than the minimum expected districts are present', async () => {
    const html = `<a href="http://www.belknapccd.org/">www.belknapccd.org</a>`;
    const ctx = mockContext({ [NH_NHACD_DISTRICTS_URL]: { status: 200, body: html } });
    expect(await readNhNhacdConservationWebsites(ctx)).toEqual({
      kind: 'format',
      directory: NH_NHACD_CONSERVATION_WEBSITES.key,
      url: NH_NHACD_DISTRICTS_URL,
    });
  });
});
