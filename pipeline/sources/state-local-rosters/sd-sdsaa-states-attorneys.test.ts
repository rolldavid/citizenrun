import { describe, expect, it } from 'vitest';
import {
  SD_SDSAA_URL,
  parseSdSdsaaHtml,
  sdSdsaaStatesAttorneyTitle,
} from './sd-sdsaa-states-attorneys.ts';
import { cleanRows, rowCarriesContact } from './types.ts';

const SAMPLE_HTML = `<div>
  <div class="et_pb_blurb_container">
    <h4 class="et_pb_module_header"><span>Aurora County</span></h4>
    <div class="et_pb_blurb_description"><p>Jordan Vance<br />Aurora County<br />PO Box 100<br />(605) 555-0100</p></div>
  </div>
  <div class="et_pb_blurb_container">
    <h4 class="et_pb_module_header"><span>McCook County</span></h4>
    <div class="et_pb_blurb_description"><p>Morgan Hale, Esq.<br />McCook County</p></div>
  </div>
  <div class="et_pb_blurb_container">
    <h4 class="et_pb_module_header"><span>Beadle County</span></h4>
    <div class="et_pb_blurb_description"><p>Vacant<br />Beadle County</p></div>
  </div>
</div>`;

describe('sd-sdsaa-states-attorneys', () => {
  it('parses SD State Attorneys and discards addresses/phones', () => {
    const parsed = parseSdSdsaaHtml(SAMPLE_HTML, {
      sourceUrl: SD_SDSAA_URL,
      readOn: '2026-12-23',
    });
    expect(parsed).not.toBeNull();
    if (parsed === null) return;
    expect(parsed.rows).toHaveLength(2);
    expect(parsed.unread).toHaveLength(1);
    expect(parsed.rows[0]?.unit.name).toBe('Aurora County');
    expect(parsed.rows[0]?.holder?.full).toBe('Jordan Vance');
    expect(parsed.rows[1]?.unit.name).toBe('McCook County');
    expect(parsed.rows[1]?.holder?.full).toBe('Morgan Hale');

    const cleaned = cleanRows(parsed.rows);
    expect(cleaned.droppedContact).toBe(0);
    for (const row of cleaned.rows) {
      expect(rowCarriesContact(row)).toBe(false);
    }

    expect(sdSdsaaStatesAttorneyTitle('Aurora County', "State's Attorney")).toBe(
      "Aurora County State's Attorney",
    );
    expect(sdSdsaaStatesAttorneyTitle('Aurora County', 'Sheriff')).toBeNull();
  });
});
