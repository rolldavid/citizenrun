import { describe, expect, it } from 'vitest';
import {
  OH_TOLEDO_COUNCIL,
  OH_TOLEDO_COUNCIL_URL,
  parseOhToledoCouncilHtml,
} from './oh-toledo-council.ts';
import { cleanRows } from './types.ts';

const SAMPLE_HTML = `
<html><body>
  <ul>
    <li><a href="https://toledo.oh.gov/government/city-council/council-members/alex-rivera">Alex Rivera III, District 1</a></li>
    <li><a href="https://toledo.oh.gov/government/city-council/council-members/morgan-chen">Morgan S. Chen, Council President, District 4</a></li>
    <li><a href="https://toledo.oh.gov/government/city-council/council-members/jordan-patel">Dr. Jordan Patel, At-Large</a></li>
    <li><a href="https://toledo.oh.gov/government/city-council/council-members/vacant-seat">Vacant, District 2</a></li>
  </ul>
</body></html>
`;

describe('oh-toledo-council', () => {
  it('parses district and at-large Toledo council members, handles Dr. prefix and role, and skips vacant seats', () => {
    const parsed = parseOhToledoCouncilHtml(SAMPLE_HTML, {
      sourceUrl: OH_TOLEDO_COUNCIL_URL,
      readOn: '2026-12-23',
    });
    expect(parsed).not.toBeNull();
    if (!parsed) return;
    expect(parsed.rows).toHaveLength(3);
    expect(parsed.unread).toHaveLength(1);
    expect(parsed.rows[0]?.directory).toBe(OH_TOLEDO_COUNCIL.key);
    expect(parsed.rows[0]?.seat).toBe('At Large');
    expect(parsed.rows[0]?.holder?.full).toBe('Jordan Patel');
    expect(parsed.rows[1]?.seat).toBe('District 1');
    expect(parsed.rows[1]?.holder?.suffix).toBe('iii');
    expect(parsed.rows[2]?.seat).toBe('District 4');
    expect(parsed.rows[2]?.role).toBe('Council President');

    const cleaned = cleanRows(parsed.rows);
    expect(cleaned.droppedContact).toBe(0);
    expect(cleaned.rows).toHaveLength(3);
  });

  it('returns null when no council links exist or date is invalid', () => {
    expect(
      parseOhToledoCouncilHtml('<html></html>', {
        sourceUrl: OH_TOLEDO_COUNCIL_URL,
        readOn: '2026-12-23',
      }),
    ).toBeNull();
    expect(
      parseOhToledoCouncilHtml(SAMPLE_HTML, {
        sourceUrl: OH_TOLEDO_COUNCIL_URL,
        readOn: 'bad',
      }),
    ).toBeNull();
  });
});
