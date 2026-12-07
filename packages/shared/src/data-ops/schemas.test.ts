import { describe, expect, it } from 'vitest';
import {
  BLOCKER_KEY,
  BLOCKER_KINDS,
  BlockerSchema,
  OPS_SNAPSHOT_MAX_BLOCKERS,
  OWNER_SAVE_FOLDER,
  OpsSnapshotSchema,
  OwnerSaveSidecarSchema,
  OwnerSavesIndexSchema,
  RunRecordSchema,
} from './schemas.ts';
import type { Blocker, OpsSnapshot, RunRecord } from './schemas.ts';

const RECORD: RunRecord = {
  version: 1,
  record_id: '0193d2c4-7a1e-7c3b-9f00-5e1d2c3b4a59',
  run_id: '12345678-1',
  workflow: 'pipeline-filings.yml',
  job: 'filings',
  trigger: 'schedule',
  command: 'filings',
  scope: 'state NC',
  started_at: '2026-12-06T10:00:00.000Z',
  finished_at: '2026-12-06T10:05:00.000Z',
  exit_code: 0,
  outcome: 'success',
  error_class: null,
  counts: { states_done: 1, rows_written: 40 },
  git_sha: 'a'.repeat(40),
};

const BLOCKER: Blocker = {
  key: 'technical:www.example.gov',
  kind: 'technical',
  state: 'ZZ',
  source_id: null,
  host: 'www.example.gov',
  item_id: null,
  title: 'Fixture host refuses requests from CI',
  reason: 'blocked_from_ci',
  evidence: { from: 'host_registry', since: '2026-12-01T00:00:00.000Z', count: 3 },
  action: 'agency_email_or_save',
  next_retry_at: null,
  url: 'https://www.example.gov/elections',
  save: null,
  auto_status: null,
  consumer: null,
};

describe('RunRecordSchema', () => {
  it('accepts a whole record', () => {
    expect(RunRecordSchema.parse(RECORD)).toEqual(RECORD);
  });

  it('a record holds no free argument', () => {
    expect(RunRecordSchema.safeParse({ ...RECORD, scope: 'x'.repeat(121) }).success).toBe(false);
    expect(RunRecordSchema.safeParse({ ...RECORD, counts: { Pages: 1 } }).success).toBe(false);
    expect(RunRecordSchema.safeParse({ ...RECORD, url: 'https://example.gov/' }).success).toBe(
      false,
    );
    expect(
      RunRecordSchema.safeParse({
        ...RECORD,
        workflow: 'owner/repo/.github/workflows/pipeline-filings.yml@refs/heads/main',
      }).success,
    ).toBe(false);
  });

  it('refuses a negative count and more than thirty counts', () => {
    expect(RunRecordSchema.safeParse({ ...RECORD, counts: { rows: -1 } }).success).toBe(false);
    const many = Object.fromEntries(Array.from({ length: 31 }, (_, i) => [`c${String(i)}`, 1]));
    expect(RunRecordSchema.safeParse({ ...RECORD, counts: many }).success).toBe(false);
  });
});

describe('BlockerSchema', () => {
  it('a blocker key matches its kind', () => {
    expect(BlockerSchema.safeParse(BLOCKER).success).toBe(true);
    expect(BlockerSchema.safeParse({ ...BLOCKER, kind: 'policy' }).success).toBe(false);
  });

  it('refuses a key of an unknown kind or with upper-case letters', () => {
    expect(BLOCKER_KEY.test('owner_file:tn-courts-retention')).toBe(true);
    expect(BLOCKER_KEY.test('missing_reader:tn-filings')).toBe(true);
    expect(BLOCKER_KEY.test('other:www.example.gov')).toBe(false);
    expect(BLOCKER_KEY.test('technical:WWW.example.gov')).toBe(false);
  });

  it('lists the kinds owner files first', () => {
    expect(BLOCKER_KINDS[0]).toBe('owner_file');
  });

  it('refuses an http URL', () => {
    expect(BlockerSchema.safeParse({ ...BLOCKER, url: 'http://www.example.gov/' }).success).toBe(
      false,
    );
  });
});

describe('the owner-saves shapes', () => {
  it('a folder is a lower-case state code with up to three topic parts', () => {
    for (const folder of ['tn', 'tn-courts', 'ne-forms-2026']) {
      expect(OWNER_SAVE_FOLDER.test(folder)).toBe(true);
    }
    for (const folder of ['TN', 'tn/forms', 'tennessee', 'tn-a-b-c-d', 'tn-']) {
      expect(OWNER_SAVE_FOLDER.test(folder)).toBe(false);
    }
  });

  it('a sidecar takes an f- or u- save id only, and the index holds the matched saves', () => {
    const sidecar = {
      version: 1,
      save_id: `f-${'0'.repeat(24)}`,
      folder: 'tn-courts',
      name: 'fixture-retention.pdf',
      sha256: 'b'.repeat(64),
      bytes: 20,
      content_type: 'application/pdf',
      saved_at: '2026-12-06T10:00:00.000Z',
      via: 'folder',
    };
    expect(OwnerSaveSidecarSchema.safeParse(sidecar).success).toBe(true);
    expect(
      OwnerSaveSidecarSchema.safeParse({
        ...sidecar,
        save_id: 'u-0193d2c4-7a1e-7c3b-9f00-5e1d2c3b4a59',
      }).success,
    ).toBe(true);
    expect(OwnerSaveSidecarSchema.safeParse({ ...sidecar, save_id: 'x' }).success).toBe(false);
    expect(OwnerSaveSidecarSchema.safeParse({ ...sidecar, bytes: 0 }).success).toBe(false);
    const index = {
      version: 1,
      generated_at: '2026-12-06T10:43:00.000Z',
      previous_generated_at: null,
      new_since_previous: 1,
      saves: [{ ...sidecar, item_id: null, seeded: null, seed_error: null }],
      unmatched_local: [{ folder: 'tx', name: 'sub/fixture.csv', bytes: 3 }],
    };
    expect(OwnerSavesIndexSchema.safeParse(index).success).toBe(true);
    expect(
      OwnerSavesIndexSchema.safeParse({
        ...index,
        saves: [{ ...sidecar, item_id: null, seeded: null, seed_error: 'other' }],
      }).success,
    ).toBe(false);
  });
});

describe('OpsSnapshotSchema', () => {
  const snapshot: OpsSnapshot = {
    version: 1,
    generated_at: '2026-12-06T10:43:00.000Z',
    git_sha: null,
    schedules: [
      {
        workflow: 'pipeline-ops.yml',
        job: 'ops',
        title: 'Data operations',
        crons: ['43 10 * * *'],
        gate: 'staging',
        timeout_minutes: 30,
        commands: ['owner-saves', 'ops-snapshot'],
        works_every: null,
      },
    ],
    sources: null,
    blockers: [BLOCKER],
    coverage: null,
    owner_saves: null,
  };

  it('accepts a snapshot whose missing parts are null', () => {
    expect(OpsSnapshotSchema.parse(snapshot)).toEqual(snapshot);
  });

  it('refuses two blockers with one key', () => {
    expect(OpsSnapshotSchema.safeParse({ ...snapshot, blockers: [BLOCKER, BLOCKER] }).success).toBe(
      false,
    );
  });

  it('refuses more blockers than the cap', () => {
    const blockers = Array.from({ length: OPS_SNAPSHOT_MAX_BLOCKERS + 1 }, (_, i) => ({
      ...BLOCKER,
      key: `technical:h${String(i)}.example.gov`,
    }));
    expect(OpsSnapshotSchema.safeParse({ ...snapshot, blockers }).success).toBe(false);
  });
});
