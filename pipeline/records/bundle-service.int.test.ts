import type { BMemberAttendance } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { recordsReportKey } from '../lib/bucket.ts';
import type { DataBucket } from '../lib/bucket.ts';
import { encodeNdjsonGz } from '../lib/ndjson.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import {
  COMMITTEE_CONFLICTS_FILE,
  COMMITTEE_SEATS_FILE,
  COMMITTEE_UNLINKED_FILE,
  LEGISLATIVE_COMMITTEES_FILE,
  MEMBER_ATTENDANCE_FILE,
  SERVICE_GATE,
  encodeServiceFiles,
  mergeService,
  readScopeOutput,
  writeScopeOutput,
} from './bundle-rows.ts';
import type { CopiedFile, ScopeService } from './bundle-rows.ts';
import { bundleContext, failedNames, runBundle, writeHome } from './bundle-testing.ts';
import {
  FM1,
  FM2,
  FM4,
  NOW,
  fixtureChecks,
  fixtureDatasets,
  fixtureReports,
  fixtureScopeRows,
} from './__fixtures__/bundle/zz-world.ts';

const NC_ORG = 'openstates:ocd-organization/00000000-0000-4000-8000-0000000000a1';
const BODIES = ['nc-house', 'nc-senate', 'us-house', 'us-senate'];

function committee(
  scope: 'US' | 'NC',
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

function copied(
  committees: readonly Record<string, unknown>[],
  seats: readonly Record<string, unknown>[],
  scope: string,
  conflicts: readonly unknown[],
  unlinked: readonly unknown[],
): CopiedFile[] {
  const json = (value: unknown) => Buffer.from(`${JSON.stringify(value, null, 2)}\n`, 'utf8');
  return [
    {
      name: LEGISLATIVE_COMMITTEES_FILE,
      object: `${LEGISLATIVE_COMMITTEES_FILE}.ndjson.gz`,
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
  ];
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
  services: { US: ScopeService; NC: ScopeService },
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
      services[scope],
    );
  }
}

async function encoded(bucket: DataBucket) {
  const ctx = bundleContext(bucket);
  const outputs = [];
  for (const scope of ['US', 'NC'] as const) {
    const output = await readScopeOutput(ctx, scope);
    if (output === null) throw new Error(`no ${scope} output`);
    outputs.push({ scope, service: output.service });
  }
  return encodeServiceFiles(mergeService(outputs), BODIES);
}

describe('the committee and attendance files of records-bundle', () => {
  it('carries the three files with their parts and copies the two queues', async () => {
    const bucket = createMemoryBucket();
    await writeHome(bucket);
    await writeServiceScopes(bucket, { US: usService(), NC: ncService() });

    const files = await encoded(bucket);
    expect(files.map((file) => [file.name, file.part, file.rows])).toEqual([
      [LEGISLATIVE_COMMITTEES_FILE, 'US', 2],
      [LEGISLATIVE_COMMITTEES_FILE, 'NC', 1],
      [COMMITTEE_SEATS_FILE, 'US', 2],
      [COMMITTEE_SEATS_FILE, 'NC', 1],
      [MEMBER_ATTENDANCE_FILE, 'nc-house', 1],
      [MEMBER_ATTENDANCE_FILE, 'nc-senate', 0],
      [MEMBER_ATTENDANCE_FILE, 'us-house', 2],
      [MEMBER_ATTENDANCE_FILE, 'us-senate', 0],
    ]);
    expect(files.map((file) => file.path)).toContain('member_attendance/us-house.ndjson.gz');

    const outcome = await runBundle(bucket);
    expect(failedNames(outcome)).toEqual([]);
    expect(outcome.result.checks.find((check) => check.name === SERVICE_GATE)).toMatchObject({
      passed: true,
      detail: 'committees=3; seats=3; attendance=3',
    });
    const version = outcome.published;
    expect(version).not.toBeNull();
    const conflicts = JSON.parse(
      Buffer.from(
        (await bucket.getBytes(
          recordsReportKey(version ?? '', 'queues/committee-conflicts.json'),
        )) ?? new Uint8Array(),
      ).toString('utf8'),
    ) as { scopes: string[]; entries: { scope: string }[] };
    expect(conflicts.scopes).toEqual(['US', 'NC']);
    expect(conflicts.entries.map((entry) => entry.scope)).toEqual(['US']);
    const unlinked = JSON.parse(
      Buffer.from(
        (await bucket.getBytes(
          recordsReportKey(version ?? '', 'queues/committee-members-unlinked.json'),
        )) ?? new Uint8Array(),
      ).toString('utf8'),
    ) as { entries: { scope: string; name: string }[] };
    expect(unlinked.entries).toEqual([
      { scope: 'NC', state: 'NC', committee_key: NC_ORG, name: 'Fixture Unlinked' },
    ]);
  });

  it('an unchanged part keeps its SHA-256 when another scope changes', async () => {
    const bucket = createMemoryBucket();
    await writeHome(bucket);
    await writeServiceScopes(bucket, { US: usService(), NC: ncService() });
    const before = new Map((await encoded(bucket)).map((file) => [file.path, file.sha256]));

    await writeServiceScopes(bucket, {
      US: usService(),
      NC: ncService([attendance('nc-house', FM4, 's2026', 4)]),
    });
    const after = new Map((await encoded(bucket)).map((file) => [file.path, file.sha256]));
    for (const [path, sha] of after) {
      if (path === 'member_attendance/nc-house.ndjson.gz') {
        expect(sha, path).not.toBe(before.get(path));
      } else {
        expect(sha, path).toBe(before.get(path));
      }
    }
  });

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

  it('an output written before the committee files reads as none and passes', async () => {
    const bucket = createMemoryBucket();
    await writeHome(bucket);
    const outcome = await runBundle(bucket);
    expect(failedNames(outcome)).toEqual([]);
    expect(outcome.result.checks.find((check) => check.name === SERVICE_GATE)?.detail).toBe(
      'committees=0; seats=0; attendance=0',
    );
  });
});
