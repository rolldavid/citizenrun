import { describe, expect, it } from 'vitest';
import { cleanRows, rowCarriesContact } from './types.ts';
import {
  VA_VCCA_CLERKS_URL,
  parseVaVccaClerksHtml,
  resolveVaCircuitUnit,
  vaVccaClerkTitle,
} from './va-vcca-clerks.ts';

const SAMPLE_HTML = `<!doctype html><html><body>
<div>
  <div class="wpm_6310_team_style_7_title">Alex Morgan</div>
  <div class="wpm_6310_team_style_7_designation">Accomack Circuit Court</div>
  <div class="wpm-custom-fields-7">Phone: 555-0100 Email: clerk@example.invalid</div>
</div>
<div>
  <div class="wpm_6310_team_style_7_title">Jordan B."Jordy" Ellis, Jr.</div>
  <div class="wpm_6310_team_style_7_designation">Alexandria Circuit Court</div>
</div>
<div>
  <div class="wpm_6310_team_style_7_title">Taylor Brooks, Interim Clerk</div>
  <div class="wpm_6310_team_style_7_designation">Amelia Circuit Court</div>
</div>
<div>
  <div class="wpm_6310_team_style_7_title">Casey Rivera</div>
  <div class="wpm_6310_team_style_7_designation">York County/Poquoson CC</div>
</div>
</body></html>`;

describe('va-vcca-clerks', () => {
  it('parses sitting county and independent city clerks while skipping joint courts and interims', () => {
    const parsed = parseVaVccaClerksHtml(SAMPLE_HTML, {
      sourceUrl: VA_VCCA_CLERKS_URL,
      readOn: '2026-12-23',
    });
    expect(parsed).not.toBeNull();
    expect(parsed?.rows).toHaveLength(2);
    expect(parsed?.rows[0]?.unit).toEqual({
      state: 'VA',
      name: 'Accomack County',
      kind: 'county',
      county: null,
    });
    expect(parsed?.rows[1]?.unit).toEqual({
      state: 'VA',
      name: 'Alexandria city',
      kind: 'city',
      county: null,
    });
    expect(parsed?.rows[1]?.holder?.full).toBe('Jordan B. "Jordy" Ellis, Jr.');
    expect(parsed?.unread).toContain('Amelia County | non_sitting');
    expect(parsed?.unread).toContain('unmatched_court:York County/Poquoson CC');
    const clean = cleanRows(parsed?.rows ?? []);
    expect(clean.droppedContact).toBe(0);
    expect(clean.rows.every((row) => !rowCarriesContact(row))).toBe(true);
  });

  it('resolves Virginia unit labels and canonical template titles', () => {
    expect(resolveVaCircuitUnit('Richmond City Circuit Court')).toEqual({
      name: 'Richmond city',
      kind: 'city',
    });
    expect(resolveVaCircuitUnit('Richmond County Circuit Court')).toEqual({
      name: 'Richmond County',
      kind: 'county',
    });
    expect(vaVccaClerkTitle('Accomack County', 'Clerk of the Circuit Court')).toBe(
      'Accomack County Clerk of the Circuit Court',
    );
    expect(vaVccaClerkTitle('Alexandria city', 'Clerk of the Circuit Court')).toBe(
      'Alexandria city Clerk of the Circuit Court',
    );
    expect(vaVccaClerkTitle('Accomack County', 'Sheriff')).toBeNull();
  });
});
