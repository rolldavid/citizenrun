import { describe, expect, it } from 'vitest';
import {
  IL_CORONERS_MIN_COUNTIES,
  IL_CORONERS_ROSTER,
  IL_CORONERS_ROSTER_URL,
  ilCoronerTitle,
  parseIlCoronersRosterHtml,
} from './il-coroners.ts';

describe('il-coroners', () => {
  it('builds canonical Illinois county coroner titles and excludes appointed Cook County Medical Examiner', () => {
    expect(IL_CORONERS_ROSTER.key).toBe('il-icmea-coroners');
    expect(IL_CORONERS_MIN_COUNTIES).toBe(85);
    expect(ilCoronerTitle('Adams County', 'Coroner')).toBe('Adams County Coroner');
    expect(ilCoronerTitle('De Witt County', 'Coroner')).toBe('De Witt County Coroner');
    expect(ilCoronerTitle('Cook County', 'Coroner')).toBeNull();
    expect(ilCoronerTitle('Adams County', 'Sheriff')).toBeNull();
  });

  it('parses coroner name and county lines, strips addresses/phones/district labels, and rejects duplicate county conflicts', () => {
    const html = `
      <html>
        <body>
          <main>
            <h1>Illinois Coroners Roster</h1>
            <p>
              Jordan Avery<br>
              Adams County Coroner<br>
              District 4 Member<br>
              123 Home Lane, Quincy, IL 62301<br>
              217-555-0101<br>
              coroner@example.test
            </p>
            <p>
              Morgan Ellis<br>
              DeWitt County Coroner<br>
              100 Example Ave, Exampletown, IL 00000
            </p>
            <p>
              Casey Quinn<br>
              St. Clair County Coroner<br>
              District 8 Member
            </p>
            <p>
              Taylor Brooks<br>
              Cook County Coroner
            </p>
            <p>
              Robin Harper<br>
              Champaign County Coroner
            </p>
            <p>
              Drew Parker<br>
              Champaign County Coroner
            </p>
          </main>
        </body>
      </html>
    `;
    const parsed = parseIlCoronersRosterHtml(html, {
      sourceUrl: IL_CORONERS_ROSTER_URL,
      readOn: '2026-12-30',
    });
    expect(parsed).not.toBeNull();
    expect(parsed?.countyCount).toBe(3);
    expect(parsed?.rows.map((r) => [r.unit.name, r.officeTitle, r.holder?.full])).toEqual([
      ['Adams County', 'Coroner', 'Jordan Avery'],
      ['De Witt County', 'Coroner', 'Morgan Ellis'],
      ['St. Clair County', 'Coroner', 'Casey Quinn'],
    ]);
    // Duplicate county conflict (Champaign) is refused and logged in unread.
    expect(parsed?.unread).toContain('Champaign County | duplicate_county_conflict');
    // Zero private home addresses, phones, emails, or District N Member labels stored.
    expect(JSON.stringify(parsed?.rows)).not.toMatch(
      /123 Home|100 Example|217-555|example\.test|District 4|District 8|Cook County/u,
    );
  });
});
