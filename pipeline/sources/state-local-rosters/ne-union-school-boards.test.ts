import { describe, expect, it } from 'vitest';
import { parseAzYumaSchoolBoardsHtml } from './az-yuma-school-boards.ts';
import {
  MAINE_TOWN_DIRECTOR_PAGES,
  NE_UNION_SCHOOL_BOARDS,
  cleanNeSchoolText,
  parseMaineTownSchoolDirectorsHtml,
  parseNeUnionSchoolBoardHtml,
} from './ne-union-school-boards.ts';

describe('az-yuma-school-boards and ne-union-school-boards', () => {
  it('parses Yuma ESA school board members, preserves printed termEnd dates for stage 9 turnover, and drops terms beyond the reader floor', () => {
    const html = `
      <h3>Crane Elementary School District #13</h3>
      <table>
        <tr><th>Name</th><th>Role</th><th>Term Ends</th></tr>
        <tr><td>Ada Example</td><td>President</td><td>12/31/2026</td></tr>
        <tr><td>Bo Sample</td><td>Clerk</td><td>12/31/2028</td></tr>
        <tr><td>Old Member</td><td>Member</td><td>12/31/2024</td></tr>
      </table>
      <h3>Yuma Union High School District #70</h3>
      <ul>
        <li>Casey North - Member (Term Ends: December 31, 2028) 928-555-0100</li>
      </ul>
    `;

    const onDec30 = parseAzYumaSchoolBoardsHtml(html, {
      sourceUrl: 'https://yumaesa.org/board-members.html',
      readOn: '2026-12-30',
    });
    expect(onDec30?.skippedExpired).toBe(1);
    expect(onDec30?.rows.map((r) => [r.unit.name, r.holder?.full, r.termEnd])).toEqual([
      ['Crane Elementary School District #13', 'Ada Example', '2026-12-31'],
      ['Crane Elementary School District #13', 'Bo Sample', '2028-12-31'],
      ['Yuma Union High School District #70', 'Casey North', '2028-12-31'],
    ]);
  });

  it('registers all 50 New England union school boards (21 NH, 11 VT, 13 MA, 5 ME) and 6 Maine town pages', () => {
    expect(NE_UNION_SCHOOL_BOARDS.length).toBe(50);
    expect(NE_UNION_SCHOOL_BOARDS.filter((b) => b.state === 'NH').length).toBe(21);
    expect(NE_UNION_SCHOOL_BOARDS.filter((b) => b.state === 'VT').length).toBe(11);
    expect(NE_UNION_SCHOOL_BOARDS.filter((b) => b.state === 'MA').length).toBe(13);
    expect(NE_UNION_SCHOOL_BOARDS.filter((b) => b.state === 'ME').length).toBe(5);
    expect(MAINE_TOWN_DIRECTOR_PAGES.length).toBe(6);
  });

  it('handles multi-board headings, prior-year cutoff, soft hyphens, split years, student reps, and RSU 40 PII stripping', () => {
    expect(cleanNeSchoolText('Ada\u00adExample 202 8')).toBe('AdaExample 2028');

    const requireBoard = (unitKey: string) => {
      const found = NE_UNION_SCHOOL_BOARDS.find((b) => b.unitKey === unitKey);
      if (found === undefined) throw new Error(`missing board spec: ${unitKey}`);
      return found;
    };

    const sau48Spec = requireBoard('census:109009');
    const multiHtml = `
      <h2>Campton School Board</h2>
      <p>Alice Example - Chair 202 8</p>
      <p>Old Member - 2025</p>
      <h2>Ellsworth School Board</h2>
      <p>Bob Otherboard - 2029</p>
    `;
    const campton = parseNeUnionSchoolBoardHtml(multiHtml, sau48Spec, {
      sourceUrl: sau48Spec.url,
      readOn: '2026-12-30',
    });
    expect(campton.rows.map((r) => [r.holder?.full, r.termEnd])).toEqual([
      ['Alice Example', '2028'],
    ]);

    const derbySpec = requireBoard('census:118933');
    const archiveHtml = `
      <h2>2026-2027 Derby School Board</h2>
      <p>Casey Current</p>
      <h2>2024-2025 Board</h2>
      <p>Dana Earlier</p>
    `;
    const derby = parseNeUnionSchoolBoardHtml(archiveHtml, derbySpec, {
      sourceUrl: derbySpec.url,
      readOn: '2026-12-30',
    });
    expect(derby.rows.map((r) => r.holder?.full)).toEqual(['Casey Current']);

    const rsu40Spec = requireBoard('census:179728');
    const rsu40Html = `
      <p>Eli Birch, 42 Main Street, Warren ME 04864 (207) 555-0199 eli@example.invalid - 2028</p>
    `;
    const rsu40 = parseNeUnionSchoolBoardHtml(rsu40Html, rsu40Spec, {
      sourceUrl: rsu40Spec.url,
      readOn: '2026-12-30',
    });
    expect(rsu40.rows.map((r) => r.holder?.full)).toEqual(['Eli Birch']);
    expect(rsu40.rows[0]?.quote).not.toContain('555-0199');
    expect(rsu40.rows[0]?.quote).not.toContain('Main Street');

    const johnStarkSpec = requireBoard('census:181193');
    const sentenceHtml = `
      <p>Board members: Chair Frank Cedar, Vice Chair Gale Pine, and Hannah Oak. Student representatives: Iris Student.</p>
    `;
    const johnStark = parseNeUnionSchoolBoardHtml(sentenceHtml, johnStarkSpec, {
      sourceUrl: johnStarkSpec.url,
      readOn: '2026-12-30',
    });
    expect(johnStark.rows.map((r) => r.holder?.full)).toEqual([
      'Frank Cedar',
      'Gale Pine',
      'Hannah Oak',
    ]);

    const townSpec = MAINE_TOWN_DIRECTOR_PAGES[0];
    if (townSpec === undefined) throw new Error('missing Maine town spec');
    const townHtml = `
      <h3>RSU 22 School Board Directors</h3>
      <ul>
        <li>Jude Maple (2028)</li>
        <li>Kira Elm (2027)</li>
      </ul>
      <h3>Select Board</h3>
      <ul><li>Liam Selectman</li></ul>
    `;
    const maineTown = parseMaineTownSchoolDirectorsHtml(townHtml, townSpec, {
      sourceUrl: townSpec.url,
      readOn: '2026-12-30',
    });
    expect(maineTown.rows.map((r) => [r.unit.name, r.seat, r.holder?.full])).toEqual([
      ['Regional School Unit 22', 'Newburgh', 'Jude Maple'],
      ['Regional School Unit 22', 'Newburgh', 'Kira Elm'],
    ]);
  });

  it('rejects menu words and extra reject tokens while keeping real names with non-strict lexicon matching, and drops overflowing boards', () => {
    const sad29Spec = NE_UNION_SCHOOL_BOARDS.find((b) => b.unitKey === 'census:179711');
    if (sad29Spec === undefined) throw new Error('missing SAD 29 spec');

    const sad29Html = `
      <div>Popular Links</div>
      <div>Food Services</div>
      <div>Board Session</div>
      <div>Report Card</div>
      <div>Quick Reference</div>
      <div>Bargaining Negotiations</div>
      <div>Calendar Events</div>
      <div>Alice Uncommon</div>
      <div>J. Uncommon</div>
      <div>Uncommon Robert Local</div>
      <div>Rareword Smith</div>
      <div>Rareword Otherword</div>
    `;
    const parsed = parseNeUnionSchoolBoardHtml(sad29Html, sad29Spec, {
      sourceUrl: sad29Spec.url,
      readOn: '2026-12-31',
    });
    expect(parsed.rows.map((r) => r.holder?.full)).toEqual([
      'Alice Uncommon',
      'J. Uncommon',
      'Uncommon Robert Local',
      'Rareword Smith',
    ]);

    // When more candidate rows survive than spec.seatsSeen, hold the whole board empty.
    const smallSpec = NE_UNION_SCHOOL_BOARDS.find((b) => b.unitKey === 'census:188404');
    if (smallSpec === undefined) throw new Error('missing Clarksville spec');
    expect(smallSpec.seatsSeen).toBe(3);
    const overflowHtml = `
      <p>Alice Smith</p>
      <p>Robert Jones</p>
      <p>Carol Brown</p>
      <p>David Taylor</p>
    `;
    const overflowed = parseNeUnionSchoolBoardHtml(overflowHtml, smallSpec, {
      sourceUrl: smallSpec.url,
      readOn: '2026-12-31',
    });
    expect(overflowed.rows).toEqual([]);
  });
});
