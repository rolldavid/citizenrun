import { describe, expect, it } from 'vitest';
import {
  OR_METRO_COUNCIL,
  OR_METRO_COUNCIL_URL,
  parseOrMetroCouncilHtml,
} from './or-metro-council.ts';
import { cleanRows } from './types.ts';

const SAMPLE_HTML = `
<html><body>
  <h3 class="card__title"><a href="/president"><span>Metro Council President Alex González</span></a></h3>
  <h3 class="card__title"><a href="/d1"><span>Metro Councilor Morgan Chen - District 1</span></a></h3>
  <h3 class="card__title"><a href="/d2"><span>Metro Councilor Vacant - District 2</span></a></h3>
  <h3 class="card__title"><a href="/lobby"><span>Metro lobbyist registration</span></a></h3>
</body></html>
`;

describe('or-metro-council', () => {
  it('parses Metro Council President and District Councilors while skipping vacant seats and non-member cards', () => {
    const parsed = parseOrMetroCouncilHtml(SAMPLE_HTML, {
      sourceUrl: OR_METRO_COUNCIL_URL,
      readOn: '2026-12-23',
    });
    expect(parsed).not.toBeNull();
    if (!parsed) return;
    expect(parsed.rows).toHaveLength(2);
    expect(parsed.unread).toHaveLength(1);
    const pres = parsed.rows.find((r) => r.officeTitle === 'Council President');
    expect(pres?.directory).toBe(OR_METRO_COUNCIL.key);
    expect(pres?.holder?.full).toBe('Alex González');
    const d1 = parsed.rows.find((r) => r.seat === 'District 1');
    expect(d1?.holder?.full).toBe('Morgan Chen');

    const cleaned = cleanRows(parsed.rows);
    expect(cleaned.droppedContact).toBe(0);
    expect(cleaned.rows).toHaveLength(2);
  });

  it('rejects duplicate districts and invalid dates', () => {
    expect(
      parseOrMetroCouncilHtml(SAMPLE_HTML, {
        sourceUrl: OR_METRO_COUNCIL_URL,
        readOn: 'bad',
      }),
    ).toBeNull();
    const dup = `
      <h3 class="card__title">Metro Councilor Alex Rivera - District 1</h3>
      <h3 class="card__title">Metro Councilor Morgan Chen - District 1</h3>
    `;
    expect(
      parseOrMetroCouncilHtml(dup, {
        sourceUrl: OR_METRO_COUNCIL_URL,
        readOn: '2026-12-23',
      }),
    ).toBeNull();
  });
});
