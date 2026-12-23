import { describe, expect, it } from 'vitest';
import { OH_SUPREME_COURT_URL, parseOhSupremeCourtHtml } from './oh-supreme-court.ts';

describe('oh-supreme-court', () => {
  it('extracts Chief Justice and Associate Justices with canonical Ohio titles', () => {
    const html = `
      <html><body>
        <a href="/courts/judicial-system/supreme-court-of-ohio/justices-overview/avery-bennett/">Chief Justice Avery L. Bennett</a>
        <a href="/courts/judicial-system/supreme-court-of-ohio/justices-overview/jordan-harper/">Justice Jordan F. Harper</a>
        <a href="/courts/judicial-system/supreme-court-of-ohio/justices-overview/morgan-ellison/">Justice Morgan R. Ellison</a>
        <a href="/courts/judicial-system/supreme-court-of-ohio/justices-overview/avery-bennett/">Avery L. Bennett</a>
      </body></html>
    `;
    const result = parseOhSupremeCourtHtml(html, {
      sourceUrl: OH_SUPREME_COURT_URL,
      readOn: '2026-12-22',
    });
    expect(result).not.toBeNull();
    expect(result?.rows).toHaveLength(3);
    expect(result?.rows.map((r) => [r.officeTitle, r.holder?.full, r.role])).toEqual([
      ['Chief Justice of the Supreme Court of Ohio', 'Avery L. Bennett', 'Chief Justice'],
      ['Justice of the Supreme Court of Ohio', 'Jordan F. Harper', 'Justice'],
      ['Justice of the Supreme Court of Ohio', 'Morgan R. Ellison', 'Justice'],
    ]);
  });

  it('returns null when no justice links are present', () => {
    expect(
      parseOhSupremeCourtHtml('<html><body>No links</body></html>', {
        sourceUrl: OH_SUPREME_COURT_URL,
        readOn: '2026-12-22',
      }),
    ).toBeNull();
  });
});
