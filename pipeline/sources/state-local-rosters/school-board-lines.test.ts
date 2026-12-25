import { describe, expect, it } from 'vitest';
import { parseSchoolBoardLines, schoolBoardLinesToDirectoryRows } from './school-board-lines.ts';
import { rowCarriesContact } from './types.ts';

describe('Winner-free school board visible-line HTML parser', () => {
  it('extracts members when role lines sit at a uniform offset from name lines', () => {
    const html = `
      <header><p>Welcome to Sample Unified School District</p></header>
      <main>
        <div class="card"><p>Ann Example</p><p>Board President</p><p>ann@example.org</p><p>(555) 555-0100</p></div>
        <div class="card"><p>Bo Sample</p><p>Trustee, Area 2</p></div>
        <div class="card"><p>Cy Test</p><p>Trustee, Area 3</p></div>
      </main>
    `;
    const result = parseSchoolBoardLines(html);
    expect(result.status).toBe('ok');
    expect(result.members.map((m) => [m.name, m.seat])).toEqual([
      ['Ann Example', null],
      ['Bo Sample', 'Area 2'],
      ['Cy Test', 'Area 3'],
    ]);
  });

  it('extracts members from single-line name-and-role lists and converts to PII-free DirectoryRows', () => {
    const html = `
      <ul>
        <li>President: Ann Example</li>
        <li>Vice President: Morgan Reid</li>
        <li>Board Member, District 4: Casey Patel</li>
      </ul>
    `;
    const converted = schoolBoardLinesToDirectoryRows(html, {
      directory: 'school-board-page',
      state: 'CA',
      districtName: 'Oak Valley Unified School District',
      county: 'Fresno County',
      sourceUrl: 'https://www.oakvalleyusd.org/board',
      readOn: '2026-12-24',
    });
    expect(converted.status).toBe('ok');
    expect(converted.rows).toHaveLength(3);
    expect(converted.droppedContact).toBe(0);
    expect(converted.rows.every((r) => !rowCarriesContact(r))).toBe(true);
    expect(converted.rows[2]?.seat).toBe('District 4');
  });

  it('rejects too few members, duplicate presidents, and oversized mixed pages', () => {
    expect(
      parseSchoolBoardLines(
        '<p>Ann Example</p><p>Board President</p><p>Bo Sample</p><p>Trustee</p>',
      ).status,
    ).toBe('too_few');

    expect(
      parseSchoolBoardLines(`
        <p>Ann Example</p><p>Board President</p>
        <p>Bo Sample</p><p>Board President</p>
        <p>Cy Test</p><p>Trustee</p>
      `).status,
    ).toBe('mixed_page');

    const tooMany = Array.from(
      { length: 14 },
      (_, i) => `<p>Alex Sample${String.fromCharCode(65 + i)}</p><p>Trustee</p>`,
    ).join('\n');
    expect(parseSchoolBoardLines(tooMany).status).toBe('mixed_page');
  });
});
