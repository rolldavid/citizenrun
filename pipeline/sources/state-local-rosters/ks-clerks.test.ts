import { describe, expect, it } from 'vitest';
import {
  KS_CLERKS_URL,
  KS_COUNTY_CLERKS,
  kansasCountyClerkTitle,
  parseKansasCountyClerks,
} from './ks-clerks.ts';

const SAMPLE_HTML = `<!DOCTYPE html>
<html lang="en">
<body>
<table id="gvElectionOfficers">
  <tr>
    <th>COUNTY</th><th>OFFICER</th><th>EMAIL</th><th>HOURS</th>
    <th>PHONE</th><th>FAX</th><th>ADDRESS 1</th><th>ADDRESS 2</th>
    <th>CITY</th><th>STATE</th><th>ZIP</th>
  </tr>
  <tr>
    <td>Allen</td><td>Alex Fixture</td><td>clerk@example.ks.gov</td><td>8:00-5:00</td>
    <td>(620) 555-0100</td><td>(620) 555-0101</td><td>100 Main St</td><td></td>
    <td>Iola</td><td>KS</td><td>66749</td>
  </tr>
  <tr>
    <td>Greeley</td><td>Blair Fixture, Jr.</td><td>clerk@greeley.example.gov</td><td>8:00-5:00</td>
    <td>(620) 555-0102</td><td>(620) 555-0103</td><td>200 Broadway</td><td></td>
    <td>Tribune</td><td>KS</td><td>67879</td>
  </tr>
  <tr>
    <td>Hodgeman</td><td>VACANT</td><td>clerk@hodgeman.example.gov</td><td>8:00-5:00</td>
    <td>(620) 555-0104</td><td>(620) 555-0105</td><td>500 Main St</td><td></td>
    <td>Jetmore</td><td>KS</td><td>67854</td>
  </tr>
  <tr>
    <td>Johnson</td><td>Casey Fixture</td><td>election@johnson.example.gov</td><td>8:00-5:00</td>
    <td>(913) 555-0106</td><td>(913) 555-0107</td><td>2101 E Kansas City Rd</td><td></td>
    <td>Olathe</td><td>KS</td><td>66061</td>
  </tr>
  <tr>
    <td>Sedgwick</td><td>Devon Fixture</td><td>election@sedgwick.example.gov</td><td>8:00-5:00</td>
    <td>(316) 555-0108</td><td>(316) 555-0109</td><td>510 N Main</td><td></td>
    <td>Wichita</td><td>KS</td><td>67203</td>
  </tr>
  <tr>
    <td>Shawnee</td><td>Erin Fixture</td><td>election@shawnee.example.gov</td><td>8:00-5:00</td>
    <td>(785) 555-0110</td><td>(785) 555-0111</td><td>3420 SW Van Buren</td><td></td>
    <td>Topeka</td><td>KS</td><td>66611</td>
  </tr>
  <tr>
    <td>Wyandotte</td><td>Finley Fixture</td><td>election@wyandotte.example.gov</td><td>8:00-5:00</td>
    <td>(913) 555-0112</td><td>(913) 555-0113</td><td>850 State Ave</td><td></td>
    <td>Kansas City</td><td>KS</td><td>66101</td>
  </tr>
  <tr>
    <td>Anderson</td><td>Interim Gray Fixture</td><td>clerk@anderson.example.gov</td><td>8:00-5:00</td>
    <td>(785) 555-0114</td><td>(785) 555-0115</td><td>100 E 4th Ave</td><td></td>
    <td>Garnett</td><td>KS</td><td>66032</td>
  </tr>
  <tr>
    <td>Barton</td><td>Harper Fixture</td><td>clerk@barton.example.gov</td><td>8:00-5:00</td>
    <td>(620) 555-0116</td><td>(620) 555-0117</td><td>1400 Main St</td><td></td>
    <td>Great Bend</td><td>KS</td><td>67530</td>
  </tr>
</table>
</body>
</html>`;

describe('ks-clerks', () => {
  it('parses sitting elected county clerks, drops appointed commissioner counties and vacancies, and retains zero contact data', () => {
    const result = parseKansasCountyClerks(SAMPLE_HTML, '2026-12-22');
    expect(result.kind).toBe('ok');
    if (result.kind !== 'ok') return;

    expect(result.directory).toBe(KS_COUNTY_CLERKS.key);
    expect(result.counts.documents).toBe(1);
    expect(result.counts.droppedContact).toBe(0);
    expect(result.counts.unread).toBe(0);
    expect(result.rows).toHaveLength(3);

    expect(result.rows.map((r) => r.unit.name)).toEqual([
      'Allen County',
      'Barton County',
      'Greeley County',
    ]);

    const allen = result.rows[0];
    expect(allen?.unit).toEqual({
      state: 'KS',
      name: 'Allen County',
      kind: 'county',
      county: null,
    });
    expect(allen?.officeTitle).toBe('County Clerk');
    expect(allen?.holder?.full).toBe('Alex Fixture');
    expect(allen?.selection).toBe('elected');
    expect(allen?.sourceUrl).toBe(KS_CLERKS_URL);

    const greeley = result.rows[2];
    expect(greeley?.holder?.full).toBe('Blair Fixture, Jr.');
    expect(greeley?.holder?.suffix).toBe('jr');

    for (const row of result.rows) {
      expect(row.quote).not.toMatch(/@|555-|Main St|Broadway/iu);
    }
  });

  it('maps canonical Kansas county clerk titles accurately', () => {
    expect(kansasCountyClerkTitle('Allen County', 'County Clerk')).toBe('Allen County Clerk');
    expect(kansasCountyClerkTitle('Greeley County', 'County Clerk')).toBe('Greeley County Clerk');
    expect(kansasCountyClerkTitle('Allen County', 'County Treasurer')).toBeNull();
    expect(kansasCountyClerkTitle('Allen', 'County Clerk')).toBeNull();
  });

  it('returns format error when table header or data is absent', () => {
    const empty = parseKansasCountyClerks('<html><body><p>Empty</p></body></html>', '2026-12-22');
    expect(empty.kind).toBe('format');
  });
});
