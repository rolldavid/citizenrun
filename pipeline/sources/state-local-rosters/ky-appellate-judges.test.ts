import { describe, expect, it } from 'vitest';
import {
  KY_APPEALS_URL,
  KY_SUPREME_URL,
  parseKyAppealsHtml,
  parseKySupremeHtml,
} from './ky-appellate-judges.ts';

describe('ky-appellate-judges', () => {
  it('parses Kentucky Supreme Court cards with canonical district titles', () => {
    const html = `
      <div class="card">
        <h3>Avery Mercer</h3>
        <h4>Chief Justice of Kentucky<span class="court-name">Supreme Court</span></h4>
        <p>3rd Supreme Court District</p>
      </div>
      <div class="card">
        <h3>Jordan Hale</h3>
        <h4>Justice<span class="court-name">Supreme Court</span></h4>
        <p>1st Supreme Court District</p>
      </div>
    `;
    const result = parseKySupremeHtml(html, { sourceUrl: KY_SUPREME_URL, readOn: '2026-12-22' });
    expect(result?.rows).toHaveLength(2);
    expect(result?.rows.map((r) => [r.officeTitle, r.holder?.full, r.role])).toEqual([
      [
        'Justice of the Supreme Court of Kentucky, Third Supreme Court District',
        'Avery Mercer',
        'Chief Justice of Kentucky',
      ],
      [
        'Justice of the Supreme Court of Kentucky, First Supreme Court District',
        'Jordan Hale',
        'Justice',
      ],
    ]);
  });

  it('parses Kentucky Court of Appeals cards and skips Vacant entries', () => {
    const html = `
      <div class="card">
        <h3>Vacant</h3>
        <h4>Judge<span class="court-name">Court of Appeals</span></h4>
        <p>2nd Appellate District <br>Division 1</p>
      </div>
      <div class="card">
        <h3>Morgan Ellis</h3>
        <h4>Judge<span class="court-name">Court of Appeals</span></h4>
        <p>2nd Appellate District <br>Division 2</p>
      </div>
    `;
    const result = parseKyAppealsHtml(html, { sourceUrl: KY_APPEALS_URL, readOn: '2026-12-22' });
    expect(result?.rows).toHaveLength(1);
    expect(result?.rows[0]?.officeTitle).toBe(
      'Judge of the Court of Appeals of Kentucky, Second Appellate District',
    );
    expect(result?.rows[0]?.holder?.full).toBe('Morgan Ellis');
    expect(result?.rows[0]?.seat).toBe('Division 2');
  });
});
