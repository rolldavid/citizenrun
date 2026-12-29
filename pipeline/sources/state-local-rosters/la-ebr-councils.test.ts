import { describe, expect, it } from 'vitest';
import {
  LA_EBR_COUNCIL_DATASETS,
  LA_EBR_COUNCILS,
  parseEbrCouncilDataset,
} from './la-ebr-councils.ts';
import { cleanRows } from './types.ts';

const BATON_ROUGE_JSON = JSON.stringify([
  { district_num: '1', council_person: 'Alex Mercer' },
  { district_num: '2', council_person: 'Jordan Vance, Jr.' },
  { district_num: '3', council_person: 'Vacant' },
]);

const CENTRAL_JSON = JSON.stringify([
  {
    district_num: '1',
    council_person: 'Morgan Sterling',
    council_at_large_1: 'Quinn Albright',
    council_at_large_2: 'Riley Thornton',
  },
  {
    district_num: '2',
    council_person: 'Taylor Hollis III',
    council_at_large_1: 'Quinn Albright',
    council_at_large_2: 'Riley Thornton',
  },
]);

describe('la-ebr-councils', () => {
  it('parses Baton Rouge Metro Council districts, preserves generational suffixes, and skips vacancies', () => {
    const parsed = parseEbrCouncilDataset(
      LA_EBR_COUNCIL_DATASETS[0],
      BATON_ROUGE_JSON,
      '2026-12-22',
    );
    expect(parsed).not.toBeNull();
    if (parsed === null) return;

    expect(parsed.rows).toHaveLength(2);
    expect(parsed.unread).toEqual(['Baton Rouge District 3 | Vacant']);
    expect(parsed.rows.map((r) => [r.unit.name, r.seat, r.holder?.full])).toEqual([
      ['Baton Rouge', 'District 1', 'Alex Mercer'],
      ['Baton Rouge', 'District 2', 'Jordan Vance, Jr.'],
    ]);
    expect(parsed.rows[0]?.directory).toBe(LA_EBR_COUNCILS.key);

    const cleaned = cleanRows(parsed.rows);
    expect(cleaned.droppedContact).toBe(0);
    expect(cleaned.rows).toHaveLength(2);
  });

  it('deduplicates repeated At-Large members across district rows in Central', () => {
    const parsed = parseEbrCouncilDataset(LA_EBR_COUNCIL_DATASETS[1], CENTRAL_JSON, '2026-12-22');
    expect(parsed).not.toBeNull();
    if (parsed === null) return;

    expect(parsed.rows).toHaveLength(4);
    expect(parsed.rows.map((r) => [r.seat, r.holder?.full])).toEqual([
      ['At-Large', 'Quinn Albright'],
      ['At-Large', 'Riley Thornton'],
      ['District 1', 'Morgan Sterling'],
      ['District 2', 'Taylor Hollis III'],
    ]);
  });

  it('attaches register-derived end dates per council without guessing', () => {
    const br = parseEbrCouncilDataset(
      LA_EBR_COUNCIL_DATASETS[0],
      BATON_ROUGE_JSON,
      '2026-12-22',
      '2028-12-31',
    );
    const central = parseEbrCouncilDataset(
      LA_EBR_COUNCIL_DATASETS[1],
      CENTRAL_JSON,
      '2026-12-22',
      '2026-12-31',
    );
    expect(br?.rows.every((r) => r.termEnd === '2028-12-31')).toBe(true);
    expect(central?.rows.every((r) => r.termEnd === '2026-12-31')).toBe(true);
  });

  it('rejects duplicate district numbers in one dataset', () => {
    const dup = JSON.stringify([
      { district_num: '1', council_person: 'Alex Mercer' },
      { district_num: '1', council_person: 'Jordan Vance' },
    ]);
    expect(parseEbrCouncilDataset(LA_EBR_COUNCIL_DATASETS[0], dup, '2026-12-22')).toBeNull();
  });
});
