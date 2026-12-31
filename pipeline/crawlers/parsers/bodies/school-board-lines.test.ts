import { describe, expect, it } from 'vitest';
import {
  extractBoardPageLines,
  normalizeBoardPersonName,
  parseSchoolBoardLines,
} from './school-board-lines.ts';

describe('winner-free school board line parser', () => {
  it('pairs stacked name and role cards while dropping nav, email, and phone lines', () => {
    const html = `
      <nav><a href="/">Board Home</a><a href="/contact">Contact Us</a></nav>
      <main>
        <div class="card">
          <h3>Ann Example</h3>
          <p>Board President</p>
          <p>aexample@district.edu</p>
          <p>(555) 234-5678</p>
        </div>
        <div class="card">
          <h3>Bo Sample</h3>
          <p>Vice President, Trustee Area 2</p>
        </div>
        <div class="card">
          <h3>Cy Test</h3>
          <p>Trustee, Area 3</p>
        </div>
        <div class="card">
          <h3>Dana Rivera</h3>
          <p>Clerk, Area 4</p>
        </div>
      </main>
    `;

    const lines = extractBoardPageLines(html);
    expect(lines.some((l) => l.includes('@') || l.includes('555'))).toBe(false);

    const parsed = parseSchoolBoardLines(html);
    expect(parsed.status).toBe('ok');
    expect(parsed.members).toEqual([
      { name: 'Ann Example', role: 'Board President' },
      { name: 'Bo Sample', role: 'Vice President, Trustee Area 2' },
      { name: 'Cy Test', role: 'Trustee, Area 3' },
      { name: 'Dana Rivera', role: 'Clerk, Area 4' },
    ]);
  });

  it('parses inline Role: Name and Name - Area lists cleanly', () => {
    const html = `
      <ul>
        <li>President: Elena Morales</li>
        <li>Vice President: David Park</li>
        <li>Board Member: Sarah Johnson</li>
      </ul>
    `;
    const parsed = parseSchoolBoardLines(html);
    expect(parsed.status).toBe('ok');
    expect(parsed.members.map((m) => m.name)).toEqual([
      'Elena Morales',
      'David Park',
      'Sarah Johnson',
    ]);
  });

  it('rejects pages with too few names or multiple presidents as mixed_page', () => {
    const tooFew = '<p>Ann Example</p><p>Board President</p><p>Bo Sample</p><p>Trustee</p>';
    expect(parseSchoolBoardLines(tooFew)).toEqual({ status: 'too_few', members: [] });

    const twoPresidents = `
      <p>Ann Example</p><p>Board President</p>
      <p>Bo Sample</p><p>Board President</p>
      <p>Cy Test</p><p>Trustee Area 1</p>
    `;
    expect(parseSchoolBoardLines(twoPresidents)).toEqual({ status: 'mixed_page', members: [] });
  });

  it('normalizes Last, First and ALL CAPS names while rejecting stop-word headings', () => {
    expect(normalizeBoardPersonName('MORALES, ELENA')).toBe('Elena Morales');
    expect(normalizeBoardPersonName('Dr. Marcus Chen, Jr.')).toBe('Marcus Chen');
    expect(normalizeBoardPersonName('Board Meetings')).toBeNull();
    expect(normalizeBoardPersonName('Regular Agenda')).toBeNull();
  });

  it('recombines split Vice + Chairperson and Vice + President lines so Brookfield CT does not fail as two_presidents (CR-46)', () => {
    const html = `
      <main>
        <div class="card"><p>Ann Example</p><p>Chairperson</p></div>
        <div class="card"><p>Bo Sample</p><p><span>Vice</span><br><span>Chairperson</span></p></div>
        <div class="card"><p>Cy Test</p><p>Board Member</p></div>
        <div class="card"><p>Dana Rivera</p><p>Board Member</p></div>
      </main>
    `;
    const parsed = parseSchoolBoardLines(html);
    expect(parsed.status).toBe('ok');
    expect(parsed.members).toEqual([
      { name: 'Ann Example', role: 'Chairperson' },
      { name: 'Bo Sample', role: 'Vice Chairperson' },
      { name: 'Cy Test', role: 'Board Member' },
      { name: 'Dana Rivera', role: 'Board Member' },
    ]);
  });
});
