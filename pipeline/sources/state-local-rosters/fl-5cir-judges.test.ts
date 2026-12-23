import { describe, expect, it } from 'vitest';
import { FL_5CIR_COUNTY_PAGES, FL_5CIR_JUDGES, parseFl5CirCountyHtml } from './fl-5cir-judges.ts';
import { cleanRows } from './types.ts';

const SAMPLE_HTML = `
<html><body>
  <div class="judge-content">
    <h3 class="name">Alex Rivera</h3>
    <div class="title">Administrative Judge</div>
    <div class="assistant"><strong>Assistant</strong>: Sam Staff</div>
    <div class="office"><strong>Office</strong>: (352) 555-0100</div>
  </div>
  <div class="judge-content">
    <h3 class="name">Morgan Chen- Patel</h3>
    <div class="title">Circuit Judge</div>
  </div>
  <div class="judge-content">
    <h3 class="name">Jordan Brooks, III.</h3>
    <div class="title">County Judge</div>
  </div>
  <div class="judge-content">
    <h3 class="name">Casey Nguyen</h3>
    <div class="title">Senior Judge</div>
  </div>
  <div class="judge-content">
    <h3 class="name">Taylor Ortiz</h3>
    <div class="title">General Magistrate</div>
  </div>
</body></html>
`;

describe('fl-5cir-judges', () => {
  it('parses circuit and county judges while excluding senior judges, magistrates, and contact fields', () => {
    const target = FL_5CIR_COUNTY_PAGES[0];
    const parsed = parseFl5CirCountyHtml(SAMPLE_HTML, {
      county: target.county,
      sourceUrl: target.url,
      readOn: '2026-12-23',
    });
    expect(parsed).not.toBeNull();
    if (!parsed) return;
    expect(parsed.rows).toHaveLength(3);
    expect(parsed.unread).toHaveLength(0);
    expect(parsed.rows[0]?.directory).toBe(FL_5CIR_JUDGES.key);
    expect(parsed.rows[0]?.officeTitle).toBe('Circuit Judge, Judicial Circuit 5');
    expect(parsed.rows[1]?.holder?.full).toBe('Morgan Chen-Patel');
    expect(parsed.rows[2]?.officeTitle).toBe('County Court Judge, Citrus County');
    expect(parsed.rows[2]?.unit).toEqual({
      state: 'FL',
      name: 'Citrus County',
      kind: 'county',
      county: null,
    });
    expect(parsed.rows[2]?.holder?.suffix).toBe('iii');

    const cleaned = cleanRows(parsed.rows);
    expect(cleaned.droppedContact).toBe(0);
    expect(cleaned.rows).toHaveLength(3);
  });

  it('returns null on empty HTML or invalid date', () => {
    expect(
      parseFl5CirCountyHtml('<html></html>', {
        county: 'Citrus County',
        sourceUrl: FL_5CIR_COUNTY_PAGES[0].url,
        readOn: '2026-12-23',
      }),
    ).toBeNull();
    expect(
      parseFl5CirCountyHtml(SAMPLE_HTML, {
        county: 'Citrus County',
        sourceUrl: FL_5CIR_COUNTY_PAGES[0].url,
        readOn: 'invalid',
      }),
    ).toBeNull();
  });
});
