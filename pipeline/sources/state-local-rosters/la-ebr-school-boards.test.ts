import { describe, expect, it } from 'vitest';
import {
  LA_EBR_SCHOOL_BOARDS,
  LA_EBR_SCHOOL_BOARDS_SOURCE_PAGE,
  parseLaEbrSchoolBoards,
} from './la-ebr-school-boards.ts';
import { cleanRows } from './types.ts';

const SAMPLE_JSON = JSON.stringify([
  {
    school_system: 'EAST BATON ROUGE PARISH',
    district_no: 'EBR-1',
    school_board_mem: 'Alex Mercer',
  },
  {
    school_system: 'EAST BATON ROUGE PARISH',
    district_no: 'EBR-2',
    school_board_mem: 'Jordan Vance',
  },
  { school_system: 'BAKER', district_no: 'Baker-1', school_board_mem: 'Morgan Sterling' },
  { school_system: 'CENTRAL', district_no: 'Central-3', school_board_mem: 'G. Taylor Hollis' },
  { school_system: 'ZACHARY', district_no: 'Zachary-4', school_board_mem: 'Casey Albright' },
  { school_system: 'ZACHARY', district_no: 'Zachary-5', school_board_mem: 'Vacant' },
]);

describe('la-ebr-school-boards', () => {
  it('parses all four school systems, skips vacancies, and passes cleanRows', () => {
    const parsed = parseLaEbrSchoolBoards(SAMPLE_JSON, {
      sourceUrl: LA_EBR_SCHOOL_BOARDS_SOURCE_PAGE,
      readOn: '2026-12-22',
    });
    expect(parsed).not.toBeNull();
    if (parsed === null) return;

    expect(parsed.rows).toHaveLength(5);
    expect(parsed.unread).toEqual(['Zachary Community School District District 5 | Vacant']);
    expect(parsed.rows.map((r) => [r.unit.name, r.seat, r.holder?.full])).toEqual([
      ['Central Community School District', 'District 3', 'G. Taylor Hollis'],
      ['City of Baker School System', 'District 1', 'Morgan Sterling'],
      ['East Baton Rouge Parish School System', 'District 1', 'Alex Mercer'],
      ['East Baton Rouge Parish School System', 'District 2', 'Jordan Vance'],
      ['Zachary Community School District', 'District 4', 'Casey Albright'],
    ]);
    expect(parsed.rows[0]?.directory).toBe(LA_EBR_SCHOOL_BOARDS.key);
    expect(parsed.rows[0]?.unit.kind).toBe('school_district');

    const cleaned = cleanRows(parsed.rows);
    expect(cleaned.droppedContact).toBe(0);
    expect(cleaned.rows).toHaveLength(5);
  });

  it('attaches register-derived end dates per board without guessing', () => {
    const termEndsByUnit = new Map([
      ['east baton rouge parish school board', '2026-12-31'],
      ['city of baker school system', '2026-12-31'],
      ['central community school district', '2026-12-31'],
      ['zachary community school district', '2026-12-31'],
    ]);
    const parsed = parseLaEbrSchoolBoards(SAMPLE_JSON, {
      sourceUrl: LA_EBR_SCHOOL_BOARDS_SOURCE_PAGE,
      readOn: '2026-12-22',
      termEndsByUnit,
    });
    expect(parsed).not.toBeNull();
    expect(parsed?.rows.every((r) => r.termEnd === '2026-12-31')).toBe(true);
  });

  it('rejects duplicate district slots within the same school system', () => {
    const dup = JSON.stringify([
      { school_system: 'BAKER', district_no: 'Baker-1', school_board_mem: 'Alex Mercer' },
      { school_system: 'BAKER', district_no: 'Baker-1', school_board_mem: 'Jordan Vance' },
    ]);
    expect(
      parseLaEbrSchoolBoards(dup, {
        sourceUrl: LA_EBR_SCHOOL_BOARDS_SOURCE_PAGE,
        readOn: '2026-12-22',
      }),
    ).toBeNull();
  });
});
