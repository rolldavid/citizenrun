import { describe, expect, it } from 'vitest';
import { heldDiscoveryCandidatesForState } from '../crawl/bodies-discover.ts';
import {
  NEW_ENGLAND_BOARD_PAGES_FILE,
  loadNewEnglandBoardPages,
  loadNewEnglandBoardPagesSync,
  newEnglandElectedBoardKindsForState,
} from './new-england-boards.ts';

describe('data/discovered/new-england-board-pages.json loader and discovery wiring', () => {
  it('validates all New England school boards, town officer pages, and elected board pages cleanly', async () => {
    const file = await loadNewEnglandBoardPages();
    expect(file.schema_version).toBe(1);
    expect(NEW_ENGLAND_BOARD_PAGES_FILE).toBe('new-england-board-pages.json');
    expect(file.maine_town_school_headings).toEqual(['School Committee', 'School Board']);
    expect(file.school_boards).toHaveLength(89);
    expect(file.town_officer_pages).toHaveLength(55);
    expect(file.elected_board_pages.length).toBeGreaterThanOrEqual(850);
    expect(loadNewEnglandBoardPagesSync()).toEqual(file);

    // Every NH, VT, and ME school board is represented, including multi-board unions and Maine town pages.
    expect(file.school_boards.filter((r) => r.state === 'VT').length).toBeGreaterThanOrEqual(30);
    expect(file.school_boards.filter((r) => r.state === 'NH').length).toBeGreaterThanOrEqual(15);
    expect(file.school_boards.filter((r) => r.state === 'ME').length).toBeGreaterThanOrEqual(35);
    expect(file.school_boards.some((r) => r.has_split_year_digits)).toBe(true);
    expect(file.town_officer_pages.some((r) => r.has_stale_2026_terms)).toBe(true);
  });

  it('wires New England school board, town officer, and elected board URLs into heldDiscoveryCandidatesForState', () => {
    const vtCandidates = heldDiscoveryCandidatesForState('VT');
    expect(
      vtCandidates.get('census:183243')?.some((c) => c.url === 'https://www.ncsuvt.org/47187_2'),
    ).toBe(true);

    const meCandidates = heldDiscoveryCandidatesForState('ME');
    expect(
      meCandidates
        .get('census:189046')
        ?.some((c) => c.url === 'https://barharbormaine.gov/280/Superintending-School-Committee'),
    ).toBe(true);

    const nhCandidates = heldDiscoveryCandidatesForState('NH');
    expect(
      nhCandidates
        .get('census:170082')
        ?.some((c) => c.url === 'https://www.salemnh.gov/537/Town-Council'),
    ).toBe(true);

    const nhKinds = newEnglandElectedBoardKindsForState('NH');
    expect(nhKinds.get('census:170082')).toContain('select-board');
    expect(nhKinds.get('census:170082')).toContain('town-clerk');
  });
});
