import { describe, expect, it } from 'vitest';
import {
  NM_ALBUQUERQUE_COUNCIL,
  NM_ALBUQUERQUE_COUNCIL_URL,
  parseNmAlbuquerqueCouncilHtml,
} from './nm-albuquerque-council.ts';
import { cleanRows } from './types.ts';

const SAMPLE_HTML = `
<html><body>
  <ul>
    <li class="navTreeItem section-district-1"><a href="/district-1">Alex Rivera - District 1</a></li>
    <li class="navTreeItem section-district-2"><a href="/district-2">Morgan J. Peña - District 2</a></li>
    <li class="navTreeItem section-district-3"><a href="/district-3">Vacant - District 3</a></li>
  </ul>
</body></html>
`;

describe('nm-albuquerque-council', () => {
  it('parses sitting Albuquerque councilors and skips vacant districts', () => {
    const parsed = parseNmAlbuquerqueCouncilHtml(SAMPLE_HTML, {
      sourceUrl: NM_ALBUQUERQUE_COUNCIL_URL,
      readOn: '2026-12-23',
    });
    expect(parsed).not.toBeNull();
    if (!parsed) return;
    expect(parsed.rows).toHaveLength(2);
    expect(parsed.unread).toHaveLength(1);
    expect(parsed.rows[0]?.directory).toBe(NM_ALBUQUERQUE_COUNCIL.key);
    expect(parsed.rows[0]?.seat).toBe('District 1');
    expect(parsed.rows[0]?.holder?.full).toBe('Alex Rivera');
    expect(parsed.rows[1]?.seat).toBe('District 2');
    expect(parsed.rows[1]?.holder?.full).toBe('Morgan J. Peña');

    const cleaned = cleanRows(parsed.rows);
    expect(cleaned.droppedContact).toBe(0);
    expect(cleaned.rows).toHaveLength(2);
  });

  it('returns null on empty HTML or invalid date', () => {
    expect(
      parseNmAlbuquerqueCouncilHtml('<html></html>', {
        sourceUrl: NM_ALBUQUERQUE_COUNCIL_URL,
        readOn: '2026-12-23',
      }),
    ).toBeNull();
    expect(
      parseNmAlbuquerqueCouncilHtml(SAMPLE_HTML, {
        sourceUrl: NM_ALBUQUERQUE_COUNCIL_URL,
        readOn: 'bad',
      }),
    ).toBeNull();
  });
});
