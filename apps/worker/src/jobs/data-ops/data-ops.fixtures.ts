import { BlockerKindSchema, OpsSnapshotSchema, newId } from '@citizenrun/shared';
import type { Blocker, OpsSnapshot, RunRecord, ScheduleEntry } from '@citizenrun/shared';

// Test fixtures of the data operations jobs: blockers, snapshots and run records, every value a
// fixture value.

/** A fixture blocker whose kind is the key's prefix. */
export function fixtureBlocker(key: string, overrides: Partial<Blocker> = {}): Blocker {
  const kind = BlockerKindSchema.parse(key.split(':')[0]);
  const owner = kind === 'owner_file';
  return {
    key,
    kind,
    state: 'ZZ',
    source_id: null,
    host: null,
    item_id: owner ? key.slice('owner_file:'.length) : null,
    title: `Fixture blocker ${key}`,
    reason: 'fixture',
    evidence: { from: owner ? 'owner_saves' : 'sources', since: null, count: null },
    action: owner ? 'owner_save' : 'permission_email',
    next_retry_at: null,
    url: null,
    save: null,
    auto_status: null,
    consumer: null,
    ...overrides,
  };
}

/** A fixture schedule of one job. */
export function fixtureSchedule(overrides: Partial<ScheduleEntry> = {}): ScheduleEntry {
  return {
    workflow: 'pipeline-fixture.yml',
    job: 'fixture',
    title: 'Fixture job',
    crons: ['0 6 * * *'],
    gate: null,
    timeout_minutes: 30,
    commands: ['fixture'],
    works_every: null,
    ...overrides,
  };
}

/** A valid ops snapshot generated at `generatedAt`. */
export function fixtureSnapshot(
  generatedAt: Date,
  parts: {
    blockers?: readonly Blocker[];
    schedules?: readonly ScheduleEntry[];
    ownerSaves?: OpsSnapshot['owner_saves'];
  } = {},
): OpsSnapshot {
  return OpsSnapshotSchema.parse({
    version: 1,
    generated_at: generatedAt.toISOString(),
    git_sha: null,
    schedules: parts.schedules ?? [],
    sources: null,
    blockers: parts.blockers ?? [],
    coverage: null,
    owner_saves: parts.ownerSaves ?? null,
  });
}

/** A fixture run record of a scheduled job that started at `startedAt`. */
export function fixtureRunRecord(startedAt: Date, overrides: Partial<RunRecord> = {}): RunRecord {
  return {
    version: 1,
    record_id: newId(),
    run_id: 'fixture-run-1',
    workflow: 'pipeline-fixture.yml',
    job: 'fixture',
    trigger: 'schedule',
    command: 'fixture',
    scope: null,
    started_at: startedAt.toISOString(),
    finished_at: new Date(startedAt.getTime() + 60_000).toISOString(),
    exit_code: 0,
    outcome: 'success',
    error_class: null,
    counts: { states_done: 1 },
    git_sha: null,
    ...overrides,
  };
}

/** `value` as the JSON bytes a bucket object holds. */
export function jsonBytes(value: unknown): Uint8Array {
  return new TextEncoder().encode(JSON.stringify(value));
}
