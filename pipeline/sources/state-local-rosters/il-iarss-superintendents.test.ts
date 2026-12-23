import { describe, expect, it } from 'vitest';
import {
  IL_IARSS_URL,
  ilIarssSuperintendentTitle,
  parseIlIarssHtml,
} from './il-iarss-superintendents.ts';
import { cleanRows, rowCarriesContact } from './types.ts';

const SAMPLE_HTML = `<div>
  <h2 class="directorist-listing-title"><a href="/dir/1">Dr. Jordan Vance &#8211; Regional Superintendent, ROE #54</a></h2>
  <h2 class="directorist-listing-title"><a href="/dir/2">Morgan Hale- Regional Superintendent, ROE #30</a></h2>
  <h2 class="directorist-listing-title"><a href="/dir/3">Avery Brooks, Regional Superintendent, ROE #48</a></h2>
  <h2 class="directorist-listing-title"><a href="/dir/4">Taylor Reed &#8211; Assistant Superintendent, ROE #54</a></h2>
</div>`;

describe('il-iarss-superintendents', () => {
  it('parses elected IL Regional Superintendents, skips assistants, and maps exact template titles', () => {
    const parsed = parseIlIarssHtml(SAMPLE_HTML, {
      sourceUrl: IL_IARSS_URL,
      readOn: '2026-12-23',
    });
    expect(parsed).not.toBeNull();
    if (parsed === null) return;
    expect(parsed.rows).toHaveLength(3);

    expect(parsed.rows[0]?.seat).toBe('ROE #30');
    expect(parsed.rows[0]?.officeTitle).toBe(
      'Regional Superintendent of Schools for Alexander, Jackson, Perry, Pulaski and Union Counties',
    );
    expect(parsed.rows[0]?.holder?.full).toBe('Morgan Hale');

    expect(parsed.rows[1]?.seat).toBe('ROE #48');
    expect(parsed.rows[1]?.officeTitle).toBe(
      'Regional Superintendent of Schools for Peoria County',
    );
    expect(parsed.rows[1]?.holder?.full).toBe('Avery Brooks');

    expect(parsed.rows[2]?.seat).toBe('ROE #54');
    expect(parsed.rows[2]?.officeTitle).toBe(
      'Regional Superintendent of Schools for Vermilion County',
    );
    expect(parsed.rows[2]?.holder?.full).toBe('Jordan Vance');

    const cleaned = cleanRows(parsed.rows);
    expect(cleaned.droppedContact).toBe(0);
    for (const row of cleaned.rows) {
      expect(rowCarriesContact(row)).toBe(false);
    }

    expect(
      ilIarssSuperintendentTitle(
        'Illinois',
        'Regional Superintendent of Schools for Vermilion County',
      ),
    ).toBe('Regional Superintendent of Schools for Vermilion County');
    expect(ilIarssSuperintendentTitle('Illinois', 'Superintendent')).toBeNull();
  });
});
