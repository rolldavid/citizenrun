import { describe, expect, it } from 'vitest';
import { FL_20CIR_JUDGES, FL_20CIR_JUDGES_URL, parseFl20CirJudgesHtml } from './fl-20cir-judges.ts';
import { cleanRows } from './types.ts';

const SAMPLE_HTML = `
<html><body>
  <div class="card-img-overlay">
    <h6 class="card-title">Hon. Alex F. Rivera</h6>
    <p class="card-text">Circuit Judge<br/><em>Chief Judge</em></p>
  </div>
  <div class="card-img-overlay">
    <h6 class="card-title">Hon. Morgan Chen</h6>
    <p class="card-text">Collier County Judge</p>
  </div>
  <div class="card-img-overlay">
    <h6 class="card-title">Hon. Jordan Patel</h6>
    <p class="card-text">Senior Judge</p>
  </div>
  <div class="card-img-overlay">
    <h6 class="card-title">Taylor Brooks</h6>
    <p class="card-text">General Magistrate</p>
  </div>
  <div class="card-img-overlay">
    <h6 class="card-title">Casey Nguyen</h6>
    <p class="card-text">Hearing Officer</p>
  </div>
</body></html>
`;

describe('fl-20cir-judges', () => {
  it('retains active circuit and county judges while excluding senior judges, magistrates, and hearing officers', () => {
    const parsed = parseFl20CirJudgesHtml(SAMPLE_HTML, {
      sourceUrl: FL_20CIR_JUDGES_URL,
      readOn: '2026-12-23',
    });
    expect(parsed).not.toBeNull();
    if (!parsed) return;
    expect(parsed.rows).toHaveLength(2);
    expect(parsed.unread).toHaveLength(0);
    expect(parsed.rows[0]?.directory).toBe(FL_20CIR_JUDGES.key);
    expect(parsed.rows[0]?.officeTitle).toBe('Circuit Judge, Judicial Circuit 20');
    expect(parsed.rows[0]?.holder?.full).toBe('Alex F. Rivera');
    expect(parsed.rows[1]?.officeTitle).toBe('County Court Judge, Collier County');
    expect(parsed.rows[1]?.unit).toEqual({
      state: 'FL',
      name: 'Collier County',
      kind: 'county',
      county: null,
    });
    expect(parsed.rows[1]?.holder?.full).toBe('Morgan Chen');

    const cleaned = cleanRows(parsed.rows);
    expect(cleaned.droppedContact).toBe(0);
    expect(cleaned.rows).toHaveLength(2);
  });

  it('returns null on empty HTML or invalid date', () => {
    expect(
      parseFl20CirJudgesHtml('<html></html>', {
        sourceUrl: FL_20CIR_JUDGES_URL,
        readOn: '2026-12-23',
      }),
    ).toBeNull();
    expect(
      parseFl20CirJudgesHtml(SAMPLE_HTML, {
        sourceUrl: FL_20CIR_JUDGES_URL,
        readOn: 'bad',
      }),
    ).toBeNull();
  });
});
