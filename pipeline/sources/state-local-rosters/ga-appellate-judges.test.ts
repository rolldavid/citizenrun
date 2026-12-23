import { describe, expect, it } from 'vitest';
import {
  GA_APPEALS_URL,
  GA_SUPREME_URL,
  parseGaAppealsHtml,
  parseGaSupremeHtml,
} from './ga-appellate-judges.ts';

describe('ga-appellate-judges', () => {
  it('parses Georgia Supreme Court all-caps links into normalized names', () => {
    const html = `
      <html><body>
        <a href="/court-information/biographies/justice-avery-s-d-mercer/">AVERY S.D. MERCER</a>
        <a href="/court-information/biographies/justice-claire-mcmillan/">CLAIRE MCMILLAN</a>
      </body></html>
    `;
    const result = parseGaSupremeHtml(html, { sourceUrl: GA_SUPREME_URL, readOn: '2026-12-22' });
    expect(result?.rows).toHaveLength(2);
    expect(result?.rows.map((r) => [r.officeTitle, r.holder?.full])).toEqual([
      ['Justice of the Supreme Court of Georgia', 'Avery S. D. Mercer'],
      ['Justice of the Supreme Court of Georgia', 'Claire McMillan'],
    ]);
  });

  it('parses Georgia Court of Appeals figure captions', () => {
    const html = `
      <html><body>
        <figure class="wp-block-image">
          <a href="https://www.gaappeals.gov/jordan-hale/"><img alt="Jordan Hale" /></a>
          <figcaption class="wp-element-caption">Jordan Hale</figcaption>
        </figure>
        <figure class="wp-block-image">
          <a href="https://www.gaappeals.gov/robin-kessler-iii/"><img alt="Robin Kessler III" /></a>
          <figcaption class="wp-element-caption">Robin Kessler III</figcaption>
        </figure>
      </body></html>
    `;
    const result = parseGaAppealsHtml(html, { sourceUrl: GA_APPEALS_URL, readOn: '2026-12-22' });
    expect(result?.rows).toHaveLength(2);
    expect(result?.rows.map((r) => [r.officeTitle, r.holder?.full])).toEqual([
      ['Judge of the Court of Appeals of Georgia', 'Jordan Hale'],
      ['Judge of the Court of Appeals of Georgia', 'Robin Kessler III'],
    ]);
  });
});
