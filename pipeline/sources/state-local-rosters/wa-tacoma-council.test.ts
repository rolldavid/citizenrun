import { describe, expect, it } from 'vitest';
import {
  WA_TACOMA_COUNCIL,
  WA_TACOMA_COUNCIL_URL,
  parseWaTacomaCouncilHtml,
} from './wa-tacoma-council.ts';
import { cleanRows } from './types.ts';

const SAMPLE_HTML = `
<html><body>
  <div class="featured-profile-card">
    <div class="label">Mayor</div>
    <h3>Office of Mayor Alex Rivera</h3>
  </div>
  <div class="image-card-profile">
    <div class="label">Position 1</div>
    <h3 class="h4 title"><a href="/p1">Morgan Chen</a></h3>
  </div>
  <div class="image-card-profile">
    <div class="label">Deputy Mayor</div>
    <h3 class="h4 title"><a href="/dm">Jordan "Jay" Patel</a></h3>
  </div>
  <div class="image-card-profile">
    <div class="label">Position 6</div>
    <h3 class="h4 title"><a href="/p6">Vacant</a></h3>
  </div>
</body></html>
`;

describe('wa-tacoma-council', () => {
  it('parses Tacoma Mayor and Council Members including Deputy Mayor while skipping vacant positions', () => {
    const parsed = parseWaTacomaCouncilHtml(SAMPLE_HTML, {
      sourceUrl: WA_TACOMA_COUNCIL_URL,
      readOn: '2026-12-23',
    });
    expect(parsed).not.toBeNull();
    if (!parsed) return;
    expect(parsed.rows).toHaveLength(3);
    expect(parsed.unread).toHaveLength(1);
    const mayor = parsed.rows.find((r) => r.officeTitle === 'Mayor');
    expect(mayor?.directory).toBe(WA_TACOMA_COUNCIL.key);
    expect(mayor?.holder?.full).toBe('Alex Rivera');

    const deputy = parsed.rows.find((r) => r.role === 'Deputy Mayor');
    expect(deputy?.holder?.last).toBe('Patel');

    const pos1 = parsed.rows.find((r) => r.seat === 'Position 1');
    expect(pos1?.holder?.full).toBe('Morgan Chen');

    const cleaned = cleanRows(parsed.rows);
    expect(cleaned.droppedContact).toBe(0);
    expect(cleaned.rows).toHaveLength(3);
  });

  it('returns null when empty or date is invalid', () => {
    expect(
      parseWaTacomaCouncilHtml('<html></html>', {
        sourceUrl: WA_TACOMA_COUNCIL_URL,
        readOn: '2026-12-23',
      }),
    ).toBeNull();
    expect(
      parseWaTacomaCouncilHtml(SAMPLE_HTML, {
        sourceUrl: WA_TACOMA_COUNCIL_URL,
        readOn: 'bad',
      }),
    ).toBeNull();
  });
});
