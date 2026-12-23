import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  MI_OAKLAND_COMMISSION,
  MI_OAKLAND_COMMISSION_URL,
  parseMiOaklandCommissionHtml,
  readMiOaklandCommission,
} from './mi-oakland-commission.ts';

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
          cacheKey: 'mock:mi-oakland',
          contentType: 'text/html',
        }),
    },
  } as unknown as RunContext;
}

describe('Oakland County Michigan Board of Commissioners adapter', () => {
  it('parses escaped navigation JSON district titles cleanly and skips vacancies', () => {
    const html = `
      <script>
        var nav = "[{\\"Title\\":\\"District 2 - Taylor Brooks\\"},{\\"Title\\":\\"District 1 - Jordan M. Mercer\\"},{\\"Title\\":\\"District 3 - Vacant\\"}]";
      </script>
    `;
    const parsed = parseMiOaklandCommissionHtml(
      html,
      { sourceUrl: MI_OAKLAND_COMMISSION_URL, readOn: '2026-12-23' },
      null,
    );
    expect(parsed).not.toBeNull();
    expect(parsed?.droppedContact).toBe(0);
    expect(parsed?.rows.map((r) => [r.unit.name, r.officeTitle, r.seat, r.holder?.full])).toEqual([
      ['Oakland County', 'Commissioner', 'District 1', 'Jordan M. Mercer'],
      ['Oakland County', 'Commissioner', 'District 2', 'Taylor Brooks'],
    ]);
    expect(parsed?.unread).toEqual(['District 3 | Vacant']);
  });

  it('fails closed when fewer than minimum expected districts are returned', async () => {
    const html = `{"Title":"District 1 - Jordan Mercer"}`;
    const res = await readMiOaklandCommission(mockContext(html));
    expect(res).toEqual({
      kind: 'format',
      directory: MI_OAKLAND_COMMISSION.key,
      url: MI_OAKLAND_COMMISSION_URL,
    });
  });
});
