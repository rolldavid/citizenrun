import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  MN_MASWCD_SWCD_WEBSITES,
  MN_MASWCD_URL,
  parseMnMaswcdWebsitesHtml,
  readMnMaswcdSwcdWebsites,
} from './mn-maswcd-swcd-websites.ts';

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

describe('Minnesota MASWCD SWCD websites adapter', () => {
  it('parses SWCD websites, deduplicates repeated map/list links, and excludes association links', () => {
    const html = `
      <div>
        <a href="https://www.maswcd.info/">Annual Convention</a>
        <a href="http://www.aitkincountyswcd.org/">Aitkin</a>
        <a href="http://www.aitkincountyswcd.org/">Aitkin</a>
        <a href="https://www.beltramiswcd.org/">Beltrami</a>
        <a href="https://www.fillmoreswcd.org/">Filmore</a>
        <a href="https://www.lesueurswcd.org/">LeSueur</a>
        <a href="https://www.nacdnet.org/state/minnesota/">CLICK HERE</a>
      </div>
    `;
    const parsed = parseMnMaswcdWebsitesHtml(
      html,
      { sourceUrl: MN_MASWCD_URL, readOn: '2026-12-23' },
      2,
    );
    expect(parsed).not.toBeNull();
    expect(parsed?.rows.map((r) => [r.unit.name, r.unitSite])).toEqual([
      ['Aitkin Soil and Water Conservation District', 'https://www.aitkincountyswcd.org/'],
      ['Beltrami Soil and Water Conservation District', 'https://www.beltramiswcd.org/'],
      ['Fillmore Soil and Water Conservation District', 'https://www.fillmoreswcd.org/'],
      ['Le Sueur Soil and Water Conservation District', 'https://www.lesueurswcd.org/'],
    ]);
  });

  it('fails closed when fewer than the minimum expected SWCDs are present', async () => {
    const html = `<a href="http://www.aitkincountyswcd.org/">Aitkin</a>`;
    const ctx = mockContext({ [MN_MASWCD_URL]: { status: 200, body: html } });
    expect(await readMnMaswcdSwcdWebsites(ctx)).toEqual({
      kind: 'format',
      directory: MN_MASWCD_SWCD_WEBSITES.key,
      url: MN_MASWCD_URL,
    });
  });
});
