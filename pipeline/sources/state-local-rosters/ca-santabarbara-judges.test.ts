import { describe, expect, it } from 'vitest';
import {
  CA_SANTABARBARA_JUDGES,
  CA_SANTABARBARA_JUDGES_URL,
  parseCaSantaBarbaraJudgesHtml,
} from './ca-santabarbara-judges.ts';
import { cleanRows } from './types.ts';

const SAMPLE_HTML = `
<html><body>
  <button class="usa-accordion__button">Dept. 1: Commissioner Alex Rivera</button>
  <button class="usa-accordion__button">Dept. 2: Judge Morgan Chen</button>
  <button class="usa-accordion__button">Dept. 3: Judge Jordan D. Patel</button>
  <button class="usa-accordion__button">Dept. 8: Vacant</button>
</body></html>
`;

describe('ca-santabarbara-judges', () => {
  it('retains sitting Santa Barbara judges while excluding commissioners and vacant departments', () => {
    const parsed = parseCaSantaBarbaraJudgesHtml(SAMPLE_HTML, {
      sourceUrl: CA_SANTABARBARA_JUDGES_URL,
      readOn: '2026-12-23',
    });
    expect(parsed).not.toBeNull();
    if (!parsed) return;
    expect(parsed.rows).toHaveLength(2);
    expect(parsed.unread).toHaveLength(0);
    expect(parsed.rows[0]?.directory).toBe(CA_SANTABARBARA_JUDGES.key);
    expect(parsed.rows[0]?.officeTitle).toBe('Santa Barbara County Superior Court Judge');
    expect(parsed.rows[0]?.holder?.full).toBe('Jordan D. Patel');
    expect(parsed.rows[1]?.holder?.full).toBe('Morgan Chen');

    const cleaned = cleanRows(parsed.rows);
    expect(cleaned.droppedContact).toBe(0);
    expect(cleaned.rows).toHaveLength(2);
  });

  it('returns null on missing accordion buttons or invalid date', () => {
    expect(
      parseCaSantaBarbaraJudgesHtml('<html></html>', {
        sourceUrl: CA_SANTABARBARA_JUDGES_URL,
        readOn: '2026-12-23',
      }),
    ).toBeNull();
    expect(
      parseCaSantaBarbaraJudgesHtml(SAMPLE_HTML, {
        sourceUrl: CA_SANTABARBARA_JUDGES_URL,
        readOn: 'bad',
      }),
    ).toBeNull();
  });
});
