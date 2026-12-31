import { BRecordBodySchema, MotionRuleRowSchema } from '@citizenrun/shared/kinds';
import { describe, expect, it } from 'vitest';
import {
  LegistarClientsFileSchema,
  RecordsAuditsFileSchema,
  RecordsBodiesFileSchema,
} from '../lib/data-files.ts';
import type { RecordsAuditsFile, RecordsBodyEntry } from '../lib/data-files.ts';
import {
  MINUTES_AUDIT_MAX_AGE_DAYS,
  atPublishedVotes,
  auditState,
  bodyAsOf,
  bodyCoverage,
  bodyStage,
  localMotionRuleSummary,
  minutesAuditState,
  minutesBodyEntry,
  minutesBodyRow,
  minutesBodyStage,
  recallState,
  recordBodyRow,
} from './bodies.ts';
import type { MinutesBodyChecks } from './bodies.ts';
import { minutesAudits, minutesBody } from './__fixtures__/minutes-bundle/zz-minutes-bundle.ts';
import { LOCAL_FAILURE_REASONS } from './rows.ts';
import type { AuditState, BodyChecks, BodyRowInput, RecallState } from './bodies.ts';

// --- fixtures (made-up entries and audit files, validated by the repository's schemas) ---

/** A fixture body entry; `key`, `tier` and the rest are overridable. */
function fixtureEntry(partial: Partial<RecordsBodyEntry> = {}): RecordsBodyEntry {
  const entry = {
    key: 'tx-house',
    name: 'Fixture House of Representatives',
    tier: 'state',
    scope: 'TX',
    state: 'TX',
    office_type_ids: ['state-house'],
    jurisdiction: null,
    legistar_client: null,
    source: 'openstates',
    screen: 'on',
    clerk_contact_url: null,
    coverage: 'votes',
    coverage_reason: null,
    stage_target: 'listed',
    window_from: '2023-01-10',
    minutes_url: null,
    official_hosts: ['capitol.texas.gov'],
    sort: 310,
    ...partial,
  };
  const [parsed] = RecordsBodiesFileSchema.parse([entry]);
  if (parsed === undefined) throw new Error('fixture entry did not parse');
  return parsed;
}

function congressEntry(partial: Partial<RecordsBodyEntry> = {}): RecordsBodyEntry {
  return fixtureEntry({
    key: 'us-house',
    name: 'Fixture House',
    tier: 'congress',
    scope: 'US',
    state: null,
    office_type_ids: ['us-house'],
    source: 'voteview',
    screen: null,
    stage_target: 'directed',
    window_from: '2023-01-03',
    official_hosts: ['clerk.house.gov', 'www.govinfo.gov'],
    sort: 10,
    ...partial,
  });
}

let runCounter = 0;
function runId(): string {
  runCounter += 1;
  return `00000000-0000-4000-8000-${String(runCounter).padStart(12, '0')}`;
}

/** `drawn` recall entries, the first `misses` of which belong under an issue. */
function recallEntries(
  drawn: number,
  misses: number,
): { measure: string; belongs_under: string | null }[] {
  return Array.from({ length: drawn }, (_, i) => ({
    measure: `congress:118:hr:${String(i + 1)}`,
    belongs_under: i < misses ? 'healthcare' : null,
  }));
}

type RunSpec =
  | { by: 'agent'; drawnOn: string; drawn?: number; misses: number }
  | {
      by: 'owner';
      drawnOn: string;
      result: 'passed' | 'failed' | 'in_progress';
      signedOn?: string | null;
    };

function fixtureAudits(body: string, runs: readonly RunSpec[]): RecordsAuditsFile {
  return RecordsAuditsFileSchema.parse({
    body,
    runs: runs.map((spec) =>
      spec.by === 'agent'
        ? {
            run_id: runId(),
            drawn_on: spec.drawnOn,
            rubric_version: '2027.1',
            recall_by: 'agent',
            labels: [],
            lines: [],
            recall: recallEntries(spec.drawn ?? 30, spec.misses),
            composition_signed_on: null,
            result: 'in_progress',
            monthly: [],
          }
        : {
            run_id: runId(),
            drawn_on: spec.drawnOn,
            rubric_version: '2027.1',
            recall_by: 'owner',
            labels: [],
            lines: [],
            recall: recallEntries(30, 0),
            composition_signed_on: spec.signedOn ?? null,
            result: spec.result,
            monthly: [],
          },
    ),
  });
}

const PASSED_RECALL: RecallState = recallState(
  fixtureAudits('tx-house', [{ by: 'agent', drawnOn: '2027-01-05', misses: 1 }]),
);
const NO_AUDIT: AuditState = { status: 'none', auditedOn: null, runId: null };
const PASSED_AUDIT: AuditState = auditState(
  fixtureAudits('us-house', [
    { by: 'owner', drawnOn: '2027-02-10', result: 'passed', signedOn: '2027-03-01' },
  ]),
);

function checks(partial: Partial<BodyChecks> = {}): BodyChecks {
  return {
    coverage: { coverage: 'votes', reason: null },
    motionRulesPass: true,
    recall: PASSED_RECALL,
    members: { complete: 6, total: 10 },
    audit: NO_AUDIT,
    ...partial,
  };
}

function rowInput(partial: Partial<BodyRowInput> = {}): BodyRowInput {
  return {
    entry: fixtureEntry(),
    checks: checks(),
    today: '2027-04-01',
    asOf: '2027-03-28',
    composition: null,
    asymmetry: null,
    motionRules: {
      rows: [
        {
          kind: 'passage',
          yes_relation: 'for_measure',
          counted: true,
          fast_track_statute: null,
          examples: ['On passage'],
        },
      ],
      version: '2027.1',
    },
    previous: null,
    ...partial,
  };
}

// --- the stage ---

describe('bodyStage', () => {
  it('failing fixtures stay off whatever is requested', () => {
    const result = bodyStage(
      congressEntry({ stage_target: 'directed' }),
      checks({ motionRulesPass: false, audit: PASSED_AUDIT }),
    );
    expect(result.stage).toBe('off');
    expect(result.holds).toContain('motion_rules');
  });

  it('passed recall and 60% complete members are listed', () => {
    const result = bodyStage(fixtureEntry({ stage_target: 'listed' }), checks());
    expect(PASSED_RECALL).toMatchObject({ kind: 'agent_run', misses: 1, passed: true });
    expect(result.stage).toBe('listed');
    expect(result.holds).not.toContain('members_incomplete');
  });

  it('half complete is not enough', () => {
    const result = bodyStage(fixtureEntry(), checks({ members: { complete: 5, total: 10 } }));
    expect(result).toEqual({ stage: 'off', holds: ['members_incomplete'] });
  });

  it('a body with no members is not complete', () => {
    const result = bodyStage(fixtureEntry(), checks({ members: { complete: 0, total: 0 } }));
    expect(result).toEqual({ stage: 'off', holds: ['members_incomplete'] });
  });

  it('two recall misses fail the check and leave the body listed', () => {
    const recall = recallState(
      fixtureAudits('tx-house', [{ by: 'agent', drawnOn: '2027-01-05', misses: 2 }]),
    );
    expect(recall).toMatchObject({ kind: 'agent_run', drawn: 30, misses: 2, passed: false });
    const result = bodyStage(fixtureEntry(), checks({ recall }));
    expect(result).toEqual({ stage: 'listed', holds: ['recall_failed', 'audit_not_passed'] });
  });

  it('a body no recall check was made for is listed', () => {
    const result = bodyStage(fixtureEntry(), checks({ recall: { kind: 'none' } }));
    expect(result).toEqual({ stage: 'listed', holds: ['recall_missing', 'audit_not_passed'] });
  });

  it('a passed owner audit with a failed recall check stays listed', () => {
    const recall = recallState(
      fixtureAudits('us-house', [{ by: 'agent', drawnOn: '2027-01-05', misses: 2 }]),
    );
    const result = bodyStage(
      congressEntry({ stage_target: 'directed' }),
      checks({ recall, audit: PASSED_AUDIT }),
    );
    expect(result).toEqual({ stage: 'listed', holds: ['recall_failed'] });
  });

  it('without a recall check the other conditions still hold a body off', () => {
    const recall: RecallState = { kind: 'none' };
    const coverage = { coverage: 'no_vote_data', reason: 'no_member_votes' } as const;
    expect(bodyStage(fixtureEntry(), checks({ recall, coverage })).stage).toBe('off');
    expect(bodyStage(fixtureEntry(), checks({ recall, motionRulesPass: false })).stage).toBe('off');
    const members = { complete: 5, total: 10 };
    expect(bodyStage(fixtureEntry(), checks({ recall, members })).stage).toBe('off');
  });

  it('directed requested without a passed audit stays listed', () => {
    const audit = auditState(
      fixtureAudits('us-house', [{ by: 'owner', drawnOn: '2027-02-10', result: 'in_progress' }]),
    );
    expect(audit).toMatchObject({ status: 'in_progress', auditedOn: null });
    const result = bodyStage(congressEntry({ stage_target: 'directed' }), checks({ audit }));
    expect(result.stage).toBe('listed');
    expect(result.holds).toContain('audit_not_passed');
  });

  it('directed with a passed owner audit', () => {
    const entry = congressEntry({ stage_target: 'directed' });
    const result = bodyStage(entry, checks({ audit: PASSED_AUDIT }));
    expect(result).toEqual({ stage: 'directed', holds: [] });
    const row = recordBodyRow(rowInput({ entry, checks: checks({ audit: PASSED_AUDIT }) }));
    expect(row.stage).toBe('directed');
    expect(row.audit_status).toBe('passed');
    expect(row.audited_on).toBe('2027-03-01');
  });

  it('an owner pass does not replace the agent recall', () => {
    const file = fixtureAudits('us-house', [
      { by: 'owner', drawnOn: '2027-02-10', result: 'passed', signedOn: '2027-03-01' },
    ]);
    const result = bodyStage(
      congressEntry({ stage_target: 'directed' }),
      checks({ recall: recallState(file), audit: auditState(file) }),
    );
    expect(recallState(file)).toEqual({ kind: 'none' });
    expect(result.stage).toBe('listed');
    expect(result.holds).toContain('recall_missing');
  });

  it('target caps the stage', () => {
    const result = bodyStage(
      fixtureEntry({ stage_target: 'listed' }),
      checks({ audit: PASSED_AUDIT }),
    );
    expect(result).toEqual({ stage: 'listed', holds: ['target'] });
  });

  it('a target of off keeps a passing body off', () => {
    const result = bodyStage(fixtureEntry({ stage_target: 'off' }), checks());
    expect(result.stage).toBe('off');
    expect(result.holds).toContain('target');
  });

  it('Arkansas is no_vote_data', () => {
    const entry = fixtureEntry({
      key: 'ar-house',
      scope: 'AR',
      state: 'AR',
      coverage: 'no_vote_data',
      coverage_reason: 'no votes',
      official_hosts: ['www.arkleg.state.ar.us'],
      sort: 610,
    });
    const coverage = bodyCoverage(entry, { rollCallsWithMemberVotes: 12 });
    expect(coverage).toEqual({ coverage: 'no_vote_data', reason: 'no votes' });
    const result = bodyStage(entry, checks({ coverage }));
    expect(result).toEqual({ stage: 'off', holds: ['no_votes'] });
  });

  it('a passed audit with no signing date is not passed', () => {
    const audit: AuditState = { status: 'passed', auditedOn: null, runId: runId() };
    const result = bodyStage(congressEntry(), checks({ audit }));
    expect(result).toEqual({ stage: 'listed', holds: ['audit_not_passed'] });
  });

  it('a local body is never directed', () => {
    const entry = fixtureEntry({
      key: 'legistar:fixture-city',
      tier: 'local',
      scope: 'TX',
      state: 'TX',
      office_type_ids: ['city-council'],
      jurisdiction: 'fixture-city',
      legistar_client: 'fixture-city',
      source: 'legistar',
      screen: null,
      stage_target: 'listed',
      sort: 3350,
    });
    expect(bodyStage(entry, checks({ audit: PASSED_AUDIT })).stage).toBe('listed');
  });
});

describe('atPublishedVotes', () => {
  const listed = () => recordBodyRow(rowInput({ previous: null }));

  it('19 published votes keep a body off, and 20 do not', () => {
    expect(listed().stage).toBe('listed');
    const off = atPublishedVotes(listed(), 19);
    expect(off).toEqual({ ...listed(), stage: 'off', listed_on: null });
    expect(atPublishedVotes(listed(), 20)).toEqual(listed());
  });

  it('a directed body goes off with its dates and composition', () => {
    const entry = congressEntry({ stage_target: 'directed' });
    const directed = recordBodyRow(rowInput({ entry, checks: checks({ audit: PASSED_AUDIT }) }));
    expect(directed.stage).toBe('directed');
    expect(atPublishedVotes(directed, 3)).toMatchObject({
      stage: 'off',
      listed_on: null,
      directed_on: null,
      composition: null,
    });
  });
});

// --- recall and audit lookups ---

describe('recallState and auditState', () => {
  it('the latest agent run counts', () => {
    const file = fixtureAudits('tx-house', [
      { by: 'agent', drawnOn: '2027-01-05', misses: 3 },
      { by: 'agent', drawnOn: '2027-02-01', misses: 0 },
    ]);
    expect(recallState(file)).toMatchObject({ drawnOn: '2027-02-01', misses: 0, passed: true });
    const reversed = RecordsAuditsFileSchema.parse({ ...file, runs: [...file.runs].reverse() });
    expect(recallState(reversed)).toMatchObject({ drawnOn: '2027-02-01', passed: true });
  });

  it('on a tie of drawn_on the later run in the file counts', () => {
    const file = fixtureAudits('tx-house', [
      { by: 'agent', drawnOn: '2027-02-01', misses: 0 },
      { by: 'agent', drawnOn: '2027-02-01', misses: 4 },
    ]);
    expect(recallState(file)).toMatchObject({ misses: 4, passed: false });
  });

  it('an agent run with an empty recall list passes', () => {
    const file = fixtureAudits('tx-house', [
      { by: 'agent', drawnOn: '2027-01-05', drawn: 0, misses: 0 },
    ]);
    expect(recallState(file)).toMatchObject({ kind: 'agent_run', drawn: 0, passed: true });
  });

  it('no file and a file of owner runs only have no recall', () => {
    expect(recallState(null)).toEqual({ kind: 'none' });
    expect(auditState(null)).toEqual(NO_AUDIT);
  });

  it("an agent's run never sets the audit status", () => {
    const file = fixtureAudits('tx-house', [{ by: 'agent', drawnOn: '2027-01-05', misses: 0 }]);
    expect(auditState(file)).toEqual(NO_AUDIT);
  });

  it('the latest owner run sets the status, and only a passed one its date', () => {
    const file = fixtureAudits('us-house', [
      { by: 'owner', drawnOn: '2027-02-10', result: 'passed', signedOn: '2027-03-01' },
      { by: 'owner', drawnOn: '2027-05-10', result: 'failed', signedOn: '2027-05-20' },
    ]);
    expect(auditState(file)).toMatchObject({ status: 'failed', auditedOn: null });
    expect(auditState(file).runId).toBe(file.runs[1]?.run_id);
  });
});

// --- coverage ---

describe('bodyCoverage', () => {
  it('adapter output missing', () => {
    expect(bodyCoverage(fixtureEntry(), null)).toEqual({
      coverage: 'no_vote_data',
      reason: 'adapter_output_missing',
    });
  });

  it('no member votes', () => {
    expect(bodyCoverage(fixtureEntry(), { rollCallsWithMemberVotes: 0 })).toEqual({
      coverage: 'no_vote_data',
      reason: 'no_member_votes',
    });
  });

  it('a session with no votes does not change coverage', () => {
    const bySession = new Map([
      ['2023', 412],
      ['2024', 198],
      ['2025', 0],
      ['2026', 233],
    ]);
    const total = [...bySession.values()].reduce((sum, n) => sum + n, 0);
    expect(bodyCoverage(fixtureEntry(), { rollCallsWithMemberVotes: total })).toEqual({
      coverage: 'votes',
      reason: null,
    });
  });
});

// --- the row ---

describe('recordBodyRow', () => {
  it('listed_on keeps the previous date, takes today on first listing and is null at off', () => {
    expect(recordBodyRow(rowInput()).listed_on).toBe('2027-04-01');
    expect(
      recordBodyRow(rowInput({ previous: { listedOn: '2027-02-02', directedOn: null } })).listed_on,
    ).toBe('2027-02-02');
    const off = recordBodyRow(
      rowInput({
        checks: checks({ motionRulesPass: false }),
        previous: { listedOn: '2027-02-02', directedOn: null },
      }),
    );
    expect(off.stage).toBe('off');
    expect(off.listed_on).toBeNull();
    expect(off.directed_on).toBeNull();
  });

  it('directed_on keeps the previous date, takes today on first direction and is null below', () => {
    const entry = congressEntry();
    const directed = checks({ audit: PASSED_AUDIT });
    const first = recordBodyRow(rowInput({ entry, checks: directed }));
    expect(first).toMatchObject({
      stage: 'directed',
      listed_on: '2027-04-01',
      directed_on: '2027-04-01',
    });
    const kept = recordBodyRow(
      rowInput({
        entry,
        checks: directed,
        previous: { listedOn: '2027-01-15', directedOn: '2027-03-05' },
      }),
    );
    expect(kept).toMatchObject({ listed_on: '2027-01-15', directed_on: '2027-03-05' });
    const listed = recordBodyRow(
      rowInput({ entry, previous: { listedOn: '2027-01-15', directedOn: '2027-03-05' } }),
    );
    expect(listed).toMatchObject({ stage: 'listed', listed_on: '2027-01-15', directed_on: null });
  });

  it('the row parses', () => {
    const congress = recordBodyRow(
      rowInput({ entry: congressEntry(), checks: checks({ audit: PASSED_AUDIT }) }),
    );
    const state = recordBodyRow(rowInput());
    for (const row of [congress, state]) {
      expect(BRecordBodySchema.parse(row)).toEqual(row);
      expect(row.source_url).toBeNull();
    }
    expect(congress).toMatchObject({
      source_key: 'us-house',
      tier: 'congress',
      scope: 'US',
      state: null,
      jurisdiction_key: null,
      official_hosts: ['clerk.house.gov', 'www.govinfo.gov'],
      window_from: '2023-01-03',
      sort: 10,
      as_of: '2027-03-28',
      motion_rules_version: '2027.1',
    });
    expect(state).toMatchObject({
      source_key: 'tx-house',
      stage: 'listed',
      audit_status: 'none',
      audited_on: null,
      coverage: 'votes',
      coverage_reason: null,
    });
    expect(state.motion_rules).toHaveLength(1);
  });

  it('a body with no motion-rule file and no votes has nulls and stays off', () => {
    const row = recordBodyRow(
      rowInput({
        checks: checks({ coverage: bodyCoverage(fixtureEntry(), null) }),
        motionRules: null,
        asOf: null,
      }),
    );
    expect(row).toMatchObject({
      stage: 'off',
      coverage: 'no_vote_data',
      coverage_reason: 'adapter_output_missing',
      motion_rules: null,
      motion_rules_version: null,
      as_of: null,
    });
  });
});

// --- local bodies ---

function localEntry(partial: Partial<RecordsBodyEntry> = {}): RecordsBodyEntry {
  return fixtureEntry({
    key: 'legistar:fixture-city',
    name: 'Fixture City Council',
    tier: 'local',
    scope: 'ZZ',
    state: 'ZZ',
    office_type_ids: ['city-council'],
    jurisdiction: 'census:999004',
    legistar_client: 'fixture-city',
    source: 'legistar',
    screen: null,
    stage_target: 'listed',
    official_hosts: ['fixture-city.example.test'],
    sort: 1004,
    ...partial,
  });
}

function fixtureClientEntry(actions: readonly string[]) {
  const [client] = LegistarClientsFileSchema.parse([
    {
      client: 'fixture-city',
      jurisdiction: 'census:999004',
      body: 'legistar:fixture-city',
      office_type_ids: ['city-council'],
      action_rules: actions.map((action_name) => ({ action_name, final: true })),
      from: '2025-01-01',
    },
  ]);
  if (client === undefined) throw new Error('fixture client did not parse');
  return client;
}

describe('local bodies', () => {
  it.each([...LOCAL_FAILURE_REASONS, 'stale_output'])(
    'a failure reason passes through to no_vote_data: %s',
    (reason) => {
      const coverage = bodyCoverage(localEntry(), {
        rollCallsWithMemberVotes: 4,
        failure: { reason },
      });
      expect(coverage).toEqual({ coverage: 'no_vote_data', reason });
      expect(bodyStage(localEntry(), checks({ coverage })).stage).toBe('off');
    },
  );

  it('no failure, absent or null, leaves the votes rule', () => {
    expect(bodyCoverage(localEntry(), { rollCallsWithMemberVotes: 3, failure: null })).toEqual({
      coverage: 'votes',
      reason: null,
    });
    expect(bodyCoverage(localEntry(), { rollCallsWithMemberVotes: 0, failure: null })).toEqual({
      coverage: 'no_vote_data',
      reason: 'no_member_votes',
    });
    expect(bodyCoverage(localEntry(), null)).toEqual({
      coverage: 'no_vote_data',
      reason: 'adapter_output_missing',
    });
  });

  it('documents_only keeps its minutes_url', () => {
    const entry = localEntry({
      coverage: 'documents_only',
      coverage_reason: 'minutes only',
      minutes_url: 'https://fixture-city.example.test/minutes',
    });
    const coverage = bodyCoverage(entry, {
      rollCallsWithMemberVotes: 0,
      failure: { reason: 'adapter_error' },
    });
    expect(coverage).toEqual({ coverage: 'documents_only', reason: 'minutes only' });
    const row = recordBodyRow(
      rowInput({ entry, checks: checks({ coverage }), motionRules: null, asOf: null }),
    );
    expect(row).toMatchObject({
      stage: 'off',
      coverage: 'documents_only',
      coverage_reason: 'minutes only',
      minutes_url: 'https://fixture-city.example.test/minutes',
    });
    expect(BRecordBodySchema.parse(row)).toEqual(row);
  });

  it('a local body with fixtures, a passed agent recall and 6 of 10 complete members is listed, never directed', () => {
    const summary = localMotionRuleSummary(fixtureClientEntry(['Passed']));
    for (const target of ['listed', 'directed'] as const) {
      // bodies.yaml refuses a directed local body, so the cap is checked on the entry as given.
      const entry = { ...localEntry(), stage_target: target };
      const c = checks({ audit: PASSED_AUDIT, members: { complete: 6, total: 10 } });
      expect(PASSED_RECALL).toMatchObject({ kind: 'agent_run', passed: true });
      expect(bodyStage(entry, c).stage).toBe('listed');
      const row = recordBodyRow(rowInput({ entry, checks: c, motionRules: summary }));
      expect(row).toMatchObject({ stage: 'listed', directed_on: null, motion_rules_version: null });
      expect(BRecordBodySchema.parse(row)).toEqual(row);
    }
  });

  it('localMotionRuleSummary rows parse with MotionRuleRowSchema and are never counted', () => {
    const actions = Array.from({ length: 12 }, (_, i) => `Fixture action ${String(i + 1)}`);
    const summary = localMotionRuleSummary(fixtureClientEntry(actions));
    expect(summary.version).toBeNull();
    expect(summary.rows).toEqual([
      {
        kind: 'passage',
        yes_relation: 'for_measure',
        counted: false,
        fast_track_statute: null,
        examples: actions.slice(0, 10),
      },
      {
        kind: 'unknown',
        yes_relation: 'none',
        counted: false,
        fast_track_statute: null,
        examples: [],
      },
    ]);
    for (const row of summary.rows) {
      expect(MotionRuleRowSchema.parse(row)).toEqual(row);
      expect(row.counted).toBe(false);
    }
  });
});

describe('bodyAsOf', () => {
  it('is the latest date given, or null', () => {
    expect(bodyAsOf(['2024-03-01', '2026-05-30', '2025-12-31'])).toBe('2026-05-30');
    expect(bodyAsOf(new Set<string>())).toBeNull();
  });
});

describe('minutes bodies', () => {
  const TODAY = '2026-02-15';
  const entry = minutesBodyEntry(minutesBody(), 'ZZ', 0);
  const VOTES = { coverage: 'votes', reason: null } as const;
  /** The checks of a minutes body: votes, two agreed meetings, a passed draw 30 days old, 6 of 10. */
  function minutesChecks(over: Partial<MinutesBodyChecks> = {}): MinutesBodyChecks {
    return {
      coverage: VOTES,
      meetingsAgreed: 2,
      audit: minutesAuditState(minutesAudits('2026-01-16'), TODAY),
      members: { complete: 6, total: 10 },
      ...over,
    };
  }
  function rowOf(checks: MinutesBodyChecks) {
    return minutesBodyRow({ entry, checks, today: TODAY, asOf: '2026-01-07', previous: null });
  }

  it('a minutes body with one agreed meeting is off', () => {
    const checks = minutesChecks({ meetingsAgreed: 1 });
    expect(minutesBodyStage(checks)).toEqual({ stage: 'off', holds: ['meetings'] });
    expect(rowOf(checks)).toMatchObject({ stage: 'off', listed_on: null, coverage: 'votes' });
  });

  it('with two and a passed audit 30 days old it is listed', () => {
    const checks = minutesChecks();
    expect(checks.audit).toMatchObject({ kind: 'run', ageDays: 30, passed: true, wrong: 0 });
    expect(minutesBodyStage(checks)).toEqual({ stage: 'listed', holds: [] });
    const row = rowOf(checks);
    expect(row).toMatchObject({
      source_key: entry.key,
      tier: 'local',
      scope: 'ZZ',
      jurisdiction_key: 'census:999004',
      legistar_client: 'minutes-fixture-city-zz-city-council',
      coverage: 'votes',
      stage: 'listed',
      listed_on: TODAY,
      directed_on: null,
      audit_status: 'none',
      composition: null,
      asymmetry: null,
      motion_rules_version: null,
      minutes_url: 'https://www.fixture-city.example/government/council-minutes',
      official_hosts: ['www.fixture-city.example'],
    });
    // The one rule row is the passage kind, never counted (L-19).
    expect(row.motion_rules).toEqual([
      {
        kind: 'passage',
        yes_relation: 'for_measure',
        counted: false,
        fast_track_statute: null,
        examples: [],
      },
    ]);
    expect(BRecordBodySchema.parse(row)).toEqual(row);
  });

  it('an audit 46 days old turns it off', () => {
    const old = minutesAuditState(minutesAudits('2025-12-31'), TODAY);
    expect(old).toMatchObject({ kind: 'run', ageDays: 46, passed: true });
    expect(minutesBodyStage(minutesChecks({ audit: old }))).toEqual({
      stage: 'off',
      holds: ['audit_stale'],
    });
    // Under 45 days still lists; at 45 it does not.
    const edge = (days: number) =>
      minutesAuditState(
        minutesAudits(
          new Date(Date.parse(`${TODAY}T00:00:00Z`) - days * 86_400_000).toISOString().slice(0, 10),
        ),
        TODAY,
      );
    expect(
      minutesBodyStage(minutesChecks({ audit: edge(MINUTES_AUDIT_MAX_AGE_DAYS - 1) })).stage,
    ).toBe('listed');
    expect(minutesBodyStage(minutesChecks({ audit: edge(MINUTES_AUDIT_MAX_AGE_DAYS) })).stage).toBe(
      'off',
    );
    // A draw with a wrong row, or none at all, keeps it off too.
    const failed = minutesAuditState(minutesAudits('2026-02-01', 1), TODAY);
    expect(minutesBodyStage(minutesChecks({ audit: failed })).holds).toEqual(['audit_failed']);
    expect(
      minutesBodyStage(minutesChecks({ audit: minutesAuditState(null, TODAY) })).holds,
    ).toEqual(['audit_missing']);
  });

  it('adapter_failed gives no_vote_data', () => {
    const coverage = bodyCoverage(entry, {
      rollCallsWithMemberVotes: 0,
      failure: { reason: 'adapter_failed' },
    });
    expect(coverage).toEqual({ coverage: 'no_vote_data', reason: 'adapter_failed' });
    const row = rowOf(minutesChecks({ coverage, meetingsAgreed: 0 }));
    expect(row).toMatchObject({
      coverage: 'no_vote_data',
      coverage_reason: 'adapter_failed',
      stage: 'off',
    });
    expect(BRecordBodySchema.parse(row)).toEqual(row);
  });

  it('incomplete members keep it off, and the entry sorts after every bodies.yaml body', () => {
    expect(minutesBodyStage(minutesChecks({ members: { complete: 5, total: 10 } })).holds).toEqual([
      'members_incomplete',
    ]);
    expect(entry).toMatchObject({ source: 'minutes', sort: 50_000, stage_target: 'listed' });
    expect(minutesBodyEntry(minutesBody(), 'ZZ', 3).sort).toBe(50_003);
  });
});
