import { describe, it, expect } from 'vitest';
import { annualOnlyConflicts } from './coop-assignments.ts';
import { assemble } from './assemble.ts';
import { shrinkWarnings } from './load-status.ts';
import { holder, office, person, proof, stateInputs } from './testing/rows.ts';

const board = office('zz-fixture-board', {
  office_type_id: 'coop-board',
  body_size: 2,
  seats: 2,
  field_meta: { seats: proof() },
});
const people = ['one', 'two', 'three'].map((label) => {
  const key = 'irs990:990000001:fixture ' + label;
  return person(key, {
    roster_only: true,
    origin: { created_by: 'bundle', key, datasets: ['irs990', 'irs-eobmf'] },
  });
});
const links = people.map((p) => holder(board.slug, p.source_key));
const coops = stateInputs({ coops: { offices: [board], officeholders: links, people } }).coops;
describe('annual cooperative board reports', () => {
  it('withholds every ambiguous annual assignment on cached outputs without altering evidence or changing the capacity', () => {
    const run = () =>
      assemble({
        states: [stateInputs({ coops })],
        missing: [],
        zipCentroids: [],
        zipMeta: null,
        givenNameAliases: [],
        givenNameMeta: null,
        listingWebsites: new Map<string, number>(),
        boundarySources: [],
      }).states[0];
    for (const state of [run(), run()]) {
      expect(state?.rows.officeholders).toHaveLength(0);
      expect(state?.rows.people).toEqual(people);
      expect(state?.rows.offices).toEqual([board]);
      expect(state?.counts['annual_directors_withheld']).toBe(3);
    }
    expect(coops.officeholders).toHaveLength(3);
  });
  it('keeps independently supported and historical holdings, retaining whole annual cohorts that fit', () => {
    for (const group of [
      links.slice(0, 2),
      links.map((h, i) => (i ? h : { ...h, until: '2024-12-31' })),
      links.concat(links),
    ])
      expect(annualOnlyConflicts(coops, group, new Set()).size).toBe(0);
    const direct = holder(board.slug, 'roster:zz-fixture-board:fixture one', {
      field_meta: { person: proof() },
    });
    const linked = links.map((h, i) => (i ? h : { ...h, field_meta: { person: proof() } }));
    const group = linked.concat(direct);
    const held = annualOnlyConflicts({ ...coops, officeholders: linked }, group, new Set());
    expect(group.filter((h) => !held.has(h))).toEqual([linked[0], direct]);
    expect(annualOnlyConflicts(coops, links, new Set(links.map((h) => h.source_key))).size).toBe(0);
    for (const row of [
      { ...board, placeholder: true },
      { ...board, field_meta: {} },
      { ...board, body_size: null },
      { ...board, office_type_id: 'city-council' },
    ]) {
      expect(annualOnlyConflicts({ ...coops, offices: [row] }, links, new Set()).size).toBe(0);
    }
  });
  it('does not bypass the existing shrink warning when the projected edition is too small', () => {
    const warn = (rows: number) =>
      shrinkWarnings({ officeholders: 100 }, [{ name: 'officeholders', rows }]);
    expect(warn(98 - links.length)).toEqual([]);
    expect(warn(97 - links.length)).toEqual([
      { table: 'officeholders', before: 100, rows: 94, shortfall: 1 },
    ]);
  });
});
