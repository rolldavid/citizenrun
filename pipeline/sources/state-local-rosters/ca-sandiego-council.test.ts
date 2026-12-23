import { describe, expect, it } from 'vitest';
import { cleanRows, rowCarriesContact } from './types.ts';
import {
  CA_SANDIEGO_COUNCIL_URL,
  caSanDiegoCouncilTitle,
  parseCaSanDiegoCouncilHtml,
} from './ca-sandiego-council.ts';

const SAMPLE_HTML = `<!doctype html><html><body>
<div class="card">
  <h2 class="h4">Council President<br>Alice Example</h2>
  <p class="post__author"><a href="/citycouncil/cd1">District 1</a></p>
</div>
<div class="card">
  <h2 class="h4">Councilmember<br>Robert Sample</h2>
  <p class="post__author"><a href="/citycouncil/cd2">District 2</a></p>
</div>
<div class="card">
  <h2 class="h4">Council President Pro Tem<br>Maria Tester</h2>
  <p class="post__author"><a href="/citycouncil/cd6">District 6</a></p>
</div>
</body></html>`;

describe('parseCaSanDiegoCouncilHtml', () => {
  it('extracts sitting San Diego City Councilmembers with district seats and leadership roles', () => {
    const parsed = parseCaSanDiegoCouncilHtml(SAMPLE_HTML, {
      sourceUrl: CA_SANDIEGO_COUNCIL_URL,
      readOn: '2026-12-23',
    });
    expect(parsed).not.toBeNull();
    expect(parsed?.unread).toEqual([]);
    expect(parsed?.rows.map((r) => [r.seat, r.holder?.full, r.role])).toEqual([
      ['District 1', 'Alice Example', 'Council President'],
      ['District 2', 'Robert Sample', null],
      ['District 6', 'Maria Tester', 'Council President Pro Tem'],
    ]);
    expect(caSanDiegoCouncilTitle('San Diego city', 'City Council Member, District 1')).toBe(
      'San Diego City Council Member, District 1',
    );
    const clean = cleanRows(parsed?.rows ?? []);
    expect(clean.droppedContact).toBe(0);
    expect(clean.rows.some((r) => rowCarriesContact(r))).toBe(false);
  });
});
