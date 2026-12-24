import { describe, expect, it } from 'vitest';
import { cleanRows, rowCarriesContact } from './types.ts';
import { IL_APPELLATE_BASE_URL, parseIlAppellateDistrictHtml } from './il-appellate-judges.ts';

const SAMPLE_HTML = `<!doctype html><html><body>
<div class="judge-card">
  <h2><a href="/justice/1/Alice-A-Example/justice/">
    <span id="ctl04_rptJudges_lblLastName_0">Example</span>,
    <span id="ctl04_rptJudges_lblFirstName_0">Alice</span>&nbsp;<span id="ctl04_rptJudges_lblMiddleName_0">A.</span>
  </a></h2>
  <ul>
    <li><span class="title">Title:</span> <span id="ctl04_rptJudges_lblTitle_0">Appellate Court Justice</span></li>
    <li><span class="title">District:</span> <span id="ctl04_rptJudges_lblDistrict_0">1</span></li>
  </ul>
</div>
<div class="judge-card">
  <h2><a href="/justice/1/Robert-Sample/justice/">
    <span id="ctl04_rptJudges_lblLastName_1">Sample</span>,
    <span id="ctl04_rptJudges_lblFirstName_1">Robert</span>&nbsp;<span id="ctl04_rptJudges_lblMiddleName_1"></span>
  </a></h2>
  <ul>
    <li><span class="title">Title:</span> <span id="ctl04_rptJudges_lblTitle_1">Appellate Court Justice</span></li>
    <li><span class="title">District:</span> <span id="ctl04_rptJudges_lblDistrict_1">1</span></li>
  </ul>
</div>
<div class="judge-card">
  <h2><a href="/judge/1/Ignored-Circuit/judge/">
    <span id="ctl04_rptJudges_lblLastName_2">Ignored</span>,
    <span id="ctl04_rptJudges_lblFirstName_2">Circuit</span>
  </a></h2>
  <ul>
    <li><span class="title">Title:</span> <span id="ctl04_rptJudges_lblTitle_2">Circuit: Resident</span></li>
    <li><span class="title">District:</span> <span id="ctl04_rptJudges_lblDistrict_2">1</span></li>
  </ul>
</div>
</body></html>`;

describe('parseIlAppellateDistrictHtml', () => {
  it('extracts Appellate Court Justices and ignores non-appellate titles', () => {
    const parsed = parseIlAppellateDistrictHtml(SAMPLE_HTML, 1, {
      sourceUrl: `${IL_APPELLATE_BASE_URL}?t=appellate&d=1`,
      readOn: '2026-12-23',
    });
    expect(parsed).not.toBeNull();
    expect(parsed?.unread).toEqual([]);
    expect(parsed?.rows.map((r) => [r.officeTitle, r.holder?.full])).toEqual([
      ['Illinois Appellate Court Justice, First District', 'Alice A. Example'],
      ['Illinois Appellate Court Justice, First District', 'Robert Sample'],
    ]);
    const clean = cleanRows(parsed?.rows ?? []);
    expect(clean.droppedContact).toBe(0);
    expect(clean.rows.some((r) => rowCarriesContact(r))).toBe(false);
  });
});
