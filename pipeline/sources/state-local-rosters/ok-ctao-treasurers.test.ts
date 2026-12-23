import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  OK_CTAO_TREASURERS,
  OK_CTAO_TREASURERS_URL,
  okCtaoTreasurerTitle,
  parseOkCtaoTreasurersHtml,
  readOkCtaoTreasurers,
} from './ok-ctao-treasurers.ts';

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
          cacheKey: 'mock:ok-ctao',
          contentType: 'text/html',
        }),
    },
  } as unknown as RunContext;
}

describe('Oklahoma CTAO county treasurers adapter', () => {
  it('maps county treasurer rows to canonical Oklahoma template titles', () => {
    expect(okCtaoTreasurerTitle('Adair County', 'Treasurer')).toBe('Adair County Treasurer');
    expect(okCtaoTreasurerTitle('Adair County', 'Assessor')).toBeNull();
  });

  it('parses all alphabetical tables and canonicalizes uppercase county names', () => {
    const html = `
      <table>
        <thead><tr><th>Treasurer Name</th><th>County</th></tr></thead>
        <tbody><tr><td>Jordan Mercer</td><td>ADAIR</td></tr></tbody>
      </table>
      <table>
        <thead><tr><th>Treasurer Name</th><th>County</th></tr></thead>
        <tbody><tr><td>Taylor Brooks</td><td>MCCURTAIN</td></tr></tbody>
      </table>
    `;
    const parsed = parseOkCtaoTreasurersHtml(
      html,
      { sourceUrl: OK_CTAO_TREASURERS_URL, readOn: '2026-12-23' },
      null,
    );
    expect(parsed).not.toBeNull();
    expect(parsed?.droppedContact).toBe(0);
    expect(parsed?.rows.map((r) => [r.unit.name, r.officeTitle, r.holder?.full])).toEqual([
      ['Adair County', 'Treasurer', 'Jordan Mercer'],
      ['McCurtain County', 'Treasurer', 'Taylor Brooks'],
    ]);
  });

  it('fails closed when fewer than minimum expected counties are returned', async () => {
    const html = `<table><thead><tr><th>Treasurer Name</th><th>County</th></tr></thead><tbody><tr><td>Jordan Mercer</td><td>ADAIR</td></tr></tbody></table>`;
    const res = await readOkCtaoTreasurers(mockContext(html));
    expect(res).toEqual({
      kind: 'format',
      directory: OK_CTAO_TREASURERS.key,
      url: OK_CTAO_TREASURERS_URL,
    });
  });
});
