import { describe, expect, it } from 'vitest';
import {
  IA_ILR_RECORDERS_URL,
  iaIlrRecorderTitle,
  parseIaIlrRecordersHtml,
} from './ia-ilr-recorders.ts';
import { cleanRows, rowCarriesContact } from './types.ts';

const SAMPLE_HTML = `<!doctype html><html><body>
<div class="rec-card">
  <div class="rec-info">
    <div class="rec-name">Alex Morgan</div>
    <div class="rec-role">Adair County Recorder</div>
    <div class="rec-contacts">100 Main St (555) 010-3000 office@example.invalid</div>
  </div>
</div>
<div class="rec-card">
  <div class="rec-info">
    <div class="rec-name">Jordan Ellis</div>
    <div class="rec-role">Marshall County Auditor-Recorder</div>
  </div>
</div>
<div class="rec-card">
  <div class="rec-info">
    <div class="rec-name">Vacant</div>
    <div class="rec-role">Polk County Recorder</div>
  </div>
</div>
</body></html>`;

describe('ia-ilr-recorders', () => {
  it('parses sitting county recorders and combined auditor-recorders with zero contact data', () => {
    const parsed = parseIaIlrRecordersHtml(SAMPLE_HTML, {
      sourceUrl: IA_ILR_RECORDERS_URL,
      readOn: '2026-12-23',
    });
    expect(parsed).not.toBeNull();
    expect(parsed?.rows).toHaveLength(2);
    expect(parsed?.rows[0]?.unit.name).toBe('Adair County');
    expect(parsed?.rows[0]?.holder?.full).toBe('Alex Morgan');
    expect(parsed?.rows[1]?.unit.name).toBe('Marshall County');
    expect(parsed?.rows[1]?.holder?.full).toBe('Jordan Ellis');
    expect(parsed?.unread).toContain('Polk County | non_sitting');
    const clean = cleanRows(parsed?.rows ?? []);
    expect(clean.droppedContact).toBe(0);
    expect(clean.rows.every((row) => !rowCarriesContact(row))).toBe(true);
  });

  it('maps canonical Iowa recorder titles and rejects duplicate counties', () => {
    expect(iaIlrRecorderTitle('Adair County', 'Recorder')).toBe('Adair County Recorder');
    expect(iaIlrRecorderTitle('Adair County', 'Auditor')).toBeNull();
    const dup = `${SAMPLE_HTML}<div class="rec-card"><div class="rec-name">Taylor Brooks</div><div class="rec-role">Adair County Recorder</div></div>`;
    expect(
      parseIaIlrRecordersHtml(dup, { sourceUrl: IA_ILR_RECORDERS_URL, readOn: '2026-12-23' }),
    ).toBeNull();
  });
});
