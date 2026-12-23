import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  MI_DETROIT_COUNCIL,
  MI_DETROIT_COUNCIL_URL,
  parseMiDetroitCouncilHtml,
  readMiDetroitCouncil,
} from './mi-detroit-council.ts';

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
          cacheKey: 'mock:mi-detroit',
          contentType: 'text/html',
        }),
    },
  } as unknown as RunContext;
}

describe('Detroit Michigan City Council adapter', () => {
  it('parses district and at-large cards with President and President Pro Tem roles', () => {
    const html = `
      <div class="card"><h3>Jordan Mercer</h3><p>City Council President, District 1</p></div>
      <div class="card"><h3>Taylor Brooks II</h3><p>City Council President Pro Tem, At Large</p></div>
      <div class="card"><h3>Casey Quinn</h3><p>City Council District 2</p></div>
    `;
    const parsed = parseMiDetroitCouncilHtml(
      html,
      { sourceUrl: MI_DETROIT_COUNCIL_URL, readOn: '2026-12-23' },
      null,
    );
    expect(parsed).not.toBeNull();
    expect(parsed?.droppedContact).toBe(0);
    expect(parsed?.rows.map((r) => [r.unit.name, r.seat, r.holder?.full, r.role])).toEqual([
      ['Detroit', 'At Large', 'Taylor Brooks II', 'President Pro Tem'],
      ['Detroit', 'District 1', 'Jordan Mercer', 'President'],
      ['Detroit', 'District 2', 'Casey Quinn', null],
    ]);
  });

  it('fails closed when fewer than minimum expected seats are returned', async () => {
    const html = `<div class="card"><h3>Jordan Mercer</h3><p>City Council District 1</p></div>`;
    const res = await readMiDetroitCouncil(mockContext(html));
    expect(res).toEqual({
      kind: 'format',
      directory: MI_DETROIT_COUNCIL.key,
      url: MI_DETROIT_COUNCIL_URL,
    });
  });
});
