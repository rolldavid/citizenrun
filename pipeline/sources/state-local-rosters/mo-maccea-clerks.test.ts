import { describe, expect, it } from 'vitest';
import {
  MO_MACCEA_CLERKS_URL,
  moMacceaClerkTitle,
  parseMoMacceaClerksHtml,
} from './mo-maccea-clerks.ts';
import { cleanRows, rowCarriesContact } from './types.ts';

const SAMPLE_HTML = `<!doctype html><html><body>
<p><a href="https://example.invalid"><strong><u>Adair County</u></strong></a></p>
<p>Alex Morgan, County Clerk<br>100 Main St<br>Example, MO 63501<br>(555) 010-2000</p>
<p><strong>De Kalb County</strong></p>
<p>Jordan Ellis, County Clerk 200 Oak Ave<br>Example, MO 64469</p>
<p><strong>Boone County</strong></p>
<p>Interim Clerk, County Clerk<br>300 Elm St</p>
</body></html>`;

describe('mo-maccea-clerks', () => {
  it('parses sitting county clerks, normalizes county names, and strips contact lines', () => {
    const parsed = parseMoMacceaClerksHtml(SAMPLE_HTML, {
      sourceUrl: MO_MACCEA_CLERKS_URL,
      readOn: '2026-12-23',
    });
    expect(parsed).not.toBeNull();
    expect(parsed?.rows).toHaveLength(2);
    expect(parsed?.rows[0]?.unit.name).toBe('Adair County');
    expect(parsed?.rows[0]?.holder?.full).toBe('Alex Morgan');
    expect(parsed?.rows[1]?.unit.name).toBe('DeKalb County');
    expect(parsed?.rows[1]?.holder?.full).toBe('Jordan Ellis');
    expect(parsed?.unread).toContain('Boone County | non_sitting');
    const clean = cleanRows(parsed?.rows ?? []);
    expect(clean.droppedContact).toBe(0);
    expect(clean.rows.every((row) => !rowCarriesContact(row))).toBe(true);
  });

  it('maps canonical Missouri clerk titles and rejects invalid dates', () => {
    expect(moMacceaClerkTitle('Adair County', 'Clerk of the County Commission')).toBe(
      'Adair County Clerk of the County Commission',
    );
    expect(moMacceaClerkTitle('Adair County', 'Sheriff')).toBeNull();
    expect(
      parseMoMacceaClerksHtml(SAMPLE_HTML, {
        sourceUrl: MO_MACCEA_CLERKS_URL,
        readOn: 'bad-date',
      }),
    ).toBeNull();
  });
});
