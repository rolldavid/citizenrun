import { describe, expect, it } from 'vitest';
import {
  MO_EXTENSION_COUNCILS,
  MO_JANUARY_EXTENSION_COUNTIES,
  parseMoExtensionNoticeHtml,
} from './mo-extension-councils.ts';

describe('mo-extension-councils', () => {
  it('registers all 11 Missouri January 2027 extension council notice counties', () => {
    expect(MO_EXTENSION_COUNCILS.key).toBe('mo-extension-councils');
    expect(MO_JANUARY_EXTENSION_COUNTIES).toHaveLength(11);
    const names = MO_JANUARY_EXTENSION_COUNTIES.map((c) => c.county);
    for (const expected of [
      'Randolph County',
      'Lincoln County',
      'Oregon County',
      'Saline County',
      'Grundy County',
      'Livingston County',
      'Madison County',
      'Franklin County',
      'Cooper County',
      'Ste. Genevieve County',
      'Andrew County',
    ]) {
      expect(names).toContain(expected);
    }
  });

  it('extracts January voting window, printed district/seat counts, and elected nominees while excluding appointed members', () => {
    const html = `
      <html>
        <body>
          <h1>Randolph County University Extension Council Election Notice</h1>
          <p>Voting runs January 11 through January 15, 2027 across 4 districts to elect 6 members for two-year terms.</p>
          <h2>District 1</h2>
          <ul>
            <li>Jordan Avery</li>
            <li>Morgan Ellis</li>
          </ul>
          <h2>District 2</h2>
          <ul>
            <li>Casey Quinn</li>
          </ul>
          <h2>Appointed Representatives</h2>
          <ul>
            <li>Taylor Brooks - County Commission Representative</li>
            <li>Riley Mercer - Farm Bureau Representative</li>
          </ul>
          <p>Contact extension@example.test or 555-010-4444.</p>
        </body>
      </html>
    `;
    const parsed = parseMoExtensionNoticeHtml(html, 'Randolph County', '2026-12-30');
    expect(parsed).not.toBeNull();
    expect(parsed).toMatchObject({
      county: 'Randolph County',
      votingOpensOn: '2027-01-11',
      votingClosesOn: '2027-01-15',
      districtCount: 4,
      electedSeatsPrinted: 6,
    });
    expect(parsed?.nominees).toEqual([
      { name: 'Jordan Avery', district: 'District 1' },
      { name: 'Morgan Ellis', district: 'District 1' },
      { name: 'Casey Quinn', district: 'District 2' },
    ]);
    expect(parsed?.skippedAppointed).toBeGreaterThanOrEqual(2);
    expect(JSON.stringify(parsed)).not.toMatch(/example\.test|555-010/u);
  });

  it('leaves districtCount and electedSeatsPrinted null when the county notice omits them', () => {
    const html = `
      <html>
        <body>
          <h1>Lincoln County Extension Council Election</h1>
          <p>Ballots open Jan. 4 - 29, 2027. Vote for your local council nominees.</p>
          <ul>
            <li>District 1 - Robin Harper</li>
            <li>District 3 - Drew Parker</li>
          </ul>
        </body>
      </html>
    `;
    const parsed = parseMoExtensionNoticeHtml(html, 'Lincoln County', '2026-12-30');
    expect(parsed).not.toBeNull();
    expect(parsed?.votingOpensOn).toBe('2027-01-04');
    expect(parsed?.votingClosesOn).toBe('2027-01-29');
    expect(parsed?.districtCount).toBeNull();
    expect(parsed?.electedSeatsPrinted).toBeNull();
    expect(parsed?.nominees).toEqual([
      { name: 'Robin Harper', district: 'District 1' },
      { name: 'Drew Parker', district: 'District 3' },
    ]);
  });
});
