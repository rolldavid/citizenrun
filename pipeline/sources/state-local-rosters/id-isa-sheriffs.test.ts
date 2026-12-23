import { describe, expect, it } from 'vitest';
import {
  ID_ISA_SHERIFFS,
  ID_ISA_SHERIFFS_URL,
  idIsaSheriffTitle,
  parseIdIsaSheriffsHtml,
} from './id-isa-sheriffs.ts';
import { cleanRows } from './types.ts';

const SAMPLE_HTML = `
<html><body>
  <div class="sheriff-card">
    <span class="sheriff-card__county">Ada County</span>
    <div class="sheriff-card__body">
      <div class="sheriff-card__heading"><span>A</span><h3>Ada County</h3></div>
      <p class="sheriff-card__name">Sheriff Alex Rivera</p>
      <div class="sheriff-card__detail"><span>100 Main St, Boise, ID 83704</span></div>
      <div class="sheriff-card__detail"><a href="tel:208-555-0100">208-555-0100</a></div>
    </div>
  </div>
  <div class="sheriff-card">
    <span class="sheriff-card__county">Canyon County</span>
    <div class="sheriff-card__body">
      <div class="sheriff-card__heading"><span>C</span><h3>Canyon County</h3></div>
      <p class="sheriff-card__name">Sheriff Morgan J. Chen</p>
    </div>
  </div>
  <div class="sheriff-card">
    <span class="sheriff-card__county">Adams County</span>
    <div class="sheriff-card__body">
      <p class="sheriff-card__name">Interim Sheriff Taylor Brooks</p>
    </div>
  </div>
</body></html>
`;

describe('id-isa-sheriffs', () => {
  it('parses sitting Idaho county sheriffs while dropping contact fields and interim officials', () => {
    const parsed = parseIdIsaSheriffsHtml(SAMPLE_HTML, {
      sourceUrl: ID_ISA_SHERIFFS_URL,
      readOn: '2026-12-23',
    });
    expect(parsed).not.toBeNull();
    if (!parsed) return;
    expect(parsed.rows).toHaveLength(2);
    expect(parsed.unread).toHaveLength(1);
    expect(parsed.rows[0]?.directory).toBe(ID_ISA_SHERIFFS.key);
    expect(parsed.rows[0]?.unit).toEqual({
      state: 'ID',
      name: 'Ada County',
      kind: 'county',
      county: null,
    });
    expect(parsed.rows[0]?.holder?.full).toBe('Alex Rivera');
    expect(parsed.rows[1]?.unit.name).toBe('Canyon County');
    expect(parsed.rows[1]?.holder?.full).toBe('Morgan J. Chen');

    const cleaned = cleanRows(parsed.rows);
    expect(cleaned.droppedContact).toBe(0);
    expect(cleaned.rows).toHaveLength(2);
  });

  it('maps county sheriff titles and rejects duplicates or invalid dates', () => {
    expect(idIsaSheriffTitle('Ada County', 'Sheriff')).toBe('Ada County Sheriff');
    expect(idIsaSheriffTitle('Ada County', 'Deputy')).toBeNull();
    expect(
      parseIdIsaSheriffsHtml(SAMPLE_HTML, { sourceUrl: ID_ISA_SHERIFFS_URL, readOn: 'bad' }),
    ).toBeNull();
    const dupHtml = `
      <div class="sheriff-card"><span class="sheriff-card__county">Ada County</span><p class="sheriff-card__name">Sheriff Alex Rivera</p></div>
      <div class="sheriff-card"><span class="sheriff-card__county">Ada County</span><p class="sheriff-card__name">Sheriff Jordan Patel</p></div>
    `;
    expect(
      parseIdIsaSheriffsHtml(dupHtml, { sourceUrl: ID_ISA_SHERIFFS_URL, readOn: '2026-12-23' }),
    ).toBeNull();
  });
});
