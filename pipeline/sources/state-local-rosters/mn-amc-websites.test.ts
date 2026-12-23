import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  MN_AMC_WEBSITES,
  MN_AMC_WEBSITES_URL,
  parseMnAmcWebsitesHtml,
  readMnAmcWebsites,
} from './mn-amc-websites.ts';

function mockContext(
  responses: Readonly<Record<string, { status: number; body: string }>>,
): RunContext {
  const bytesByKey = new Map<string, Uint8Array>();
  return {
    today: '2026-12-22',
    now: new Date('2026-12-22T12:00:00.000Z'),
    bucket: {
      getBytes: (key: string) => Promise.resolve(bytesByKey.get(key) ?? null),
    },
    fetcher: {
      fetch: (req: { url: string }) => {
        const match = responses[req.url];
        if (match === undefined) return Promise.resolve({ kind: 'error', status: 404 });
        if (match.status === 403) return Promise.resolve({ kind: 'error', status: 403 });
        const key = `mock:${req.url}`;
        bytesByKey.set(key, new TextEncoder().encode(match.body));
        return Promise.resolve({
          kind: 'ok',
          finalUrl: req.url,
          cacheKey: key,
          contentType: 'text/html; charset=utf-8',
        });
      },
    },
  } as unknown as RunContext;
}

describe('Minnesota AMC county websites adapter', () => {
  it('parses county website links, upgrades http to https, and skips social links', () => {
    const html = `
      <table><tr><td><ul>
        <li><p><a href="http://www.aitkin.example.gov/">Aitkin</a></p></li>
        <li><p><a href="https://www.facebook.com/anoka">Anoka</a></p></li>
        <li><p><a href="https://www.mcleod.example.gov/">McLeod</a></p></li>
      </ul></td></tr></table>
    `;
    const parsed = parseMnAmcWebsitesHtml(
      html,
      { sourceUrl: MN_AMC_WEBSITES_URL, readOn: '2026-12-22' },
      2,
    );
    expect(parsed).not.toBeNull();
    expect(parsed?.rows.map((r) => [r.unit.name, r.unitSite])).toEqual([
      ['Aitkin County', 'https://www.aitkin.example.gov/'],
      ['McLeod County', 'https://www.mcleod.example.gov/'],
    ]);
  });

  it('reads via fetcher and reports refused on 403', async () => {
    const refused = await readMnAmcWebsites(
      mockContext({ [MN_AMC_WEBSITES_URL]: { status: 403, body: '' } }),
    );
    expect(refused).toEqual({
      kind: 'refused',
      directory: MN_AMC_WEBSITES.key,
      url: MN_AMC_WEBSITES_URL,
      status: 403,
    });

    const items = Array.from({ length: 85 }, (_, i) => {
      const a = String.fromCharCode(65 + Math.floor(i / 26));
      const b = String.fromCharCode(65 + (i % 26));
      return `<li><a href="https://county${a.toLowerCase()}${b.toLowerCase()}.example.gov/">County${a}${b}</a></li>`;
    }).join('');
    const ok = await readMnAmcWebsites(
      mockContext({
        [MN_AMC_WEBSITES_URL]: {
          status: 200,
          body: `<table><tr><td><ul>${items}</ul></td></tr></table>`,
        },
      }),
    );
    expect(ok.kind).toBe('ok');
    if (ok.kind === 'ok') {
      expect(ok.counts.rows).toBe(85);
      expect(ok.counts.droppedContact).toBe(0);
    }
  });
});
