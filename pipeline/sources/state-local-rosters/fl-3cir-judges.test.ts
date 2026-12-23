import { describe, expect, it } from 'vitest';
import { cleanRows, rowCarriesContact } from './types.ts';
import { FL_3CIR_JUDGES_URL, parseFl3CirJudgesHtml } from './fl-3cir-judges.ts';

const SAMPLE_HTML = `<!doctype html><html><body>
<h2>Circuit Judges</h2>
<h2>Chief Judge Alice A. Example</h2>
<h2>Judge Robert B. Sample</h2>
<h2>Maria C. “Mia” Tester, III</h2>
<h2>County Judges</h2>
<h2>Judge Ignored County</h2>
</body></html>`;

describe('parseFl3CirJudgesHtml', () => {
  it('extracts sitting Third Judicial Circuit Judges and stops at County Judges', () => {
    const parsed = parseFl3CirJudgesHtml(SAMPLE_HTML, {
      sourceUrl: FL_3CIR_JUDGES_URL,
      readOn: '2026-12-23',
    });
    expect(parsed).not.toBeNull();
    expect(parsed?.unread).toEqual([]);
    expect(parsed?.rows.map((r) => [r.officeTitle, r.holder?.full, r.role])).toEqual([
      ['Circuit Judge, Judicial Circuit 3', 'Alice A. Example', 'Chief Judge'],
      ['Circuit Judge, Judicial Circuit 3', 'Maria C. Tester, III', 'Circuit Judge'],
      ['Circuit Judge, Judicial Circuit 3', 'Robert B. Sample', 'Circuit Judge'],
    ]);
    const clean = cleanRows(parsed?.rows ?? []);
    expect(clean.droppedContact).toBe(0);
    expect(clean.rows.some((r) => rowCarriesContact(r))).toBe(false);
  });
});
