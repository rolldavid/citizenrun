import { describe, expect, it } from 'vitest';
import { cleanRows, rowCarriesContact } from './types.ts';
import {
  UT_USA_SHERIFFS_URL,
  parseUtUsaSheriffsHtml,
  utUsaSheriffTitle,
} from './ut-usa-sheriffs.ts';

const SAMPLE_HTML = `<!doctype html><html><body>
<div class="card-body text-center">
  <h4 class="card-title">Sheriff Alex Morgan</h4>
  <p><span class="field-value">Beaver County</span><br><a href="https://example.invalid">Website</a></p>
</div>
<div class="card-body text-center">
  <h4 class="card-title">Sheriff Jordan Ellis</h4>
  <p><span class="field-value">Cache County</span></p>
</div>
<div class="card-body text-center">
  <h4 class="card-title">Sheriff Interim</h4>
  <p><span class="field-value">Davis County</span></p>
</div>
</body></html>`;

describe('ut-usa-sheriffs', () => {
  it('parses sitting county sheriffs and drops non-sitting placeholders', () => {
    const parsed = parseUtUsaSheriffsHtml(SAMPLE_HTML, {
      sourceUrl: UT_USA_SHERIFFS_URL,
      readOn: '2026-12-23',
    });
    expect(parsed).not.toBeNull();
    expect(parsed?.rows).toHaveLength(2);
    expect(parsed?.rows[0]?.unit.name).toBe('Beaver County');
    expect(parsed?.rows[0]?.holder?.full).toBe('Alex Morgan');
    expect(parsed?.rows[1]?.unit.name).toBe('Cache County');
    expect(parsed?.unread).toContain('Davis County | non_sitting');
    const clean = cleanRows(parsed?.rows ?? []);
    expect(clean.droppedContact).toBe(0);
    expect(clean.rows.every((row) => !rowCarriesContact(row))).toBe(true);
  });

  it('maps canonical Utah sheriff titles and rejects malformed dates', () => {
    expect(utUsaSheriffTitle('Beaver County', 'Sheriff')).toBe('Beaver County Sheriff');
    expect(utUsaSheriffTitle('Beaver County', 'Assessor')).toBeNull();
    expect(
      parseUtUsaSheriffsHtml(SAMPLE_HTML, {
        sourceUrl: UT_USA_SHERIFFS_URL,
        readOn: '2026-99-99',
      }),
    ).toBeNull();
  });
});
