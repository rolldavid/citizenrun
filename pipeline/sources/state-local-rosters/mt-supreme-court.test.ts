import { describe, expect, it } from 'vitest';
import { MT_SUPREME_COURT_URL, parseMtSupremeCourtHtml } from './mt-supreme-court.ts';

describe('mt-supreme-court', () => {
  it('extracts the Chief Justice of the Montana Supreme Court and omits unnumbered associate seats', () => {
    const html = `
      <html><body><main>
        <p>Chief Justice Avery Bennett is a graduate of the state law school.</p>
        <p>Justice Jordan Mercer served as a district judge.</p>
      </main></body></html>
    `;
    const result = parseMtSupremeCourtHtml(html, {
      sourceUrl: MT_SUPREME_COURT_URL,
      readOn: '2026-12-22',
    });
    expect(result?.rows).toHaveLength(1);
    expect(result?.rows[0]?.officeTitle).toBe('Chief Justice of the Montana Supreme Court');
    expect(result?.rows[0]?.holder?.full).toBe('Avery Bennett');
  });
});
