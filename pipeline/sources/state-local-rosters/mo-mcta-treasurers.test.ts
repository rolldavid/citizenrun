import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  MO_MCTA_DIRECTORY_URL,
  MO_MCTA_TREASURERS,
  moMctaTreasurerTitle,
  parseMoMctaTreasurersHtml,
  readMoMctaTreasurers,
} from './mo-mcta-treasurers.ts';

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
          cacheKey: 'mock:mo-mcta',
          contentType: 'text/html',
        }),
    },
  } as unknown as RunContext;
}

describe('Missouri MCTA county treasurers adapter', () => {
  it('maps county treasurer rows to canonical Missouri template titles', () => {
    expect(moMctaTreasurerTitle('Adair County', 'Treasurer')).toBe('Adair County Treasurer');
    expect(moMctaTreasurerTitle('Barton County', 'Treasurer')).toBe(
      'Barton County Collector-Treasurer',
    );
    expect(moMctaTreasurerTitle('Vernon County', 'Treasurer')).toBe(
      'Vernon County Collector-Treasurer',
    );
    expect(moMctaTreasurerTitle('Adair County', 'Auditor')).toBeNull();
    expect(moMctaTreasurerTitle('Kansas City', 'Treasurer')).toBeNull();
  });

  it('parses target cards cleanly and skips vacancies', () => {
    const html = `
      <div class="target"><a href="/members/x"><p>Jordan Mercer</p></a><p>Adair County</p></div>
      <div class="target"><a href="/members/y"><p>Taylor Brooks, CPA</p></a><p>Boone County</p></div>
      <div class="target"><a href="/members/z"><p>Vacant</p></a><p>Cass County</p></div>
    `;
    const parsed = parseMoMctaTreasurersHtml(
      html,
      { sourceUrl: MO_MCTA_DIRECTORY_URL, readOn: '2026-12-23' },
      null,
    );
    expect(parsed).not.toBeNull();
    expect(parsed?.droppedContact).toBe(0);
    expect(parsed?.rows.map((r) => [r.unit.name, r.officeTitle, r.holder?.full])).toEqual([
      ['Adair County', 'Treasurer', 'Jordan Mercer'],
      ['Boone County', 'Treasurer', 'Taylor Brooks'],
    ]);
    expect(parsed?.unread).toEqual(['Cass County | Vacant']);
  });

  it('fails closed when fewer than minimum expected counties are returned', async () => {
    const html = `<div class="target"><p>Jordan Mercer</p><p>Adair County</p></div>`;
    const res = await readMoMctaTreasurers(mockContext(html));
    expect(res).toEqual({
      kind: 'format',
      directory: MO_MCTA_TREASURERS.key,
      url: MO_MCTA_DIRECTORY_URL,
    });
  });
});
