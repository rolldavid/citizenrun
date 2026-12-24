import { describe, expect, it } from 'vitest';
import { cleanRows, rowCarriesContact } from './types.ts';
import { FL_7CIR_JUDGES_URL, parseFl7CirJudgesHtml } from './fl-7cir-judges.ts';

const SAMPLE_HTML = `<!doctype html><html><body>
<h2>Circuit Judges</h2>
<h2><a href="/judges/example">Judge Alice A. Example</a></h2>
<h2>Chief&nbsp;</h2>
<h2><a href="/judges/sample">Judge Robert B. Sample</a></h2>
<h2>County Court Judges</h2>
<h2><a href="/judges/county">Judge Ignored County</a></h2>
</body></html>`;

describe('parseFl7CirJudgesHtml', () => {
  it('extracts sitting Seventh Judicial Circuit Judges and marks Chief Judge', () => {
    const parsed = parseFl7CirJudgesHtml(SAMPLE_HTML, {
      sourceUrl: FL_7CIR_JUDGES_URL,
      readOn: '2026-12-23',
    });
    expect(parsed).not.toBeNull();
    expect(parsed?.unread).toEqual([]);
    expect(parsed?.rows.map((r) => [r.officeTitle, r.holder?.full, r.role])).toEqual([
      ['Circuit Judge, Judicial Circuit 7', 'Alice A. Example', 'Circuit Judge'],
      ['Circuit Judge, Judicial Circuit 7', 'Robert B. Sample', 'Chief Judge'],
    ]);
    const clean = cleanRows(parsed?.rows ?? []);
    expect(clean.droppedContact).toBe(0);
    expect(clean.rows.some((r) => rowCarriesContact(r))).toBe(false);
  });
});
