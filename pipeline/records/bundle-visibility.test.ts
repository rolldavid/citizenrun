import { describe, expect, it } from 'vitest';
import {
  applyVisibility,
  directedMeasures,
  officialVotes,
  recalledBodies,
} from './bundle-visibility.ts';
import {
  M1,
  M6,
  MNC,
  RC,
  bodyRow,
  fixtureInputs,
  fixtureScopeRows,
  label,
} from './__fixtures__/bundle/zz-world.ts';

/** Every body of the fixture, as when each has a passed recall check. */
const ALL = new Set(['us-house', 'us-senate', 'nc-house', 'nc-senate']);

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
    const out = applyVisibility(visibilityRows(), ALL);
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
    const out = applyVisibility(listedHouse, ALL);
    expect(out.position_claims).toEqual([]);
    expect(out.record_bodies.every((b) => b.composition === null)).toBe(true);
    expect(out.measure_labels.every((row) => row.yes_means === null)).toBe(true);
    const directed = applyVisibility(rows, ALL);
    expect(directed.position_claims.length).toBe(rows.position_claims.length);
    expect(
      directed.record_bodies.find((b) => b.source_key === 'us-house')?.composition,
    ).not.toBeNull();
  });
});

describe('topics', () => {
  const keysOf = (recalled: readonly string[], rows = visibilityRows()) =>
    applyVisibility(rows, new Set(recalled)).measure_labels.map((row) => row.source_key);
  const without = (...bodies: string[]) => [...ALL].filter((key) => !bodies.includes(key));

  it('a body with no passed recall check has no label, no claim and no numbers over its labels', () => {
    const rows = visibilityRows();
    const asymmetry = { as_of: '2026-12-09', by_yes_majority: [] };
    const counted = {
      ...rows,
      record_bodies: rows.record_bodies.map((body) => ({ ...body, asymmetry })),
    };
    const out = applyVisibility(counted, new Set(without('us-house', 'us-senate')));
    expect(out.measure_labels.map((row) => row.source_key)).toEqual([label.LNC]);
    expect(out.position_claims).toEqual([]);
    const body = new Map(out.record_bodies.map((row) => [row.source_key, row]));
    expect(body.get('us-house')).toMatchObject({ asymmetry: null, composition: null });
    expect(body.get('nc-house')?.asymmetry).toEqual(asymmetry);
    expect(out.record_bodies.map((row) => row.stage)).toEqual(
      rows.record_bodies.map((row) => row.stage),
    );
  });

  it('the two chambers of a legislature open together: a bill of one is voted on in the other', () => {
    expect(keysOf(without('us-senate'))).toEqual([label.LNC]);
    expect(keysOf(without('us-house'))).toEqual([label.LNC]);
    expect(keysOf([...ALL])).toContain(label.L1);
  });

  it('a chamber that is off holds nothing back, and one passed check is always needed', () => {
    const rows = visibilityRows();
    const senateOff = {
      ...rows,
      record_bodies: rows.record_bodies.map((body) =>
        body.source_key === 'us-senate' ? { ...body, stage: 'off' as const } : body,
      ),
    };
    expect(keysOf(without('us-senate'), senateOff)).toContain(label.L1);
    // Both chambers of NC are off here.
    expect(keysOf(without('nc-senate'))).toContain(label.LNC);
    expect(keysOf(without('nc-house', 'nc-senate'))).not.toContain(label.LNC);
  });

  it('a local body opens by itself, whatever its state has', () => {
    const rows = visibilityRows();
    const city = 'legistar:fixture-city';
    const local = {
      ...rows,
      record_bodies: [
        ...rows.record_bodies,
        { ...bodyRow('nc-house'), source_key: city, tier: 'local' as const },
      ],
      measures: rows.measures.map((row) =>
        row.source_key === MNC ? { ...row, body_key: city } : row,
      ),
    };
    expect(keysOf([city], local)).toEqual([label.LNC]);
    expect(keysOf([...ALL], local)).not.toContain(label.LNC);
  });

  it("recalledBodies reads the agent's passed run, never the owner's", () => {
    const { audits } = fixtureInputs();
    const file = audits.get('us-house');
    if (file === undefined) throw new Error('fixture audits');
    expect(recalledBodies(audits).has('us-house')).toBe(true);
    const owner = { ...file, runs: file.runs.filter((run) => run.recall_by === 'owner') };
    expect(owner.runs.length).toBeGreaterThan(0);
    expect(recalledBodies(new Map([['us-house', owner]])).size).toBe(0);
  });
});

describe('officialVotes', () => {
  it('leaves out a vote whose link is on no official host of its body, with its member votes', () => {
    const { US } = fixtureScopeRows();
    expect(officialVotes(US)).toEqual({ rows: US, left: [] });
    const rows = {
      ...US,
      roll_calls: US.roll_calls.map((row) =>
        row.source_key === RC.R1 ? { ...row, source_url: 'https://proxy.example.test/1' } : row,
      ),
    };
    const out = officialVotes(rows);
    expect(out.left).toEqual([RC.R1]);
    expect(out.rows.roll_calls.map((row) => row.source_key)).not.toContain(RC.R1);
    expect(out.rows.roll_calls.length).toBe(US.roll_calls.length - 1);
    expect(out.rows.member_votes.some((row) => row.roll_call_key === RC.R1)).toBe(false);
    expect(out.rows.member_votes.some((row) => row.roll_call_key === RC.R2)).toBe(true);
  });
});
