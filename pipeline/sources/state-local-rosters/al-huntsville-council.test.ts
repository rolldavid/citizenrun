import { describe, expect, it } from 'vitest';
import {
  AL_HUNTSVILLE_COUNCIL,
  AL_HUNTSVILLE_COUNCIL_URL,
  parseAlHuntsvilleCouncilHtml,
} from './al-huntsville-council.ts';
import { cleanRows } from './types.ts';

const SAMPLE_HTML = `
<html><body>
  <div class="cityofhsv-cg-i">
    <a href="/d1"><h3>Alex Rivera</h3><span class="subtitle">District 1, Council Member</span></a>
  </div>
  <div class="cityofhsv-cg-i">
    <a href="/d2"><h3>Morgan Chen</h3><span class="subtitle">District 2, Council President</span></a>
  </div>
  <div class="cityofhsv-cg-i">
    <a href="/d3"><h3>Vacant</h3><span class="subtitle">District 3, Council Member</span></a>
  </div>
</body></html>
`;

describe('al-huntsville-council', () => {
  it('parses sitting Huntsville council members and skips vacant seats', () => {
    const parsed = parseAlHuntsvilleCouncilHtml(SAMPLE_HTML, {
      sourceUrl: AL_HUNTSVILLE_COUNCIL_URL,
      readOn: '2026-12-23',
    });
    expect(parsed).not.toBeNull();
    if (!parsed) return;
    expect(parsed.rows).toHaveLength(2);
    expect(parsed.unread).toHaveLength(1);
    expect(parsed.rows[0]?.directory).toBe(AL_HUNTSVILLE_COUNCIL.key);
    expect(parsed.rows[0]?.seat).toBe('District 1');
    expect(parsed.rows[0]?.role).toBeNull();
    expect(parsed.rows[1]?.seat).toBe('District 2');
    expect(parsed.rows[1]?.role).toBe('Council President');

    const cleaned = cleanRows(parsed.rows);
    expect(cleaned.droppedContact).toBe(0);
    expect(cleaned.rows).toHaveLength(2);
  });

  it('rejects duplicate districts and invalid dates', () => {
    expect(
      parseAlHuntsvilleCouncilHtml(SAMPLE_HTML, {
        sourceUrl: AL_HUNTSVILLE_COUNCIL_URL,
        readOn: 'bad',
      }),
    ).toBeNull();
    const dup = `
      <div class="cityofhsv-cg-i"><h3>Alex Rivera</h3><span class="subtitle">District 1, Council Member</span></div>
      <div class="cityofhsv-cg-i"><h3>Morgan Chen</h3><span class="subtitle">District 1, Council Member</span></div>
    `;
    expect(
      parseAlHuntsvilleCouncilHtml(dup, {
        sourceUrl: AL_HUNTSVILLE_COUNCIL_URL,
        readOn: '2026-12-23',
      }),
    ).toBeNull();
  });
});
