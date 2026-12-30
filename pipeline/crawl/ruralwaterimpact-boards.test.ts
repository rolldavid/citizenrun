import { describe, expect, it } from 'vitest';
import { readBodyPage } from '../crawlers/parsers/bodies/index.ts';
import { rowCarriesContact } from '../sources/state-local-rosters/types.ts';
import {
  classifyRuralWaterPosition,
  extractRuralWaterImpactBoardMembers,
  isRuralWaterImpactPage,
  parseRuralWaterTermEnd,
  toRuralWaterImpactDirectoryRows,
} from './ruralwaterimpact-boards.ts';

const RWI_BOARD_TABLE_HTML = `<!doctype html>
<html>
<head>
  <title>Board of Directors | Cedar Creek Water Supply District</title>
</head>
<body>
  <main class="rwi-content">
    <h1>Board of Directors</h1>
    <table class="rwi-table">
      <tr><th>Name</th><th>Position</th><th>Division</th><th>Term Expires</th></tr>
      <tr><td>Harlan Whitaker</td><td>President</td><td>Division 1</td><td>05/2028</td></tr>
      <tr><td>Marisol Vega</td><td>Vice President</td><td>Division 2</td><td>May 2027</td></tr>
      <tr><td>Kenneth Osei</td><td>Secretary/Treasurer</td><td>At-Large</td><td>12/31/2028</td></tr>
      <tr><td>Nora Lindholm</td><td>Director</td><td>Division 3</td><td>2024-2028</td></tr>
      <tr><td>Vacant</td><td>Director</td><td>Division 4</td><td>2028</td></tr>
      <tr><td>Dale Wrench</td><td>General Manager</td><td></td><td></td></tr>
      <tr><td>Terry Valve</td><td>Chief Water Operator</td><td></td><td></td></tr>
      <tr><td>Linda Invoice</td><td>Office Manager / Billing Clerk</td><td></td><td></td></tr>
      <tr><td>Water District</td><td>Director</td><td></td><td>2028</td></tr>
    </table>
    <h2>District Staff</h2>
    <ul>
      <li>Carl Pipe - Water Operator</li>
      <li>Shelly Desk - Billing Specialist</li>
    </ul>
  </main>
  <footer>Powered by Rural Water Impact | 512-555-0190 | billing@cedarcreekwater.example.invalid</footer>
</body>
</html>`;

const RWI_ABOUT_US_LIST_HTML = `<!doctype html>
<html>
<head><title>About Us | Pine Valley Water District</title></head>
<body>
  <main class="rwi-container">
    <h2>Board of Commissioners</h2>
    <ul>
      <li>Arthur Gallagher - President (Term Expires 2029)</li>
      <li>Simone Patel - Commissioner, Zone 2 (Term Ends 2027)</li>
      <li>Gordon Pump - System Operator</li>
    </ul>
    <h2>Operators and Office Staff</h2>
    <ul>
      <li>Brenda Flow - Plant Operator</li>
      <li>Ray Ledger - Office Manager</li>
    </ul>
  </main>
  <footer>Website by Rural Water Impact</footer>
</body>
</html>`;

describe('ruralwaterimpact-boards', () => {
  it('recognizes RuralWaterImpact hosts, rwi-* classes, and footer credits', () => {
    expect(
      isRuralWaterImpactPage({
        url: 'https://cedarcreek.ruralwaterimpact.com/board-of-directors',
        html: '<main></main>',
      }),
    ).toBe(true);
    expect(
      isRuralWaterImpactPage({
        url: 'https://www.cedarcreekwater.example.org/board-of-directors',
        html: RWI_BOARD_TABLE_HTML,
      }),
    ).toBe(true);
    expect(
      isRuralWaterImpactPage({
        url: 'https://www.generic.example.org/board-of-directors',
        html: '<main><h1>Board of Directors</h1></main>',
      }),
    ).toBe(false);
  });

  it('classifies elected water-district positions and rejects managers, operators, and billing staff', () => {
    expect(classifyRuralWaterPosition('President')).toBe('President');
    expect(classifyRuralWaterPosition('Vice President')).toBe('Vice President');
    expect(classifyRuralWaterPosition('Secretary/Treasurer')).toBe('Secretary/Treasurer');
    expect(classifyRuralWaterPosition('Director')).toBe('Director');
    expect(classifyRuralWaterPosition('Commissioner')).toBe('Commissioner');

    expect(classifyRuralWaterPosition('General Manager')).toBeNull();
    expect(classifyRuralWaterPosition('Water Operator')).toBeNull();
    expect(classifyRuralWaterPosition('Chief Operator')).toBeNull();
    expect(classifyRuralWaterPosition('Office Manager')).toBeNull();
    expect(classifyRuralWaterPosition('Billing Clerk')).toBeNull();
    expect(classifyRuralWaterPosition('Customer Service')).toBeNull();
  });

  it('parses printed RuralWaterImpact term-end dates cleanly', () => {
    expect(parseRuralWaterTermEnd('05/2028')).toBe('2028-05');
    expect(parseRuralWaterTermEnd('May 2027')).toBe('2027-05');
    expect(parseRuralWaterTermEnd('12/31/2028')).toBe('2028-12-31');
    expect(parseRuralWaterTermEnd('2024-2028')).toBe('2028');
    expect(parseRuralWaterTermEnd('June 15, 2029')).toBe('2029-06-15');
  });

  it('extracts board table rosters, rejects staff/operators/non-person phrases, and emits zero-PII rows', () => {
    const result = extractRuralWaterImpactBoardMembers(RWI_BOARD_TABLE_HTML, {
      url: 'https://www.cedarcreekwater.example.org/board-of-directors',
    });
    expect(result.isRuralWaterImpact).toBe(true);
    expect(result.members).toHaveLength(5);
    expect(result.skippedStaff).toBe(3);
    expect(result.skippedNonPerson).toBe(1);

    expect(result.members[0]).toMatchObject({
      holder: { full: 'Harlan Whitaker' },
      position: 'President',
      seat: 'Division 1',
      termEnd: '2028-05',
    });
    expect(result.members[2]).toMatchObject({
      holder: { full: 'Kenneth Osei' },
      position: 'Secretary/Treasurer',
      seat: 'At Large',
      termEnd: '2028-12-31',
    });
    expect(result.members[4]).toMatchObject({
      holder: null,
      position: 'Director',
      seat: 'Division 4',
      vacant: true,
    });

    const rows = toRuralWaterImpactDirectoryRows(result, {
      state: 'TX',
      districtName: 'Cedar Creek Water Supply District',
      county: 'Travis',
      sourceUrl: 'https://www.cedarcreekwater.example.org/board-of-directors',
      readOn: '2026-12-30',
    });
    expect(rows).toHaveLength(5);
    expect(rows.every((r) => !rowCarriesContact(r))).toBe(true);
    expect(rows.every((r) => r.unit.kind === 'special_district')).toBe(true);
  });

  it('extracts /about-us bullet rosters while stopping before Operators and Office Staff', () => {
    const result = extractRuralWaterImpactBoardMembers(RWI_ABOUT_US_LIST_HTML, {
      url: 'https://www.pinevalleywater.example.org/about-us',
    });
    expect(result.isRuralWaterImpact).toBe(true);
    expect(result.members).toHaveLength(2);
    expect(result.skippedStaff).toBe(1);
    expect(result.members.map((m) => m.holder?.full)).toEqual(['Arthur Gallagher', 'Simone Patel']);
    expect(result.members[1]?.seat).toBe('Zone 2');
    expect(result.members[1]?.termEnd).toBe('2027');
  });

  it('integrates end-to-end with readBodyPage() and reports RuralWaterImpact CMS family', () => {
    const read = readBodyPage({
      url: 'https://www.pinevalleywater.example.org/about-us',
      html: RWI_ABOUT_US_LIST_HTML,
      role: 'members',
      today: '2026-12-30',
    });
    expect(read.cmsFamily).toBe('RuralWaterImpact');
    expect(read.family).toBe('ruralwaterimpact');
    expect(read.members.map((m) => m.name.full)).toEqual(['Arthur Gallagher', 'Simone Patel']);
  });
});
