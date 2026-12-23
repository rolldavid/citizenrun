import { describe, expect, it } from 'vitest';
import {
  ID_BOISE_COUNCIL,
  ID_BOISE_COUNCIL_URL,
  parseIdBoiseCouncilHtml,
} from './id-boise-council.ts';
import { cleanRows } from './types.ts';

const SAMPLE_HTML = `
<html><body>
  <div class="card-body">
    <h3 class="card-title">Council President Alex Rivera</h3>
    <p class="card-text">Council District 5 - Serving since 2023</p>
  </div>
  <div class="card-body">
    <h3 class="card-title">Council Member Morgan Chen</h3>
    <p class="card-text">Council District 1 - Serving since 2022</p>
  </div>
  <div class="card-body">
    <h3 class="card-title">Council Member Vacant</h3>
    <p class="card-text">Council District 2 - Serving since 2024</p>
  </div>
</body></html>
`;

describe('id-boise-council', () => {
  it('parses sitting Boise council members with start years and skips vacant seats', () => {
    const parsed = parseIdBoiseCouncilHtml(SAMPLE_HTML, {
      sourceUrl: ID_BOISE_COUNCIL_URL,
      readOn: '2026-12-23',
    });
    expect(parsed).not.toBeNull();
    if (!parsed) return;
    expect(parsed.rows).toHaveLength(2);
    expect(parsed.unread).toHaveLength(1);
    expect(parsed.rows[0]?.directory).toBe(ID_BOISE_COUNCIL.key);
    expect(parsed.rows[0]?.unit.name).toBe('Boise City');
    expect(parsed.rows[0]?.seat).toBe('District 1');
    expect(parsed.rows[0]?.termStart).toBe('2022');
    expect(parsed.rows[1]?.seat).toBe('District 5');
    expect(parsed.rows[1]?.role).toBe('Council President');
    expect(parsed.rows[1]?.termStart).toBe('2023');

    const cleaned = cleanRows(parsed.rows);
    expect(cleaned.droppedContact).toBe(0);
    expect(cleaned.rows).toHaveLength(2);
  });

  it('rejects duplicate districts and invalid dates', () => {
    expect(
      parseIdBoiseCouncilHtml(SAMPLE_HTML, {
        sourceUrl: ID_BOISE_COUNCIL_URL,
        readOn: 'bad',
      }),
    ).toBeNull();
    const dup = `
      <div class="card-body"><h3 class="card-title">Council Member Alex Rivera</h3><p class="card-text">Council District 1</p></div>
      <div class="card-body"><h3 class="card-title">Council Member Morgan Chen</h3><p class="card-text">Council District 1</p></div>
    `;
    expect(
      parseIdBoiseCouncilHtml(dup, {
        sourceUrl: ID_BOISE_COUNCIL_URL,
        readOn: '2026-12-23',
      }),
    ).toBeNull();
  });
});
