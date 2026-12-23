import { describe, expect, it } from 'vitest';
import { cleanRows, rowCarriesContact } from './types.ts';
import { FL_10CIR_JUDGES_URL, parseFl10CirJudgesHtml } from './fl-10cir-judges.ts';

const SAMPLE_HTML = `<!doctype html><html><body>
<ul>
  <li class="views-row">
    <h2 class="field-content"><a href="/gallery/alice">Alice A. Example</a></h2>
    <div class="judge_type">Circuit</div>
    <div class="judge_ja_email">assistant@example.invalid</div>
    <div class="judge_phone">P: (555) 010-1000</div>
  </li>
  <li class="views-row">
    <h2 class="field-content"><a href="/gallery/bob">Robert B. Sample</a></h2>
    <div class="judge_type">Circuit</div>
  </li>
  <li class="views-row">
    <h2 class="field-content"><a href="/gallery/mag">Pat Magistrate</a></h2>
    <div class="judge_type">Magistrate</div>
  </li>
</ul>
</body></html>`;

describe('parseFl10CirJudgesHtml', () => {
  it('extracts sitting Tenth Judicial Circuit Judges and drops assistant emails and phones', () => {
    const parsed = parseFl10CirJudgesHtml(SAMPLE_HTML, {
      sourceUrl: FL_10CIR_JUDGES_URL,
      readOn: '2026-12-23',
    });
    expect(parsed).not.toBeNull();
    expect(parsed?.unread).toEqual([]);
    expect(parsed?.rows.map((r) => [r.officeTitle, r.holder?.full])).toEqual([
      ['Circuit Judge, Judicial Circuit 10', 'Alice A. Example'],
      ['Circuit Judge, Judicial Circuit 10', 'Robert B. Sample'],
    ]);
    const clean = cleanRows(parsed?.rows ?? []);
    expect(clean.droppedContact).toBe(0);
    expect(clean.rows.some((r) => rowCarriesContact(r))).toBe(false);
  });
});
