import { describe, expect, it } from 'vitest';
import { parseTnDistrictAttorneyHtml, tnTndagcAttorneyTitle } from './tn-tndagc-attorneys.ts';
import { cleanRows, rowCarriesContact } from './types.ts';

const TITLE_HTML = `<!doctype html><html><head>
<title>1st Judicial District | Alex Morgan</title>
</head><body><p>Phone: 555-010-8000</p></body></html>`;

const HEADING_FALLBACK_HTML = `<!doctype html><html><head>
<title>3rd Judicial District |</title>
</head><body>
<h1>DISTRICT 3</h1>
<h1>DISTRICT ATTORNEY</h1>
<h1>Jordan R. Ellis</h1>
<h1>Contact Us</h1>
</body></html>`;

describe('tn-tndagc-attorneys', () => {
  it('parses sitting District Attorneys General from page title and heading fallback', () => {
    const first = parseTnDistrictAttorneyHtml(TITLE_HTML, 1, {
      sourceUrl: 'https://tennesseeda.gov/district-1/',
      readOn: '2026-12-23',
    });
    expect(first?.row?.holder?.full).toBe('Alex Morgan');
    expect(first?.row?.officeTitle).toBe('District Attorney General, Judicial District 1');
    expect(first?.row?.seat).toBe('Judicial District 1');

    const third = parseTnDistrictAttorneyHtml(HEADING_FALLBACK_HTML, 3, {
      sourceUrl: 'https://tennesseeda.gov/district-3/',
      readOn: '2026-12-23',
    });
    expect(third?.row?.holder?.full).toBe('Jordan R. Ellis');
    expect(third?.row?.officeTitle).toBe('District Attorney General, Judicial District 3');

    const clean = cleanRows([first?.row, third?.row].filter((r) => r !== null && r !== undefined));
    expect(clean.droppedContact).toBe(0);
    expect(clean.rows.every((row) => !rowCarriesContact(row))).toBe(true);
  });

  it('maps canonical Tennessee District Attorney General titles and rejects mismatched districts', () => {
    expect(
      tnTndagcAttorneyTitle('Tennessee', 'District Attorney General, Judicial District 16'),
    ).toBe('District Attorney General, Judicial District 16');
    expect(
      tnTndagcAttorneyTitle('Tennessee', 'District Attorney General, Judicial District 99'),
    ).toBeNull();
    const mismatch = parseTnDistrictAttorneyHtml(TITLE_HTML, 5, {
      sourceUrl: 'https://tennesseeda.gov/district-5/',
      readOn: '2026-12-23',
    });
    expect(mismatch?.row).toBeNull();
    expect(mismatch?.unread).toBe('district_5 | mismatched_title_district:1');
  });
});
