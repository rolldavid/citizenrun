import { describe, expect, it } from 'vitest';
import { applyVisibility, directedMeasures } from './bundle-visibility.ts';
import { M1, M6, MNC, bodyRow, fixtureScopeRows, label } from './__fixtures__/bundle/zz-world.ts';

function visibilityRows() {
  const { US, NC } = fixtureScopeRows();
  return {
    record_bodies: [...US.record_bodies, ...NC.record_bodies],
    measures: [...US.measures, ...NC.measures],
    measure_labels: [...US.measure_labels, ...NC.measure_labels],
    roll_calls: [...US.roll_calls, ...NC.roll_calls],
    position_claims: US.position_claims,
  };
}

describe('applyVisibility', () => {
  it('a label on a measure voted only by a listed body loses yes_means; one voted by a directed body keeps it', () => {
    const out = applyVisibility(visibilityRows());
    const byKey = new Map(out.measure_labels.map((row) => [row.source_key, row]));
    expect(byKey.get(label.L6)?.yes_means).toBeNull();
    expect(byKey.get(label.LNC)?.yes_means).toBeNull();
    expect(byKey.get(label.L1)?.yes_means).toBe('advances');
    expect(byKey.get(label.L2)?.yes_means).toBe('reverses');
    expect(out.measure_labels.length).toBe(visibilityRows().measure_labels.length);
  });

  it('a measure of a directed body keeps its direction without a roll call there', () => {
    const rows = visibilityRows();
    const withoutVote = {
      ...rows,
      roll_calls: rows.roll_calls.filter((r) => r.measure_key !== M1),
    };
    expect(directedMeasures(withoutVote).has(M1)).toBe(true);
    expect(directedMeasures(withoutVote).has(M6)).toBe(false);
    expect(directedMeasures(withoutVote).has(MNC)).toBe(false);
  });

  it('claims and composition of non-directed bodies are absent', () => {
    const rows = visibilityRows();
    const listedHouse = {
      ...rows,
      record_bodies: rows.record_bodies.map((b) =>
        b.source_key === 'us-house'
          ? bodyRow('us-house', {
              stage: 'listed',
              audit_status: 'none',
              audited_on: null,
              directed_on: null,
            })
          : b,
      ),
    };
    expect(listedHouse.record_bodies[0]?.composition).not.toBeNull();
    const out = applyVisibility(listedHouse);
    expect(out.position_claims).toEqual([]);
    expect(out.record_bodies.every((b) => b.composition === null)).toBe(true);
    expect(out.measure_labels.every((row) => row.yes_means === null)).toBe(true);
    const directed = applyVisibility(rows);
    expect(directed.position_claims.length).toBe(rows.position_claims.length);
    expect(
      directed.record_bodies.find((b) => b.source_key === 'us-house')?.composition,
    ).not.toBeNull();
  });
});
