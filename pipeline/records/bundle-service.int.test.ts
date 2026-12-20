import type { BMemberAttendance } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { bucketKeys, recordsReportKey } from '../lib/bucket.ts';
import type { DataBucket } from '../lib/bucket.ts';
import { encodeNdjsonGz } from '../lib/ndjson.ts';
import { readStageMeta, runStage, StageMetaSchema } from '../lib/runner.ts';
import type { StageModule } from '../lib/runner.ts';
import { captureLogger } from '../testing/capture-log.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import {
  COMMITTEE_CONFLICTS_FILE,
  COMMITTEE_SEATS_FILE,
  COMMITTEE_UNLINKED_FILE,
  MEMBER_ATTENDANCE_FILE,
  RECORD_COMMITTEES_FILE,
  SERVICE_GATE,
  writeScopeOutput,
} from './bundle-rows.ts';
import type { CommitteesCopy, ScopeService } from './bundle-rows.ts';
import {
  bundleContext,
  bundleRows,
  failedNames,
  readManifest,
  runBundle,
  writeHome,
} from './bundle-testing.ts';
import { COMMITTEES_STAGE } from './committees.ts';
import {
  FM1,
  FM2,
  FM3,
  FM4,
  LATER,
  NOW,
  fixtureChecks,
  fixtureDatasets,
  fixtureReports,
  fixtureScopeRows,
} from './__fixtures__/bundle/zz-world.ts';

const NC_ORG = 'openstates:ocd-organization/00000000-0000-4000-8000-0000000000a1';
const NE_ORG = 'openstates:ocd-organization/00000000-0000-4000-8000-0000000000b1';
const SERVICE_FILES: readonly string[] = [
  RECORD_COMMITTEES_FILE,
  COMMITTEE_SEATS_FILE,
  MEMBER_ATTENDANCE_FILE,
];

function committee(
  scope: 'US' | 'NC' | 'NE',
  key: string,
  parent: string | null,
): Record<string, unknown> {
  return {
    source_key: key,
    scope,
    chamber: scope === 'US' ? 'house' : 'lower',
    parent_key: parent,
    classification: parent === null ? 'committee' : 'subcommittee',
    name: `Fixture committee ${key.slice(-4)}`,
    url: null,
    source_url: 'https://unitedstates.github.io/congress-legislators/committees-current.yaml',
    checked_at: NOW,
  };
}

function seat(committeeKey: string, person: string): Record<string, unknown> {
  return {
    source_key: `${committeeKey}|${person}`,
    committee_key: committeeKey,
    person_key: person,
    role: 'member',
    role_as_written: null,
    side: null,
    rank: null,
    sources: ['congress-committee-membership'],
    conflict: false,
    checked_at: NOW,
  };
}

function attendance(body: string, person: string, period: string, held: number): BMemberAttendance {
  return {
    source_key: `${body}|${person}|${period}`,
    body_key: body,
    person_key: person,
    period_key: period,
    period_kind: period.startsWith('c') ? 'congress' : 'session',
    period_from: '2025-01-03',
    period_to: '2026-11-30',
    roll_calls_held: held,
    recorded: held,
    present: held,
    missed: 0,
    excused: null,
    complete: true,
    source_url: 'https://voteview.com/static/data/out/votes/H119_votes.csv',
    as_of: '2026-11-30',
  };
}

const json = (value: unknown) => Buffer.from(`${JSON.stringify(value, null, 2)}\n`, 'utf8');

function copied(
  committees: readonly Record<string, unknown>[],
  seats: readonly Record<string, unknown>[],
  scope: string,
  conflicts: readonly unknown[],
  unlinked: readonly unknown[],
): CommitteesCopy {
  return {
    files: [
      {
        name: RECORD_COMMITTEES_FILE,
        object: `${RECORD_COMMITTEES_FILE}.ndjson.gz`,
        bytes: encodeNdjsonGz(committees),
        rows: committees.length,
        contentType: 'application/gzip',
      },
      {
        name: COMMITTEE_SEATS_FILE,
        object: `${COMMITTEE_SEATS_FILE}.ndjson.gz`,
        bytes: encodeNdjsonGz(seats),
        rows: seats.length,
        contentType: 'application/gzip',
      },
      {
        name: COMMITTEE_CONFLICTS_FILE,
        object: COMMITTEE_CONFLICTS_FILE,
        bytes: json({ scope, entries: conflicts }),
        rows: 1,
        contentType: 'application/json',
      },
      {
        name: COMMITTEE_UNLINKED_FILE,
        object: COMMITTEE_UNLINKED_FILE,
        bytes: json({ scope, entries: unlinked }),
        rows: 1,
        contentType: 'application/json',
      },
    ],
    datasets: {},
    fileSha: {},
  };
}

function usService(): ScopeService {
  return {
    committees: copied(
      [
        committee('US', 'congress-committee:HSAG', null),
        committee('US', 'congress-committee:HSAG15', 'congress-committee:HSAG'),
      ],
      [seat('congress-committee:HSAG', FM1), seat('congress-committee:HSAG15', FM2)],
      'US',
      [{ committee_key: 'congress-committee:HSAG', person_key: FM1, kind: 'role_differs' }],
      [],
    ),
    attendance: [attendance('us-house', FM1, 'c119', 40), attendance('us-house', FM2, 'c119', 40)],
  };
}

function ncService(extra: readonly BMemberAttendance[] = []): ScopeService {
  return {
    committees: copied(
      [committee('NC', NC_ORG, null)],
      [seat(NC_ORG, FM4)],
      'NC',
      [],
      [{ state: 'NC', committee_key: NC_ORG, name: 'Fixture Unlinked' }],
    ),
    attendance: [attendance('nc-house', FM4, 's2025', 10), ...extra],
  };
}

async function writeServiceScopes(
  bucket: DataBucket,
  services: { US: ScopeService | null; NC: ScopeService | null },
): Promise<void> {
  const rows = fixtureScopeRows();
  for (const scope of ['US', 'NC'] as const) {
    await writeScopeOutput(
      bundleContext(bucket),
      scope,
      rows[scope],
      fixtureReports(scope),
      fixtureChecks(scope),
      fixtureDatasets(scope),
      null,
      services[scope],
    );
  }
}

/**
 * A committees stage that writes the given rows and queues for each scope it runs, as
 * `records-committees` lays its output out.
 */
function committeesModule(
  byScope: Readonly<
    Record<string, { committees: unknown[]; seats: unknown[]; unlinked: unknown[] }>
  >,
): StageModule {
  const queue = z.looseObject({ scope: z.string(), entries: z.array(z.unknown()) });
  return {
    id: COMMITTEES_STAGE,
    milestone: 15,
    blockingChecks: ['committees_source'],
    states: () => Promise.resolve(Object.keys(byScope)),
    async run(_ctx, scope, opts) {
      const out = byScope[scope];
      if (out === undefined || opts.out.writeJson === undefined) throw new Error('no scope');
      const files = [
        await opts.out.writeRows('committees', out.committees as Record<string, unknown>[]),
        await opts.out.writeRows('seats', out.seats as Record<string, unknown>[]),
        await opts.out.writeJson('conflicts.json', { scope, entries: [] }, queue),
        await opts.out.writeJson('unlinked.json', { scope, entries: out.unlinked }, queue),
        await opts.out.writeJson('report-committees.json', { scope }, z.looseObject({})),
      ];
      return {
        files,
        checks: [{ name: 'committees_source', passed: true, detail: '' }],
        datasets: {
          'openstates-people': {
            edition: '2026-12-08',
            downloaded_on: '2026-12-08',
            source_url: 'https://github.com/openstates/people',
          },
        },
      };
    },
  };
}

async function runCommittees(
  bucket: DataBucket,
  byScope: Parameters<typeof committeesModule>[0],
): Promise<void> {
  const result = await runStage(
    committeesModule(byScope),
    bundleContext(bucket),
    Object.keys(byScope),
    {
      dryRun: false,
    },
  );
  if (result.exitCode !== 0) throw new Error('the committees stage failed');
}

/** The committee and attendance files of a published bundle: name, part, rows and SHA-256. */
async function serviceFiles(bucket: DataBucket, version: string | null) {
  if (version === null) throw new Error('nothing published');
  const manifest = await readManifest(bucket, version);
  return manifest.files.filter((file) => SERVICE_FILES.includes(file.name));
}

async function queueOf(bucket: DataBucket, version: string | null, file: string) {
  const bytes = await bucket.getBytes(recordsReportKey(version ?? '', `queues/${file}`));
  return JSON.parse(Buffer.from(bytes ?? new Uint8Array()).toString('utf8')) as {
    scopes: string[];
    entries: Record<string, unknown>[];
  };
}

describe('the committee and attendance files of records-bundle', () => {
  it('carries the three files with their parts and copies the two queues', async () => {
    const bucket = createMemoryBucket();
    await writeHome(bucket);
    await writeServiceScopes(bucket, { US: usService(), NC: ncService() });

    const outcome = await runBundle(bucket);
    expect(failedNames(outcome)).toEqual([]);
    expect(outcome.result.checks.find((check) => check.name === SERVICE_GATE)).toMatchObject({
      passed: true,
      detail: 'committees=3; seats=3; attendance=3',
    });
    const files = await serviceFiles(bucket, outcome.published);
    expect(files.map((file) => [file.name, file.part, file.rows])).toEqual([
      [RECORD_COMMITTEES_FILE, 'US', 2],
      [RECORD_COMMITTEES_FILE, 'NC', 1],
      [COMMITTEE_SEATS_FILE, 'US', 2],
      [COMMITTEE_SEATS_FILE, 'NC', 1],
      [MEMBER_ATTENDANCE_FILE, 'us-house', 2],
      [MEMBER_ATTENDANCE_FILE, 'us-senate', 0],
      [MEMBER_ATTENDANCE_FILE, 'nc-house', 1],
      [MEMBER_ATTENDANCE_FILE, 'nc-senate', 0],
    ]);
    expect(files.map((file) => file.path)).toContain('member_attendance/us-house.ndjson.gz');
    expect(files.map((file) => file.path)).toContain('record_committees/US.ndjson.gz');

    const conflicts = await queueOf(bucket, outcome.published, 'committee-conflicts.json');
    expect(conflicts.scopes).toEqual(['US', 'NC']);
    expect(conflicts.entries.map((entry) => entry.scope)).toEqual(['US']);
    const unlinked = await queueOf(bucket, outcome.published, 'committee-members-unlinked.json');
    expect(unlinked.entries).toEqual([
      { scope: 'NC', state: 'NC', committee_key: NC_ORG, name: 'Fixture Unlinked' },
    ]);
  });

  it('an unchanged part keeps its SHA-256 when another scope changes', async () => {
    const bucket = createMemoryBucket();
    await writeHome(bucket);
    await writeServiceScopes(bucket, { US: usService(), NC: ncService() });
    const first = await runBundle(bucket);
    const before = new Map(
      (await serviceFiles(bucket, first.published)).map((file) => [file.path, file.sha256]),
    );

    await writeServiceScopes(bucket, {
      US: usService(),
      NC: ncService([attendance('nc-house', FM4, 's2026', 4)]),
    });
    const second = await runBundle(bucket, { now: LATER });
    expect(second.published).not.toBe(first.published);
    const after = await serviceFiles(bucket, second.published);
    expect(after.map((file) => file.path).sort()).toEqual([...before.keys()].sort());
    for (const file of after) {
      if (file.path === 'member_attendance/nc-house.ndjson.gz') {
        expect(file.sha256, file.path).not.toBe(before.get(file.path));
      } else {
        expect(file.sha256, file.path).toBe(before.get(file.path));
      }
    }
  });

  it('carries the committees of a state with a committee folder and no records body, and reads a records scope without copied committees from its committees output', async () => {
    const bucket = createMemoryBucket();
    await writeHome(bucket);
    // US carries its copy; NC's records output was written with no committees output to copy.
    await writeServiceScopes(bucket, {
      US: usService(),
      NC: { committees: null, attendance: [attendance('nc-house', FM4, 's2025', 10)] },
    });
    await runCommittees(bucket, {
      NC: { committees: [committee('NC', NC_ORG, null)], seats: [seat(NC_ORG, FM4)], unlinked: [] },
      NE: {
        committees: [committee('NE', NE_ORG, null)],
        seats: [seat(NE_ORG, FM3)],
        unlinked: [{ state: 'NE', committee_key: NE_ORG, name: 'Fixture Unlinked' }],
      },
    });

    const outcome = await runBundle(bucket);
    expect(failedNames(outcome)).toEqual([]);
    const files = await serviceFiles(bucket, outcome.published);
    expect(
      files
        .filter((file) => file.name !== MEMBER_ATTENDANCE_FILE)
        .map((file) => [file.name, file.part, file.rows]),
    ).toEqual([
      [RECORD_COMMITTEES_FILE, 'US', 2],
      [RECORD_COMMITTEES_FILE, 'NC', 1],
      [RECORD_COMMITTEES_FILE, 'NE', 1],
      [COMMITTEE_SEATS_FILE, 'US', 2],
      [COMMITTEE_SEATS_FILE, 'NC', 1],
      [COMMITTEE_SEATS_FILE, 'NE', 1],
    ]);
    // NC keeps the attendance of its records output.
    expect(
      files.find((file) => file.name === MEMBER_ATTENDANCE_FILE && file.part === 'nc-house')?.rows,
    ).toBe(1);
    const seats = await bundleRows(bucket, outcome.published ?? '', COMMITTEE_SEATS_FILE, 'NE');
    expect(seats.map((row) => (row as { person_key: string }).person_key)).toEqual([FM3]);
    const unlinked = await queueOf(bucket, outcome.published, 'committee-members-unlinked.json');
    expect(unlinked.scopes).toEqual(['US', 'NC', 'NE']);
    expect(unlinked.entries).toEqual([
      { scope: 'NE', state: 'NE', committee_key: NE_ORG, name: 'Fixture Unlinked' },
    ]);
    // The committees output's sources are datasets of the bundle.
    const manifest = await readManifest(bucket, outcome.published ?? '');
    expect(Object.keys(manifest.datasets)).toContain('openstates-people');

    // A new committees output alone is a new input: the next run publishes again.
    await runCommittees(bucket, {
      NE: { committees: [committee('NE', NE_ORG, null)], seats: [], unlinked: [] },
    });
    const next = await runBundle(bucket, { now: LATER });
    expect(next.published).not.toBeNull();
    expect(next.published).not.toBe(outcome.published);
    const nextFiles = await serviceFiles(bucket, next.published);
    expect(
      nextFiles.find((file) => file.name === COMMITTEE_SEATS_FILE && file.part === 'NE')?.rows,
    ).toBe(0);
  });

  it.each(['newer', 'older', 'empty', 'invalid', 'attendance', 'duplicate', 'healthy'])(
    'only refreshes orphan seats from a newer complete committee snapshot (%s)',
    async (variant) => {
      const bucket = createMemoryBucket();
      await writeHome(bucket);
      const key = 'congress-committee:HSAG';
      const missing = 'bioguide:Z999999';
      const stale = seat(key, missing);
      const us = usService();
      await writeServiceScopes(bucket, {
        US:
          variant === 'healthy'
            ? us
            : {
                committees: copied(
                  [committee('US', key, null)],
                  variant === 'duplicate' ? [stale, stale] : [stale, seat(key, FM1)],
                  'US',
                  [],
                  [],
                ),
                attendance:
                  variant === 'attendance'
                    ? [attendance('us-senate', FM1, 'c119', 3)]
                    : us.attendance,
              },
        NC: ncService(),
      });
      await runCommittees(bucket, {
        US: {
          committees: [committee('US', key, null)],
          seats: variant === 'empty' ? [] : [seat(key, variant === 'invalid' ? missing : FM1)],
          unlinked: [{ kind: 'fixture' }],
        },
      });
      const meta = await readStageMeta(bucket, COMMITTEES_STAGE, 'US');
      if (!meta) throw new Error('missing fixture stage');
      await bucket.putJson(
        bucketKeys.stageMeta(COMMITTEES_STAGE, 'US'),
        {
          ...meta,
          finished_at:
            variant === 'older' ? '2000-01-01T00:00:00.000Z' : '2099-01-01T00:00:00.000Z',
        },
        StageMetaSchema,
      );
      const { log, lines } = captureLogger();
      const outcome = await runBundle(bucket, { log });
      expect(lines.map((l) => l.raw).join('')).not.toContain(missing);
      if (variant === 'newer' || variant === 'healthy') {
        expect(failedNames(outcome)).toEqual([]);
        const files = await serviceFiles(bucket, outcome.published);
        expect(files.find((f) => f.name === COMMITTEE_SEATS_FILE && f.part === 'US')?.rows).toBe(
          variant === 'newer' ? 1 : 2,
        );
        expect(
          files.find((f) => f.name === MEMBER_ATTENDANCE_FILE && f.part === 'us-house')?.rows,
        ).toBe(2);
        const queue = await queueOf(bucket, outcome.published, 'committee-members-unlinked.json');
        expect(queue.entries.some((e) => e.kind === 'fixture')).toBe(variant === 'newer');
        expect((await runBundle(bucket, { now: LATER })).result.checks[0]?.name).toBe(
          'bundle_skipped',
        );
      } else {
        expect(outcome.published).toBeNull();
        expect(failedNames(outcome)).toContain(SERVICE_GATE);
        const counts = lines.find((l) => l.parsed.event === 'records.service_gate_failed')?.parsed
          .counts;
        expect(counts).toMatchObject(
          variant === 'attendance'
            ? { 'attendance.member_missing': 1 }
            : { 'US.person_missing': variant === 'duplicate' ? 2 : 1 },
        );
      }
    },
  );

  it('refuses a seat whose person the full bundle does not know and an attendance row with no member row', async () => {
    const bucket = createMemoryBucket();
    await writeHome(bucket);
    const us = usService();
    await writeServiceScopes(bucket, {
      US: {
        committees: copied(
          [committee('US', 'congress-committee:HSAG', null)],
          [seat('congress-committee:HSAG', 'bioguide:Z999999')],
          'US',
          [],
          [],
        ),
        attendance: [...us.attendance, attendance('us-senate', FM1, 'c119', 3)],
      },
      NC: ncService(),
    });
    const outcome = await runBundle(bucket);
    expect(outcome.published).toBeNull();
    const gate = outcome.result.checks.find((check) => check.name === SERVICE_GATE);
    expect(gate?.passed).toBe(false);
    expect(gate?.detail).toContain(
      'committee_seats congress-committee:HSAG|bioguide:Z999999 person',
    );
    expect(gate?.detail).toContain(`member_attendance us-senate|${FM1}|c119 member`);
  });

  it('an output written before the committee files reads as none and still carries an empty attendance part per body', async () => {
    const bucket = createMemoryBucket();
    await writeHome(bucket);
    const outcome = await runBundle(bucket);
    expect(failedNames(outcome)).toEqual([]);
    expect(outcome.result.checks.find((check) => check.name === SERVICE_GATE)?.detail).toBe(
      'committees=0; seats=0; attendance=0',
    );
    const files = await serviceFiles(bucket, outcome.published);
    expect(files.map((file) => [file.name, file.part, file.rows])).toEqual([
      [MEMBER_ATTENDANCE_FILE, 'us-house', 0],
      [MEMBER_ATTENDANCE_FILE, 'us-senate', 0],
      [MEMBER_ATTENDANCE_FILE, 'nc-house', 0],
      [MEMBER_ATTENDANCE_FILE, 'nc-senate', 0],
    ]);
  });
});
