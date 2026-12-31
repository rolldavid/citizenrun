import { describe, expect, it } from 'vitest';
import { readBodyPage } from '../../crawlers/parsers/bodies/index.ts';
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

  it('rejects past headings, unparseable terms, hidden entries, and duplicated pages', () => {
    const base = `
      <main>
        <p>Ann Example</p><p>Board President</p>
        <p>Bo Sample</p><p>Board Vice President</p>
        <p>Cy Test</p><p>Board Member</p>
      </main>
    `;
    expect(parseSchoolBoardLines(`<h1>Previous members</h1>${base}`).status).toBe('mixed_page');
    expect(
      parseSchoolBoardLines(`${base}<p>Term Ends: unknown</p>`, { today: '2026-12-25' }).status,
    ).toBe('mixed_page');
    expect(parseSchoolBoardLines(base + base).status).toBe('mixed_page');
    expect(
      parseSchoolBoardLines(base.replace('<p>Cy Test</p>', '<p hidden>Cy Test</p>')).status,
    ).toBe('too_few');
  });

  it('wires winner-free visible-line fallback into readBodyPage for school boards', () => {
    const html = `
      <html><body><main>
        <p>President: Ann Example</p>
        <p>Vice President: Bo Sample</p>
        <p>Board Member, District 4: Cy Test</p>
      </main></body></html>
    `;
    const read = readBodyPage({
      url: 'https://www.oakvalleyusd.org/board',
      html,
      role: 'members',
      today: '2026-12-25',
      schoolBoard: { seats: 3, districtNumber: false },
    });
    expect(read.family).toBe('school_board');
    expect(read.members.map((m) => m.name.full)).toEqual(['Ann Example', 'Bo Sample', 'Cy Test']);
  });

  it('rejects stale 2024-25 and 2025-26 headings, accepts 2026-27 into 2027, strips addresses, and filters 8-for-7 non-member Board Secretary', () => {
    const base7 = `
      <main>
        <h2>2026-27 Board of Education Members</h2>
        <p>Avery Sample, President</p><p>123 Oak Street</p><p>Ash Grove, MO 65604</p>
        <p>Casey Example, Vice President</p><p>(417) 555-0102</p>
        <p>Jordan Fixture, Treasurer</p>
        <p>Remy Example, Member</p>
        <p>Skyler Sample, Member</p>
        <p>Lee Fixture, Member</p>
        <p>Parker Test, Member</p>
        <p>Morgan Staff, Board Secretary</p>
      </main>
    `;
    const current = parseSchoolBoardLines(base7, { today: '2027-01-15' });
    expect(current.status).toBe('ok');
    expect(current.members).toHaveLength(7);
    expect(current.members.some((m) => m.name === 'Morgan Staff')).toBe(false);

    for (const stale of ['2024-25', '2025-26']) {
      expect(
        parseSchoolBoardLines(base7.replace('2026-27', stale), { today: '2026-12-26' }).status,
        stale,
      ).toBe('mixed_page');
    }
  });

  it('recombines split Vice + Chairperson and Vice + President lines within a row before role classification (Brookfield CT, CR-46)', () => {
    const splitChairHtml = `
      <main>
        <div class="card"><p>Avery Sample</p><p>Chairperson</p></div>
        <div class="card"><p>Casey Example</p><p><span>Vice</span><br><span>Chairperson</span></p></div>
        <div class="card"><p>Jordan Fixture</p><p>Board Member</p></div>
        <div class="card"><p>Remy Example</p><p>Board Member</p></div>
      </main>
    `;
    const parsedChair = parseSchoolBoardLines(splitChairHtml);
    expect(parsedChair.status).toBe('ok');
    expect(parsedChair.members.map((m) => [m.name, m.roleLine])).toEqual([
      ['Avery Sample', 'Chairperson'],
      ['Casey Example', 'Vice Chairperson'],
      ['Jordan Fixture', 'Board Member'],
      ['Remy Example', 'Board Member'],
    ]);

    const splitPresHtml = `
      <main>
        <div class="card"><p>Avery Sample</p><p>President</p></div>
        <div class="card"><p>Casey Example</p><p><div>Vice</div><div>President</div></p></div>
        <div class="card"><p>Jordan Fixture</p><p>Trustee</p></div>
      </main>
    `;
    const parsedPres = parseSchoolBoardLines(splitPresHtml);
    expect(parsedPres.status).toBe('ok');
    expect(parsedPres.members.map((m) => [m.name, m.roleLine])).toEqual([
      ['Avery Sample', 'President'],
      ['Casey Example', 'Vice President'],
      ['Jordan Fixture', 'Trustee'],
    ]);
  });
});
