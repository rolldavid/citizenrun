import { describe, expect, it } from 'vitest';
import { IL_SUPREME_COURT_URL, parseIlSupremeCourtHtml } from './il-supreme-court.ts';

describe('il-supreme-court', () => {
  it('parses Illinois Supreme Court accordion entries with canonical district titles', () => {
    const html = `
      <div class="accordion">
        <h2 class="accordion-title">A. Morgan Bennett, Jr., Chief Justice</h2>
        <div class="accordion-content">
          <h2>A. Morgan Bennett, Jr.</h2>
          <h3>Supreme Court Justice, First District</h3>
        </div>
      </div>
      <div class="accordion">
        <h2 class="accordion-title">Jordan Hale</h2>
        <div class="accordion-content">
          <h2>Jordan Hale</h2>
          <h3>Supreme Court Justice Fourth District</h3>
        </div>
      </div>
    `;
    const result = parseIlSupremeCourtHtml(html, {
      sourceUrl: IL_SUPREME_COURT_URL,
      readOn: '2026-12-22',
    });
    expect(result?.rows).toHaveLength(2);
    expect(result?.rows.map((r) => [r.officeTitle, r.holder?.full, r.role])).toEqual([
      ['Illinois Supreme Court Justice, First District', 'A. Morgan Bennett, Jr.', 'Chief Justice'],
      ['Illinois Supreme Court Justice, Fourth District', 'Jordan Hale', 'Justice'],
    ]);
  });
});
