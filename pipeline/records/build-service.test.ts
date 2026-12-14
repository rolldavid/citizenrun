import { createHash } from 'node:crypto';
import type { MemberVoteOption } from '@citizenrun/shared/record';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { bucketKeys } from '../lib/bucket.ts';
import type { RecordsBodyEntry } from '../lib/data-files-records.ts';
import { readStageMeta, runStage } from '../lib/runner.ts';
import type { StageModule } from '../lib/runner.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import { filingsRunContext } from '../testing/filings.ts';
import {
  attendanceForBodies,
  buildAttendance,
  committeesScopes,
  copiedServiceScope,
  copyCommittees,
  termFacts,
} from './build-service.ts';
import type { AttendanceBody, AttendanceIngest } from './build-service.ts';
import { COMMITTEES_STAGE } from './committees.ts';
import { FM1_KEY, FM2_KEY, publishFixtureFullBundle } from './own-words.fixtures.ts';

const NOW = '2026-12-08T12:00:00.000Z';
const H119 = 'https://voteview.com/static/data/out/votes/H119_votes.csv';
const H118 = 'https://voteview.com/static/data/out/votes/H118_votes.csv';

function sha256(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

function entry(
  overrides: Partial<RecordsBodyEntry> & Pick<RecordsBodyEntry, 'key'>,
): RecordsBodyEntry {
  return {
    name: overrides.key,
    tier: 'congress',
    scope: 'US',
    state: null,
    office_type_ids: ['us-house'],
    jurisdiction: null,
    legistar_client: null,
    source: 'voteview',
    screen: null,
    clerk_contact_url: null,
    coverage: 'votes',
    coverage_reason: null,
    stage_target: 'listed',
    window_from: '2023-01-03',
    minutes_url: null,
    official_hosts: ['house.gov'],
    sort: 0,
    ...overrides,
  };
}

/** A committees stage writing fixed rows and queues for each scope. */
function committeesModule(): StageModule {
  return {
    id: COMMITTEES_STAGE,
    milestone: 15,
    blockingChecks: ['committees_source'],
    states: () => Promise.resolve(['US', 'NE']),
    async run(_ctx, scope, opts) {
      const queue = z.looseObject({ scope: z.string(), entries: z.array(z.unknown()) });
      if (opts.out.writeJson === undefined) throw new Error('no writeJson');
      const files = [
        await opts.out.writeRows('committees', [
          { source_key: 'us:HSAG', scope, parent_key: null, classification: 'committee' },
          { source_key: 'us:HSAG15', scope, parent_key: 'us:HSAG', classification: 'subcommittee' },
        ]),
        await opts.out.writeRows('seats', [{ source_key: 'us:HSAG|bioguide:Z900001' }]),
        await opts.out.writeJson('conflicts.json', { scope, entries: [{ kind: 'role' }] }, queue),
        await opts.out.writeJson('unlinked.json', { scope, entries: [] }, queue),
        await opts.out.writeJson('report-committees.json', { scope }, z.looseObject({})),
      ];
      return {
        files,
        checks: [{ name: 'committees_source', passed: true, detail: '' }],
        datasets: {
          'congress-committees': {
            edition: '2026-12-08',
            downloaded_on: '2026-12-08',
            source_url:
              'https://unitedstates.github.io/congress-legislators/committees-current.yaml',
          },
        },
      };
    },
  };
}

describe('copyCommittees', () => {
  it('copies the committees output byte for byte under the records names', async () => {
    const bucket = createMemoryBucket();
    const ctx = filingsRunContext({ bucket, now: NOW });
    expect(await copyCommittees(ctx, 'US')).toBeNull();
    expect((await runStage(committeesModule(), ctx, ['US'], { dryRun: false })).exitCode).toBe(0);

    const copied = await copyCommittees(ctx, 'US');
    expect(copied?.files.map((file) => [file.name, file.object, file.rows])).toEqual([
      ['record_committees', 'record_committees.ndjson.gz', 2],
      ['committee_seats', 'committee_seats.ndjson.gz', 1],
      ['committee-conflicts.json', 'committee-conflicts.json', 1],
      ['committee-members-unlinked.json', 'committee-members-unlinked.json', 1],
    ]);
    const meta = await readStageMeta(bucket, COMMITTEES_STAGE, 'US');
    const from = ['committees', 'seats', 'conflicts.json', 'unlinked.json'];
    for (const [index, file] of (copied?.files ?? []).entries()) {
      const name = from[index] ?? '';
      const object = name.endsWith('.json') ? name : `${name}.ndjson.gz`;
      const original = await bucket.getBytes(bucketKeys.stageOut(COMMITTEES_STAGE, 'US', object));
      expect(Buffer.from(file.bytes).equals(Buffer.from(original ?? new Uint8Array()))).toBe(true);
      expect(sha256(file.bytes)).toBe(meta?.files.find((f) => f.name === name)?.sha256);
      expect(copied?.fileSha[name]).toBe(sha256(file.bytes));
    }
    // The committee sources travel with the copy, for the bundle's attribution.
    expect(Object.keys(copied?.datasets ?? {})).toEqual(['congress-committees']);
  });

  it('lists every scope with a committees output and reads a copy back as the bundle reads a scope', async () => {
    const bucket = createMemoryBucket();
    const ctx = filingsRunContext({ bucket, now: NOW });
    expect(await committeesScopes(ctx)).toEqual([]);
    await runStage(committeesModule(), ctx, ['US', 'NE'], { dryRun: false });
    expect(await committeesScopes(ctx)).toEqual(['NE', 'US']);

    const copy = await copyCommittees(ctx, 'NE');
    if (copy === null) throw new Error('no NE copy');
    const scope = await copiedServiceScope('NE', copy);
    expect(
      scope.service.record_committees.map((row) => (row as { source_key: string }).source_key),
    ).toEqual(['us:HSAG', 'us:HSAG15']);
    expect(scope.service.committee_seats).toHaveLength(1);
    expect(scope.service.member_attendance).toEqual([]);
    expect(scope.service.committees_listed).toBe(true);
    const conflicts = await scope.queue('committee-conflicts.json');
    expect(JSON.parse(Buffer.from(conflicts ?? new Uint8Array()).toString('utf8'))).toEqual({
      scope: 'NE',
      entries: [{ kind: 'role' }],
    });
  });

  it('reads nothing from an output whose file no longer matches its _meta.json', async () => {
    const bucket = createMemoryBucket();
    const ctx = filingsRunContext({ bucket, now: NOW });
    await runStage(committeesModule(), ctx, ['US'], { dryRun: false });
    await bucket.putBytes(
      bucketKeys.stageOut(COMMITTEES_STAGE, 'US', 'seats.ndjson.gz'),
      new Uint8Array([1, 2, 3]),
      'application/gzip',
    );
    expect(await copyCommittees(ctx, 'US')).toBeNull();
  });
});

const PERSON_A = 'bioguide:Z900201';
const PERSON_B = 'bioguide:Z900202';

function congressIngest(options: {
  readonly a: readonly MemberVoteOption[];
  readonly b: readonly MemberVoteOption[];
}): AttendanceIngest {
  const rollCalls = options.a.map((_, index) => ({
    source_key: `house:119:2:${String(index + 1)}`,
    body_key: 'us-house',
    session: '119-2',
    vote_date: `2026-03-${String(index + 10)}`,
    tally_only: false,
    kind: 'passage' as const,
  }));
  return {
    rollCalls: [
      ...rollCalls,
      // A committee roll call is not the chamber's and is never counted.
      {
        source_key: 'house:119:2:900',
        body_key: 'us-house',
        session: '119-2',
        vote_date: '2026-03-20',
        tally_only: false,
        kind: 'committee' as const,
      },
    ],
    memberVotes: rollCalls.flatMap((rollCall, index) => [
      {
        roll_call_key: rollCall.source_key,
        person_key: PERSON_A,
        option: options.a[index] ?? 'yes',
      },
      {
        roll_call_key: rollCall.source_key,
        person_key: PERSON_B,
        option: options.b[index] ?? 'yes',
      },
    ]),
    datasets: {
      'voteview-votes:119': {
        edition: '2026-03-21',
        downloaded_on: '2026-03-21',
        source_url: H119,
      },
    },
  };
}

const MEMBERS: AttendanceBody['members'] = [
  { person_key: PERSON_A, first_day: '2025-01-03', last_day: null },
  { person_key: PERSON_B, first_day: '2025-01-03', last_day: null },
];

describe('attendanceForBodies', () => {
  it('skips a local body and a no_vote_data body and computes the votes body over every roll call', () => {
    const built = attendanceForBodies({
      bodies: [
        { entry: entry({ key: 'us-house' }), members: MEMBERS },
        {
          entry: entry({
            key: 'zz-local-council',
            tier: 'local',
            scope: 'ZZ',
            state: 'ZZ',
          } as never),
          members: MEMBERS,
        },
        { entry: entry({ key: 'us-senate', coverage: 'no_vote_data' }), members: MEMBERS },
      ],
      ingest: congressIngest({ a: ['yes', 'no', 'not_voting'], b: ['yes', 'yes', 'yes'] }),
      terms: new Map(),
      currentOffices: () => new Map(),
    });
    expect(built.bodies.map((b) => [b.body_key, b.status])).toEqual([
      ['us-house', 'computed'],
      ['zz-local-council', 'local'],
      ['us-senate', 'no_vote_data'],
    ]);
    expect(new Set(built.rows.map((row) => row.body_key))).toEqual(new Set(['us-house']));
    const a = built.rows.find((row) => row.person_key === PERSON_A && row.period_key === 'c119');
    expect(a).toMatchObject({
      roll_calls_held: 3,
      recorded: 3,
      present: 2,
      missed: 1,
      source_url: H119,
    });
  });

  it('reads excusedRecorded from the options present: excused counts only where the source used it', () => {
    const recorded = attendanceForBodies({
      bodies: [{ entry: entry({ key: 'us-house' }), members: MEMBERS }],
      ingest: congressIngest({ a: ['yes', 'excused', 'yes'], b: ['yes', 'not_voting', 'yes'] }),
      terms: new Map(),
      currentOffices: () => new Map(),
    });
    const b = recorded.rows.find((row) => row.person_key === PERSON_B && row.period_key === 'c119');
    expect(b?.excused).toBe(0);
    const a = recorded.rows.find((row) => row.person_key === PERSON_A && row.period_key === 'c119');
    expect(a?.excused).toBe(1);

    const unused = attendanceForBodies({
      bodies: [{ entry: entry({ key: 'us-house' }), members: MEMBERS }],
      ingest: congressIngest({ a: ['yes', 'not_voting', 'yes'], b: ['yes', 'not_voting', 'yes'] }),
      terms: new Map(),
      currentOffices: () => new Map(),
    });
    expect(unused.rows.every((row) => row.excused === null)).toBe(true);
    expect(unused.bodies[0]?.excused_recorded_rows).toBe(0);
  });

  it('gives a body with no roll call or no https source no row, and a Congress row the votes file of its Congress', () => {
    const ingest = congressIngest({ a: ['yes'], b: ['yes'] });
    const withEarlier: AttendanceIngest = {
      ...ingest,
      rollCalls: [
        ...ingest.rollCalls,
        {
          source_key: 'house:118:2:1',
          body_key: 'us-house',
          session: '118-2',
          vote_date: '2024-03-10',
          tally_only: false,
          kind: 'passage',
        },
      ],
      memberVotes: [
        ...ingest.memberVotes,
        { roll_call_key: 'house:118:2:1', person_key: PERSON_A, option: 'yes' },
      ],
      datasets: {
        ...ingest.datasets,
        'voteview-votes:118': {
          edition: '2024-12-31',
          downloaded_on: '2026-03-21',
          source_url: H118,
        },
      },
    };
    const built = attendanceForBodies({
      bodies: [
        {
          entry: entry({ key: 'us-house', window_from: '2023-01-03' }),
          members: [{ person_key: PERSON_A, first_day: '2023-01-03', last_day: null }],
        },
        { entry: entry({ key: 'us-senate' }), members: MEMBERS },
      ],
      ingest: withEarlier,
      terms: new Map(),
      currentOffices: () => new Map(),
    });
    expect(built.bodies.map((b) => b.status)).toEqual(['computed', 'no_roll_calls']);
    const c118 = built.rows.find((row) => row.person_key === PERSON_A && row.period_key === 'c118');
    expect(c118?.source_url).toBe(H118);

    const state = attendanceForBodies({
      bodies: [
        {
          entry: entry({
            key: 'nc-house',
            tier: 'state',
            scope: 'NC',
            state: 'NC',
            source: 'openstates',
            office_type_ids: ['state-house'],
          } as never),
          members: MEMBERS,
        },
      ],
      ingest: {
        rollCalls: [
          {
            source_key: 'nc-house:2025:1',
            body_key: 'nc-house',
            session: '2025',
            vote_date: '2026-03-10',
            tally_only: false,
            kind: 'passage',
          },
        ],
        memberVotes: [{ roll_call_key: 'nc-house:2025:1', person_key: PERSON_A, option: 'yes' }],
        datasets: {},
      } as unknown as AttendanceIngest,
      terms: new Map(),
      currentOffices: () => new Map(),
    });
    expect(state.bodies[0]?.status).toBe('no_source');
    expect(state.rows).toEqual([]);
  });

  it('a current holder with a known term gets a term row', () => {
    const built = attendanceForBodies({
      bodies: [{ entry: entry({ key: 'us-house' }), members: MEMBERS }],
      ingest: congressIngest({ a: ['yes', 'yes'], b: ['yes', 'no'] }),
      terms: termFacts(
        [
          {
            person_key: PERSON_A,
            office_key: 'us-house-zz-01',
            since: '2025-01-03',
            until: null,
            term_end: '2027-01-03',
          },
        ],
        [{ source_key: 'us-house-zz-01', term_years: 2 }],
      ),
      currentOffices: () => new Map([[PERSON_A, 'us-house-zz-01']]),
    });
    expect(
      built.rows.filter((row) => row.period_kind === 'term').map((row) => row.person_key),
    ).toEqual([PERSON_A]);
  });
});

describe('termFacts', () => {
  it('keeps current holders only and joins the office term length', () => {
    const facts = termFacts(
      [
        {
          person_key: FM1_KEY,
          office_key: 'o1',
          since: '2025-01-03',
          until: null,
          term_end: '2027-01-03',
        },
        {
          person_key: FM2_KEY,
          office_key: 'o1',
          since: '2023-01-03',
          until: '2025-01-03',
          term_end: '2025-01-03',
        },
      ],
      [{ source_key: 'o1', term_years: 2 }],
    );
    expect([...facts.entries()]).toEqual([
      [`${FM1_KEY}|o1`, { since: '2025-01-03', termEnd: '2027-01-03', termYears: 2 }],
    ]);
  });
});

describe('buildAttendance', () => {
  it('reads the term facts of the published full bundle and refuses when there is none', async () => {
    const bucket = createMemoryBucket();
    const ctx = filingsRunContext({ bucket, now: NOW });
    const input = {
      bodies: [{ entry: entry({ key: 'us-house' }), members: MEMBERS }],
      ingest: congressIngest({ a: ['yes'], b: ['no'] }),
      currentOffices: () => new Map<string, string>(),
    };
    await expect(buildAttendance(ctx, 'US', input)).rejects.toThrow();
    await publishFixtureFullBundle(bucket);
    const built = await buildAttendance(ctx, 'US', input);
    expect(built.bodies[0]?.status).toBe('computed');
    expect(built.rows.length).toBeGreaterThan(0);
  });
});
