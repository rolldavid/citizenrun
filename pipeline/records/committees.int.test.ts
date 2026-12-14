import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { bucketKeys } from '../lib/bucket.ts';
import type { DataBucket } from '../lib/bucket.ts';
import type { RecordsBodyEntry } from '../lib/data-files-records.ts';
import { readStageMeta, readStageRows, runStage, verifyStageOutput } from '../lib/runner.ts';
import {
  CLERK_MEMBERS_URL,
  COMMITTEES_URL,
  MEMBERSHIP_URL,
  loadCongressCommittees,
  senateMembershipUrl,
} from '../sources/congress-committees.ts';
import { scriptedFetcher, testContext } from '../sources/dataset.fixtures.ts';
import type { Answer } from '../sources/dataset.fixtures.ts';
import type { StateCommittee } from '../sources/openstates-committees.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import { readSavedSample } from '../testing/saved-sample.ts';
import {
  COMMITTEES_STAGE,
  CommitteeConflictsSchema,
  CommitteeUnlinkedSchema,
  CommitteesReportSchema,
  createRecordsCommitteesStage,
} from './committees.ts';
import type { CommitteesDeps } from './committees.ts';
import type { PeopleFacts } from './own-words-people.ts';

const DIR = join(import.meta.dirname, '..', 'sources', '__fixtures__', 'congress-committees');
const NOW = new Date('2026-12-14T06:43:00.000Z');
const COMMIT = 'c'.repeat(40);

async function saved(name: string): Promise<string> {
  return Buffer.from((await readSavedSample(join(DIR, name))).bytes).toString('utf8');
}

async function congressAnswers(): Promise<Record<string, Answer>> {
  return {
    [COMMITTEES_URL]: {
      kind: 'body',
      contentType: 'text/yaml',
      body: await saved('committees-current-excerpt.yaml'),
    },
    [MEMBERSHIP_URL]: {
      kind: 'body',
      contentType: 'text/yaml',
      body: await saved('committee-membership-current-excerpt.yaml'),
    },
    [CLERK_MEMBERS_URL]: {
      kind: 'body',
      contentType: 'text/xml',
      body: await saved('MemberData-excerpt.xml'),
    },
    [senateMembershipUrl('SSAF')]: {
      kind: 'body',
      contentType: 'text/xml',
      body: await saved('committee_memberships_SSAF.xml'),
    },
  };
}

// Every bioguide id of the membership excerpt, so each Congress seat links.
const BIOGUIDE = [
  'B001236',
  'B001288',
  'B001292',
  'C001059',
  'C001087',
  'C001119',
  'H001047',
  'H001076',
  'H001079',
  'K000367',
  'L000491',
  'M000355',
  'M001212',
  'N000189',
  'S001183',
  'S001189',
  'S001226',
  'S001227',
  'T000467',
].map((id) => `bioguide:${id}`);

const ncPerson = (n: number): string =>
  `openstates:ocd-person/00000000-0000-4000-9000-${n.toString(16).padStart(12, '0')}`;
const ncOrg = (n: number): string =>
  `ocd-organization/00000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`;

function people(): PeopleFacts {
  const known = new Set([...BIOGUIDE, ncPerson(1), ncPerson(2)]);
  return {
    fullVersion: '20261201T020000Z-full',
    known,
    partyOf: () => null,
    websiteOf: () => null,
    nameOf: () => null,
    lastNameOf: () => null,
    currentSince: () => null,
    currentOffices: (body) =>
      body.state === 'NC' && body.officeTypeIds.includes('state-senate')
        ? new Map([
            [ncPerson(1), 'nc-senate-district-1'],
            [ncPerson(2), 'nc-senate-district-2'],
          ])
        : new Map(),
  };
}

function ncCommittee(overrides: Partial<StateCommittee>): StateCommittee {
  return {
    orgId: ncOrg(1),
    state: 'NC',
    chamber: 'upper',
    classification: 'committee',
    parentOrgId: null,
    name: 'Fixture Senate Committee',
    url: 'https://www.ncleg.gov/Committees/fixture',
    sourceUrl: 'https://www.ncleg.gov/Committees',
    path: 'data/nc/committees/upper-Fixture-Senate-Committee.yml',
    members: [
      {
        name: 'Fixture One',
        role: 'Chair',
        personId: 'ocd-person/00000000-0000-4000-9000-000000000001',
      },
      {
        name: 'Fixture Two',
        role: 'member',
        personId: 'ocd-person/00000000-0000-4000-9000-000000000002',
      },
      { name: 'Nobody Known', role: null, personId: null },
    ],
    ...overrides,
  };
}

const NC_SENATE = {
  key: 'nc-senate',
  tier: 'state',
  scope: 'NC',
  state: 'NC',
  office_type_ids: ['state-senate'],
} as unknown as RecordsBodyEntry;

function deps(overrides: Partial<CommitteesDeps> = {}): CommitteesDeps {
  return {
    loadCongress: loadCongressCommittees,
    loadStates: () =>
      Promise.resolve({
        commit: COMMIT,
        committees: [
          ncCommittee({}),
          ncCommittee({
            orgId: ncOrg(2),
            classification: 'subcommittee',
            parentOrgId: ncOrg(1),
            name: 'Fixture Subcommittee',
            path: 'data/nc/committees/upper-Fixture-Subcommittee.yml',
            members: [],
          }),
        ],
        refused: 0,
        dataset: null,
      }),
    people: () => Promise.resolve(people()),
    bodies: () => [NC_SENATE],
    aliases: () => new Map(),
    datasetUse: () => null,
    ...overrides,
  };
}

const AnyRow = z.looseObject({});

async function rows(bucket: DataBucket, scope: string, name: string): Promise<unknown[]> {
  const out: unknown[] = [];
  for await (const row of readStageRows(bucket, COMMITTEES_STAGE, scope, name, AnyRow)) {
    out.push(row);
  }
  return out;
}

async function keys(bucket: DataBucket, prefix: string): Promise<string[]> {
  const out: string[] = [];
  for await (const info of bucket.list(prefix)) out.push(info.key);
  return out;
}

/** A bucket that records the order of every write. */
function recording(bucket: DataBucket, order: string[]): DataBucket {
  return {
    ...bucket,
    putBytes(key, bytes, contentType) {
      order.push(key);
      return bucket.putBytes(key, bytes, contentType);
    },
    putJson(key, value, schema) {
      order.push(key);
      return bucket.putJson(key, value, schema);
    },
  };
}

describe('the committees stage', () => {
  it('--scope US,NC writes both outputs, each with _meta.json last', async () => {
    const answers = await congressAnswers();
    const bucket = createMemoryBucket();
    const fetcher = scriptedFetcher(bucket, (url) => answers[url]);
    const order: string[] = [];
    const ctx = testContext(bucket, fetcher, NOW);
    const run = await runStage(
      createRecordsCommitteesStage(deps()),
      { ...ctx, bucket: recording(ctx.bucket, order) },
      ['US', 'NC'],
      { dryRun: false },
    );
    expect(run.exitCode).toBe(0);

    for (const scope of ['US', 'NC']) {
      expect(await verifyStageOutput(bucket, COMMITTEES_STAGE, scope)).toBe(true);
      const meta = await readStageMeta(bucket, COMMITTEES_STAGE, scope);
      expect(meta?.files.map((file) => file.name)).toEqual([
        'committees',
        'seats',
        'conflicts.json',
        'unlinked.json',
        'report-committees.json',
      ]);
      const prefix = `stage-out/${COMMITTEES_STAGE}/${scope}/`;
      const writes = order.filter((key) => key.startsWith(prefix));
      expect(writes.at(-1), scope).toBe(bucketKeys.stageMeta(COMMITTEES_STAGE, scope));
    }

    const usCommittees = await rows(bucket, 'US', 'committees');
    const usSeats = await rows(bucket, 'US', 'seats');
    expect(usCommittees.length).toBeGreaterThan(0);
    expect(usSeats.length).toBeGreaterThan(0);
    const usReport = CommitteesReportSchema.parse(
      await bucket.getJson(
        bucketKeys.stageOut(COMMITTEES_STAGE, 'US', 'report-committees.json'),
        CommitteesReportSchema,
      ),
    );
    expect(usReport).toMatchObject({ scope: 'US', refused_hosts: [] });
    expect(usReport.committees + usReport.subcommittees).toBe(usCommittees.length);
    expect(usReport.seats).toBe(usSeats.length);
    const conflicts = await bucket.getJson(
      bucketKeys.stageOut(COMMITTEES_STAGE, 'US', 'conflicts.json'),
      CommitteeConflictsSchema,
    );
    expect(conflicts?.scope).toBe('US');

    const ncCommittees = await rows(bucket, 'NC', 'committees');
    const ncSeats = await rows(bucket, 'NC', 'seats');
    expect(ncCommittees).toHaveLength(2);
    expect(ncSeats).toHaveLength(2);
    const unlinked = await bucket.getJson(
      bucketKeys.stageOut(COMMITTEES_STAGE, 'NC', 'unlinked.json'),
      CommitteeUnlinkedSchema,
    );
    expect(unlinked?.entries).toHaveLength(1);
    expect(JSON.stringify(unlinked)).not.toContain('ocd-person/');
  });

  it('a failed source keeps the last good output and exits 1', async () => {
    const answers = await congressAnswers();
    const bucket = createMemoryBucket();
    const good = testContext(
      bucket,
      scriptedFetcher(bucket, (url) => answers[url]),
      NOW,
    );
    expect(
      (await runStage(createRecordsCommitteesStage(deps()), good, ['US'], { dryRun: false }))
        .exitCode,
    ).toBe(0);
    const before = await readStageMeta(bucket, COMMITTEES_STAGE, 'US');
    expect(before).not.toBeNull();

    const refused = testContext(
      bucket,
      scriptedFetcher(bucket, () => ({ kind: 'disallowed', reason: 'blocked_host' })),
      new Date(NOW.getTime() + 86_400_000),
    );
    const failed = await runStage(createRecordsCommitteesStage(deps()), refused, ['US'], {
      dryRun: false,
    });
    expect(failed.exitCode).toBe(1);
    expect(await readStageMeta(bucket, COMMITTEES_STAGE, 'US')).toEqual(before);
    expect(await verifyStageOutput(bucket, COMMITTEES_STAGE, 'US')).toBe(true);
    const failures = (await keys(bucket, `stage-out/${COMMITTEES_STAGE}/US/`)).filter((key) =>
      key.includes('_failed-'),
    );
    expect(failures).toHaveLength(1);
  });

  it('a dry run prints its counts and writes no output', async () => {
    const answers = await congressAnswers();
    const bucket = createMemoryBucket();
    const ctx = testContext(
      bucket,
      scriptedFetcher(bucket, (url) => answers[url]),
      NOW,
    );
    const run = await runStage(createRecordsCommitteesStage(deps()), ctx, ['US'], {
      dryRun: true,
    });
    expect(run.exitCode).toBe(0);
    expect(run.summaries[0]?.files.map((file) => file.name)).toContain('committees');
    expect(await readStageMeta(bucket, COMMITTEES_STAGE, 'US')).toBeNull();
  });
});
