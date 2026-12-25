import { describe, expect, it } from 'vitest';
import { parseNavajoChaptersCsv } from './navajo-chapters.ts';

describe('navajo-chapters', () => {
  const header =
    'Chapter,Agency,DelFirst,DelLast,PresFirst,PresLast,VPFirst,VPLast,SecFirst,SecLast,GrazingBoard';

  function makeChapterRows(count: number): string {
    const rows = [header];
    for (let i = 1; i <= count; i += 1) {
      const agency = i % 2 === 0 ? 'CH' : 'FD';
      const sec = i === 1 ? 'Vacant,' : `Grace,Begay`;
      const grazing = i === 1 ? 'Tom Yazzie, Mary Nez' : 'John Tsosie';
      rows.push(
        `Chapter ${String(i)},${agency},Amber,Crotty,Alice,Yellowhair,Bob,Chee,${sec},"${grazing}"`,
      );
    }
    return rows.join('\n');
  }

  it('rejects incomplete downloads with fewer than 100 chapters so prior rows are preserved', () => {
    const partial = parseNavajoChaptersCsv(makeChapterRows(10), { readOn: '2026-12-24' });
    expect(partial.kind).toBe('incomplete');
    expect(partial.chapterCount).toBe(10);
    expect(partial.rows).toEqual([]);
  });

  it('parses all 110 chapters, counts vacancies, and suppresses the 2023-2027 council delegate column in 2027', () => {
    const csv = makeChapterRows(110);

    const in2026 = parseNavajoChaptersCsv(csv, { readOn: '2026-12-24' });
    expect(in2026.kind).toBe('ok');
    expect(in2026.chapterCount).toBe(110);
    expect(in2026.vacantOfficerCount).toBe(1);
    expect(in2026.boardMemberCount).toBe(111);
    expect(in2026.councilDelegateIncluded).toBe(true);
    expect(in2026.rows.some((r) => r.officeTitle === 'Council Delegate')).toBe(true);

    // On or after 2027-01-01, the 2023-2027 Council Delegate column MUST NOT be loaded
    const in2027 = parseNavajoChaptersCsv(csv, { readOn: '2027-01-05' });
    expect(in2027.kind).toBe('ok');
    expect(in2027.councilDelegateIncluded).toBe(false);
    expect(in2027.rows.some((r) => r.officeTitle === 'Council Delegate')).toBe(false);
    expect(in2027.rows.filter((r) => r.officeTitle === 'Chapter President')).toHaveLength(110);
  });
});
