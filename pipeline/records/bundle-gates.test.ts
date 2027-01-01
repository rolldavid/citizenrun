import { describe, expect, it } from 'vitest';
import type { BIssueFamily, BPositionClaim, KindManifest } from '@citizenrun/shared/kinds';
import { bodyCheckLines } from './build-local.ts';
import { bodyCheckName } from './body-check-name.ts';
import { mergeScopes } from './bundle-assemble.ts';
import type { FinalRows } from './bundle-assemble.ts';
import {
  checkRecordsGates,
  perBodyChecks,
  personalDataCheck,
  rubricPhrasesCheck,
  schemaValidCheck,
} from './bundle-gates.ts';
import type { PreviousBundle } from './bundle-inputs.ts';
import { issueFamilyRows } from './rubric.ts';
import {
  FAMILY_AID,
  FAMILY_PLAN,
  FM1,
  FM2,
  M3,
  RC,
  fixtureChecks,
  fixtureQuotes,
  fixtureRubric,
  fixtureScopeRows,
  generatedRollCalls,
  label,
  personalQuote,
} from './__fixtures__/bundle/zz-world.ts';

const FM1_PLAN = `${FM1}|us-house|${FAMILY_PLAN}|votes`;

function finalRows(): FinalRows {
  const scopes = fixtureScopeRows();
  const merged = mergeScopes(
    [
      { scope: 'US', rows: scopes.US },
      { scope: 'NC', rows: scopes.NC },
    ],
    [{ scope: 'US', rows: fixtureQuotes() }],
  );
  return {
    ...merged.rows,
    issue_families: issueFamilyRows(fixtureRubric()),
    label_changes: [],
    override_resolutions: [],
    record_report_resolutions: [],
  };
}

function families(rows: FinalRows): Map<string, BIssueFamily> {
  return new Map(rows.issue_families.map((family) => [family.source_key, family]));
}

function gates(rows: FinalRows, previous: PreviousBundle | null = null) {
  return checkRecordsGates(rows, { families: families(rows), previous });
}

function failing(rows: FinalRows, previous: PreviousBundle | null = null): string[] {
  return gates(rows, previous)
    .filter((gate) => !gate.passed)
    .map((gate) => gate.name);
}

function withClaim(rows: FinalRows, change: (claim: BPositionClaim) => BPositionClaim): FinalRows {
  return {
    ...rows,
    position_claims: rows.position_claims.map((claim) =>
      claim.source_key === FM1_PLAN ? change(claim) : claim,
    ),
  };
}

function previousWithRollCalls(part: string, rows: number): PreviousBundle {
  return {
    version: '20261201T000000Z-records',
    manifest: {
      files: [
        {
          name: 'roll_calls',
          part,
          path: `roll_calls/${part}.ndjson.gz`,
          sha256: '0'.repeat(64),
          bytes: 1,
          rows,
        },
      ],
    } as unknown as KindManifest,
    rows: { record_bodies: [], member_votes: [], label_changes: [] },
  };
}

function withGenerated(rows: FinalRows, n: number): FinalRows {
  const generated = generatedRollCalls('nc-senate', n);
  return {
    ...rows,
    measures: [...rows.measures, generated.measure],
    roll_calls: [...rows.roll_calls, ...generated.rollCalls],
  };
}

describe('checkRecordsGates', () => {
  it('the fixture rows pass every gate and every row parses', () => {
    const rows = finalRows();
    expect(rows.position_claims.length).toBe(4);
    expect(failing(rows)).toEqual([]);
    expect(gates(rows).map((gate) => gate.name)).toEqual([
      'records_gate_01',
      'records_gate_02',
      'records_gate_03',
      'records_gate_04',
      'records_gate_05',
      'records_gate_06',
      'records_gate_07',
      'records_gate_08',
      'records_gate_09',
      'records_gate_10',
    ]);
    expect(schemaValidCheck(rows).passed).toBe(true);
  });

  it('01: a member vote the evidence names is missing', () => {
    const rows = finalRows();
    const broken = {
      ...rows,
      member_votes: rows.member_votes.filter((vote) => vote.source_key !== `${RC.R1}|${FM1}`),
    };
    expect(failing(broken)).toEqual(['records_gate_01']);
    const detail = gates(broken)[0]?.detail ?? '';
    expect(detail).toBe(`checked 4; failed 1: ${FM1_PLAN}`);
  });

  it('01: a measure entry whose label is missing, and a quote entry that resolves', () => {
    const rows = withClaim(finalRows(), (claim) => ({
      ...claim,
      evidence: [
        ...claim.evidence,
        { type: 'quote', key: fixtureQuotes()[0]?.source_key ?? '', counted: false },
      ],
    }));
    expect(failing(rows)).toEqual([]);
    const missing = withClaim(finalRows(), (claim) => ({
      ...claim,
      evidence: [
        ...claim.evidence,
        {
          type: 'measure',
          key: M3,
          label: `${M3}@ih|medicare-for-all|`,
          yes_means: 'advances',
          counted: true,
        },
      ],
    }));
    expect(failing(missing)).toContain('records_gate_01');
  });

  it('02: a number that differs from the recount fails', () => {
    expect(
      failing(withClaim(finalRows(), (c) => ({ ...c, not_voting: c.not_voting + 1 }))),
    ).toEqual(['records_gate_02']);
    expect(
      failing(
        withClaim(finalRows(), (c) => ({
          ...c,
          advances: { ...c.advances, passed: c.advances.passed === 0 ? 1 : 0 },
        })),
      ),
    ).toEqual(['records_gate_02']);
  });

  it('03: a category needs five counted votes and a votes kind', () => {
    const result = (m: number, kind: BPositionClaim['kind'] = 'votes') =>
      gates(
        withClaim(finalRows(), (c) => ({ ...c, m_counted: m, kind, category: 'mostly_for' })),
      )[2];
    expect(result(5)?.passed).toBe(true);
    expect(result(4)?.passed).toBe(false);
    expect(result(5, 'sponsorship')?.passed).toBe(false);
  });

  it('04: a counted vote on a tagged label fails', () => {
    const rows = finalRows();
    const broken = {
      ...rows,
      measure_labels: rows.measure_labels.map((row) =>
        row.source_key === label.L1 ? { ...row, status: 'tagged' as const, audited_on: null } : row,
      ),
    };
    expect(failing(broken)).toEqual(['records_gate_04']);
  });

  it('05: a count with an incomplete member row fails; complete passes', () => {
    const rows = finalRows();
    const member = (complete: boolean) => ({
      ...rows,
      record_body_members: rows.record_body_members.map((m) =>
        m.person_key === FM2 && m.body_key === 'us-house' ? { ...m, complete } : m,
      ),
    });
    expect(failing(member(false))).toEqual(['records_gate_05']);
    expect(failing(member(true))).toEqual([]);
  });

  it('06: money beside a roll call fails', () => {
    const broken = withClaim(finalRows(), (c) => ({
      ...c,
      evidence: [...c.evidence, { type: 'money', key: 'fixture-money', counted: false }],
    }));
    expect(failing(broken)).toEqual(['records_gate_06']);
  });

  it('07: a directed body without a passed audit, and a claim on a listed body', () => {
    const rows = finalRows();
    const unaudited = {
      ...rows,
      record_bodies: rows.record_bodies.map((b) =>
        b.source_key === 'us-house' ? { ...b, audit_status: 'in_progress' as const } : b,
      ),
    };
    expect(failing(unaudited)).toEqual(['records_gate_07']);
    const onSenate = withClaim(rows, (c) => ({ ...c, body_key: 'us-senate' }));
    expect(failing(onSenate)).toContain('records_gate_07');
  });

  it('08: evidence on a title-only version fails, counted or not', () => {
    const rows = finalRows();
    const broken = {
      ...rows,
      measure_versions: rows.measure_versions.map((v) =>
        v.measure_key === M3
          ? { ...v, text_basis: 'title' as const, text_sha256: null, text_chars: null }
          : v,
      ),
    };
    expect(failing(broken)).toEqual(['records_gate_08']);
  });

  it('09: a country, a family of another issue, two topic names and a foreign version each fail', () => {
    const rows = finalRows();
    const relabel = (change: Record<string, unknown>) => ({
      ...rows,
      measure_labels: rows.measure_labels.map((row) =>
        row.source_key === label.LNC ? { ...row, ...change } : row,
      ),
    });
    expect(failing(relabel({ country: 'US' }))).toEqual(['records_gate_09']);
    expect(failing(relabel({ family_id: FAMILY_AID }))).toEqual(['records_gate_09']);
    expect(failing(relabel({ family_id: null }))).toEqual(['records_gate_09']);
    const plan = rows.issue_families.find((f) => f.source_key === FAMILY_PLAN);
    if (plan === undefined) throw new Error('fixture family');
    const twoTopics = {
      ...rows,
      issue_families: [
        ...rows.issue_families,
        { ...plan, source_key: 'medicare-for-all.fixture-other', issue_topic_name: 'Another name' },
      ],
    };
    expect(failing(twoTopics)).toEqual(['records_gate_09']);
    const foreign = {
      ...rows,
      roll_calls: rows.roll_calls.map((r) =>
        r.source_key === RC.RNC ? { ...r, version_key: `${M3}@ih` } : r,
      ),
    };
    expect(failing(foreign)).toContain('records_gate_09');
  });

  it('10: 95 of 100 holds nothing, 94 of 100 holds; another coverage and no live roll calls are skipped', () => {
    const previous = previousWithRollCalls('nc-senate', 100);
    const detail = (n: number, coverage: 'votes' | 'no_vote_data' = 'votes') => {
      const rows = withGenerated(finalRows(), n);
      const changed = {
        ...rows,
        record_bodies: rows.record_bodies.map((b) =>
          b.source_key === 'nc-senate' ? { ...b, coverage } : b,
        ),
      };
      const gate = gates(changed, previous)[9];
      expect(gate?.passed).toBe(true);
      return gate?.detail ?? '';
    };
    expect(detail(95)).toBe('nc-senate: staged 95, live 100, hold_expected false');
    expect(detail(94)).toBe('nc-senate: staged 94, live 100, hold_expected true');
    expect(detail(0, 'no_vote_data')).toBe('no body part compared');
    expect(gates(finalRows())[9]?.detail).toBe('no body part compared');
  });

  it('10: a body that would hold is named first, so a long line never cuts it off', () => {
    const keys = Array.from(
      { length: 120 },
      (_, n) => `legistar:fixture-city-council-${String(n).padStart(3, '0')}`,
    );
    const last = keys.at(-1) ?? '';
    const base = previousWithRollCalls('nc-senate', 100);
    const file = base.manifest.files.find((f) => f.name === 'roll_calls');
    const body = finalRows().record_bodies[0];
    const rollCall = finalRows().roll_calls[0];
    if (file === undefined || body === undefined || rollCall === undefined) {
      throw new Error('the fixture has no roll call');
    }
    const previous = {
      ...base,
      manifest: {
        ...base.manifest,
        files: keys.map((part) => ({ ...file, part, rows: part === last ? 100 : 1 })),
      },
    };
    const rows = {
      ...finalRows(),
      record_bodies: keys.map((key) => ({ ...body, source_key: key, coverage: 'votes' as const })),
      roll_calls: keys.map((key, n) => ({
        ...rollCall,
        source_key: `${key}:${String(n)}`,
        body_key: key,
      })),
    };
    const detail = gates(rows, previous)[9]?.detail ?? '';
    expect(detail.length).toBe(2000);
    expect(detail.startsWith(`${last}: staged 1, live 100, hold_expected true; `)).toBe(true);
  });
});

describe('the other checks of the manifest', () => {
  it('preserves distinct long body checks through the manifest without hiding missing gates', () => {
    const first = 'az-' + 'a'.repeat(76) + 'b';
    const second = first.slice(0, -1) + 'c';
    const written = bodyCheckLines(first, 'off', 'ok', 4);
    const found = perBodyChecks([first, second], written, new Set());
    expect(found.slice(0, 3)).toEqual(written);
    expect(found[2]?.detail).toBe('4');
    expect(found.slice(3).every((line) => !line.passed)).toBe(true);
    const names = found.map((line) => line.name);
    expect(new Set(names).size).toBe(6);
    expect([...names, bodyCheckName('audit_file', first)].every((name) => name.length <= 80)).toBe(
      true,
    );
    const fits = 'a'.repeat(65);
    expect(bodyCheckName('people_missing', fits)).toBe('people_missing:' + fits);
    expect(bodyCheckName('people_missing', fits + 'b')).not.toBe('people_missing:' + fits);
  });

  it('per-body checks are copied, and one the outputs lack fails', () => {
    const checks = perBodyChecks(['us-house', 'nc-house'], fixtureChecks('US'), new Set());
    expect(checks.slice(0, 3)).toEqual([
      { name: 'motion_rules:us-house', passed: true, detail: 'stage=directed; reason=ok' },
      { name: 'recall:us-house', passed: true, detail: 'stage=directed; reason=ok' },
      { name: 'people_missing:us-house', passed: true, detail: '1' },
    ]);
    expect(checks.slice(3).every((check) => !check.passed)).toBe(true);
  });

  it('the local bodies without a vote are one counted line, and a failed or missing line stays its own', () => {
    const quiet = Array.from({ length: 6000 }, (_, n) => `legistar:minutes-fixture-${String(n)}`);
    const voting = 'legistar:fixture-city';
    const broken = 'legistar:fixture-broken';
    const lost = 'legistar:fixture-lost';
    const written = [
      ...bodyCheckLines(voting, 'listed', 'ok', 2),
      ...quiet.flatMap((key, n) =>
        bodyCheckLines(key, 'off', n < 4000 ? 'few_votes' : 'coverage', 0),
      ),
      ...bodyCheckLines(broken, 'off', 'few_votes', 0).map((line) =>
        line.name.startsWith('recall:') ? { ...line, passed: false, detail: 'broken' } : line,
      ),
      ...bodyCheckLines('nc-house', 'off', 'few_votes', 0),
    ];
    const found = perBodyChecks(
      [voting, ...quiet, broken, lost, 'nc-house'],
      written,
      new Set([voting]),
    );
    expect(found.map((line) => [line.name, line.passed])).toEqual([
      [`motion_rules:${voting}`, true],
      [`recall:${voting}`, true],
      [`people_missing:${voting}`, true],
      [`recall:${broken}`, false],
      [`motion_rules:${lost}`, false],
      [`recall:${lost}`, false],
      [`people_missing:${lost}`, false],
      ['motion_rules:nc-house', true],
      ['recall:nc-house', true],
      ['people_missing:nc-house', true],
      ['bodies_without_votes', true],
    ]);
    expect(found.at(-1)?.detail).toBe(
      '6001 local bodies with no vote: stage=off; reason=coverage (2000), stage=off; reason=few_votes (4001)',
    );
  });

  it('rubric_phrases names the family, field and rule; a clean rubric passes', () => {
    const files = [...fixtureRubric().values()].flatMap((file) => file.families);
    expect(rubricPhrasesCheck(files).passed).toBe(true);
    const broken = [...fixtureRubric('would end the fixture plan').values()].flatMap(
      (f) => f.families,
    );
    const check = rubricPhrasesCheck(broken);
    expect(check.passed).toBe(false);
    expect(check.detail).toContain(`${FAMILY_PLAN} effect_phrase starts_with_would`);
    const spanish = files.map((f) => ({ ...f, reverse_phrase_es: 'usted debe votar' }));
    expect(rubricPhrasesCheck(spanish).detail).toContain('reverse_phrase_es second_person');
  });

  it('personal_data names the file, key and field, never the value', () => {
    const rows = finalRows();
    expect(personalDataCheck(rows).passed).toBe(true);
    const quote = personalQuote();
    const check = personalDataCheck({ ...rows, person_quotes: [...rows.person_quotes, quote] });
    expect(check.passed).toBe(false);
    expect(check.detail).toMatch(/^checked \d+; failed 1: /);
    expect(check.detail).toContain(`person_quotes ${quote.source_key} quote`);
    expect(check.detail).not.toContain('Main Street');
    const motion = personalDataCheck({
      ...rows,
      roll_calls: rows.roll_calls.map((r) =>
        r.source_key === RC.R1 ? { ...r, motion_text: 'Call 202-555-0143 (fixture)' } : r,
      ),
    });
    expect(motion.detail).toContain(`roll_calls ${RC.R1} motion_text`);
    expect(motion.detail).not.toContain('555');
  });

  it('schema_valid names the file and key of a row that fails its schema', () => {
    const rows = withClaim(finalRows(), (c) => ({ ...c, category: 'mostly_for' }));
    const check = schemaValidCheck(rows);
    expect(check.passed).toBe(false);
    expect(check.detail).toContain(`position_claims ${FM1_PLAN}`);
  });
});
