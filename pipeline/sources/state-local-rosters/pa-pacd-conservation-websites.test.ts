import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  PA_PACD_CONSERVATION_WEBSITES,
  PA_PACD_DIRECTORY_URL,
  parsePaPacdWebsitesHtml,
  readPaPacdConservationWebsites,
} from './pa-pacd-conservation-websites.ts';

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

describe('Pennsylvania PACD conservation websites adapter', () => {
  it('extracts official conservation district websites and drops staff names and contact data', () => {
    const html = `
      <nav><a href="https://pacd.org/?page_id=59">Find Your Conservation District</a></nav>
      <p>
        <a href="https://adamscounty.example.gov/conservation">Adams Conservation District</a> |
        <a href="mailto:manager@example.org">Email Us</a><br>
        Alex Mercer, District Manager<br>
        100 Main St, Gettysburg, PA 17325<br>
        Phone: (555) 555-0100
      </p>
      <p>
        <a href="http://accd.example.org/">Allegheny Conservation District</a><br>
        Jordan Vance, District Manager
      </p>
      <p>
        <a href="https://facebook.com/yorkcd">York Conservation District</a>
      </p>
    `;

    const parsed = parsePaPacdWebsitesHtml(
      html,
      { sourceUrl: PA_PACD_DIRECTORY_URL, readOn: '2026-12-23' },
      2,
    );
    expect(parsed).not.toBeNull();
    expect(
      parsed?.rows.map((r) => [r.unit.name, r.unit.kind, r.unit.county, r.unitSite, r.holder]),
    ).toEqual([
      [
        'Adams Conservation District',
        'special_district',
        'Adams County',
        'https://adamscounty.example.gov/conservation',
        null,
      ],
      [
        'Allegheny Conservation District',
        'special_district',
        'Allegheny County',
        'https://accd.example.org/',
        null,
      ],
    ]);
    expect(parsed?.unread).toEqual(['York Conservation District | invalid_url']);
  });

  it('reads via fetcher and reports refused on 403', async () => {
    const refusedCtx = mockContext({ [PA_PACD_DIRECTORY_URL]: { status: 403, body: '' } });
    expect(await readPaPacdConservationWebsites(refusedCtx)).toEqual({
      kind: 'refused',
      directory: PA_PACD_CONSERVATION_WEBSITES.key,
      url: PA_PACD_DIRECTORY_URL,
      status: 403,
    });

    const items = Array.from({ length: 60 }, (_, i) => {
      const a = String.fromCharCode(65 + Math.floor(i / 26));
      const b = String.fromCharCode(65 + (i % 26));
      return `<p><a href="https://cd${a}${b}.example.gov">County${a}${b} Conservation District</a></p>`;
    }).join('');
    const okCtx = mockContext({ [PA_PACD_DIRECTORY_URL]: { status: 200, body: items } });
    const res = await readPaPacdConservationWebsites(okCtx);
    expect(res.kind).toBe('ok');
    if (res.kind === 'ok') {
      expect(res.rows.length).toBe(60);
      expect(res.counts.droppedContact).toBe(0);
    }
  });
});
