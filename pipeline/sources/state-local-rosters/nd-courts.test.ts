import { describe, expect, it } from 'vitest';
import {
  ND_COURTS_OFFICERS,
  northDakotaCourtOfficerTitle,
  parseNorthDakotaCountyPage,
  parseNorthDakotaCourtLocationsIndex,
} from './nd-courts.ts';

const SAMPLE_INDEX_HTML = `<!DOCTYPE html>
<html lang="en">
<body>
  <select id="courtLocations">
    <option value="">Select a county</option>
    <option value="/court-locations/burleigh-county">Burleigh County</option>
    <option value="/court-locations/morton-county">Morton County</option>
  </select>
</body>
</html>`;

const SAMPLE_MORTON_HTML = `<!DOCTYPE html>
<html lang="en">
<body>
  <div class="row">
    <div class="col-md-12">
      <p><a href="/alex-fixture">Alex Fixture</a>- Clerk of District Court</p>
      <p><a href="/blair-fixture">Blair Fixture</a>- Court Recorder</p>
      <p><a href="/casey-fixture">Casey Fixture</a>- Auditor</p>
      <p><a href="/devon-fixture">Devon Fixture</a>- Treasurer</p>
      <p><a href="/erin-fixture">Erin Fixture</a>- Sheriff</p>
      <p><a href="/finley-fixture">Finley Fixture</a>- State&#39;s Attorney</p>
      <p><a href="/gray-fixture">Gray Fixture</a>- Recorder</p>
      <p><a href="/harper-fixture">Harper Fixture</a>- Auditor/Treasurer</p>
      <p><strong>Phone:</strong> (701) 555-0100</p>
      <p><strong>Address:</strong> 210 Main Ave NW, Mandan, ND 58554</p>
    </div>
  </div>
</body>
</html>`;

describe('nd-courts', () => {
  it('extracts sorted North Dakota county courthouse page URLs from the Court Locations index', () => {
    const targets = parseNorthDakotaCourtLocationsIndex(SAMPLE_INDEX_HTML);
    expect(targets).toEqual([
      {
        countyName: 'Burleigh County',
        url: 'https://www.ndcourts.gov/court-locations/burleigh-county',
      },
      {
        countyName: 'Morton County',
        url: 'https://www.ndcourts.gov/court-locations/morton-county',
      },
    ]);
  });

  it('parses unambiguous single-office elected county officers and skips court staff and combined offices', () => {
    const result = parseNorthDakotaCountyPage(
      SAMPLE_MORTON_HTML,
      'Morton County',
      'https://www.ndcourts.gov/court-locations/morton-county',
      '2026-12-22',
    );
    expect(result.unread).toBe(0);
    expect(result.rows).toHaveLength(5);

    expect(result.rows.map((r) => [r.officeTitle, r.holder?.full])).toEqual([
      ['Auditor', 'Casey Fixture'],
      ['Treasurer', 'Devon Fixture'],
      ['Sheriff', 'Erin Fixture'],
      ["State's Attorney", 'Finley Fixture'],
      ['Recorder', 'Gray Fixture'],
    ]);

    for (const row of result.rows) {
      expect(row.directory).toBe(ND_COURTS_OFFICERS.key);
      expect(row.unit).toEqual({
        state: 'ND',
        name: 'Morton County',
        kind: 'county',
        county: null,
      });
      expect(row.quote).not.toMatch(/555-|Main Ave|Mandan/iu);
    }
  });

  it('maps canonical North Dakota county officer titles accurately', () => {
    expect(northDakotaCourtOfficerTitle('Morton County', 'Sheriff')).toBe('Morton County Sheriff');
    expect(northDakotaCourtOfficerTitle('Morton County', "State's Attorney")).toBe(
      "Morton County State's Attorney",
    );
    expect(northDakotaCourtOfficerTitle('Morton County', 'Auditor')).toBe('Morton County Auditor');
    expect(northDakotaCourtOfficerTitle('Morton County', 'Treasurer')).toBe(
      'Morton County Treasurer',
    );
    expect(northDakotaCourtOfficerTitle('Morton County', 'Recorder')).toBe(
      'Morton County Recorder',
    );
    expect(northDakotaCourtOfficerTitle('Morton County', 'Court Recorder')).toBeNull();
    expect(northDakotaCourtOfficerTitle('Morton County', 'Auditor/Treasurer')).toBeNull();
  });

  it('holds unverified post-handover courthouse rows across Jan 1, Apr 1, and May 1 while accepting winner-confirmed rows', () => {
    const url = 'https://www.ndcourts.gov/court-locations/morton-county';
    // Jan 4: Sheriff, State's Attorney, and Recorder turned over Jan 1 -> held; Auditor (Apr 1) and Treasurer (May 1) stay.
    const jan4 = parseNorthDakotaCountyPage(SAMPLE_MORTON_HTML, 'Morton County', url, '2027-01-04');
    expect(jan4.heldPostHandover).toBe(3);
    expect(jan4.rows.map((r) => r.officeTitle)).toEqual(['Auditor', 'Treasurer']);

    // Jan 4 with certified winner verification: confirmed Sheriff stays while unconfirmed State's Attorney and Recorder stay held.
    const jan4Verified = parseNorthDakotaCountyPage(
      SAMPLE_MORTON_HTML,
      'Morton County',
      url,
      '2027-01-04',
      {
        winners: [
          { county: 'Morton County', officeTitle: 'County Sheriff', winnerName: 'Erin Fixture' },
          {
            county: 'Morton County',
            officeTitle: "County State's Attorney",
            winnerName: 'New Winner',
          },
        ],
      },
    );
    expect(jan4Verified.rows.map((r) => r.officeTitle)).toEqual([
      'Auditor',
      'Treasurer',
      'Sheriff',
    ]);

    // Apr 2: Auditor is also held; only Treasurer remains until May 1.
    const apr2 = parseNorthDakotaCountyPage(SAMPLE_MORTON_HTML, 'Morton County', url, '2027-04-02');
    expect(apr2.rows.map((r) => r.officeTitle)).toEqual(['Treasurer']);

    // May 2: all five offices have turned over.
    const may2 = parseNorthDakotaCountyPage(SAMPLE_MORTON_HTML, 'Morton County', url, '2027-05-02');
    expect(may2.rows).toEqual([]);
    expect(may2.heldPostHandover).toBe(5);
  });
});
