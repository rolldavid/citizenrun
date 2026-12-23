import { describe, expect, it } from 'vitest';
import {
  WY_CONSERVATION_WEBSITES_URL,
  parseWyConservationWebsitesHtml,
} from './wy-conservation-websites.ts';

describe('Wyoming conservation district websites adapter', () => {
  it('extracts official websites, skips social links, and drops manager names and emails', () => {
    const html = `
      <html><body>
        <div class="card">
          <div class="district-title">Cedar Creek CD</div>
          <div class="district-meta">Alex Mercer, District Manager</div>
          <div class="district-meta">
            <a href="mailto:office@cedarcreek.example.org">office@cedarcreek.example.org</a> |
            <a href="https://www.cedarcreekcd.example.org/">Website</a>
          </div>
        </div>
        <div class="card">
          <div class="district-title">Pine Valley NRD</div>
          <div class="district-meta">Jordan Vance, District Manager</div>
          <div class="district-meta">
            <a href="mailto:office@pinevalley.example.org">office@pinevalley.example.org</a> |
            <a href="https://www.facebook.com/PineValleyNRD/">Website</a>
          </div>
        </div>
        <div class="card">
          <div class="district-title">Hot Springs</div>
          <div class="district-meta">Morgan Hayes, District Manager</div>
          <div class="district-meta">
            <a href="https://hotspringscd.example.org/">Website</a>
          </div>
        </div>
      </body></html>
    `;

    const parsed = parseWyConservationWebsitesHtml(html, {
      sourceUrl: WY_CONSERVATION_WEBSITES_URL,
      readOn: '2026-12-22',
    });

    expect(parsed).not.toBeNull();
    expect(parsed?.unread).toEqual([]);
    expect(parsed?.rows.map((r) => [r.unit.name, r.unitSite])).toEqual([
      ['Cedar Creek Conservation District', 'https://www.cedarcreekcd.example.org/'],
      ['Hot Springs Conservation District', 'https://hotspringscd.example.org/'],
    ]);
    for (const row of parsed?.rows ?? []) {
      expect(row.quote).not.toContain('@');
      expect(row.quote).not.toContain('Mercer');
    }
  });
});
