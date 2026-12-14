// Made-up `s07-lobbying-state` outputs for money-bundle's tests: every employer a `Fixture
// Employer`, keys of the `lobby:<ST>:zz-fixture-...` form, the passing set's fixture committee as
// the linked entity and its fixture member as the official; no real lobbying record.
import { gzipFixed, sha256Hex } from '../../../bundle/files.ts';
import { bucketKeys } from '../../../lib/bucket.ts';
import type { DataBucket } from '../../../lib/bucket.ts';
import { StageMetaSchema } from '../../../lib/runner.ts';
import type { StageMeta } from '../../../lib/runner.ts';

const STAGE = 's07-lobbying-state';

/** The passing set's fixture committee, a donor entity of every fixture bundle. */
export const FIXTURE_ENTITY = 'fec:C99999101';
/** The passing set's fixture member. */
export const FIXTURE_PERSON = 'bioguide:Z000001';

/** An employer year of fixture employer `n` in `state`, linked to the fixture committee. */
export function employerYearRow(
  state: string,
  n: number,
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    source_key: `lobby:${state}:zz-fixture-employers:${String(n)}-2025`,
    scope: state,
    kind: 'employer_year',
    year: 2025,
    period_from: null,
    period_to: null,
    employer_display_name: `Fixture Employer ${String(n)}`,
    employer_names_as_filed: [`FIXTURE EMPLOYER ${String(n)}`],
    entity_key: FIXTURE_ENTITY,
    person_key: null,
    official_role_text: null,
    compensation_cents: 1_200_000,
    expenses_cents: 30_000,
    amount_cents: null,
    amount_text: null,
    benefit_kind: null,
    cross_check: 'agrees',
    cross_check_cents: 1_230_000,
    source_url: `https://example.org/zz-lobbying/${state}/employers/${String(n)}`,
    checked_at: '2026-12-04T10:47:00.000Z',
    ...overrides,
  };
}

/** The fixture member's employment by fixture employer `n` in `state`. */
export function officialRow(
  state: string,
  n: number,
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return employerYearRow(state, n, {
    source_key: `lobby:${state}:zz-fixture-officials:${String(n)}`,
    kind: 'official_employment',
    entity_key: null,
    person_key: FIXTURE_PERSON,
    official_role_text: 'Legislator',
    compensation_cents: null,
    expenses_cents: null,
    amount_cents: 500_000,
    amount_text: '$5,000.00',
    benefit_kind: 'employment',
    cross_check: 'single_source',
    cross_check_cents: null,
    source_url: `https://example.org/zz-lobbying/${state}/officials/${String(n)}`,
    ...overrides,
  });
}

/** The datasets a fixture state's output names: registered ids, fixture editions and URLs. */
export const FIXTURE_DATASETS: Readonly<Record<string, StageMeta['datasets']>> = {
  WA: {
    'wa-pdc-lobby-employers': {
      edition: 'zz-edition-1',
      downloaded_on: '2026-12-04',
      source_url: 'https://example.org/zz-lobbying/WA/employers',
    },
  },
  NY: {
    'ny-lobby-bimonthly': {
      edition: 'zz-edition-1',
      downloaded_on: '2026-12-04',
      source_url: 'https://example.org/zz-lobbying/NY/bimonthly',
    },
  },
};

/** The conflicts file of a fixture state with one conflicting employer year. */
export function conflictsFile(state: string): Record<string, unknown> {
  return {
    version: 1,
    state,
    conflicts: [
      {
        source_key: `lobby:${state}:zz-fixture-employers:1-2025`,
        total_cents: 1_230_000,
        cross_check_cents: 1_000_000,
      },
    ],
  };
}

/**
 * Writes one state's `s07-lobbying-state` output as the runner leaves it: the rows file, the
 * conflicts file, then `_meta.json` last.
 */
export async function writeLobbyingOutput(
  bucket: DataBucket,
  state: string,
  rows: readonly Record<string, unknown>[],
  opts: { runId?: string } = {},
): Promise<StageMeta> {
  const rowBytes = gzipFixed(rows.map((row) => `${JSON.stringify(row)}\n`).join(''));
  await bucket.putBytes(
    bucketKeys.stageOut(STAGE, state, 'state_lobbying_rows.ndjson.gz'),
    rowBytes,
    'application/gzip',
  );
  const conflictBytes = Buffer.from(JSON.stringify(conflictsFile(state)), 'utf8');
  await bucket.putBytes(
    bucketKeys.stageOut(STAGE, state, 'report-lobbying-conflicts.json'),
    conflictBytes,
    'application/json',
  );
  const meta: StageMeta = {
    stage: STAGE,
    state,
    run_id: opts.runId ?? 'zz-lobbying-run',
    started_at: '2026-12-04T10:47:00.000Z',
    finished_at: '2026-12-04T10:48:00.000Z',
    git_sha: null,
    files: [
      { name: 'state_lobbying_rows', rows: rows.length, sha256: sha256Hex(rowBytes) },
      { name: 'report-lobbying-conflicts.json', rows: 1, sha256: sha256Hex(conflictBytes) },
    ],
    checks: [],
    datasets: FIXTURE_DATASETS[state] ?? {},
  };
  await bucket.putJson(bucketKeys.stageMeta(STAGE, state), meta, StageMetaSchema);
  return meta;
}
