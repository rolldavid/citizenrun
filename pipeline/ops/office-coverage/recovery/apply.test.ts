import { describe, expect, it } from 'vitest';
import { DataFileError } from '../../../lib/yaml.ts';
import { parseLocalCycles } from '../../../stages/expand/local-cycles.ts';
import { OTHER_UNIT, cycleRow } from './__fixtures__/zz-recovery.fixtures.ts';
import { ApplyError, applyRows, rowText } from './apply.ts';

const FILE = [
  '# Fixture cited cycles.',
  '',
  '# Fixture County',
  rowText(cycleRow(2, 2026)),
  rowText(cycleRow(3, 2026)),
  '',
  '# Other Fixture County',
  rowText(cycleRow(1, 2024, { unit_key: OTHER_UNIT })),
  '',
].join('\n');

const LABEL = 'data/local-cycles/ca.yaml';

describe('applyRows', () => {
  it("adds new seats after the unit's last row and keeps every other line", () => {
    const rows = [cycleRow(1, 2024), cycleRow(2, 2026), cycleRow(4, 2024)];
    const out = applyRows({ text: FILE, state: 'CA', unitName: 'Fixture County', rows });
    expect(out.outcomes.map((item) => item.outcome)).toEqual(['added', 'unchanged', 'added']);
    const before = FILE.split('\n');
    const after = out.text.split('\n');
    const at = 21; // after three header lines and the unit's two rows of nine lines
    expect(after.slice(0, at)).toEqual(before.slice(0, at));
    expect(after.slice(at + 18)).toEqual(before.slice(at));
    const parsed = parseLocalCycles(out.text, 'CA', LABEL);
    expect(parsed.map((row) => [row.unit_key, row.seat_label])).toEqual([
      ['census:990001', 'District 2'],
      ['census:990001', 'District 3'],
      ['census:990001', 'District 1'],
      ['census:990001', 'District 4'],
      ['census:990002', 'District 1'],
    ]);
    expect(parsed[2]).toEqual(rows[0]);
  });

  it('changes nothing when the same rows are applied again', () => {
    const rows = [cycleRow(1, 2024), cycleRow(4, 2024)];
    const once = applyRows({ text: FILE, state: 'CA', unitName: 'Fixture County', rows });
    const twice = applyRows({ text: once.text, state: 'CA', unitName: 'Fixture County', rows });
    expect(twice.text).toBe(once.text);
    expect(twice.outcomes.every((item) => item.outcome === 'unchanged')).toBe(true);
  });

  it('starts a block under the unit name for a unit with no row, and a file that is empty', () => {
    const row = cycleRow(5, 2024, { unit_key: 'census:990003' });
    const out = applyRows({ text: FILE, state: 'CA', unitName: 'Third County', rows: [row] });
    expect(out.text).toBe(`${FILE.replace(/\n*$/, '')}\n\n# Third County\n${rowText(row)}\n`);
    const empty = applyRows({ text: '', state: 'CA', unitName: 'Third County', rows: [row] });
    expect(empty.text).toBe(`# Third County\n${rowText(row)}\n`);
  });

  it('leaves a seat whose existing row elects in other years untouched, as a conflict', () => {
    const out = applyRows({
      text: FILE,
      state: 'CA',
      unitName: 'Fixture County',
      rows: [cycleRow(2, 2024)],
    });
    expect(out.outcomes).toEqual([
      { key: 'census:990001|county-commission|district-2', outcome: 'conflict' },
    ]);
    expect(out.text).toBe(FILE);
    // Another year of the same cycle is the same cycle.
    const same = applyRows({
      text: FILE,
      state: 'CA',
      unitName: 'Fixture County',
      rows: [cycleRow(2, 2022)],
    });
    expect(same.outcomes[0]?.outcome).toBe('unchanged');
  });

  it('refuses rows of two units or another state, and a duplicate already in the file', () => {
    const two = [cycleRow(1, 2024), cycleRow(1, 2024, { unit_key: OTHER_UNIT })];
    expect(() => applyRows({ text: FILE, state: 'CA', unitName: 'x', rows: two })).toThrow(
      ApplyError,
    );
    const wa = [cycleRow(1, 2024, { state: 'WA' })];
    expect(() => applyRows({ text: FILE, state: 'CA', unitName: 'x', rows: wa })).toThrow(
      ApplyError,
    );
    const doubled = `${FILE}${rowText(cycleRow(2, 2026))}\n`;
    expect(() =>
      applyRows({ text: doubled, state: 'CA', unitName: 'x', rows: [cycleRow(1, 2024)] }),
    ).toThrow(DataFileError);
  });

  it('writes quotes and labels that read back exactly', () => {
    const row = cycleRow(7, 2024, {
      seat_label: "Seat 7: Members' Area",
      quote: "COUNTY | Supervisor's seat # 7 | yes: 'true'",
    });
    const out = applyRows({ text: FILE, state: 'CA', unitName: 'Fixture County', rows: [row] });
    const back = parseLocalCycles(out.text, 'CA', LABEL).find(
      (item) => item.seat_label !== null && item.seat_label.startsWith('Seat 7'),
    );
    expect(back).toEqual(row);
    expect(rowText(cycleRow(1, 2024, { seat_label: null }))).toContain('seat_label: null');
  });
});
