import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  MD_MML_WEBSITES,
  MD_MML_WEBSITES_URL,
  parseMdMmlWebsitesHtml,
  readMdMmlWebsites,
} from './md-mml-websites.ts';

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

describe('Maryland MML municipal websites adapter', () => {
  it('parses municipal links including numbered Chevy Chase sections and skips social URLs', () => {
    const html = `
      <table class="borderless"><tr><td><ul>
        <li><a href="http://www.aberdeen.example.gov">Aberdeen</a></li>
        <li><a href="https://www.chevychasesection3.example.org/">Chevy Chase Section 3</a></li>
        <li><a href="https://www.facebook.com/bartonmd">Barton</a></li>
        <li>Unlinked Town</li>
      </ul></td></tr></table>
    `;
    const parsed = parseMdMmlWebsitesHtml(
      html,
      { sourceUrl: MD_MML_WEBSITES_URL, readOn: '2026-12-22' },
      2,
    );
    expect(parsed).not.toBeNull();
    expect(parsed?.rows.map((r) => [r.unit.name, r.unitSite])).toEqual([
      ['Aberdeen', 'https://www.aberdeen.example.gov'],
      ['Chevy Chase Section 3', 'https://www.chevychasesection3.example.org/'],
    ]);
  });

  it('reads via fetcher and reports refused on 403', async () => {
    const refused = await readMdMmlWebsites(
      mockContext({ [MD_MML_WEBSITES_URL]: { status: 403, body: '' } }),
    );
    expect(refused).toEqual({
      kind: 'refused',
      directory: MD_MML_WEBSITES.key,
      url: MD_MML_WEBSITES_URL,
      status: 403,
    });

    const items = Array.from({ length: 120 }, (_, i) => {
      const a = String.fromCharCode(65 + Math.floor(i / 26));
      const b = String.fromCharCode(65 + (i % 26));
      return `<li><a href="https://town${a.toLowerCase()}${b.toLowerCase()}.example.gov/">Town${a}${b}</a></li>`;
    }).join('');
    const ok = await readMdMmlWebsites(
      mockContext({
        [MD_MML_WEBSITES_URL]: {
          status: 200,
          body: `<table class="borderless"><tr><td><ul>${items}</ul></td></tr></table>`,
        },
      }),
    );
    expect(ok.kind).toBe('ok');
    if (ok.kind === 'ok') {
      expect(ok.counts.rows).toBe(120);
      expect(ok.counts.droppedContact).toBe(0);
    }
  });
});
