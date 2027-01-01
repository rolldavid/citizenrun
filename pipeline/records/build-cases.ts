// The cases of `records-build` (PIPE-records), run on the memory bucket (build.test.ts) and on the
// store (build.int.test.ts). Test code only.
import { mkdtemp, rm } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeAll, expect, it } from 'vitest';
import { bucketKeys } from '../lib/bucket.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import type { DataBucket } from '../lib/bucket.ts';
import { RecordsAuditsFileSchema } from '../lib/data-files-records.ts';
import type { RecordsAuditsFile, RecordsFairnessFile } from '../lib/data-files-records.ts';
import { readStageMeta } from '../lib/runner.ts';
import { parseYamlWith } from '../lib/yaml.ts';
import { captureLogger } from '../testing/capture-log.ts';
import { labelFingerprint } from './audit-promote.ts';
import { auditRunPrefix, batchFile } from './audit-worksheets.ts';
import { auditState } from './bodies.ts';
import { RecordsScopeError, runRecordsBatch, runRecordsBuild } from './build.ts';
import type { RecordsBuildInputs } from './build-inputs.ts';
import {
  buildContext,
  failingFetcher,
  fixtureInputs,
  publishFullBundle,
  putFindings,
  writeFixtureHome,
} from './build-testing.ts';
import { RECORDS_STAGE, readScopeOutput } from './bundle-rows.ts';
import type { ScopeRows } from './bundle-rows.ts';
import { FAIRNESS_ISSUE_IDS } from './claims.ts';
import { readLabelQueue, writeLabelQueue } from './label-queue.ts';
import type { LabelQueueEntry } from './label-queue.ts';
import { FullBundleMissingError } from './own-words-people.ts';
import { issueFamilyRows } from './rubric.ts';
import {
  FILLERS,
  HOUSE_MEMBERS,
  HOUSE_UNKNOWN_ROWS,
  RC,
  TEXT_4002,
  TEXT_4004,
  UNKNOWN_MEMBERS,
  US_DATASETS,
  WA_BILLS,
  WA_VOTES,
  TEXT_WA_C,
  screenFinding,
  sha256,
  stateVersionKey,
} from './__fixtures__/build/zz-world.ts';

export type MakeBucket = () => Promise<DataBucket>;

const AUDIT_FIXTURES = join(import.meta.dirname, '__fixtures__', 'audit');
const OWNER_RUN = '00000000-0000-4000-8000-000000000002';
const LABEL_4001 = 'congress:119:hr:4001@eh|climate|climate.emission-limits';

function auditFile(name: string): RecordsAuditsFile {
  return parseYamlWith(
    readFileSync(join(AUDIT_FIXTURES, name), 'utf8'),
    name,
    RecordsAuditsFileSchema,
  );
}

async function scopeRows(bucket: DataBucket, scope: string): Promise<ScopeRows> {
  const output = await readScopeOutput(buildContext(bucket), scope);
  if (output === null) throw new Error('the scope has no complete output');
  return output.rows;
}

function keys(rows: readonly { source_key: string }[]): string[] {
  return rows.map((row) => row.source_key);
}

/** Every family of the two O-43 issues signed. */
function signedFairness(inputs: RecordsBuildInputs): RecordsFairnessFile {
  const issues = new Set<string>(FAIRNESS_ISSUE_IDS);
  return issueFamilyRows(inputs.rubric)
    .filter((family) => issues.has(family.issue_id))
    .map((family) => ({ family: family.source_key, signed_on: '2027-01-25' }));
}

/** The batch of the fixture owner run, holding the H.R. 4001 label as the build assembles it. */
async function writeOwnerBatch(bucket: DataBucket): Promise<void> {
  const label = (await scopeRows(bucket, 'US')).measure_labels.find(
    (row) => row.source_key === LABEL_4001,
  );
  if (label === undefined) throw new Error('the fixture label is missing');
  await bucket.putBytes(
    `${auditRunPrefix('us-house', OWNER_RUN)}batch.ndjson.gz`,
    batchFile(new Map([[label.source_key, labelFingerprint(label)]])),
    'application/gzip',
  );
}

function detailOf(result: { checks: readonly { name: string; detail: string }[] }, name: string) {
  return result.checks.find((check) => check.name === name)?.detail;
}

/** The motion-rule fixtures take seconds on a slow runner: run them once, before the cases. */
const WARM_UP_MS = 120_000;

export function recordsBuildCases(make: MakeBucket): void {
  beforeAll(async () => {
    const bucket = createMemoryBucket();
    await publishFullBundle(bucket);
    const inputs = await fixtureInputs();
    for (const scope of ['US', 'WA']) {
      await runRecordsBuild(buildContext(bucket), scope, { inputs });
    }
  }, WARM_UP_MS);

  async function home(overrides: Partial<RecordsBuildInputs> = {}, screenOn = false) {
    const bucket = await make();
    const inputs = await fixtureInputs(overrides, screenOn ? { 'wa-house': { screen: 'on' } } : {});
    await writeFixtureHome(bucket, inputs);
    return { bucket, inputs };
  }

  it('no request leaves the bucket', async () => {
    const { bucket, inputs } = await home();
    const failing = failingFetcher();
    for (const scope of ['US', 'WA']) {
      const result = await runRecordsBuild(
        buildContext(bucket, { fetcher: failing.fetcher }),
        scope,
        {
          inputs,
        },
      );
      expect(result.checks.every((check) => check.passed)).toBe(true);
    }
    expect(failing.calls()).toBe(0);
  });

  it('a body with no rule file is off with no_rule_file and nothing is selected or queued', async () => {
    const { bucket, inputs } = await home({ motionRules: new Map() });
    const kept: LabelQueueEntry = {
      kind: 'own_words',
      text_sha256: 'a'.repeat(64),
      body: null,
      version_key: null,
      items: null,
      page_url: 'https://www.fm1.example.test/',
      last_vote_on: null,
      est_input_tokens: 100,
      attempt: 1,
      enqueued_at: '2026-12-01T00:00:00.000Z',
    };
    await writeLabelQueue(bucket, [kept]);
    const before = await bucket.getBytes(bucketKeys.labelsQueue());
    const result = await runRecordsBuild(buildContext(bucket), 'US', { inputs });
    for (const body of ['us-house', 'us-senate']) {
      expect(detailOf(result, `motion_rules:${body}`)).toBe('stage=off; reason=no_rule_file');
      expect(detailOf(result, `recall:${body}`)).toBe('stage=off; reason=no_rule_file');
    }
    expect(await bucket.getBytes(bucketKeys.labelsQueue())).toEqual(before);
    const rows = await scopeRows(bucket, 'US');
    expect(rows.roll_calls).toEqual([]);
    expect(rows.measure_labels).toEqual([]);
    expect(rows.recallPool).toEqual([]);
  });

  it('a body whose fixtures fail is off with fixtures_failed', async () => {
    const empty = await mkdtemp(join(tmpdir(), 'records-build-'));
    try {
      const { bucket, inputs } = await home({ fixtureRoot: empty });
      const result = await runRecordsBuild(buildContext(bucket), 'US', { inputs });
      expect(detailOf(result, 'motion_rules:us-house')).toBe('stage=off; reason=fixtures_failed');
      expect(detailOf(result, 'recall:us-senate')).toBe('stage=off; reason=fixtures_failed');
      expect(await readLabelQueue(bucket)).toEqual([]);
      expect((await scopeRows(bucket, 'US')).measure_labels).toEqual([]);
    } finally {
      await rm(empty, { recursive: true, force: true });
    }
  });

  it('keeps state passage votes through recess without creating claims or including committee or nomination votes', async () => {
    const { bucket, inputs } = await home();
    await runRecordsBuild(buildContext(bucket), 'US', { inputs });
    await runRecordsBuild(buildContext(bucket), 'WA', { inputs });
    const us = await scopeRows(bucket, 'US');
    expect(keys(us.roll_calls)).toEqual([RC.passage4001, RC.recommit4001, RC.senatePassage4001]);
    expect(us.roll_calls.map((row) => row.kind)).toEqual(['passage', 'procedure', 'passage']);
    const wa = await scopeRows(bucket, 'WA');
    expect(keys(wa.roll_calls)).toEqual([WA_VOTES.passageA, WA_VOTES.passageB, WA_VOTES.passageC]);
    expect(wa.member_votes.filter((v) => v.roll_call_key === WA_VOTES.passageB)).toHaveLength(4);
    expect(wa.measure_labels.some((l) => l.measure_key === WA_BILLS.b)).toBe(false);
    expect(JSON.stringify(wa.position_claims)).not.toContain(WA_VOTES.passageB);
  });

  it('checksums private state evidence and excludes it from the national row files', async () => {
    const { bucket, inputs } = await home();
    await runRecordsBuild(buildContext(bucket), 'WA', { inputs });
    const meta = await readStageMeta(bucket, RECORDS_STAGE, 'WA');
    const file = meta?.files.find((f) => f.name === 'state_floor_history');
    expect(file?.rows).toBeGreaterThan(0);
    const output = await readScopeOutput(buildContext(bucket), 'WA');
    expect(output).not.toBeNull();
    expect(output?.rows).not.toHaveProperty('state_floor_history');
    expect(output?.reports.stateHistory).toBeUndefined();
    await bucket.putBytes(
      bucketKeys.stageOut(RECORDS_STAGE, 'WA', 'state_floor_history.ndjson.gz'),
      Buffer.from('broken'),
      'application/gzip',
    );
    expect(await readScopeOutput(buildContext(bucket), 'WA')).toBeNull();
  });

  it('member votes of those roll calls only', async () => {
    const { bucket, inputs } = await home();
    await runRecordsBuild(buildContext(bucket), 'US', { inputs });
    const rows = await scopeRows(bucket, 'US');
    const sent = new Set(keys(rows.roll_calls));
    expect(rows.member_votes.every((vote) => sent.has(vote.roll_call_key))).toBe(true);
    expect(rows.member_votes).toHaveLength(HOUSE_MEMBERS.length * 2 + 3);
    expect(rows.member_votes.some((vote) => UNKNOWN_MEMBERS.includes(vote.person_key))).toBe(false);
  });

  it('measures, versions and sponsors only as referenced', async () => {
    const { bucket, inputs } = await home();
    await runRecordsBuild(buildContext(bucket), 'US', { inputs });
    const rows = await scopeRows(bucket, 'US');
    expect(keys(rows.measures)).toEqual(['congress:119:hr:4001']);
    expect(keys(rows.measure_versions)).toEqual(['congress:119:hr:4001@eh']);
    expect(keys(rows.measure_labels)).toEqual([LABEL_4001]);
    expect(keys(rows.measure_sponsors)).toEqual([
      `congress:119:hr:4001|${HOUSE_MEMBERS[0] ?? ''}`,
      `congress:119:hr:4001|${HOUSE_MEMBERS[1] ?? ''}`,
    ]);
  });

  it('people not in the full bundle are dropped and counted per body', async () => {
    const { bucket, inputs } = await home();
    const result = await runRecordsBuild(buildContext(bucket), 'US', { inputs });
    expect(detailOf(result, 'people_missing:us-house')).toBe(String(HOUSE_UNKNOWN_ROWS));
    expect(detailOf(result, 'people_missing:us-senate')).toBe('0');
    const rows = await scopeRows(bucket, 'US');
    expect(rows.record_body_members.some((m) => UNKNOWN_MEMBERS.includes(m.person_key))).toBe(
      false,
    );
    // The roll call keeps the source's tallies: four yes and three no, one no of a former member.
    const passage = rows.roll_calls.find((row) => row.source_key === RC.passage4001);
    expect([passage?.yes_count, passage?.no_count]).toEqual([4, 3]);
  });

  it("a tally-only roll call is in no member's service, and roll calls with no kept member-vote row still are", async () => {
    const { bucket, inputs } = await home();
    await runRecordsBuild(buildContext(bucket), 'US', { inputs });
    const members = (await scopeRows(bucket, 'US')).record_body_members.filter(
      (member) => member.body_key === 'us-house',
    );
    expect(members).toHaveLength(HOUSE_MEMBERS.length);
    // The five votes on measures and the fillers, plus RC.unlinked and RC.formerOnly; not RC.tallyOnly.
    for (const member of members) {
      expect(member.roll_calls_in_service).toBe(5 + FILLERS + 2);
      expect(member.roll_calls_linked).toBe(5 + FILLERS);
      expect(member.complete).toBe(true);
      expect(member.is_current).toBe(true);
    }
  });

  it("audited_on is the passed owner run's composition_signed_on", async () => {
    const file = auditFile('zz-passed.yaml');
    const { bucket, inputs } = await home({ audits: new Map([['us-house', file]]) });
    await runRecordsBuild(buildContext(bucket), 'US', { inputs });
    const house = (await scopeRows(bucket, 'US')).record_bodies.find(
      (row) => row.source_key === 'us-house',
    );
    expect(house?.audit_status).toBe('passed');
    expect(house?.audited_on).toBe('2027-01-20');
    expect(house?.audited_on).toBe(auditState(file).auditedOn);
  });

  it('a body with fixtures passing and no agent recall run is listed, and the reason stays', async () => {
    const { bucket, inputs } = await home();
    const result = await runRecordsBuild(buildContext(bucket), 'US', { inputs });
    expect(detailOf(result, 'recall:us-house')).toBe('stage=listed; reason=no_recall_run');
    expect(detailOf(result, 'motion_rules:us-senate')).toBe('stage=listed; reason=no_recall_run');
  });

  it('a body under 20 published votes is off with few_votes, and its votes still go out', async () => {
    const { bucket, inputs } = await home({ publishedVotesMin: undefined });
    const result = await runRecordsBuild(buildContext(bucket), 'US', { inputs });
    expect(detailOf(result, 'recall:us-house')).toBe('stage=off; reason=few_votes');
    expect(detailOf(result, 'motion_rules:us-house')).toBe('stage=off; reason=few_votes');
    expect(detailOf(result, 'people_missing:us-house')).toMatch(/^\d+$/);
    const rows = await scopeRows(bucket, 'US');
    const sent = rows.roll_calls.filter((row) => row.body_key === 'us-house');
    expect(sent.length).toBeGreaterThan(0);
    expect(sent.length).toBeLessThan(20);
    expect(rows.record_bodies.every((row) => row.stage === 'off' && row.listed_on === null)).toBe(
      true,
    );
  });

  it('a vote whose link is on no official host of its body does not go out', async () => {
    const { bucket, inputs } = await home();
    await runRecordsBuild(buildContext(bucket), 'US', { inputs });
    expect((await scopeRows(bucket, 'US')).roll_calls.length).toBeGreaterThan(0);
    const bodies = inputs.bodies.map((body) =>
      body.key === 'us-house' ? { ...body, official_hosts: ['clerk.house.gov'] } : body,
    );
    await runRecordsBuild(buildContext(bucket), 'US', { inputs: { ...inputs, bodies } });
    const rows = await scopeRows(bucket, 'US');
    expect(rows.roll_calls.map((row) => row.body_key)).not.toContain('us-house');
    expect(rows.member_votes.some((row) => row.source_key.startsWith('house:'))).toBe(false);
    expect(rows.record_bodies.find((row) => row.source_key === 'us-house')?.stage).toBe('off');
  });

  it('with a passing agent run and most members complete it is listed', async () => {
    const { bucket, inputs } = await home({
      audits: new Map([['us-house', auditFile('zz-agent-run.yaml')]]),
    });
    const result = await runRecordsBuild(buildContext(bucket), 'US', { inputs });
    expect(detailOf(result, 'recall:us-house')).toBe('stage=listed; reason=ok');
    const house = (await scopeRows(bucket, 'US')).record_bodies.find(
      (row) => row.source_key === 'us-house',
    );
    expect(house?.stage).toBe('listed');
    expect(house?.audit_status).toBe('none');
  });

  it('with a passed owner audit and stage_target directed it is directed', async () => {
    const { bucket, inputs } = await home({
      audits: new Map([['us-house', auditFile('zz-passed.yaml')]]),
    });
    const result = await runRecordsBuild(buildContext(bucket), 'US', { inputs });
    expect(detailOf(result, 'motion_rules:us-house')).toBe('stage=directed; reason=ok');
    const house = (await scopeRows(bucket, 'US')).record_bodies.find(
      (row) => row.source_key === 'us-house',
    );
    expect(house?.stage).toBe('directed');
    expect(house?.composition).not.toBeNull();
  });

  it('listed: no claim; directed with fairness unsigned: no votes claim; directed and signed: claims', async () => {
    const listed = await home({ audits: new Map([['us-house', auditFile('zz-agent-run.yaml')]]) });
    await runRecordsBuild(buildContext(listed.bucket), 'US', { inputs: listed.inputs });
    expect((await scopeRows(listed.bucket, 'US')).position_claims).toEqual([]);

    const audits = new Map([['us-house', auditFile('zz-passed.yaml')]]);
    const unsigned = await home({ audits });
    await runRecordsBuild(buildContext(unsigned.bucket), 'US', { inputs: unsigned.inputs });
    await writeOwnerBatch(unsigned.bucket);
    await runRecordsBuild(buildContext(unsigned.bucket), 'US', { inputs: unsigned.inputs });
    const unsignedClaims = (await scopeRows(unsigned.bucket, 'US')).position_claims;
    expect(unsignedClaims.filter((claim) => claim.kind === 'votes')).toEqual([]);

    const signed = await home({ audits });
    const inputs = { ...signed.inputs, fairness: signedFairness(signed.inputs) };
    await runRecordsBuild(buildContext(signed.bucket), 'US', { inputs });
    await writeOwnerBatch(signed.bucket);
    await runRecordsBuild(buildContext(signed.bucket), 'US', { inputs });
    const claims = (await scopeRows(signed.bucket, 'US')).position_claims;
    const votes = claims.filter((claim) => claim.kind === 'votes');
    expect(votes.map((claim) => claim.person_key).sort()).toEqual([...HOUSE_MEMBERS].sort());
    expect(votes.every((claim) => claim.family_id === 'climate.emission-limits')).toBe(true);
    expect(votes.every((claim) => claim.body_key === 'us-house')).toBe(true);
  });

  it('an audits file whose stated result disagrees fails the scope and keeps the last good output', async () => {
    const { bucket, inputs } = await home();
    await runRecordsBuild(buildContext(bucket, { runId: 'fixture-good' }), 'US', { inputs });
    const good = await readStageMeta(bucket, RECORDS_STAGE, 'US');
    const attempts = await runRecordsBatch(
      buildContext(bucket, { runId: 'fixture-bad' }),
      ['US', 'WA'],
      {
        inputs: {
          ...inputs,
          audits: new Map([['us-house', auditFile('zz-stated-mismatch.yaml')]]),
        },
      },
    );
    expect(attempts).toHaveLength(1);
    expect(await readStageMeta(bucket, RECORDS_STAGE, 'WA')).toBeNull();
    const result = attempts[0];
    if (!result) throw new Error('missing failure receipt');
    expect(result.checks.find((check) => check.name === 'audit_file:us-house')?.passed).toBe(false);
    const after = await readStageMeta(bucket, RECORDS_STAGE, 'US');
    expect(after?.run_id).toBe('fixture-good');
    expect(after).toEqual(good);
    expect(
      await bucket.head(bucketKeys.stageFailed(RECORDS_STAGE, 'US', 'fixture-bad')),
    ).not.toBeNull();
  });

  it("promotion marks the batch's labels audited with the run's date", async () => {
    const { bucket, inputs } = await home({
      audits: new Map([['us-house', auditFile('zz-passed.yaml')]]),
    });
    await runRecordsBuild(buildContext(bucket), 'US', { inputs });
    const before = (await scopeRows(bucket, 'US')).measure_labels[0];
    expect(before?.status).toBe('tagged');
    await writeOwnerBatch(bucket);
    await runRecordsBuild(buildContext(bucket), 'US', { inputs });
    const after = (await scopeRows(bucket, 'US')).measure_labels[0];
    expect(after?.source_key).toBe(LABEL_4001);
    expect(after?.status).toBe('audited');
    expect(after?.audited_on).toBe('2027-01-20');
  });

  it('the recall pool holds no_label and screened_out measures and nothing still queued', async () => {
    const { bucket, inputs } = await home({}, true);
    await runRecordsBuild(buildContext(bucket), 'US', { inputs });
    const us = await scopeRows(bucket, 'US');
    expect(us.recallPool).toEqual([
      {
        body_key: 'us-house',
        measure_key: 'congress:119:hr:4003',
        identifier: 'H.R. 4003',
        title: 'Fixture Act 4003',
        version_key: 'congress:119:hr:4003@eh',
        reason: 'no_label',
        source_url: 'https://congress.example.test/bill/4003',
      },
    ]);

    // Washington: bill A is a keyword hit; B and C wait for the model screen, then B is left out.
    await runRecordsBuild(buildContext(bucket), 'WA', { inputs });
    expect((await scopeRows(bucket, 'WA')).recallPool).toEqual([]);
    const screen = (await readLabelQueue(bucket)).find((entry) => entry.kind === 'issue_screen');
    expect(screen?.items).toEqual([WA_BILLS.b, WA_BILLS.c]);
    await putFindings(
      bucket,
      screenFinding({
        sha: screen?.text_sha256 ?? '',
        body: 'wa-house',
        items: [
          { n: 1, measureKey: WA_BILLS.b, issues: [] },
          { n: 2, measureKey: WA_BILLS.c, issues: ['rent-housing'] },
        ],
        rubric: inputs.rubric,
      }),
    );
    await runRecordsBuild(buildContext(bucket), 'WA', { inputs });
    const pool = (await scopeRows(bucket, 'WA')).recallPool;
    expect(pool.map((row) => [row.measure_key, row.reason])).toEqual([
      [WA_BILLS.b, 'screened_out'],
    ]);
    // C now waits for pass A; a measure still queued is not in the pool.
    const queued = await readLabelQueue(bucket);
    expect(
      queued.some(
        (entry) =>
          entry.kind === 'label_a' && entry.version_key === stateVersionKey(WA_BILLS.c, TEXT_WA_C),
      ),
    ).toBe(true);
  });

  it('the stage output parses with readScopeOutput and carries motion_rules, recall and people_missing per body', async () => {
    const { bucket, inputs } = await home();
    await runRecordsBuild(buildContext(bucket), 'US', { inputs });
    const output = await readScopeOutput(buildContext(bucket), 'US');
    expect(output).not.toBeNull();
    const names = output?.meta.checks.map((check) => check.name) ?? [];
    for (const body of ['us-house', 'us-senate']) {
      for (const kind of ['motion_rules', 'recall', 'people_missing']) {
        expect(names).toContain(`${kind}:${body}`);
      }
    }
    expect(output?.meta.checks.every((check) => check.passed)).toBe(true);
    expect(output?.meta.datasets).toEqual(US_DATASETS);
    expect(output?.reports.motionClasses.bodies.map((body) => body.body_key)).toEqual([
      'us-house',
      'us-senate',
    ]);
  });

  it('a missing ingest output gives bodies with no_vote_data, off, and empty parts', async () => {
    const bucket = await make();
    await publishFullBundle(bucket);
    const inputs = await fixtureInputs();
    const result = await runRecordsBuild(buildContext(bucket), 'US', { inputs });
    expect(detailOf(result, 'motion_rules:us-house')).toBe('stage=off; reason=coverage');
    const rows = await scopeRows(bucket, 'US');
    expect(rows.record_bodies.map((row) => [row.source_key, row.coverage, row.stage])).toEqual([
      ['us-house', 'no_vote_data', 'off'],
      ['us-senate', 'no_vote_data', 'off'],
    ]);
    for (const file of [
      'measures',
      'measure_versions',
      'measure_labels',
      'measure_sponsors',
      'roll_calls',
      'member_votes',
      'record_body_members',
      'position_claims',
    ] as const) {
      expect(rows[file]).toEqual([]);
    }
  });

  it('a voted version with no cached text is counted as text_missing and not queued', async () => {
    const { bucket, inputs } = await home();
    const { log, lines } = captureLogger();
    await runRecordsBuild(buildContext(bucket, { log }), 'US', { inputs });
    const queued = await readLabelQueue(bucket);
    expect(queued.some((entry) => entry.text_sha256 === sha256(TEXT_4002))).toBe(false);
    expect(queued.some((entry) => entry.text_sha256 === sha256(TEXT_4004))).toBe(true);
    const done = lines.find((line) => line.parsed['event'] === 'stage.done')?.parsed;
    const bodies = done?.['bodies'] as { bodyKey: string; text_missing: number }[] | undefined;
    expect(bodies?.find((body) => body.bodyKey === 'us-house')?.text_missing).toBe(1);
    // Counts only: no person key in any log line.
    expect(lines.some((line) => line.raw.includes('bioguide:'))).toBe(false);
  });

  it('a scope no body has is refused, and no full bundle stops the build', async () => {
    const bucket = await make();
    const inputs = await fixtureInputs();
    await expect(runRecordsBuild(buildContext(bucket), 'ZZ', { inputs })).rejects.toBeInstanceOf(
      RecordsScopeError,
    );
    await expect(runRecordsBuild(buildContext(bucket), 'US', { inputs })).rejects.toBeInstanceOf(
      FullBundleMissingError,
    );
  });
}
