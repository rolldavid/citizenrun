import { describe, expect, it } from 'vitest';
import { cleanRows, rowCarriesContact } from './types.ts';
import {
  FL_15CIR_CIRCUIT_URL,
  FL_15CIR_COUNTY_URL,
  parseFl15JudgesHtml,
} from './fl-15cir-judges.ts';

const SAMPLE_HTML = `<!doctype html><html><body>
<div class="judge-box">
  <h3 class="judge-listing-name"><a href="/divisions/chief">Alice A. Example</a></h3>
  <div class="views-field-field-judge-division"><strong>Chief Judge</strong></div>
  <div class="views-field-phone">(555) 010-1000</div>
</div>
<div class="judge-box">
  <h3 class="judge-listing-name"><a href="/divisions/civil">Alice A. Example</a></h3>
  <div class="views-field-field-judge-division"><strong>Civil</strong></div>
</div>
<div class="judge-box">
  <h3 class="judge-listing-name"><a href="/divisions/crim">Robert B. Sample</a></h3>
  <div class="views-field-field-judge-division"><strong>Criminal</strong></div>
</div>
</body></html>`;

describe('parseFl15JudgesHtml', () => {
  it('deduplicates multi-division judges and maps Circuit and County courts cleanly', () => {
    const cir = parseFl15JudgesHtml(SAMPLE_HTML, 'circuit', {
      sourceUrl: FL_15CIR_CIRCUIT_URL,
      readOn: '2026-12-23',
    });
    const cty = parseFl15JudgesHtml(SAMPLE_HTML, 'county', {
      sourceUrl: FL_15CIR_COUNTY_URL,
      readOn: '2026-12-23',
    });
    expect(cir?.rows.map((r) => [r.officeTitle, r.holder?.full, r.role])).toEqual([
      ['Circuit Judge, Judicial Circuit 15', 'Alice A. Example', 'Chief Judge'],
      ['Circuit Judge, Judicial Circuit 15', 'Robert B. Sample', 'Circuit Judge'],
    ]);
    expect(cty?.rows.map((r) => [r.officeTitle, r.unit.name, r.holder?.full])).toEqual([
      ['County Court Judge, Palm Beach County', 'Palm Beach County', 'Alice A. Example'],
      ['County Court Judge, Palm Beach County', 'Palm Beach County', 'Robert B. Sample'],
    ]);
    const clean = cleanRows([...(cir?.rows ?? []), ...(cty?.rows ?? [])]);
    expect(clean.droppedContact).toBe(0);
    expect(clean.rows.some((r) => rowCarriesContact(r))).toBe(false);
  });
});
