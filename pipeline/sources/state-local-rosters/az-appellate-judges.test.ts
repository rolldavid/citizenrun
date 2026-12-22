import { describe, expect, it } from 'vitest';
import {
  AZ_PJS_URL,
  AZ_SUPREME_URL,
  parseAzSingleSeatPjsHtml,
  parseAzSupremeHtml,
} from './az-appellate-judges.ts';

describe('az-appellate-judges', () => {
  it('parses Arizona Supreme Court Justices', () => {
    const html = `
      <table><tbody>
        <tr><td><p><strong>Chief Justice Avery A. Bennett</strong></p></td></tr>
        <tr><td><p><strong>Vice Chief Justice Jordan R. Lopez IV</strong></p></td></tr>
        <tr><td><p><strong>Justice Morgan Hale</strong></p></td></tr>
      </tbody></table>
    `;
    const result = parseAzSupremeHtml(html, { sourceUrl: AZ_SUPREME_URL, readOn: '2026-12-22' });
    expect(result?.rows).toHaveLength(3);
    expect(result?.rows.map((r) => [r.officeTitle, r.holder?.full, r.role])).toEqual([
      ['Justice, Arizona Supreme Court', 'Avery A. Bennett', 'Chief Justice'],
      ['Justice, Arizona Supreme Court', 'Jordan R. Lopez IV', 'Vice Chief Justice'],
      ['Justice, Arizona Supreme Court', 'Morgan Hale', 'Justice'],
    ]);
  });

  it('parses single-seat county Presiding Judges and skips multi-seat and temporary entries', () => {
    const html = `
      <div class="card-grid--item">
        <h4 class="card-grid--title">Apache</h4>
        <div class="card-grid--content"><p>Judge Casey Mercer</p></div>
      </div>
      <div class="card-grid--item">
        <h4 class="card-grid--title">La Paz</h4>
        <div class="card-grid--content"><p>Judge Riley Vance (Temporary)</p></div>
      </div>
      <div class="card-grid--item">
        <h4 class="card-grid--title">Maricopa</h4>
        <div class="card-grid--content"><p>Judge Quinn Foster</p></div>
      </div>
    `;
    const result = parseAzSingleSeatPjsHtml(html, { sourceUrl: AZ_PJS_URL, readOn: '2026-12-22' });
    expect(result?.rows).toHaveLength(1);
    expect(result?.rows[0]?.unit.name).toBe('Apache County');
    expect(result?.rows[0]?.officeTitle).toBe('Judge of the Superior Court, Apache County');
    expect(result?.rows[0]?.holder?.full).toBe('Casey Mercer');
  });
});
