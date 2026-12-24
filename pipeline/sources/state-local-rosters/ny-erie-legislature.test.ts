import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  NY_ERIE_LEGISLATURE,
  NY_ERIE_LEGISLATURE_URL,
  parseNyErieLegislatureHtml,
  readNyErieLegislature,
} from './ny-erie-legislature.ts';

function mockContext(body: string): RunContext {
  const bytes = new TextEncoder().encode(body);
  return {
    today: '2026-12-23',
    now: new Date('2026-12-23T12:00:00.000Z'),
    bucket: { getBytes: () => Promise.resolve(bytes) },
    fetcher: {
      fetch: (req: { url: string }) =>
        Promise.resolve({
          kind: 'ok',
          finalUrl: req.url,
          cacheKey: 'mock:ny-erie',
          contentType: 'text/html',
        }),
    },
  } as unknown as RunContext;
}

describe('Erie County New York Legislature adapter', () => {
  it('parses polaroid district cards in ascending district order', () => {
    const html = `
      <div class="polaroid"><p><strong><a href="/d2">Taylor Brooks, Jr.</a></strong><br/>District 2</p></div>
      <div class="polaroid"><p><strong><a href="/d1">Jordan Mercer</a></strong><br/>District 1</p></div>
    `;
    const parsed = parseNyErieLegislatureHtml(
      html,
      { sourceUrl: NY_ERIE_LEGISLATURE_URL, readOn: '2026-12-23' },
      null,
    );
    expect(parsed).not.toBeNull();
    expect(parsed?.droppedContact).toBe(0);
    expect(parsed?.rows.map((r) => [r.unit.name, r.officeTitle, r.seat, r.holder?.full])).toEqual([
      ['Erie County', 'County Legislature', 'District 1', 'Jordan Mercer'],
      ['Erie County', 'County Legislature', 'District 2', 'Taylor Brooks, Jr.'],
    ]);
  });

  it('fails closed when fewer than minimum expected districts are returned', async () => {
    const html = `<div class="polaroid"><p><strong>Jordan Mercer</strong><br/>District 1</p></div>`;
    const res = await readNyErieLegislature(mockContext(html));
    expect(res).toEqual({
      kind: 'format',
      directory: NY_ERIE_LEGISLATURE.key,
      url: NY_ERIE_LEGISLATURE_URL,
    });
  });
});
