import { describe, expect, it } from 'vitest';
import {
  LA_LSA_SHERIFFS_URL,
  laLsaSheriffTitle,
  parseLaLsaSheriffsHtml,
} from './la-lsa-sheriffs.ts';
import { cleanRows, rowCarriesContact } from './types.ts';

const SAMPLE_HTML = `<!doctype html><html><body>
<div class="directorist-listing-single__content">
  <h2 class="directorist-listing-title"><a href="https://lsa.org/directory/acadia-parish/">ACADIA PARISH</a></h2>
  <ul class="directorist-listing-single__info__list">
    <li class="directorist-listing-card-text">Sheriff Alex Morgan</li>
    <li class="directorist-listing-card-phone"><a href="tel:5550100">555.010.0100</a></li>
  </ul>
</div>
<div class="directorist-listing-single__content">
  <h2 class="directorist-listing-title"><a href="https://lsa.org/directory/orleans-parish/">ORLEANS PARISH</a></h2>
  <ul class="directorist-listing-single__info__list">
    <li class="directorist-listing-card-text">Jordan Ellis</li>
  </ul>
</div>
<div class="directorist-listing-single__content">
  <h2 class="directorist-listing-title"><a href="https://lsa.org/directory/caddo-parish/">CADDO PARISH</a></h2>
  <ul class="directorist-listing-single__info__list">
    <li class="directorist-listing-card-text">Sheriff Vacant</li>
  </ul>
</div>
</body></html>`;

describe('la-lsa-sheriffs', () => {
  it('parses sitting parish sheriffs with or without Sheriff prefix and strips phone numbers', () => {
    const parsed = parseLaLsaSheriffsHtml(SAMPLE_HTML, {
      sourceUrl: LA_LSA_SHERIFFS_URL,
      readOn: '2026-12-23',
    });
    expect(parsed).not.toBeNull();
    expect(parsed?.rows).toHaveLength(2);
    expect(parsed?.rows[0]?.unit.name).toBe('Acadia Parish');
    expect(parsed?.rows[0]?.holder?.full).toBe('Alex Morgan');
    expect(parsed?.rows[1]?.unit.name).toBe('Orleans Parish');
    expect(parsed?.rows[1]?.holder?.full).toBe('Jordan Ellis');
    expect(parsed?.unread).toContain('Caddo Parish | non_sitting');
    const clean = cleanRows(parsed?.rows ?? []);
    expect(clean.droppedContact).toBe(0);
    expect(clean.rows.every((row) => !rowCarriesContact(row))).toBe(true);
  });

  it('maps canonical Louisiana sheriff titles and rejects empty HTML', () => {
    expect(laLsaSheriffTitle('Orleans Parish', 'Sheriff')).toBe('Orleans Parish Sheriff');
    expect(laLsaSheriffTitle('Orleans Parish', 'Clerk')).toBeNull();
    expect(
      parseLaLsaSheriffsHtml('<div>none</div>', {
        sourceUrl: LA_LSA_SHERIFFS_URL,
        readOn: '2026-12-23',
      }),
    ).toBeNull();
  });
});
