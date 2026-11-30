// The walk on the saved records of the motion-rule fixtures, read through the facts functions
// (TEST-spike-22; PIPE-motion-rules "Fixtures"; D-783).
import { beforeAll, describe, expect, it } from 'vitest';
import { loadMotionRules } from '../../lib/data-files-records.ts';
import type { StoredLabel } from '../../records/label-collect.ts';
import { compileMotionRules } from '../../records/motion-rules.ts';
import { readBodyFixtures } from '../../records/motion-rules.fixtures.ts';
import type { BodyFixtures } from '../../records/motion-rules.fixtures.ts';
import type { RollCallFacts } from '../../records/select.ts';
import { fixtureVersion, storedLabel } from './measurements.fixtures.ts';
import type { VersionRow } from './resolver.ts';
import { WALKED } from './walk-expected.ts';
import { WALK_COLUMNS, findWalked, walkCsv, walkRows } from './walk.ts';

let bodies: ReadonlyMap<string, BodyFixtures> = new Map();
let facts: RollCallFacts[] = [];

beforeAll(async () => {
  const out = new Map<string, BodyFixtures>();
  for (const [body, file] of await loadMotionRules()) {
    out.set(body, await readBodyFixtures(body, compileMotionRules(file)));
  }
  bodies = out;
  facts = [...out.values()].flatMap((b) => [...b.facts.values()]);
}, 60_000);

/** The listed versions of the walked measures, as the code half would give them. */
function versions(): VersionRow[] {
  const out = new Map<string, VersionRow>();
  for (const a of WALKED) {
    const f = findWalked(facts, a);
    if (f === null || f.measureKey === null) continue;
    const code = f.versionCode ?? (a.group === 'washington' ? 't0123456789ab' : 'ih');
    const key = `${f.measureKey}@${code}`;
    const known = out.get(key);
    out.set(key, {
      ...fixtureVersion(out.size + 1, { group: a.group }),
      version_key: key,
      measure_key: f.measureKey,
      version_code: code,
      basis: a.textBasis ?? known?.basis ?? 'whole',
      code_mixed: a.codeMixed ?? known?.code_mixed ?? false,
    });
  }
  return [...out.values()];
}

/** Labels that agree with every assertion, by version key. */
function agreeingLabels(rows: readonly VersionRow[]): Map<string, readonly StoredLabel[]> {
  const out = new Map<string, readonly StoredLabel[]>(rows.map((v) => [v.version_key, []]));
  for (const a of WALKED) {
    const f = findWalked(facts, a);
    if (f === null) continue;
    const v = rows.find(
      (row) =>
        row.measure_key === f.measureKey &&
        (row.version_code === f.versionCode || f.versionCode === null),
    );
    if (v === undefined || a.label === null) continue;
    const family = a.label.family ?? `${a.label.issue}.military-aid-israel`;
    out.set(v.version_key, [
      storedLabel(family, {
        yesMeans:
          a.binding === false || a.label.yesMeans === 'none'
            ? null
            : a.label.yesMeans === 'reverses'
              ? 'reverses'
              : 'advances',
        labelReason: a.binding === false ? 'non_binding' : null,
        mixed: v.code_mixed,
      }),
    ]);
  }
  return out;
}

describe('the walk', () => {
  it('the twelve rows are found', () => {
    const rows = walkRows({ facts, versions: versions(), labels: null });
    expect(rows.map((r) => r.walked)).toEqual(WALKED.map((a) => a.id));
    for (const row of rows) expect(row.rollCallKey, row.walked).not.toBeNull();
    expect(new Set(rows.map((r) => r.rollCallKey)).size).toBe(12);
  });

  it('with labels that agree with the assertions every row matches', () => {
    const v = versions();
    const rows = walkRows({ facts, versions: v, labels: agreeingLabels(v) });
    for (const row of rows) {
      expect({ id: row.walked, result: row.result, checks: row.checks }).toMatchObject({
        id: row.walked,
        result: 'match',
      });
    }
  });

  it('without labels the roll-call fields are ok and the label fields pending', () => {
    const rows = walkRows({ facts, versions: versions(), labels: null });
    for (const row of rows) {
      for (const [name, check] of row.checks) {
        if (name === 'label' || name === 'binding')
          expect(check, `${row.walked} ${name}`).toBe('pending');
        else if (name !== 'counted' && name !== 'code_mixed')
          expect(check, `${row.walked} ${name}`).toBe('ok');
      }
      expect(row.result, row.walked).not.toBe('mismatch');
    }
    // A roll-call reason decides the count without a label; a label reason waits for one.
    const byId = new Map(rows.map((r) => [r.walked, r]));
    expect(byId.get('sjres98-discharge')?.checks).toContainEqual(['counted', 'ok']);
    expect(byId.get('hjres35')?.checks).toContainEqual(['counted', 'pending']);
    expect(byId.get('sjres98-point-of-order')?.result).toBe('match');
    const csv = walkCsv(rows);
    expect(csv.split('\n')[0]).toBe(WALK_COLUMNS.join(','));
    expect(csv.trimEnd().split('\n')).toHaveLength(13);
  });

  it('a kind changed in the test gives mismatch', () => {
    const target = findWalked(
      facts,
      WALKED.find((a) => a.id === 'hjres35') ?? (WALKED[0] as never),
    );
    const changed = facts.map((f) =>
      f.key === target?.key ? { ...f, kind: 'procedure' as const } : f,
    );
    const v = versions();
    const rows = walkRows({ facts: changed, versions: v, labels: agreeingLabels(v) });
    const row = rows.find((r) => r.walked === 'hjres35');
    expect(row?.result).toBe('mismatch');
    expect(row?.checks).toContainEqual(['kind', 'off']);
    expect(walkCsv(rows)).toContain('kind=off');
  });

  it('WALKED agrees with expected.yaml', () => {
    for (const a of WALKED) {
      const body = a.group === 'washington' ? `wa-${a.chamber}` : `us-${a.chamber}`;
      const f = findWalked(facts, a);
      expect(f, a.id).not.toBeNull();
      if (f === null) continue;
      const name = `${f.key.replace(/[:/]/g, '_')}${a.group === 'washington' ? '.json' : '.csv'}`;
      const row = bodies.get(body)?.expected[name];
      expect(row, `${a.id} ${name}`).toBeDefined();
      if (row === undefined) continue;
      if (a.kind !== null) expect(a.kind, a.id).toBe(row.kind);
      if (a.yesRelation !== null) expect(a.yesRelation, a.id).toBe(row.yes_relation);
      if (a.storedReason !== 'not_asserted')
        expect(a.storedReason, a.id).toBe(row.not_counted_reason);
    }
  });
});
