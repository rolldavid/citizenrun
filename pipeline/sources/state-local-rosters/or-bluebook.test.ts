import { describe, expect, it } from 'vitest';
import {
  OR_BLUEBOOK_COUNTIES,
  officialOrCountyUrl,
  oregonBlueBookTitle,
  parseOregonBlueBookCountyPage,
  parseOregonBlueBookIndex,
} from './or-bluebook.ts';

const SAMPLE_INDEX_HTML = `<!DOCTYPE html>
<html lang="en">
<body>
  <select id="counties">
    <option value="">Select a County</option>
    <option value="baker.aspx">Baker County</option>
    <option value="gilliam.aspx">Gilliam County</option>
    <option value="multnomah.aspx">Multnomah County</option>
  </select>
</body>
</html>`;

const SAMPLE_BAKER_HTML = `<!DOCTYPE html>
<html lang="en">
<body>
  <h2>Contact</h2>
  <p>
    County Seat: 100 Main St., Baker City 97814<br>
    Phone: 541-555-0100<br>
    Email: <a href="mailto:clerk@example.or.gov">clerk@example.or.gov</a><br>
    Web: <a href="https://www.bakercountyor.gov/departments">bakercountyor.gov</a>
  </p>
  <h2>County Officials</h2>
  <p>
    Commissioners: Chair Alex Fixture (2031), Blair Fixture (2029);
    County Administrator Casey Fixture;
    Assessor Devon Fixture (2029);
    Clerk Erin Fixture (2031);
    District Attorney Finley Fixture (2029);
    Justice of the Peace Gray Fixture (2031);
    Sheriff Harper O’Don¬nell (2029);
    Surveyor Jordan Han¬ley (2029);
    Treasurer Morgan Fixture-Smith (2029)
  </p>
</body>
</html>`;

const SAMPLE_GILLIAM_HTML = `<!DOCTYPE html>
<html lang="en">
<body>
  <h2>Contact</h2>
  <p>
    Web: <a href="https://gilliamcountyor.gov/">gilliamcountyor.gov</a>
  </p>
  <h2>County Officials</h2>
  <p>
    County Court: Judge Parker Fixture (2031); Quinn Fixture (2031);
    Assessor Riley Fixture;
    Clerk Skyler Fixture (2025);
    Sheriff Taylor Fixture (2031)
  </p>
</body>
</html>`;

const SAMPLE_CHARTER_HTML = `<!DOCTYPE html>
<html lang="en">
<body>
  <h2>Contact</h2>
  <p>
    Web: <a href="https://www.washingtoncountyor.gov/">washingtoncountyor.gov</a>
  </p>
  <h2>County Officials</h2>
  <p>
    Commissioners: Chair Avery Fixture (2031);
    vacant (2029), Bailey (Bea) Fixture (2029), Casey Fixture (2029) [resigned, new person in January];
    Auditor Dana Fixture (2031);
    Counsel Ellis Fixture (2030);
    Justices of the Peace Finley Fixture (2031) &amp; Gray Fixture (2031);
    Treasurer Harper Fixture (2029))
  </p>
</body>
</html>`;

describe('or-bluebook', () => {
  it('extracts sorted Oregon county page targets from the Blue Book index dropdown', () => {
    const targets = parseOregonBlueBookIndex(SAMPLE_INDEX_HTML);
    expect(targets).toEqual([
      {
        countyName: 'Baker County',
        url: 'https://sos.oregon.gov/blue-book/government/Pages/baker.aspx',
      },
      {
        countyName: 'Gilliam County',
        url: 'https://sos.oregon.gov/blue-book/government/Pages/gilliam.aspx',
      },
      {
        countyName: 'Multnomah County',
        url: 'https://sos.oregon.gov/blue-book/government/Pages/multnomah.aspx',
      },
    ]);
  });

  it('parses county websites and sitting elected officers while cleaning soft hyphens and dropping appointed or expired entries', () => {
    const baker = parseOregonBlueBookCountyPage(
      SAMPLE_BAKER_HTML,
      'Baker County',
      'https://sos.oregon.gov/blue-book/government/Pages/baker.aspx',
      '2026-12-22',
    );
    expect(baker.unread).toBe(0);

    const websiteRow = baker.rows.find((r) => r.officeTitle === null);
    expect(websiteRow?.unitSite).toBe('https://www.bakercountyor.gov/');
    expect(websiteRow?.directory).toBe(OR_BLUEBOOK_COUNTIES.key);

    const officerRows = baker.rows.filter((r) => r.officeTitle !== null);
    expect(officerRows.map((r) => r.officeTitle)).toEqual([
      'County Commissioner',
      'County Commissioner',
      'Assessor',
      'Clerk',
      'District Attorney',
      'Justice of the Peace',
      'Sheriff',
      'Surveyor',
      'Treasurer',
    ]);
    expect(officerRows.find((r) => r.officeTitle === 'Sheriff')?.holder?.full).toBe(
      'Harper O’Donnell',
    );
    expect(officerRows.find((r) => r.officeTitle === 'Surveyor')?.holder?.full).toBe(
      'Jordan Hanley',
    );
    expect(officerRows.find((r) => r.officeTitle === 'Justice of the Peace')?.holder?.full).toBe(
      'Gray Fixture',
    );
    expect(officerRows.find((r) => r.officeTitle === 'Treasurer')?.holder?.full).toBe(
      'Morgan Fixture-Smith',
    );
    expect(officerRows.find((r) => r.officeTitle === 'Clerk')?.termEnd).toBe('2031');

    for (const row of baker.rows) {
      expect(row.quote).not.toMatch(/@|555-|Main St/iu);
    }

    const gilliam = parseOregonBlueBookCountyPage(
      SAMPLE_GILLIAM_HTML,
      'Gilliam County',
      'https://sos.oregon.gov/blue-book/government/Pages/gilliam.aspx',
      '2026-12-22',
    );
    const gilliamOfficers = gilliam.rows.filter((r) => r.officeTitle !== null);
    // Appointed Assessor (no year) and expired Clerk (2025) must be skipped.
    expect(gilliamOfficers.map((r) => [r.officeTitle, r.holder?.full])).toEqual([
      ['County Judge', 'Parker Fixture'],
      ['County Commissioner', 'Quinn Fixture'],
      ['Sheriff', 'Taylor Fixture'],
    ]);

    const charter = parseOregonBlueBookCountyPage(
      SAMPLE_CHARTER_HTML,
      'Washington County',
      'https://sos.oregon.gov/blue-book/government/Pages/washington.aspx',
      '2026-12-22',
    );
    const charterOfficers = charter.rows.filter((r) => r.officeTitle !== null);
    // Vacant and resigned commissioners are skipped; Auditor, Counsel, both Justices of the Peace,
    // parenthesized nickname, and double closing paren on Treasurer are parsed cleanly.
    expect(charterOfficers.map((r) => [r.officeTitle, r.holder?.full, r.termEnd])).toEqual([
      ['County Commissioner', 'Avery Fixture', '2031'],
      ['County Commissioner', 'Bailey (Bea) Fixture', '2029'],
      ['Auditor', 'Dana Fixture', '2031'],
      ['Legal Counsel', 'Ellis Fixture', '2030'],
      ['Justice of the Peace', 'Finley Fixture', '2031'],
      ['Justice of the Peace', 'Gray Fixture', '2031'],
      ['Treasurer', 'Harper Fixture', '2029'],
    ]);
  });

  it('maps canonical Oregon county officer titles and filters non-county URLs', () => {
    expect(oregonBlueBookTitle('Baker County', 'County Commissioner')).toBe(
      'Baker County Board of Commissioners',
    );
    expect(oregonBlueBookTitle('Gilliam County', 'County Commissioner')).toBe(
      'Gilliam County Court, Commissioners',
    );
    expect(oregonBlueBookTitle('Baker County', 'Sheriff')).toBe('Baker County Sheriff');
    expect(oregonBlueBookTitle('Baker County', 'District Attorney')).toBe(
      'Baker County District Attorney',
    );
    expect(oregonBlueBookTitle('Gilliam County', 'County Judge')).toBe('Gilliam County Judge');
    expect(oregonBlueBookTitle('Baker County', 'Surveyor')).toBe('Baker County Surveyor');
    expect(oregonBlueBookTitle('Multnomah County', 'Auditor')).toBe('Multnomah County Auditor');
    expect(oregonBlueBookTitle('Baker County', 'Justice of the Peace')).toBe(
      'Baker County Justice of the Peace',
    );
    expect(oregonBlueBookTitle('Josephine County', 'Legal Counsel')).toBe(
      'Josephine County Legal Counsel',
    );
    expect(oregonBlueBookTitle('Baker County', 'County Administrator')).toBeNull();

    expect(officialOrCountyUrl('https://www.bakercountyor.gov/clerk')).toBe(
      'https://www.bakercountyor.gov/',
    );
    expect(officialOrCountyUrl('https://sos.oregon.gov/blue-book')).toBeNull();
    expect(officialOrCountyUrl('https://facebook.com/bakercounty')).toBeNull();
  });

  it('holds incoming 2027 officers (both 4-year 2031 terms and 2-year 2029 new/Nov-winner terms) until January 4, 2027', () => {
    const deschutesHtml = `<!DOCTYPE html>
<html lang="en">
<body>
  <h2>County Officials</h2>
  <p>
    Commissioners: Chair Avery Incumbent (2029), Bailey TwoYearNew (2029), Casey TwoYearWinner (2029),
    Devon FourYearNew (2031), Ellis FourYearWinner (2031);
    Clerk Finley IncomingClerk (2031);
    Sheriff Gray SittingSheriff (2029)
  </p>
</body>
</html>`;
    const parsedBefore = parseOregonBlueBookCountyPage(
      deschutesHtml,
      'Deschutes County',
      'https://sos.oregon.gov/blue-book/government/Pages/deschutes.aspx',
      '2026-12-27',
      {
        previousHoldersByCounty: new Map([
          ['deschutes county', new Set(['avery incumbent', 'gray sittingSheriff'.toLowerCase()])],
        ]),
        novWinnersByCounty: new Map([['deschutes county', new Set(['casey twoyearwinner'])]]),
      },
    );
    const byName = new Map(
      parsedBefore.rows
        .filter((r) => r.holder !== null)
        .map((r) => [r.holder?.full ?? '', r.termStart]),
    );
    // Returning sitting incumbents stay current (termStart null).
    expect(byName.get('Avery Incumbent')).toBeNull();
    expect(byName.get('Gray SittingSheriff')).toBeNull();
    // 4-year terms ending 2031 (both commissioners and single offices) are held until 2027-01-04.
    expect(byName.get('Devon FourYearNew')).toBe('2027-01-04');
    expect(byName.get('Ellis FourYearWinner')).toBe('2027-01-04');
    expect(byName.get('Finley IncomingClerk')).toBe('2027-01-04');
    // 2-year terms ending 2029 that are new since the last read OR won in Nov 2026 are also held until 2027-01-04.
    expect(byName.get('Bailey TwoYearNew')).toBe('2027-01-04');
    expect(byName.get('Casey TwoYearWinner')).toBe('2027-01-04');

    // On January 4, 2027, handover has arrived and nobody is held back.
    const parsedOnJan4 = parseOregonBlueBookCountyPage(
      deschutesHtml,
      'Deschutes County',
      'https://sos.oregon.gov/blue-book/government/Pages/deschutes.aspx',
      '2027-01-04',
      {
        previousHoldersByCounty: new Map([['deschutes county', new Set(['avery incumbent'])]]),
        novWinnersByCounty: new Map([['deschutes county', new Set(['casey twoyearwinner'])]]),
      },
    );
    for (const row of parsedOnJan4.rows.filter((r) => r.holder !== null)) {
      expect(row.termStart).toBeNull();
    }
  });
});
