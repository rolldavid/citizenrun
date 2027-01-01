// The cases of `records-bundle` (PIPE-records-bundle Tests), run against the store
// (`bundle.int.test.ts`) and against the memory bucket (`bundle.test.ts`), so both keep the same
// contract. Each case asks `make` for its buckets once; they start empty.
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative, sep } from 'node:path';
import { afterAll, expect, inject, it as vitestIt } from 'vitest';
import {
  AiLabelsTotalSchema,
  AiMonthTotalSchema,
  BUNDLE_SCHEMA_REVISION,
} from '@citizenrun/shared';
import {
  KIND_MANIFEST_MAX_BYTES,
  KindManifestSchema,
  KindPointerSchema,
  MeasureLabelLabelValueSchema,
  RECORDS_FILES_R16,
  RECORDS_ROW_SCHEMAS,
} from '@citizenrun/shared/kinds';
import type { BPositionClaim, KindManifest } from '@citizenrun/shared/kinds';
import { PromoteArtifactSchema } from '../bundle/promote-artifact.ts';
import { bucketKeys, isPrivateKey, noticeListKey } from '../lib/bucket.ts';
import type { DataBucket } from '../lib/bucket.ts';
import { encodeNdjsonGz } from '../lib/ndjson.ts';
import { captureLogger } from '../testing/capture-log.ts';
import { recordsBundleExitCode } from './bundle.ts';
import { RECORDS_STAGE, readScopeOutput, writeScopeOutput } from './bundle-rows.ts';
import type { ScopeRows } from './bundle-rows.ts';
import {
  bundleContext,
  bundleRows,
  writeScope,
  failedNames,
  keysUnder,
  readManifest,
  recordingBucket,
  recordsBundleKeys,
  runBundle,
  writeHome,
  writeLoader,
  writeScopes,
} from './bundle-testing.ts';
import {
  BODY_KEYS,
  FAMILY_PLAN,
  FM1,
  FM2,
  FM4,
  LATER,
  M2,
  M3,
  NOW,
  QUOTE_NEW,
  QUOTE_OLD,
  RC,
  bodyRow,
  corrections,
  fixtureChecks,
  fixtureDatasets,
  fixtureInputs,
  fixtureQuotes,
  fixtureReports,
  fixtureRubric,
  fixtureScopeRows,
  generatedRollCalls,
  label,
  labelOverrides,
  personalQuote,
  uid,
} from './__fixtures__/bundle/zz-world.ts';

export type MakeBucket = (name: 'a' | 'b') => Promise<DataBucket>;

/** Each case publishes up to three bundles; a hosted runner is several times slower than a laptop. */
const CASE_TIMEOUT_MS = 60_000;

function it(name: string, fn: () => Promise<void>): void {
  vitestIt(name, fn, CASE_TIMEOUT_MS);
}

const LATEST = '2026-12-10T12:00:00.000Z';
const FM1_PLAN = `${FM1}|us-house|${FAMILY_PLAN}|votes`;
const FM2_PLAN = `${FM2}|us-house|${FAMILY_PLAN}|votes`;

type Rows = ScopeRows;

function changeClaim(
  rows: Rows,
  key: string,
  change: (claim: BPositionClaim) => BPositionClaim,
): Rows {
  return {
    ...rows,
    position_claims: rows.position_claims.map((claim) =>
      claim.source_key === key ? change(claim) : claim,
    ),
  };
}

function changeLabel(rows: Rows, key: string, change: Record<string, unknown>): Rows {
  return {
    ...rows,
    measure_labels: rows.measure_labels.map((row) =>
      row.source_key === key ? { ...row, ...change } : row,
    ),
  };
}

/** The fixture bodies with a row in a body part; `nc-senate` has none. */
const BODIES_WITH_ROWS = ['us-house', 'us-senate', 'nc-house'] as const;

const US = () => fixtureScopeRows().US;
const NC = () => fixtureScopeRows().NC;

/** One variant per pipeline-side gate: the US rows that break it, and whether the writer's parse would refuse them. */
const GATE_VARIANTS: readonly {
  gate: string;
  raw: boolean;
  rows: () => Rows;
  alsoFails?: readonly string[];
}[] = [
  {
    gate: 'records_gate_01',
    raw: false,
    rows: () => {
      const us = US();
      return {
        ...us,
        member_votes: us.member_votes.filter((v) => v.source_key !== `${RC.R1}|${FM1}`),
      };
    },
  },
  {
    gate: 'records_gate_02',
    raw: false,
    rows: () =>
      changeClaim(US(), FM1_PLAN, (claim) => ({ ...claim, not_voting: claim.not_voting + 1 })),
  },
  {
    // A category under five counted votes is also a recount that differs (gate 02).
    gate: 'records_gate_03',
    raw: true,
    rows: () => changeClaim(US(), FM1_PLAN, (claim) => ({ ...claim, category: 'mostly_for' })),
    alsoFails: ['records_gate_02'],
  },
  {
    gate: 'records_gate_04',
    raw: false,
    rows: () => changeLabel(US(), label.L1, { status: 'tagged', audited_on: null }),
  },
  {
    gate: 'records_gate_05',
    raw: false,
    rows: () => {
      const us = US();
      return {
        ...us,
        record_body_members: us.record_body_members.map((m) =>
          m.person_key === FM2 && m.body_key === 'us-house'
            ? { ...m, roll_calls_linked: 30, votes_cast: 30, complete: false }
            : m,
        ),
      };
    },
  },
  {
    gate: 'records_gate_06',
    raw: false,
    rows: () =>
      changeClaim(US(), FM1_PLAN, (claim) => ({
        ...claim,
        evidence: [...claim.evidence, { type: 'money', key: 'fixture-money-row', counted: false }],
      })),
  },
  {
    gate: 'records_gate_07',
    raw: true,
    rows: () => {
      const us = US();
      return {
        ...us,
        record_bodies: us.record_bodies.map((b) =>
          b.source_key === 'us-house' ? { ...b, audit_status: 'in_progress', audited_on: null } : b,
        ),
      };
    },
  },
  {
    gate: 'records_gate_08',
    raw: false,
    rows: () => {
      const us = US();
      return {
        ...us,
        measure_versions: us.measure_versions.map((v) =>
          v.measure_key === M3
            ? { ...v, text_basis: 'title', text_sha256: null, text_chars: null }
            : v,
        ),
      };
    },
  },
  {
    gate: 'records_gate_09',
    raw: false,
    rows: () => changeLabel(US(), label.L4, { country: 'US' }),
  },
];

/** NC rows with `n` procedural roll calls in `nc-senate`, for the hold. */
function ncWithRollCalls(n: number, coverage: 'votes' | 'no_vote_data' = 'votes'): Rows {
  const nc = NC();
  const generated = generatedRollCalls('nc-senate', n);
  return {
    ...nc,
    record_bodies: nc.record_bodies.map((b) =>
      b.source_key === 'nc-senate'
        ? { ...b, coverage, coverage_reason: coverage === 'votes' ? null : 'Fixture reason' }
        : b,
    ),
    measures: n === 0 ? nc.measures : [...nc.measures, generated.measure],
    roll_calls: [...nc.roll_calls, ...generated.rollCalls],
  };
}

function sha(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

async function filesUnder(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { recursive: true, withFileTypes: true });
  return entries
    .filter((entry) => entry.isFile())
    .map((entry) => relative(dir, join(entry.parentPath, entry.name)).split(sep).join('/'))
    .sort();
}

async function publishedVersion(outcomePromise: ReturnType<typeof runBundle>): Promise<string> {
  const outcome = await outcomePromise;
  expect(failedNames(outcome)).toEqual([]);
  const version = outcome.published;
  if (version === null) throw new Error('nothing published');
  return version;
}

/** Every case of the records bundle writer. */
export function recordsBundleCases(make: MakeBucket): void {
  const dirs: string[] = [];
  afterAll(async () => {
    await Promise.all(dirs.map((dir) => rm(dir, { recursive: true, force: true })));
  });
  const tempDir = async () => {
    const dir = await mkdtemp(join(tmpdir(), 'records-bundle-'));
    dirs.push(dir);
    return dir;
  };

  it('the same inputs twice give byte-identical files', async () => {
    const a = await make('a');
    const b = await make('b');
    await writeHome(a);
    await writeHome(b);
    const va = await publishedVersion(runBundle(a));
    const vb = await publishedVersion(runBundle(b));
    expect(va).toBe(vb);
    const keysA = await keysUnder(a, `bundles/${va}/`);
    expect(keysA).toEqual(await keysUnder(b, `bundles/${vb}/`));
    for (const key of keysA) {
      expect(sha((await a.getBytes(key)) ?? new Uint8Array()), key).toBe(
        sha((await b.getBytes(key)) ?? new Uint8Array(1)),
      );
    }
  });

  for (const variant of GATE_VARIANTS) {
    it(`a fixture breaking ${variant.gate} stops the publish with that gate's id`, async () => {
      const bucket = await make('a');
      await writeHome(bucket, { rows: { US: variant.rows() }, raw: variant.raw ? ['US'] : [] });
      const outcome = await runBundle(bucket);
      expect(outcome.published).toBeNull();
      expect(recordsBundleExitCode(outcome)).toBe(1);
      const gates = failedNames(outcome).filter((name) => name.startsWith('records_gate_'));
      expect(gates).toEqual([...(variant.alsoFails ?? []), variant.gate].sort());
      const failed = outcome.result.checks.find((check) => check.name === variant.gate);
      expect(failed?.detail).toMatch(/failed [1-9]/);
      expect(await recordsBundleKeys(bucket)).toEqual([]);
    });
  }

  it("a body part with 94% of the last bundle's roll calls publishes with hold_expected true; 95% gives false; a body turned no_vote_data is skipped", async () => {
    const a = await make('a');
    const b = await make('b');
    for (const bucket of [a, b]) {
      await writeHome(bucket, { rows: { NC: ncWithRollCalls(100) } });
      await publishedVersion(runBundle(bucket));
    }
    await writeScopes(a, { rows: { NC: ncWithRollCalls(94) } });
    const held = await runBundle(a, { now: LATER });
    expect(held.published).not.toBeNull();
    const detail94 = held.result.checks.find((check) => check.name === 'records_gate_10');
    expect(detail94?.passed).toBe(true);
    expect(detail94?.detail).toContain('nc-senate: staged 94, live 100, hold_expected true');
    expect(detail94?.detail).toContain('us-house: staged 5, live 5, hold_expected false');

    await writeScopes(b, { rows: { NC: ncWithRollCalls(95) } });
    const kept = await runBundle(b, { now: LATER });
    expect(kept.published).not.toBeNull();
    expect(kept.result.checks.find((check) => check.name === 'records_gate_10')?.detail).toContain(
      'nc-senate: staged 95, live 100, hold_expected false',
    );

    await writeScopes(a, { rows: { NC: ncWithRollCalls(0, 'no_vote_data') } });
    const dark = await runBundle(a, { now: LATEST });
    expect(dark.published).not.toBeNull();
    const detail =
      dark.result.checks.find((check) => check.name === 'records_gate_10')?.detail ?? '';
    expect(detail).not.toContain('nc-senate');
    expect(detail).toContain('nc-house: staged 1, live 1, hold_expected false');
  });

  it("the pointer is written after the manifest, and both parse with KindPointerSchema and KindManifestSchema at the writer's revision", async () => {
    const plain = await make('a');
    await writeHome(plain);
    const { bucket, written } = recordingBucket(plain);
    const outcome = await runBundle(bucket);
    const version = outcome.published;
    if (version === null) throw new Error('nothing published');
    const manifestKey = bucketKeys.bundleFile(version, 'manifest.json');
    const manifestAt = written.indexOf(manifestKey);
    const pointerAt = written.indexOf('bundles/index/records.json');
    expect(manifestAt).toBeGreaterThan(-1);
    expect(pointerAt).toBeGreaterThan(manifestAt);
    for (const key of written.filter((k) => k.startsWith(`bundles/${version}/`))) {
      expect(written.indexOf(key)).toBeLessThanOrEqual(manifestAt);
    }
    const pointer = await plain.getJson('bundles/index/records.json', KindPointerSchema);
    expect(pointer).toEqual({ kind: 'records', version, manifest: manifestKey, published_at: NOW });
    const manifest = await plain.getJson(manifestKey, KindManifestSchema);
    expect(manifest?.schema_revision).toBe(BUNDLE_SCHEMA_REVISION);
  });

  it('no loader.json stops with loader_missing, and a loader one revision behind stops with loader_too_old, and nothing is written under bundles/', async () => {
    const bucket = await make('a');
    await writeHome(bucket, { loader: null });
    const missing = await runBundle(bucket);
    expect(failedNames(missing)).toEqual(['loader_missing']);
    await writeLoader(bucket, BUNDLE_SCHEMA_REVISION - 1);
    const old = await runBundle(bucket);
    expect(failedNames(old)).toEqual(['loader_too_old']);
    expect(recordsBundleExitCode(old)).toBe(1);
    expect(await recordsBundleKeys(bucket)).toEqual([]);
  });

  it('a missing scope output stops with scope_output_missing', async () => {
    const bucket = await make('a');
    await writeHome(bucket, { omit: ['NC'] });
    const outcome = await runBundle(bucket);
    expect(failedNames(outcome)).toEqual(['scope_output_missing:NC']);
    expect(await recordsBundleKeys(bucket)).toEqual([]);
  });

  it('a scope or body with a row has all its parts and one without has none; an unchanged part keeps its SHA-256 from the last bundle', async () => {
    const bucket = await make('a');
    await writeHome(bucket);
    const first = await readManifest(bucket, await publishedVersion(runBundle(bucket)));
    const nc = NC();
    await writeScopes(bucket, {
      rows: {
        NC: { ...nc, member_votes: nc.member_votes.map((v) => ({ ...v, option: 'yes' as const })) },
      },
    });
    const second = await readManifest(
      bucket,
      await publishedVersion(runBundle(bucket, { now: LATER })),
    );
    for (const manifest of [first, second]) {
      for (const name of ['measures', 'measure_versions', 'measure_labels', 'measure_sponsors']) {
        expect(manifest.files.filter((f) => f.name === name).map((f) => f.part)).toEqual([
          'US',
          'NC',
        ]);
      }
      for (const name of ['roll_calls', 'member_votes', 'record_body_members', 'position_claims']) {
        expect(manifest.files.filter((f) => f.name === name).map((f) => f.part)).toEqual([
          ...BODIES_WITH_ROWS,
        ]);
      }
      expect(manifest.bodies).toEqual([...BODIES_WITH_ROWS]);
    }
    const empty = second.files.find((f) => f.name === 'position_claims' && f.part === 'nc-house');
    expect(empty?.rows).toBe(0);
    // The body itself is still in the bundle, as a row.
    const version = second.version;
    const bodies = await bundleRows(bucket, version, 'record_bodies');
    expect(bodies.map((row) => row.source_key).sort()).toEqual([...BODY_KEYS].sort());
    const shaOf = (m: KindManifest, name: string, part: string) =>
      m.files.find((f) => f.name === name && f.part === part)?.sha256;
    for (const file of first.files.filter((f) => f.part !== '' && f.part !== 'nc-house')) {
      expect(shaOf(second, file.name, file.part), `${file.name}:${file.part}`).toBe(file.sha256);
    }
    expect(shaOf(second, 'member_votes', 'nc-house')).not.toBe(
      shaOf(first, 'member_votes', 'nc-house'),
    );
  });

  it('a manifest above what the reader takes is refused before anything of the bundle is written', async () => {
    const bucket = await make('a');
    await writeHome(bucket);
    const live = await publishedVersion(runBundle(bucket));
    const before = await recordsBundleKeys(bucket);
    const pointer = await bucket.getBytes('bundles/index/records.json');
    // Changed votes, so the run has something new to publish, and one dataset whose name alone is
    // longer than the limit.
    const nc = NC();
    await writeScopeOutput(
      bundleContext(bucket),
      'NC',
      { ...nc, member_votes: nc.member_votes.map((v) => ({ ...v, option: 'yes' as const })) },
      fixtureReports('NC'),
      fixtureChecks('NC'),
      {
        ...fixtureDatasets('NC'),
        [`openstates-dump@${'a'.repeat(KIND_MANIFEST_MAX_BYTES)}`]: {
          edition: 'fixture',
          downloaded_on: '2026-12-01',
          source_url: 'https://fixture.example.test/data',
        },
      },
    );
    const { log, lines } = captureLogger();
    const outcome = await runBundle(bucket, { now: LATER, log });
    expect(outcome.published).toBeNull();
    expect(recordsBundleExitCode(outcome)).toBe(1);
    expect(failedNames(outcome)).toEqual(['manifest_too_large']);
    expect(outcome.result.checks.at(-1)?.detail).toMatch(/^\d+ bytes; the loader reads 10000000$/);
    expect(
      lines
        .map((line) => line.parsed)
        .find((entry) => entry['event'] === 'records.manifest_too_large'),
    ).toMatchObject({ level: 'error', limit: KIND_MANIFEST_MAX_BYTES });
    expect(await recordsBundleKeys(bucket)).toEqual(before);
    expect(await bucket.getBytes('bundles/index/records.json')).toEqual(pointer);
    expect(live).not.toBeNull();
  });

  it("a listed body's bundle rows carry no yes_means and no claim counts; the stage output keeps the direction", async () => {
    const bucket = await make('a');
    await writeHome(bucket);
    const version = await publishedVersion(runBundle(bucket));
    const labels = await bundleRows(bucket, version, 'measure_labels');
    const byKey = new Map(labels.map((row) => [row.source_key, row]));
    expect(byKey.get(label.L6)?.yes_means).toBeNull();
    expect(byKey.get(label.LNC)?.yes_means).toBeNull();
    expect(byKey.get(label.L1)?.yes_means).toBe('advances');
    const claims = await bundleRows(bucket, version, 'position_claims');
    expect(claims.length).toBeGreaterThan(0);
    expect(claims.every((claim) => claim.body_key === 'us-house')).toBe(true);
    const bodies = await bundleRows(bucket, version, 'record_bodies');
    expect(bodies.find((b) => b.source_key === 'us-senate')?.composition).toBeNull();
    expect(bodies.find((b) => b.source_key === 'us-house')?.composition).not.toBeNull();
    const stage = await readScopeOutput(bundleContext(bucket), 'US');
    expect(stage?.rows.measure_labels.find((row) => row.source_key === label.L6)?.yes_means).toBe(
      'advances',
    );
  });

  it('without a passed recall check the votes go out with no topic, and opening it later is no change of a label', async () => {
    const bucket = await make('a');
    await writeHome(bucket);
    const closed = fixtureInputs({ audits: new Map() });
    const version = await publishedVersion(runBundle(bucket, { inputs: closed }));
    expect((await bundleRows(bucket, version, 'roll_calls')).length).toBeGreaterThan(0);
    expect((await bundleRows(bucket, version, 'member_votes')).length).toBeGreaterThan(0);
    expect(await bundleRows(bucket, version, 'measure_labels')).toEqual([]);
    expect(await bundleRows(bucket, version, 'position_claims')).toEqual([]);
    const bodies = await bundleRows(bucket, version, 'record_bodies');
    expect(bodies.every((body) => body.asymmetry === null && body.composition === null)).toBe(true);
    const stage = await readScopeOutput(bundleContext(bucket), 'US');
    expect(stage?.rows.measure_labels.length).toBeGreaterThan(0);

    const opened = await publishedVersion(runBundle(bucket, { now: LATER }));
    expect((await bundleRows(bucket, opened, 'measure_labels')).length).toBeGreaterThan(0);
    expect(await bundleRows(bucket, opened, 'label_changes')).toEqual([]);
  });

  it('the manifest carries motion_rules and recall for every body with the held stage in detail, people_missing for every body with the dropped count in detail, rubric_phrases and personal_data', async () => {
    const bucket = await make('a');
    await writeHome(bucket);
    const manifest = await readManifest(bucket, await publishedVersion(runBundle(bucket)));
    const checks = new Map(manifest.checks.map((check) => [check.name, check]));
    for (const body of BODY_KEYS) {
      for (const kind of ['motion_rules', 'recall']) {
        const check = checks.get(`${kind}:${body}`);
        expect(check?.passed).toBe(true);
        expect(check?.detail).toMatch(/^stage=(off|listed|directed); reason=/);
      }
      expect(checks.get(`people_missing:${body}`)).toEqual({
        name: `people_missing:${body}`,
        passed: true,
        detail: body === 'us-house' ? '1' : '0',
      });
    }
    expect(checks.get('motion_rules:us-house')?.detail).toBe('stage=directed; reason=ok');
    expect(checks.get('rubric_phrases')?.passed).toBe(true);
    expect(checks.get('personal_data')?.passed).toBe(true);
  });

  it('a personal-data pattern in a quote fails personal_data naming the key and field only', async () => {
    const bucket = await make('a');
    const quote = personalQuote();
    await writeHome(bucket, { quotes: [...fixtureQuotes(), quote] });
    const outcome = await runBundle(bucket);
    expect(failedNames(outcome)).toEqual(['personal_data']);
    const detail =
      outcome.result.checks.find((check) => check.name === 'personal_data')?.detail ?? '';
    expect(detail).toContain(`person_quotes ${quote.source_key} quote`);
    expect(detail).not.toContain('Main Street');
    expect(await recordsBundleKeys(bucket)).toEqual([]);
  });

  it('a phrase starting with would fails rubric_phrases', async () => {
    const bucket = await make('a');
    await writeHome(bucket);
    const outcome = await runBundle(bucket, {
      inputs: fixtureInputs({ rubric: fixtureRubric('would create a fixture public plan') }),
    });
    expect(failedNames(outcome)).toEqual(['rubric_phrases']);
    expect(outcome.result.checks[0]?.detail).toContain(
      `${FAMILY_PLAN} effect_phrase starts_with_would`,
    );
    expect(await recordsBundleKeys(bucket)).toEqual([]);
  });

  it('an override applied: a bucket label withdrawal sets withdrawn, removes the vote from every claim of the touched bodies, and writes a label_changes row with dispute_upheld and the report id; the same correction in label-overrides.yaml is resolved repository', async () => {
    const bucket = await make('a');
    await writeHome(bucket);
    await publishedVersion(runBundle(bucket));
    await bucket.putBytes(
      'record-overrides/current.ndjson.gz',
      encodeNdjsonGz([
        {
          override_id: uid(1),
          target_type: 'measure_label',
          target_key: M2,
          value: { target_type: 'measure_label', action: 'withdraw' },
          source_url: 'https://clerk.house.gov/Votes/fixture-9002',
          created_at: '2026-12-08T13:00:00.000Z',
          report_id: uid(2),
        },
      ]),
      'application/gzip',
    );
    const version = await publishedVersion(runBundle(bucket, { now: LATER }));
    const labels = await bundleRows(bucket, version, 'measure_labels');
    expect(labels.find((row) => row.source_key === label.L2)?.status).toBe('withdrawn');
    const claims = await bundleRows(bucket, version, 'position_claims', 'us-house');
    for (const key of [FM1_PLAN, FM2_PLAN]) {
      const claim = claims.find((row) => row.source_key === key) as BPositionClaim | undefined;
      expect(claim?.evidence.map((entry) => entry.key)).toEqual([RC.R1, RC.R3]);
    }
    const changes = await bundleRows(bucket, version, 'label_changes');
    expect(changes).toEqual([
      expect.objectContaining({
        source_key: `measure_label|${M2}|2026-12-09|1`,
        subject_key: M2,
        reason: 'dispute_upheld',
        report_id: uid(2),
        changed_on: '2026-12-09',
      }),
    ]);
    expect(await bundleRows(bucket, version, 'override_resolutions')).toEqual([
      {
        source_key: uid(1),
        override_id: uid(1),
        target_type: 'measure_label',
        target_key: M2,
        source: 'bucket',
      },
    ]);

    const repository = await publishedVersion(
      runBundle(bucket, {
        now: LATEST,
        inputs: fixtureInputs({
          labelOverrides: labelOverrides([
            {
              label: label.L2,
              action: 'withdraw',
              fields: null,
              reason: 'dispute_upheld',
              report_id: uid(2),
              override_id: uid(1),
              decided_on: '2026-12-09',
            },
          ]),
        }),
      }),
    );
    expect((await bundleRows(bucket, repository, 'override_resolutions'))[0]?.source).toBe(
      'repository',
    );
    // The withdrawal was already published: the change log only carries its row.
    expect(await bundleRows(bucket, repository, 'label_changes')).toEqual(changes);
  });

  it('a removed current quote makes the next older current', async () => {
    const bucket = await make('a');
    await writeHome(bucket);
    const version = await publishedVersion(
      runBundle(bucket, {
        inputs: fixtureInputs({
          corrections: corrections([
            {
              target: 'person_quote',
              key: QUOTE_NEW,
              action: 'withdraw',
              option: null,
              report_id: null,
              override_id: null,
              decided_on: '2026-12-06',
            },
          ]),
        }),
      }),
    );
    const quotes = await bundleRows(bucket, version, 'person_quotes');
    expect(quotes.map((row) => [row.source_key, row.replaced_by_key])).toEqual([[QUOTE_OLD, null]]);
  });

  it('a withdrawn member vote lowers roll_calls_linked by one and leaves roll_calls_in_service unchanged', async () => {
    const bucket = await make('a');
    await writeHome(bucket);
    const version = await publishedVersion(
      runBundle(bucket, {
        inputs: fixtureInputs({
          corrections: corrections([
            {
              target: 'member_vote',
              key: `${RC.R4}|${FM1}`,
              action: 'withdraw',
              option: null,
              report_id: null,
              override_id: null,
              decided_on: '2026-12-06',
            },
          ]),
        }),
      }),
    );
    const members = await bundleRows(bucket, version, 'record_body_members', 'us-house');
    expect(members.find((row) => row.person_key === FM1)).toEqual(
      expect.objectContaining({
        roll_calls_in_service: 40,
        roll_calls_linked: 37,
        complete: false,
        votes_cast: 29,
      }),
    );
    const claims = await bundleRows(bucket, version, 'position_claims', 'us-house');
    expect(claims.filter((row) => row.person_key === FM1)).toEqual([]);
    expect(claims.filter((row) => row.person_key === FM2).length).toBe(2);
    const votes = await bundleRows(bucket, version, 'member_votes', 'us-house');
    expect(votes.some((row) => row.source_key === `${RC.R4}|${FM1}`)).toBe(false);
  });

  it("the fixture publish's manifest has the 16 names in the load order, every part and every check", async () => {
    const bucket = await make('a');
    await writeHome(bucket);
    const version = await publishedVersion(runBundle(bucket));
    const bytes = await bucket.getBytes(bucketKeys.bundleFile(version, 'manifest.json'));
    if (bytes === null) throw new Error('no manifest');
    const manifest = KindManifestSchema.parse(
      JSON.parse(Buffer.from(bytes).toString('utf8')) as unknown,
    );
    expect(manifest.schema_revision).toBe(BUNDLE_SCHEMA_REVISION);
    const names = manifest.files
      .map((f) => f.name)
      .filter((name, i, all) => i === 0 || all[i - 1] !== name);
    // No committees output in the home: no committee scope part, an empty attendance part for each
    // body that has another row.
    // No summary findings in the home: the position_summaries file is carried empty (PIPE-ai-summary).
    expect(names).toEqual([...RECORDS_FILES_R16, 'member_attendance', 'position_summaries']);
    expect(manifest.files.find((f) => f.name === 'position_summaries')?.rows).toBe(0);
    expect(
      manifest.files.filter((f) => f.name === 'member_attendance').map((f) => [f.part, f.rows]),
    ).toEqual(BODIES_WITH_ROWS.map((body) => [body, 0]));
    expect(manifest.scopes).toEqual(['US', 'NC']);
    // No documents output in the home: the file is carried empty, with an empty block and list.
    expect(manifest.files.find((f) => f.name === 'person_documents')?.rows).toBe(0);
    expect(manifest.document_publishers).toEqual({});
    expect(manifest.document_texts).toEqual([]);
    expect(manifest.bodies).toEqual([...BODIES_WITH_ROWS]);
    const expected = [
      ...Array.from({ length: 10 }, (_, i) => `records_gate_${String(i + 1).padStart(2, '0')}`),
      ...BODY_KEYS.flatMap((body) => [
        `motion_rules:${body}`,
        `recall:${body}`,
        `people_missing:${body}`,
      ]),
      'records_gate_11',
      'records_gate_13',
      'rubric_phrases',
      'personal_data',
    ];
    expect(manifest.checks.map((check) => check.name)).toEqual(expected);
    expect(manifest.rubric_version).toBe('2026.2');
    // The storage harness provides REVIEW_EVIDENCE_DIR when it is set; the workers' environment
    // keeps only the allow-listed names (vitest.env.ts), so it is never read here.
    // Absent in a project whose global setup does not provide it.
    const provided = inject('reviewEvidenceDir') as { dir: string | null } | undefined;
    const evidence = provided?.dir ?? null;
    if (evidence !== null) {
      await mkdir(evidence, { recursive: true });
      await writeFile(join(evidence, 'manifest.json'), bytes);
    }
  });

  it('a promotion from tagged to audited writes no label_changes row; a withdrawal does; a direction that becomes visible when a body turns directed writes none', async () => {
    const bucket = await make('a');
    await writeHome(bucket);
    await publishedVersion(runBundle(bucket));
    let us = US();
    us = changeLabel(us, label.L5, { status: 'audited', audited_on: '2026-12-01' });
    us = changeLabel(us, label.L3, { status: 'withdrawn', audited_on: null });
    us = {
      ...us,
      record_bodies: us.record_bodies.map((b) =>
        b.source_key === 'us-senate'
          ? bodyRow('us-senate', {
              stage: 'directed',
              audit_status: 'passed',
              audited_on: '2026-12-01',
              directed_on: '2026-12-09',
            })
          : b,
      ),
    };
    await writeScopes(bucket, { rows: { US: us } });
    const version = await publishedVersion(runBundle(bucket, { now: LATER }));
    const labels = await bundleRows(bucket, version, 'measure_labels');
    expect(labels.find((row) => row.source_key === label.L6)?.yes_means).toBe('advances');
    const changes = await bundleRows(bucket, version, 'label_changes');
    expect(changes.map((row) => [row.subject_key, row.reason])).toEqual([[M3, 'owner_review']]);
    for (const row of changes) {
      expect(MeasureLabelLabelValueSchema.safeParse(row.old_value).success).toBe(true);
      expect(MeasureLabelLabelValueSchema.safeParse(row.new_value).success).toBe(true);
    }
  });

  it('listed_on is kept from the last bundle and set today on the first listing', async () => {
    const bucket = await make('a');
    await writeHome(bucket);
    await publishedVersion(runBundle(bucket));
    const nc = NC();
    await writeScopes(bucket, {
      rows: {
        NC: {
          ...nc,
          record_bodies: nc.record_bodies.map((b) =>
            b.source_key === 'nc-house'
              ? bodyRow('nc-house', { stage: 'listed', listed_on: '2026-12-09' })
              : b,
          ),
        },
      },
    });
    const version = await publishedVersion(runBundle(bucket, { now: LATER }));
    const bodies = new Map(
      (await bundleRows(bucket, version, 'record_bodies')).map((b) => [b.source_key, b]),
    );
    expect(bodies.get('us-senate')?.listed_on).toBe('2026-12-08');
    expect(bodies.get('us-house')).toEqual(
      expect.objectContaining({ listed_on: '2026-12-08', directed_on: '2026-12-08' }),
    );
    expect(bodies.get('nc-house')?.listed_on).toBe('2026-12-09');
    expect(bodies.get('nc-senate')?.listed_on).toBeNull();
  });

  it('ATTRIBUTION.md carries Open States, the Voteview citation and GovInfo', async () => {
    const bucket = await make('a');
    await writeHome(bucket);
    const version = await publishedVersion(runBundle(bucket));
    const text = Buffer.from(
      (await bucket.getBytes(bucketKeys.bundleFile(version, 'ATTRIBUTION.md'))) ?? new Uint8Array(),
    ).toString('utf8');
    expect(text).toContain('Open States');
    expect(text).toContain(
      'Lewis, Poole, Rosenthal, Boche, Rudkin and Sonnet (2026), Voteview: Congressional Roll-Call Votes Database',
    );
    expect(text).toContain('GovInfo, U.S. Government Publishing Office');
    expect(text).toContain('CC BY 4.0');
    expect(text).toContain('Quoted words of persons are outside the data licence');
  });

  it('the reports are copied to reports/records/<version>/ even when a gate fails', async () => {
    const bucket = await make('a');
    const variant = GATE_VARIANTS.find((v) => v.gate === 'records_gate_05');
    await writeHome(bucket, { rows: { US: variant?.rows() ?? US() } });
    const outcome = await runBundle(bucket);
    expect(outcome.published).toBeNull();
    const keys = await keysUnder(bucket, 'reports/records/');
    const version = keys[0]?.split('/')[2] ?? '';
    expect(version).toMatch(/^\d{8}T\d{6}Z-records$/);
    for (const path of [
      'US/report-composition.json',
      'US/report-recall-pool.json',
      'NC/report-motion-classes.json',
      'NC/report-stability.json',
      'dispute-rate.json',
      'asymmetry.json',
      'disputes.json',
    ]) {
      expect(keys).toContain(`reports/records/${version}/${path}`);
    }
    expect(await recordsBundleKeys(bucket)).toEqual([]);
  });

  it('nothing new: the same inputs a second time publish nothing and exit 0', async () => {
    const bucket = await make('a');
    await writeHome(bucket);
    await publishedVersion(runBundle(bucket));
    const before = await recordsBundleKeys(bucket);
    const { log, lines } = captureLogger();
    const again = await runBundle(bucket, { now: LATER, log });
    expect(again.published).toBeNull();
    expect(recordsBundleExitCode(again)).toBe(0);
    expect(again.result.checks).toEqual([
      { name: 'bundle_skipped', passed: true, detail: 'nothing_new' },
    ]);
    expect(
      lines.some(
        (line) =>
          line.parsed.msg === 'records.bundle_skipped' ||
          line.raw.includes('records.bundle_skipped'),
      ),
    ).toBe(true);
    expect(await recordsBundleKeys(bucket)).toEqual(before);
  });

  it('with artifactDir the folder holds the promotion artifact of the published bundle', async () => {
    const bucket = await make('a');
    await writeHome(bucket);
    const month = NOW.slice(0, 7);
    await bucket.putJson(
      bucketKeys.aiLedgerTotal(month),
      { month, settled_micro_usd: 0, reserved_micro_usd: 0, updated_at: NOW },
      AiMonthTotalSchema,
    );
    await bucket.putJson(
      bucketKeys.aiLabelsTotal(month),
      {
        month,
        settled_micro_usd: 0,
        reserved_micro_usd: 0,
        cap_micro_usd: 5_000_000,
        updated_at: NOW,
      },
      AiLabelsTotalSchema,
    );
    const noticeKey = noticeListKey('body_go_live', '20261208T120000Z');
    await bucket.putBytes(noticeKey, encodeNdjsonGz([]), 'application/gzip');
    const dir = await tempDir();
    const outcome = await runBundle(bucket, { artifactDir: dir });
    const version = outcome.published;
    if (version === null) throw new Error('nothing published');
    expect(failedNames(outcome)).toEqual([]);
    const artifact = PromoteArtifactSchema.parse(
      JSON.parse(await readFile(join(dir, 'promote.json'), 'utf8')) as unknown,
    );
    expect(artifact).toEqual(expect.objectContaining({ kind: 'records', version, complete: true }));
    const manifest = await readManifest(bucket, version);
    const keys = artifact.files.map((file) => file.key);
    expect(keys).toEqual([...keys].sort((x, y) => Buffer.compare(Buffer.from(x), Buffer.from(y))));
    for (const file of manifest.files) expect(keys).toContain(`bundles/${version}/${file.path}`);
    expect(keys).toContain(`bundles/${version}/ATTRIBUTION.md`);
    expect(keys).toContain(`bundles/${version}/manifest.json`);
    expect(keys).toContain(bucketKeys.aiLedgerTotal(month));
    expect(keys).toContain(bucketKeys.aiLabelsTotal(month));
    for (const file of artifact.files) {
      const bytes = await readFile(join(dir, file.key));
      expect(sha(bytes)).toBe(file.sha256);
      expect(bytes.byteLength).toBe(file.bytes);
    }
    const onDisk = await filesUnder(dir);
    expect(onDisk).toEqual([...keys, 'promote.json'].sort());
    for (const path of onDisk) {
      expect(isPrivateKey(path), path).toBe(false);
      expect(path).not.toMatch(/^(bundles\/index\/|reports\/|stage-out\/|pipeline-state\/)/);
    }
    expect(onDisk.some((path) => path.startsWith(noticeKey.split('/')[0] ?? '-'))).toBe(false);
  });

  it('no artifact without artifactDir or without a publish', async () => {
    const bucket = await make('a');
    await writeHome(bucket);
    const untouched = await tempDir();
    const published = await runBundle(bucket);
    expect(published.published).not.toBeNull();
    expect(await filesUnder(untouched)).toEqual([]);

    const skipped = await tempDir();
    const again = await runBundle(bucket, { now: LATER, artifactDir: skipped });
    expect(again.published).toBeNull();
    expect(await filesUnder(skipped)).toEqual([]);

    const refusedHome = await make('b');
    const variant = GATE_VARIANTS.find((v) => v.gate === 'records_gate_06');
    await writeHome(refusedHome, { rows: { US: variant?.rows() ?? US() } });
    const refused = await tempDir();
    const outcome = await runBundle(refusedHome, { artifactDir: refused });
    expect(outcome.published).toBeNull();
    expect(await filesUnder(refused)).toEqual([]);
  });

  it("every file of a publish parses with its row schema and matches the manifest's SHA-256, bytes and rows", async () => {
    const bucket = await make('a');
    await writeHome(bucket);
    const version = await publishedVersion(runBundle(bucket));
    const manifest = await readManifest(bucket, version);
    for (const file of manifest.files) {
      const bytes = await bucket.getBytes(bucketKeys.bundleFile(version, file.path));
      if (bytes === null) throw new Error(`no ${file.path}`);
      expect(sha(bytes)).toBe(file.sha256);
      expect(bytes.byteLength).toBe(file.bytes);
      const rows = await bundleRows(bucket, version, file.name, file.part);
      expect(rows.length).toBe(file.rows);
      for (const row of rows) {
        expect(
          RECORDS_ROW_SCHEMAS[file.name as (typeof RECORDS_FILES_R16)[number]].safeParse(row)
            .success,
          `${file.path} ${String(row.source_key)}`,
        ).toBe(true);
      }
    }
    expect(
      (await bundleRows(bucket, version, 'member_votes', 'nc-house')).map((v) => v.person_key),
    ).toEqual([FM4]);
  });
}

/** `writeScopeOutput` and `readScopeOutput`. */
export function scopeOutputCases(make: MakeBucket): void {
  it('writeScopeOutput then readScopeOutput round-trips', async () => {
    const bucket = await make('a');
    const rows = fixtureScopeRows().US;
    await writeScope(bucket, 'US', rows);
    const read = await readScopeOutput(bundleContext(bucket), 'US');
    if (read === null) throw new Error('no output');
    const sorted = <T extends { source_key: string }>(list: readonly T[]) =>
      [...list].sort((x, y) =>
        Buffer.compare(Buffer.from(x.source_key), Buffer.from(y.source_key)),
      );
    expect(read.rows.measure_labels).toEqual(sorted(rows.measure_labels));
    expect(read.rows.position_claims).toEqual(sorted(rows.position_claims));
    expect(read.rows.member_votes).toEqual(sorted(rows.member_votes));
    expect(read.rows.recallPool).toEqual(rows.recallPool);
    expect(read.reports.composition.bodies[0]?.body_key).toBe('us-house');
    expect(read.meta.checks.map((check) => check.name)).toContain('people_missing:us-house');
    expect(Object.keys(read.fileSha)).toContain('report-composition.json');
    expect(read.meta.datasets['voteview-rollcalls']?.edition).toBe('2026-12-07');
    expect(await keysUnder(bucket, `stage-out/${RECORDS_STAGE}/US/`)).not.toContainEqual(
      expect.stringContaining('.part-'),
    );
  });

  it('a changed file makes readScopeOutput return null', async () => {
    const bucket = await make('a');
    await writeScope(bucket, 'US', fixtureScopeRows().US);
    const key = bucketKeys.stageOut(RECORDS_STAGE, 'US', 'measures.ndjson.gz');
    await bucket.putBytes(key, encodeNdjsonGz([]), 'application/gzip');
    expect(await readScopeOutput(bundleContext(bucket), 'US')).toBeNull();
    expect(await readScopeOutput(bundleContext(bucket), 'NC')).toBeNull();
  });

  it('_meta.json is the last object written', async () => {
    const plain = await make('a');
    const { bucket, written } = recordingBucket(plain);
    await writeScope(bucket, 'US', fixtureScopeRows().US);
    expect(written.at(-1)).toBe(bucketKeys.stageMeta(RECORDS_STAGE, 'US'));
    expect(written.filter((key) => key.endsWith('_meta.json'))).toHaveLength(1);
  });

  it('a failed check writes no output and keeps the last one', async () => {
    const bucket = await make('a');
    await writeScope(bucket, 'US', fixtureScopeRows().US);
    const before = await readScopeOutput(bundleContext(bucket), 'US');
    const result = await writeScopeOutput(
      bundleContext(bucket),
      'US',
      { ...fixtureScopeRows().US, measures: [] },
      fixtureReports('US'),
      [{ name: 'audit_file:us-house', passed: false, detail: 'stated result differs' }],
      {},
    );
    expect(result.files).toEqual([]);
    expect((await readScopeOutput(bundleContext(bucket), 'US'))?.fileSha).toEqual(before?.fileSha);
    expect(await keysUnder(bucket, `stage-out/${RECORDS_STAGE}/US/_failed-`)).toHaveLength(1);
  });
}
