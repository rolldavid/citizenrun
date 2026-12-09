import { describe, expect, it } from 'vitest';
import { partyTalliesOut, rowCountability } from './row-facts.ts';

const LABEL = {
  status: 'audited',
  yesMeans: 'advances',
  clean: 'clean',
  binding: true,
  textBasis: 'whole',
} as const;
const ROW = {
  storedReason: null,
  kind: 'passage',
  yesCount: 60,
  noCount: 40,
  label: LABEL,
} as const;

describe('partyTalliesOut', () => {
  it('party keys become display names in the stored order without other', () => {
    expect(
      partyTalliesOut([
        { party: 'democratic', yes: 200, no: 10, other: 3 },
        { party: 'republican', yes: 5, no: 210, other: 4 },
        { party: 'working_families', yes: 1, no: 0, other: 0 },
      ]),
    ).toEqual([
      { party: 'Democratic', yes: 200, no: 10 },
      { party: 'Republican', yes: 5, no: 210 },
      { party: 'Working families', yes: 1, no: 0 },
    ]);
  });

  it('null stored gives null and a broken value throws', () => {
    expect(partyTalliesOut(null)).toBeNull();
    expect(() => partyTalliesOut([{ party: 'democratic', yes: 1 }])).toThrow(RangeError);
  });
});

describe('rowCountability', () => {
  it('a counted row has no reason', () => {
    expect(rowCountability(ROW, 'passed')).toBeNull();
  });

  it('a stored reason wins over every label check', () => {
    expect(
      rowCountability(
        { ...ROW, kind: 'procedure', storedReason: 'motion_kind', label: null },
        'none',
      ),
    ).toBe('motion_kind');
    expect(rowCountability({ ...ROW, storedReason: 'text_changed' }, 'none')).toBe('text_changed');
  });

  it('an unaudited label on a passed roll call is not_audited', () => {
    expect(rowCountability({ ...ROW, label: { ...LABEL, status: 'tagged' } }, 'passed')).toBe(
      'not_audited',
    );
    expect(rowCountability(ROW, 'in_progress')).toBe('not_audited');
  });

  it('capped text is partial_text', () => {
    expect(rowCountability({ ...ROW, label: { ...LABEL, textBasis: 'capped' } }, 'passed')).toBe(
      'partial_text',
    );
  });

  it('a label with no direction is no_direction', () => {
    expect(rowCountability({ ...ROW, label: { ...LABEL, yesMeans: null } }, 'passed')).toBe(
      'no_direction',
    );
    // With no label at all the binding check, read as false, fails first.
    expect(rowCountability({ ...ROW, label: null }, 'passed')).toBe('non_binding');
  });

  it('a mixed or non-binding label does not count', () => {
    expect(rowCountability({ ...ROW, label: { ...LABEL, clean: 'mixed' } }, 'passed')).toBe(
      'mixed',
    );
    expect(rowCountability({ ...ROW, label: { ...LABEL, binding: null } }, 'passed')).toBe(
      'non_binding',
    );
  });
});
