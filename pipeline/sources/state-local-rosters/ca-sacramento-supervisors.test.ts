import { describe, expect, it } from 'vitest';
import {
  CA_SACRAMENTO_SUPERVISORS,
  CA_SACRAMENTO_SUPERVISORS_URL,
  parseCaSacramentoSupervisorsHtml,
} from './ca-sacramento-supervisors.ts';
import { cleanRows } from './types.ts';

const SAMPLE_HTML = `
<html><body>
  <div>
    <h3><a href="/district-1.html">District 1</a></h3>
    <p class="sup-name">Alex Rivera</p>
  </div>
  <div>
    <h3><a href="/district-2.html">District 2</a></h3>
    <p class="sup-name">Morgan Chen</p>
  </div>
  <div>
    <h3><a href="/district-3.html">District 3</a></h3>
    <p class="sup-name">Vacant</p>
  </div>
</body></html>
`;

describe('ca-sacramento-supervisors', () => {
  it('parses sitting Sacramento County supervisors and skips vacant seats', () => {
    const parsed = parseCaSacramentoSupervisorsHtml(SAMPLE_HTML, {
      sourceUrl: CA_SACRAMENTO_SUPERVISORS_URL,
      readOn: '2026-12-23',
    });
    expect(parsed).not.toBeNull();
    if (!parsed) return;
    expect(parsed.rows).toHaveLength(2);
    expect(parsed.unread).toHaveLength(1);
    expect(parsed.rows[0]?.directory).toBe(CA_SACRAMENTO_SUPERVISORS.key);
    expect(parsed.rows[0]?.seat).toBe('District 1');
    expect(parsed.rows[0]?.holder?.full).toBe('Alex Rivera');
    expect(parsed.rows[1]?.seat).toBe('District 2');
    expect(parsed.rows[1]?.holder?.full).toBe('Morgan Chen');

    const cleaned = cleanRows(parsed.rows);
    expect(cleaned.droppedContact).toBe(0);
    expect(cleaned.rows).toHaveLength(2);
  });

  it('rejects duplicate seats and invalid dates', () => {
    expect(
      parseCaSacramentoSupervisorsHtml(SAMPLE_HTML, {
        sourceUrl: CA_SACRAMENTO_SUPERVISORS_URL,
        readOn: 'bad',
      }),
    ).toBeNull();
    const dup = `
      <div><h3>District 1</h3><p class="sup-name">Alex Rivera</p></div>
      <div><h3>District 1</h3><p class="sup-name">Morgan Chen</p></div>
    `;
    expect(
      parseCaSacramentoSupervisorsHtml(dup, {
        sourceUrl: CA_SACRAMENTO_SUPERVISORS_URL,
        readOn: '2026-12-23',
      }),
    ).toBeNull();
  });
});
