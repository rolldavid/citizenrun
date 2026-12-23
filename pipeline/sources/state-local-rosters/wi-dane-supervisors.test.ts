import { describe, expect, it } from 'vitest';
import {
  WI_DANE_SUPERVISORS,
  WI_DANE_SUPERVISORS_URL,
  parseWiDaneSupervisorsHtml,
} from './wi-dane-supervisors.ts';
import { cleanRows } from './types.ts';

const SAMPLE_HTML = `
<html><body>
  <div class="card-body">
    <p>District 1</p>
    <a class="btn" href="/supervisors/Detail/1">Alex Rivera</a>
  </div>
  <div class="card-body">
    <p>District 2</p>
    <a class="btn" href="/supervisors/Detail/2">Morgan Chen</a>
  </div>
  <div class="card-body">
    <p>District 3</p>
    <a class="btn" href="/supervisors/Detail/3">Vacant</a>
  </div>
</body></html>
`;

describe('wi-dane-supervisors', () => {
  it('parses sitting Dane County supervisors and skips vacant districts', () => {
    const parsed = parseWiDaneSupervisorsHtml(SAMPLE_HTML, {
      sourceUrl: WI_DANE_SUPERVISORS_URL,
      readOn: '2026-12-23',
    });
    expect(parsed).not.toBeNull();
    if (!parsed) return;
    expect(parsed.rows).toHaveLength(2);
    expect(parsed.unread).toHaveLength(1);
    expect(parsed.rows[0]?.directory).toBe(WI_DANE_SUPERVISORS.key);
    expect(parsed.rows[0]?.seat).toBe('District 1');
    expect(parsed.rows[0]?.holder?.full).toBe('Alex Rivera');
    expect(parsed.rows[1]?.seat).toBe('District 2');
    expect(parsed.rows[1]?.holder?.full).toBe('Morgan Chen');

    const cleaned = cleanRows(parsed.rows);
    expect(cleaned.droppedContact).toBe(0);
    expect(cleaned.rows).toHaveLength(2);
  });

  it('rejects duplicate districts and invalid dates', () => {
    expect(
      parseWiDaneSupervisorsHtml(SAMPLE_HTML, {
        sourceUrl: WI_DANE_SUPERVISORS_URL,
        readOn: 'bad',
      }),
    ).toBeNull();
    const dup = `
      <div class="card-body"><p>District 1</p><a href="/supervisors/Detail/1">Alex Rivera</a></div>
      <div class="card-body"><p>District 1</p><a href="/supervisors/Detail/1">Morgan Chen</a></div>
    `;
    expect(
      parseWiDaneSupervisorsHtml(dup, {
        sourceUrl: WI_DANE_SUPERVISORS_URL,
        readOn: '2026-12-23',
      }),
    ).toBeNull();
  });
});
