import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  SC_CPC_SOLICITORS,
  SC_CPC_SOLICITORS_URL,
  parseScCpcSolicitorsHtml,
  readScCpcSolicitors,
  scCpcSolicitorTitle,
} from './sc-cpc-solicitors.ts';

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
          cacheKey: 'mock:sc-cpc',
          contentType: 'text/html',
        }),
    },
  } as unknown as RunContext;
}

describe('South Carolina CPC circuit solicitors adapter', () => {
  it('maps circuit solicitor titles to canonical South Carolina template titles', () => {
    expect(scCpcSolicitorTitle('1st Judicial Circuit', 'Solicitor, 1st Judicial Circuit')).toBe(
      'Solicitor, 1st Judicial Circuit',
    );
    expect(scCpcSolicitorTitle('16th Judicial Circuit', 'Solicitor, 16th Judicial Circuit')).toBe(
      'Solicitor, 16th Judicial Circuit',
    );
    expect(scCpcSolicitorTitle('Richland County', 'Sheriff')).toBeNull();
  });

  it('parses circuit headings cleanly and skips vacancies', () => {
    const html = `
      <h2>1st Circuit - Solicitor Jordan Mercer</h2>
      <h2>2nd Circuit - Solicitor Taylor Brooks, Esq.</h2>
      <h2>3rd Circuit - Solicitor Vacant</h2>
    `;
    const parsed = parseScCpcSolicitorsHtml(
      html,
      { sourceUrl: SC_CPC_SOLICITORS_URL, readOn: '2026-12-23' },
      null,
    );
    expect(parsed).not.toBeNull();
    expect(parsed?.droppedContact).toBe(0);
    expect(parsed?.rows.map((r) => [r.unit.name, r.officeTitle, r.holder?.full])).toEqual([
      ['1st Judicial Circuit', 'Solicitor, 1st Judicial Circuit', 'Jordan Mercer'],
      ['2nd Judicial Circuit', 'Solicitor, 2nd Judicial Circuit', 'Taylor Brooks'],
    ]);
    expect(parsed?.unread).toEqual(['3rd Circuit - Solicitor Vacant']);
  });

  it('fails closed when fewer than all 16 judicial circuits are returned', async () => {
    const html = `<h2>1st Circuit - Solicitor Jordan Mercer</h2>`;
    const res = await readScCpcSolicitors(mockContext(html));
    expect(res).toEqual({
      kind: 'format',
      directory: SC_CPC_SOLICITORS.key,
      url: SC_CPC_SOLICITORS_URL,
    });
  });
});
