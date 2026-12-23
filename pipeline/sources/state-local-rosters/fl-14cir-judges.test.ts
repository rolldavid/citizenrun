import { describe, expect, it } from 'vitest';
import { cleanRows, rowCarriesContact } from './types.ts';
import { FL_14CIR_JUDGES_URL, parseFl14CirJudgesHtml } from './fl-14cir-judges.ts';

const SAMPLE_HTML = `<!doctype html><html><body>
<table class="jud14-stack">
  <tbody>
    <tr><th><a>Alice A. Example</a></th><td>Pat Assistant</td><td>Bay</td><td>(555) 010-1000</td></tr>
  </tbody>
</table>
<h2>County Judges</h2>
<table class="jud14-stack">
  <tbody>
    <tr><th><a>Robert B. Sample</a></th><td>Chris Assistant</td><td>Jackson</td><td>(555) 010-1001</td></tr>
  </tbody>
</table>
<h2>Senior Judges</h2>
<table class="jud14-stack">
  <tbody>
    <tr><th><a>Retired Senior</a></th><td>None</td><td>Bay</td><td>(555) 010-1002</td></tr>
  </tbody>
</table>
</body></html>`;

describe('parseFl14CirJudgesHtml', () => {
  it('extracts Circuit and County judges and excludes Senior Judges and phone columns', () => {
    const parsed = parseFl14CirJudgesHtml(SAMPLE_HTML, {
      sourceUrl: FL_14CIR_JUDGES_URL,
      readOn: '2026-12-23',
    });
    expect(parsed).not.toBeNull();
    expect(parsed?.unread).toEqual([]);
    expect(
      parsed?.rows.map((r) => [r.officeTitle, r.unit.kind, r.unit.name, r.holder?.full]),
    ).toEqual([
      ['Circuit Judge, Judicial Circuit 14', null, 'Florida', 'Alice A. Example'],
      ['County Court Judge, Jackson County', 'county', 'Jackson County', 'Robert B. Sample'],
    ]);
    const clean = cleanRows(parsed?.rows ?? []);
    expect(clean.droppedContact).toBe(0);
    expect(clean.rows.some((r) => rowCarriesContact(r))).toBe(false);
  });
});
