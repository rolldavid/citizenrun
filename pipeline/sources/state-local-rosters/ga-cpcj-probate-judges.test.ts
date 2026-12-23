import { describe, expect, it } from 'vitest';
import {
  gaCpcjProbateJudgeTitle,
  normalizeGaCounty,
  parseGaProbateCourtHtml,
  parseGaProbateListingJson,
} from './ga-cpcj-probate-judges.ts';
import { cleanRows, rowCarriesContact } from './types.ts';

const SAMPLE_COURT_HTML = `<!doctype html><html><body>
<div data-name="entity_field_field_judge_s_name">
  <div class="drts-entity-field-label">Judge's Name:</div>
  <div class="drts-entity-field-value">Judge Alex Morgan</div>
</div>
<div data-name="entity_field_field_phone">
  <div class="drts-entity-field-value">555-010-4000</div>
</div>
</body></html>`;

describe('ga-cpcj-probate-judges', () => {
  it('filters listing JSON to gaprobate.gov and normalizes consolidated Georgia counties', () => {
    const items = parseGaProbateListingJson([
      {
        title: { rendered: 'Athens-Clarke County Probate Court' },
        link: 'https://gaprobate.gov/probate_courts/athens-clarke-county-probate-court/',
      },
      {
        title: { rendered: 'Macon-Bibb County Probate Court' },
        link: 'https://gaprobate.gov/probate_courts/macon-bibb-county-probate-court/',
      },
      {
        title: { rendered: 'External Court' },
        link: 'https://other.invalid/probate_courts/fake/',
      },
    ]);
    expect(items).toEqual([
      {
        county: 'Clarke County',
        url: 'https://gaprobate.gov/probate_courts/athens-clarke-county-probate-court/',
      },
      {
        county: 'Bibb County',
        url: 'https://gaprobate.gov/probate_courts/macon-bibb-county-probate-court/',
      },
    ]);
    expect(normalizeGaCounty('Augusta-Richmond County Probate Court')).toBe('Richmond County');
    expect(normalizeGaCounty('DeKalb County Probate Court')).toBe('DeKalb County');
  });

  it('parses a sitting Probate Court Judge with zero contact data and maps canonical titles', () => {
    const parsed = parseGaProbateCourtHtml(SAMPLE_COURT_HTML, 'Appling County', {
      sourceUrl: 'https://gaprobate.gov/probate_courts/appling-county-probate-court/',
      readOn: '2026-12-23',
    });
    expect(parsed?.row).not.toBeNull();
    expect(parsed?.row?.holder?.full).toBe('Alex Morgan');
    expect(parsed?.row?.unit.name).toBe('Appling County');
    const clean = cleanRows(parsed?.row ? [parsed.row] : []);
    expect(clean.droppedContact).toBe(0);
    expect(clean.rows.every((row) => !rowCarriesContact(row))).toBe(true);
    expect(gaCpcjProbateJudgeTitle('Appling County', 'Probate Judge')).toBe(
      'Judge of the Probate Court of Appling County',
    );
    expect(gaCpcjProbateJudgeTitle('Appling County', 'Sheriff')).toBeNull();
  });
});
