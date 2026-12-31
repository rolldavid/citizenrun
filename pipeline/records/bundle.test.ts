// The records bundle writer's cases on the memory bucket (the same cases run against the store in
// bundle.int.test.ts, and the person-documents cases in documents.int.test.ts), then the local
// bodies' parts, the review queues, and the local datasets and credits.
import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import { BundleManifestSchema } from '@citizenrun/shared';
import type { BPersonDocument, BPersonQuote } from '@citizenrun/shared/kinds';
import { personQuoteKey } from '@citizenrun/shared/record';
import { describe, expect, it } from 'vitest';
import { bucketKeys } from '../lib/bucket.ts';
import type { DataBucket } from '../lib/bucket.ts';
import type { RecordsBodyEntry } from '../lib/data-files-records.ts';
import { encodeNdjsonGz } from '../lib/ndjson.ts';
import { readStageMeta } from '../lib/runner.ts';
import type { RunContext } from '../lib/runner.ts';
import { captureLogger } from '../testing/capture-log.ts';
import { writeStageOutput } from '../testing/filings.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import {
  PERSONAL_DATA_HOLD_MAX_PERCENT,
  PERSONAL_DATA_HOLD_MAX_ROWS,
  REDACTED_LOCAL_MOTION_TEXT,
  UNKNOWN_PERSON_MAX_PERCENT,
  executiveGate,
  filterPersonalDataRows,
  filterUnknownPeople,
  reconcileExecutiveParts,
} from './bundle.ts';
import { buildHolderIndex } from './executive-holders.ts';
import type { ExecutiveRow } from './executive-types.ts';
import type { FinalRows } from './bundle-assemble.ts';
import { recordsBundleCases } from './bundle-cases.ts';
import { recordsDocumentsBundleCases } from './bundle-documents-cases.ts';
import { MergedPriorOfficeQueueSchema, localDatasets } from './bundle-local.ts';
import { writeScopeOutput } from './bundle-rows.ts';
import type { ScopeQueues } from './bundle-rows.ts';
import {
  bundleContext,
  bundleRows,
  failedNames,
  keysUnder,
  readManifest,
  recordsBundleKeys,
  runBundle,
  writeHome,
  writeScope,
} from './bundle-testing.ts';
import { DOCUMENTS_STAGE } from './documents.ts';
import { FULL_VERSION } from './own-words.fixtures.ts';
import {
  bodiesWithFiles,
  encodeRecordsFiles,
  localMeasurePart,
  localMeasureParts,
  readSourcesFile,
  recordsManifest,
  renderRecordsAttribution,
  rowParts,
} from './bundle-write.ts';
import { buildLocalBodies } from './build-local.ts';
import { LOCAL_STAGE, localTagJobs } from './local.ts';
import { readPeopleFacts } from './own-words-people.ts';
import {
  FAMILY_PLAN,
  FM1,
  fixtureChecks,
  fixtureDatasets,
  fixtureQuotes,
  fixtureReports,
  fixtureScopeRows,
  NOW,
  RC,
  personalQuote,
} from './__fixtures__/bundle/zz-world.ts';
import {
  CITY,
  cityLocalRun,
  cityRoot,
  putTagFindings,
} from './__fixtures__/local-bundle/zz-local-bundle.ts';
import { person } from './__fixtures__/local/zz-local-stage.ts';

describe('records-bundle on the memory bucket', () => {
  recordsBundleCases(() => Promise.resolve(createMemoryBucket()));
});

describe('records-bundle with person documents on the memory bucket', () => {
  recordsDocumentsBundleCases(() => Promise.resolve(createMemoryBucket()));
});

// --- the local bodies and the review queues ---

const BODY_PART_FILES = ['roll_calls', 'member_votes', 'record_body_members', 'position_claims'];
const MEASURE_PART_FILES = ['measures', 'measure_versions', 'measure_labels', 'measure_sponsors'];

function emptyRows(): FinalRows {
  return {
    record_bodies: [],
    issue_families: [],
    measures: [],
    measure_versions: [],
    measure_labels: [],
    measure_sponsors: [],
    roll_calls: [],
    member_votes: [],
    record_body_members: [],
    position_claims: [],
    person_quotes: [],
    label_changes: [],
    override_resolutions: [],
    record_report_resolutions: [],
  };
}

/** The fixture city's rows as `records-build` sends them out, with a rent tag on matter 500. */
async function cityRows(): Promise<{
  rows: FinalRows;
  bodies: readonly RecordsBodyEntry[];
  ctx: RunContext;
}> {
  const { root, files } = await cityRoot('pass');
  const { ctx, output } = await cityLocalRun(files);
  const [job] = localTagJobs(output, CITY);
  if (job === undefined) throw new Error('no tag job');
  await putTagFindings(ctx.bucket, {
    versionKey: job.versionKey,
    textSha256: job.textSha256,
    tags: [{ issue: 'rent-housing', quote: 'Fixture text of matter 500.' }],
  });
  const built = await buildLocalBodies(ctx, 'ZZ', {
    bodies: files.bodies ?? [],
    legistarClients: files.legistarClients ?? null,
    audits: new Map(),
    people: await readPeopleFacts(ctx),
    repoRoot: root,
    links: [],
    families: [],
    fairnessSigned: false,
  });
  return {
    rows: {
      ...emptyRows(),
      record_bodies: [...(built.rows.record_bodies ?? [])],
      measures: [...(built.rows.measures ?? [])],
      measure_versions: [...(built.rows.measure_versions ?? [])],
      measure_labels: [...(built.rows.measure_labels ?? [])],
      roll_calls: [...(built.rows.roll_calls ?? [])],
      member_votes: [...(built.rows.member_votes ?? [])],
      record_body_members: [...(built.rows.record_body_members ?? [])],
    },
    bodies: files.bodies ?? [],
    ctx,
  };
}

const PROPOSAL = (n: number, body: string) => ({
  person: person(n),
  earlier_person: person(90 + n),
  body,
  from: '2023-01-09',
  to: '2024-12-31',
  current_body: 'zz-house',
  basis: 'name_tokens' as const,
  evidence: { shared_tokens: ['fixture', 'member'], state: 'ZZ', current_since: '2025-01-06' },
});

function queues(scope: 'US' | 'NC'): ScopeQueues {
  return scope === 'US'
    ? {
        personMatches: [],
        priorOffice: {
          scope: 'US',
          proposals: [PROPOSAL(2, 'us-house')],
          unnamed: [],
          counts: { former: 1, proposed_name_tokens: 1 },
        },
      }
    : {
        personMatches: [
          {
            body_key: CITY,
            proposals: [
              {
                body_key: CITY,
                source_name: 'Fixture Member 4',
                source_person_id: '904',
                service: { from: '2025-01-01', to: null },
                votes: 2,
                candidates: [
                  {
                    person: person(4),
                    office: 'fixture-city-council-4',
                    shared_tokens: ['fixture', 'member'],
                  },
                ],
              },
            ],
          },
        ],
        priorOffice: {
          scope: 'NC',
          proposals: [PROPOSAL(1, 'nc-senate'), PROPOSAL(3, 'nc-house')],
          unnamed: [
            { earlier_person: person(97), body: 'nc-senate', from: '2023-01-09', to: '2023-12-31' },
          ],
          counts: { former: 3, proposed_name_tokens: 2, unnamed: 1 },
        },
      };
}

/** The fixture home with each scope output rewritten to carry its review queues. */
async function homeWithQueues(bucket: DataBucket, quotes = fixtureQuotes()): Promise<void> {
  await writeHome(bucket, { quotes });
  const base = fixtureScopeRows();
  for (const scope of ['US', 'NC'] as const) {
    await writeScopeOutput(
      bundleContext(bucket),
      scope,
      base[scope],
      { ...fixtureReports(scope), queues: queues(scope) },
      fixtureChecks(scope),
      fixtureDatasets(scope),
    );
  }
}

async function readJson(bucket: DataBucket, key: string): Promise<unknown> {
  const bytes = await bucket.getBytes(key);
  if (bytes === null) throw new Error(`no ${key}`);
  return JSON.parse(Buffer.from(bytes).toString('utf8')) as unknown;
}

describe('records-bundle: local bodies and review queues', { timeout: 60_000 }, () => {
  it("legistar measures go to their client's part with _ in the path", async () => {
    const { rows, bodies } = await cityRows();
    expect(rows.measures.map((m) => m.source_key)).toEqual([
      'legistar:fixture-city:500',
      'legistar:fixture-city:501',
    ]);
    expect(localMeasurePart('legistar:fixture-city:500')).toBe(CITY);
    expect(localMeasurePart('congress:119:hr:4001')).toBeNull();
    const localParts = localMeasureParts(bodies);
    expect(localParts).toEqual(['legistar:seattle', 'legistar:a2gov', 'legistar:emeryville', CITY]);
    const parts = rowParts(rows, new Map(), new Set(localParts));
    expect(parts.unknown).toEqual([]);
    expect(parts.partOf('measures', rows.measures[0])).toBe(CITY);
    expect(parts.partOf('measure_labels', rows.measure_labels[0])).toBe(CITY);
    const files = encodeRecordsFiles(rows, {
      scopes: ['ZZ'],
      bodies: [CITY],
      partOf: parts.partOf,
      localParts,
    });
    const file = (name: string, part: string) =>
      files.find((entry) => entry.name === name && entry.part === part);
    expect(file('measures', CITY)).toMatchObject({
      path: 'measures/legistar_fixture-city.ndjson.gz',
      rows: 2,
    });
    expect(file('measures', 'ZZ')).toBeUndefined();
    expect(file('measure_labels', CITY)?.rows).toBe(1);
    expect(file('roll_calls', CITY)).toMatchObject({
      path: 'roll_calls/legistar_fixture-city.ndjson.gz',
    });
    expect(file('roll_calls', CITY)?.rows).toBe(rows.roll_calls.length);
    // A legistar measure whose client is no local body of bodies.yaml has no part.
    expect(rowParts(rows, new Map(), new Set()).unknown.length).toBeGreaterThan(0);
  });

  it('a body is written with all its files or with none, and so is a measure part', () => {
    const rows: FinalRows = {
      ...emptyRows(),
      measures: [...fixtureScopeRows().NC.measures],
      record_body_members: fixtureScopeRows().NC.record_body_members.filter(
        (row) => row.body_key === 'nc-house',
      ),
    };
    expect(rows.measures.length).toBeGreaterThan(0);
    expect(rows.record_body_members.length).toBeGreaterThan(0);
    const localParts = [CITY];
    const files = encodeRecordsFiles(rows, {
      scopes: ['US', 'NC'],
      bodies: ['nc-senate', 'nc-house', CITY],
      partOf: rowParts(rows, new Map(), new Set(localParts)).partOf,
      localParts,
    });
    const partsWithFile = (name: string) =>
      files.filter((entry) => entry.name === name).map((entry) => entry.part);
    for (const name of [...BODY_PART_FILES, 'member_attendance']) {
      expect(partsWithFile(name), name).toEqual(['nc-house']);
    }
    for (const name of MEASURE_PART_FILES) {
      expect(partsWithFile(name), name).toEqual(['NC']);
    }
    const members = files.find((entry) => entry.name === 'record_body_members');
    expect(members?.rows).toBe(rows.record_body_members.length);
    expect(files.find((entry) => entry.name === 'roll_calls')?.rows).toBe(0);
  });

  it('attendance alone brings a body its files', () => {
    const rows = emptyRows();
    const files = encodeRecordsFiles(rows, {
      scopes: ['NC'],
      bodies: ['nc-senate', 'nc-house'],
      partOf: rowParts(rows, new Map()).partOf,
      service: {
        record_committees: [],
        committee_seats: [],
        committeeScopes: [],
        member_attendance: [
          {
            source_key: `nc-house|${FM1}|term`,
            body_key: 'nc-house',
            person_key: FM1,
            period_key: 'term',
            period_kind: 'term',
            period_from: '2025-01-06',
            period_to: '2025-03-05',
            roll_calls_held: 5,
            recorded: 5,
            present: 5,
            missed: 0,
            excused: 0,
            complete: true,
            source_url: 'https://fixture.example.test/data',
            as_of: '2025-03-05',
          },
        ],
      },
    });
    const parted = files.filter((entry) => entry.part !== '');
    expect(parted.map((entry) => [entry.name, entry.part, entry.rows])).toEqual([
      ...BODY_PART_FILES.map((name) => [name, 'nc-house', 0]),
      ['member_attendance', 'nc-house', 1],
    ]);
  });

  it('a bundle with no row of any body still names its first body', () => {
    const files = encodeRecordsFiles(emptyRows(), {
      scopes: ['NC'],
      bodies: ['nc-house', CITY],
      partOf: rowParts(emptyRows(), new Map(), new Set([CITY])).partOf,
      localParts: [CITY],
    });
    for (const name of [...BODY_PART_FILES, 'member_attendance']) {
      const found = files.filter((entry) => entry.name === name);
      expect(
        found.map((entry) => [entry.part, entry.rows]),
        name,
      ).toEqual([['nc-house', 0]]);
    }
    expect(files.some((entry) => MEASURE_PART_FILES.includes(entry.name))).toBe(false);
    expect(bodiesWithFiles(files, ['nc-house', CITY])).toEqual(['nc-house']);
  });

  it('six thousand bodies without a row cost the manifest nothing but their place in the body file', () => {
    const quiet = Array.from({ length: 6000 }, (_, n) => `legistar:minutes-fixture-${String(n)}`);
    const rows: FinalRows = {
      ...emptyRows(),
      record_body_members: [...fixtureScopeRows().NC.record_body_members],
    };
    const bodies = ['nc-house', ...quiet];
    const encoded = encodeRecordsFiles(rows, {
      scopes: ['US', 'NC'],
      bodies,
      partOf: rowParts(rows, new Map(), new Set(quiet)).partOf,
      localParts: quiet,
    });
    const manifest = recordsManifest({
      version: '20261208T120000Z-records',
      createdAt: NOW,
      gitSha: 'a'.repeat(40),
      scopes: ['US', 'NC'],
      bodies,
      families: [],
      files: encoded,
      datasets: {},
      checks: [],
    });
    expect(manifest.bodies).toEqual(['nc-house']);
    expect(manifest.files).toHaveLength(11);
    expect(Buffer.byteLength(JSON.stringify(manifest))).toBeLessThan(10_000);
  });

  it('each row is asked for its part once, however many bodies there are', () => {
    const rows: FinalRows = { ...emptyRows(), roll_calls: [...fixtureScopeRows().US.roll_calls] };
    const { partOf } = rowParts(rows, new Map());
    let asked = 0;
    encodeRecordsFiles(rows, {
      scopes: ['US'],
      bodies: [
        'us-house',
        'us-senate',
        ...Array.from({ length: 50 }, (_, n) => `zz-body-${'a'.repeat(n + 1)}`),
      ],
      partOf: (file, row) => {
        asked += 1;
        return partOf(file, row);
      },
    });
    expect(asked).toBe(rows.roll_calls.length);
  });

  it('queues are copied before the gates and merged across scopes', async () => {
    const bucket = createMemoryBucket();
    await homeWithQueues(bucket);
    const outcome = await runBundle(bucket);
    expect(failedNames(outcome)).toEqual([]);
    const version = outcome.published ?? '';
    const prefix = `reports/records/${version}/queues/`;
    expect(await keysUnder(bucket, prefix)).toEqual([
      `${prefix}person-matches/legistar_fixture-city.json`,
      `${prefix}prior-office.json`,
    ]);
    expect(await readJson(bucket, `${prefix}person-matches/legistar_fixture-city.json`)).toEqual(
      queues('NC').personMatches[0],
    );
    const merged = MergedPriorOfficeQueueSchema.parse(
      await readJson(bucket, `${prefix}prior-office.json`),
    );
    expect(merged.proposals.map((p) => `${p.body} ${p.person}`)).toEqual([
      `nc-house ${person(3)}`,
      `nc-senate ${person(1)}`,
      `us-house ${person(2)}`,
    ]);
    expect(merged.unnamed).toHaveLength(1);
    expect(merged.counts).toEqual({ former: 4, proposed_name_tokens: 3, unnamed: 1 });
    // Never under a scope folder.
    for (const key of await keysUnder(bucket, `reports/records/${version}/`)) {
      expect(key).not.toMatch(/\/(US|NC)\/queue/);
    }
  });

  it('a refused bundle still leaves its queues', async () => {
    const bucket = createMemoryBucket();
    await homeWithQueues(bucket, [...fixtureQuotes(), personalQuote()]);
    const outcome = await runBundle(bucket);
    expect(outcome.published).toBeNull();
    expect(failedNames(outcome)).toEqual(['personal_data']);
    expect(await recordsBundleKeys(bucket)).toEqual([]);
    const keys = await keysUnder(bucket, 'reports/records/');
    const version = keys[0]?.split('/')[2] ?? '';
    expect(keys).toContain(`reports/records/${version}/queues/prior-office.json`);
    expect(keys).toContain(
      `reports/records/${version}/queues/person-matches/legistar_fixture-city.json`,
    );
  });

  it('datasets and credits for a local body', async () => {
    const { rows, bodies, ctx } = await cityRows();
    const sources = readSourcesFile();
    const city = bodies.find((body) => body.key === CITY);
    if (city === undefined) throw new Error('no city');
    const meta = await readStageMeta(ctx.bucket, LOCAL_STAGE, 'ZZ');
    const day = meta?.finished_at.slice(0, 10) ?? '';
    // Two more fixture bodies of ZZ that carried a roll call, read from CivicClerk and Socrata, and
    // one that carried none.
    const clerk: RecordsBodyEntry = {
      ...city,
      key: 'legistar:civicclerk-stjoseph',
      name: 'Fixture Clerk Council',
      legistar_client: 'civicclerk-stjoseph',
      source: 'civicclerk',
      sort: city.sort + 1,
    };
    const dallas: RecordsBodyEntry = {
      ...city,
      key: 'legistar:socrata-dallas',
      name: 'Fixture Dallas Council',
      legistar_client: 'socrata-dallas',
      source: 'socrata',
      sort: city.sort + 2,
    };
    const quiet: RecordsBodyEntry = {
      ...city,
      key: 'legistar:quiet',
      name: 'Fixture Quiet',
      sort: 1,
    };
    const [first] = rows.roll_calls;
    if (first === undefined) throw new Error('no roll call');
    const carried = {
      roll_calls: [
        ...rows.roll_calls,
        { ...first, source_key: 'x1', body_key: clerk.key },
        { ...first, source_key: 'x2', body_key: dallas.key },
      ],
    };
    const local = await localDatasets(ctx, [dallas, quiet, clerk, city], carried, sources);
    expect(local.datasets).toEqual({
      legistar: { edition: day, downloaded_on: day, source_url: 'https://webapi.legistar.com/' },
      'civicclerk-votes': {
        edition: day,
        downloaded_on: day,
        source_url: 'https://stjosephmo.api.civicclerk.com/',
      },
      'dallas-council-votes': {
        edition: day,
        downloaded_on: day,
        source_url: 'https://www.dallasopendata.com/resource/ts5d-gdq6.json',
      },
    });
    const attribution = (id: string) => {
      const entry = sources.find((source) => source.id === id);
      return entry?.attribution ?? entry?.publisher ?? '';
    };
    // One credit per body that carried a roll call, in body sort order; none for the quiet body.
    expect(local.credits).toEqual([
      `Fixture City Council: ${attribution('legistar')}`,
      `Fixture Clerk Council: ${attribution('civicclerk-votes')}`,
      `Fixture Dallas Council: ${attribution('dallas-council-votes')}`,
    ]);
    const text = renderRecordsAttribution(
      {
        version: '20261208T120000Z-records',
        created_at: '2026-12-08T12:00:00.000Z',
        datasets: local.datasets,
      },
      sources,
      local.credits,
    );
    expect(text).toContain(`- ${attribution('legistar')}. `);
    expect(text).toContain('City of Dallas. ');
    expect(text).toContain('Licence: ODC-By-1.0.');
    for (const credit of local.credits) expect(text).toContain(`- ${credit}\n`);
    expect(text.indexOf('## Credits')).toBeLessThan(text.indexOf(local.credits[0] ?? '-'));
    expect(text).not.toContain('Fixture Quiet');
    // No local body carried a roll call: no dataset and no credit.
    expect(await localDatasets(ctx, [city], { roll_calls: [] }, sources)).toEqual({
      datasets: {},
      credits: [],
    });
  });
});

describe('records-bundle: unknown-person tolerance guard', { timeout: 60_000 }, () => {
  const emptyService = {
    record_committees: [],
    committee_seats: [],
    member_attendance: [],
    committeeScopes: [],
  };

  function makeVoteRow(index: number, personKey: string) {
    return {
      source_key: `${RC.R1}|${personKey}|${String(index)}`,
      roll_call_key: RC.R1,
      person_key: personKey,
      option: 'yes' as const,
    };
  }

  it('sets aside <= 2% unknown people/records and refuses > 2% of referenced persons', () => {
    expect(UNKNOWN_PERSON_MAX_PERCENT).toBe(2);
    const known50 = new Set(
      Array.from({ length: 50 }, (_, i) => `bioguide:Z80${String(i).padStart(4, '0')}`),
    );
    const knownVotes = [...known50].map((personKey, i) => makeVoteRow(i, personKey));
    const unknownKey = 'bioguide:Z999999';

    // 1 unknown of 50 total (49 known + 1 unknown) = exactly 2.0% -> allowed.
    const atBoundary = filterUnknownPeople({
      rows: {
        ...emptyRows(),
        member_votes: [...knownVotes.slice(0, 49), makeVoteRow(99, unknownKey)],
      },
      documents: [],
      service: emptyService,
      executiveParts: [],
      knownPeople: known50,
    });
    expect(atBoundary.kind).toBe('held_back');
    if (atBoundary.kind !== 'held_back') throw new Error('expected held_back');
    expect(atBoundary.unknownPeople).toBe(1);
    expect(atBoundary.referencedPeople).toBe(50);
    expect(atBoundary.heldBackRows).toBe(1);
    expect(atBoundary.byFile).toEqual({ member_votes: 1 });
    expect(atBoundary.rows.member_votes).toHaveLength(49);

    // 1 unknown of 49 total (48 known + 1 unknown) = 2.04% -> refused.
    const overPeopleLimit = filterUnknownPeople({
      rows: {
        ...emptyRows(),
        member_votes: [...knownVotes.slice(0, 48), makeVoteRow(99, unknownKey)],
      },
      documents: [],
      service: emptyService,
      executiveParts: [],
      knownPeople: known50,
    });
    expect(overPeopleLimit.kind).toBe('over_threshold');

    // Even when rows are < 2% (2 of 200 = 1%), > 2% unknown persons (2 of 52 = 3.85%) MUST refuse.
    const manyKnownVotes = [...known50].flatMap((personKey, i) =>
      Array.from({ length: 4 }, (_, j) => makeVoteRow(i * 10 + j, personKey)),
    );
    const overDistinctPeople = filterUnknownPeople({
      rows: {
        ...emptyRows(),
        member_votes: [
          ...manyKnownVotes,
          makeVoteRow(9001, 'bioguide:Z999991'),
          makeVoteRow(9002, 'bioguide:Z999992'),
        ],
      },
      documents: [],
      service: emptyService,
      executiveParts: [],
      knownPeople: known50,
    });
    expect(overDistinctPeople.kind).toBe('over_threshold');
  });

  async function addExtraPeopleToFull(
    bucket: DataBucket,
    extraKeys: readonly string[],
  ): Promise<void> {
    const manifestKey = bucketKeys.bundleFile(FULL_VERSION, 'manifest.json');
    const manifest = await bucket.getJson(manifestKey, BundleManifestSchema);
    if (manifest === null) throw new Error('missing fixture full manifest');
    const peopleEntry = manifest.files.find((f) => f.name === 'people');
    if (peopleEntry === undefined) throw new Error('missing fixture people file');
    const existingBytes = await bucket.getBytes(
      bucketKeys.bundleFile(FULL_VERSION, peopleEntry.path),
    );
    if (existingBytes === null) throw new Error('missing fixture people bytes');
    const existingRows = gunzipSync(existingBytes)
      .toString('utf8')
      .trim()
      .split('\n')
      .filter(Boolean)
      .map((line) => JSON.parse(line) as Record<string, unknown>);
    const added = extraKeys.map((key, idx) => ({
      source_key: key,
      slug: `fixture-extra-${String(idx)}`,
      name: `Fixture Extra ${String(idx)}`,
      first_name: 'Fixture',
      middle_name: null,
      last_name: `Extra ${String(idx)}`,
      suffix: null,
      party: null,
      photo: null,
      website: null,
      roster_only: false,
      origin: { created_by: 'bundle', key, datasets: ['fixture'] },
    }));
    const all = [...existingRows, ...added];
    const bytes = encodeNdjsonGz(all);
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    await bucket.putBytes(
      bucketKeys.bundleFile(FULL_VERSION, peopleEntry.path),
      bytes,
      'application/gzip',
    );
    await bucket.putJson(
      manifestKey,
      {
        ...manifest,
        files: manifest.files.map((f) =>
          f.name === 'people' ? { ...f, sha256, bytes: bytes.byteLength, rows: all.length } : f,
        ),
      },
      BundleManifestSchema,
    );
  }

  it('publishes remaining records and counts the skipped record when one unknown-person record is <= 2%', async () => {
    const bucket = createMemoryBucket();
    await writeHome(bucket);
    const extraKnown = Array.from(
      { length: 50 },
      (_, i) => `bioguide:Z70${String(i).padStart(4, '0')}`,
    );
    await addExtraPeopleToFull(bucket, extraKnown);

    const us = fixtureScopeRows().US;
    const unknownPerson = 'bioguide:Z999999';
    await writeScope(bucket, 'US', {
      ...us,
      member_votes: [
        ...us.member_votes,
        ...extraKnown.map((personKey) => ({
          source_key: `${RC.R1}|${personKey}`,
          roll_call_key: RC.R1,
          person_key: personKey,
          option: 'yes' as const,
        })),
      ],
    });
    const docText = 'The Committee on Ethics closed its review with no further action.';
    const textSha = createHash('sha256').update(docText, 'utf8').digest('hex');
    const badDoc: BPersonDocument = {
      source_key: `doc:house-ethics:${'b'.repeat(40)}`,
      person_key: unknownPerson,
      scope: 'US',
      family: 'ethics',
      kind: 'committee_statement',
      publisher: 'house-ethics',
      title: 'Statement regarding a fixture matter',
      quote: docText,
      report_year: null,
      filed_on: null,
      published_on: '2026-11-20',
      disposition: null,
      filing_type_code: null,
      document_url: 'https://ethics.house.gov/press-releases/fixture-unknown/',
      source_url: 'https://ethics.house.gov/press-releases/',
      match_basis: 'title_name',
      checked_at: NOW,
      quote_text_sha256: textSha,
    };
    await writeStageOutput(bucket, DOCUMENTS_STAGE, 'US', {
      person_documents: [badDoc],
      document_texts: [{ sha256: textSha, text: docText }],
    });

    const { log, lines } = captureLogger();
    const outcome = await runBundle(bucket, { log });
    expect(failedNames(outcome)).toEqual([]);
    expect(outcome.published).toMatch(/-records$/);
    if (outcome.published === null) throw new Error('expected published records bundle');

    const manifest = await readManifest(bucket, outcome.published);
    const heldCheck = manifest.checks.find((c) => c.name === 'unknown_people_held_back');
    expect(heldCheck?.passed).toBe(true);
    expect(heldCheck?.detail).toContain('held_back rows=1');
    expect(heldCheck?.detail).toContain('person_documents=1');

    const heldLog = lines.find(
      (l) => l.parsed.event === 'records.unknown_people_held_back',
    )?.parsed;
    expect(heldLog).toMatchObject({
      unknownPeople: 1,
      heldBackRows: 1,
      byFile: { person_documents: 1 },
    });
    // Person keys are never logged.
    expect(lines.map((l) => l.raw).join('')).not.toContain(unknownPerson);

    const publishedDocs = await bundleRows(bucket, outcome.published, 'person_documents');
    expect(publishedDocs).toEqual([]);
    const publishedVotes = await bundleRows(bucket, outcome.published, 'member_votes', 'us-house');
    expect(publishedVotes.length).toBeGreaterThan(50);
  });

  it('refuses the records bundle when more than 2% of referenced persons are unknown', async () => {
    const bucket = createMemoryBucket();
    await writeHome(bucket);
    const extraKnown = Array.from(
      { length: 50 },
      (_, i) => `bioguide:Z71${String(i).padStart(4, '0')}`,
    );
    await addExtraPeopleToFull(bucket, extraKnown);

    const us = fixtureScopeRows().US;
    // 54 known persons + 2 unknown persons = 2/56 = 3.57% > 2% -> MUST REFUSE.
    await writeScope(bucket, 'US', {
      ...us,
      member_votes: [
        ...us.member_votes,
        ...extraKnown.map((personKey) => ({
          source_key: `${RC.R1}|${personKey}`,
          roll_call_key: RC.R1,
          person_key: personKey,
          option: 'yes' as const,
        })),
        {
          source_key: `${RC.R1}|bioguide:Z999991`,
          roll_call_key: RC.R1,
          person_key: 'bioguide:Z999991',
          option: 'yes' as const,
        },
        {
          source_key: `${RC.R1}|bioguide:Z999992`,
          roll_call_key: RC.R1,
          person_key: 'bioguide:Z999992',
          option: 'yes' as const,
        },
      ],
    });

    const outcome = await runBundle(bucket);
    expect(outcome.published).toBeNull();
    expect(failedNames(outcome)).toContain('unknown_people');
    expect(await recordsBundleKeys(bucket)).toEqual([]);
  });

  it('logs gate failure details in records.bundle_refused and holds back stale governor rows when a governor is removed from a newer full edition', async () => {
    const bucket = createMemoryBucket();
    await writeHome(bucket);

    // 1. Prove records.bundle_refused includes gate details in the log payload.
    const refusedLog = captureLogger();
    const extraKnown = Array.from(
      { length: 10 },
      (_, i) => `bioguide:Z72${String(i).padStart(4, '0')}`,
    );
    await addExtraPeopleToFull(bucket, extraKnown);
    const us = fixtureScopeRows().US;
    await writeScope(bucket, 'US', {
      ...us,
      member_votes: [
        ...us.member_votes,
        {
          source_key: `${RC.R1}|bioguide:Z999991`,
          roll_call_key: RC.R1,
          person_key: 'bioguide:Z999991',
          option: 'yes' as const,
        },
        {
          source_key: `${RC.R1}|bioguide:Z999992`,
          roll_call_key: RC.R1,
          person_key: 'bioguide:Z999992',
          option: 'yes' as const,
        },
      ],
    });
    const refused = await runBundle(bucket, { log: refusedLog.log });
    expect(refused.published).toBeNull();
    const refusedEvent = refusedLog.lines.find(
      (line) => line.parsed.event === 'records.bundle_refused',
    )?.parsed;
    expect(refusedEvent).toMatchObject({
      reason: 'gates',
      gates: expect.arrayContaining(['unknown_people']),
      details: expect.objectContaining({
        unknown_people: expect.stringContaining('exceeds 2% limit'),
      }),
    });

    // 2. Prove reconcileExecutiveParts holds back a stale governor row whose governor was removed
    //    from a newer full edition so executiveGate passes cleanly while keeping valid rows.
    const govOffice = 'governor-of-north-carolina';
    const validOffice = 'durham-mayor';
    const removedGov = 'openstates:ocd-person/00000000-0000-4000-8000-000000000101';
    const currentMayor = 'local:nc-durham-mayor-1';
    const govRow: ExecutiveRow = {
      key: 'exec:NC:bill_signed:hb-101',
      kind: 'bill_signed',
      scope: 'NC',
      office_key: govOffice,
      person_key: removedGov,
      holder_basis: 'term_dates',
      holder_conflict: false,
      measure_key: 'openstates:ocd-bill/00000000-0000-4000-8000-000000000001',
      identifier: 'HB 101',
      title: 'Budget Measure',
      action_date: '2026-12-01',
      action_text: 'Signed by Governor',
      number: null,
      agreement_model: null,
      source_url: 'https://example.test/bill/101',
      document_url: null,
      checked_at: '2026-12-28T07:00:00.000Z',
    };
    const validRow: ExecutiveRow = {
      ...govRow,
      key: 'exec:NC:matter_vetoed:legistar-1',
      kind: 'matter_vetoed',
      office_key: validOffice,
      person_key: currentMayor,
      measure_key: 'legistar:durham:1',
      action_text: 'Vetoed by Mayor',
    };
    const newerFullIndex = buildHolderIndex({
      fullVersion: '20261230T090000Z-full',
      publishedAt: '2026-12-30T09:15:00.000Z',
      jurisdictions: [
        { source_key: 'state:NC', kind: 'state', name: 'North Carolina', state: 'NC' },
      ],
      offices: [
        { source_key: govOffice, office_type_id: 'governor', jurisdiction_key: 'state:NC' },
        { source_key: validOffice, office_type_id: 'mayor', jurisdiction_key: 'state:NC' },
      ],
      // Governor removed from the newer full edition; only the mayor remains.
      people: [{ source_key: currentMayor, name: 'Alex Mayor' }],
      officeholders: [
        {
          office_key: validOffice,
          person_key: currentMayor,
          since: '2025-01-01',
          until: null,
        },
      ],
    });

    const parts = [
      {
        scope: 'NC',
        rows: [govRow, validRow],
        holderConflicts: { scope: 'NC', entries: [] },
        agenciesUnmatched: { scope: 'NC', entries: [] },
        report: {
          scope: 'NC',
          rows: 2,
          by_kind: {
            bill_signed: 1,
            bill_vetoed: 0,
            bill_line_item_veto: 0,
            bill_pocket_veto: 0,
            bill_became_law_unsigned: 0,
            veto_overridden: 0,
            executive_order: 0,
            tie_breaking_vote: 0,
            agreement_287g: 0,
            matter_vetoed: 1,
          },
          holder: {
            resolved: 2,
            no_row: 0,
            since_unknown: 0,
            several_rows: 0,
            named_differs: 0,
          },
          single_source: 2,
          source_agreed: 0,
          holder_conflicts: 0,
          agencies_unmatched: 0,
          dropped: {},
        },
        labels: [],
      },
    ];

    const reconciled = reconcileExecutiveParts(parts, newerFullIndex);
    expect(reconciled.heldBackKeys).toEqual(['exec:NC:bill_signed:hb-101']);
    expect(reconciled.byReason).toEqual({ person: 1 });
    expect(reconciled.parts[0]?.rows.map((r) => r.key)).toEqual([
      'exec:NC:matter_vetoed:legistar-1',
    ]);
    expect(executiveGate(reconciled.parts, newerFullIndex)).toEqual({
      name: 'records_gate_12',
      passed: true,
      detail: 'checked 1; failed 0',
    });
  });
});

describe(
  'records-bundle: personal_data safe diagnostics and bounded holdback',
  { timeout: 60_000 },
  () => {
    function makeCleanQuote(index: number): BPersonQuote {
      const quote = `Fixture policy remark number ${String(index)} supporting the public health proposal.`;
      return {
        source_key: personQuoteKey({ personKey: FM1, issueId: 'medicare-for-all', quote }),
        person_key: FM1,
        issue_id: 'medicare-for-all',
        roll_call_key: null,
        quote,
        source_kind: 'official_site',
        source_url: `https://www.fm1.example.test/statements/${String(index)}`,
        page_date: '2026-10-01',
        checked_at: NOW,
        replaced_by_key: null,
      };
    }

    function makeDocument(
      index: number,
      over: Partial<BPersonDocument> = {},
    ): { doc: BPersonDocument; text: string } {
      const text =
        over.quote ??
        `The Committee on Ethics closed fixture review number ${String(index)} with no further action.`;
      const sha = createHash('sha256').update(text, 'utf8').digest('hex');
      const hexIndex = index.toString(16).padStart(40, '0');
      return {
        text,
        doc: {
          source_key: `doc:house-ethics:${hexIndex}`,
          person_key: FM1,
          scope: 'US',
          family: 'ethics',
          kind: 'committee_statement',
          publisher: 'house-ethics',
          title: `Statement regarding fixture matter ${String(index)}`,
          quote: text,
          report_year: null,
          filed_on: null,
          published_on: '2026-11-20',
          disposition: null,
          filing_type_code: null,
          document_url: `https://ethics.house.gov/press-releases/fixture-${String(index)}/`,
          source_url: 'https://ethics.house.gov/press-releases/',
          match_basis: 'title_name',
          checked_at: NOW,
          quote_text_sha256: sha,
          ...over,
        },
      };
    }

    it('holds back an isolated quote containing a synthetic phone/email without breaking Gate 01 or leaking content into logs', async () => {
      expect(PERSONAL_DATA_HOLD_MAX_PERCENT).toBe(2);
      expect(PERSONAL_DATA_HOLD_MAX_ROWS).toBe(50);

      const cleanQuotes = Array.from({ length: 59 }, (_, i) => makeCleanQuote(i + 1));
      const taintedText =
        'Reach our fixture campaign desk at 202-555-0199 or test@example.test about the proposal.';
      const taintedQuote: BPersonQuote = {
        source_key: personQuoteKey({
          personKey: FM1,
          issueId: 'medicare-for-all',
          quote: taintedText,
        }),
        person_key: FM1,
        issue_id: 'medicare-for-all',
        roll_call_key: null,
        quote: taintedText,
        source_kind: 'official_site',
        source_url: 'https://www.fm1.example.test/statements/tainted',
        page_date: '2026-10-02',
        checked_at: NOW,
        replaced_by_key: null,
      };
      // Chain an older clean quote to the tainted quote to prove relinkQuotes restores history cleanly.
      const firstClean = cleanQuotes[0];
      if (firstClean === undefined) throw new Error('expected clean quote');
      const chainedClean: BPersonQuote = {
        ...firstClean,
        replaced_by_key: taintedQuote.source_key,
      };
      const allQuotes = [chainedClean, ...cleanQuotes.slice(1), taintedQuote];

      // Also cite the tainted quote in a position_claims evidence entry to prove Gate 01 stays valid.
      const us = fixtureScopeRows().US;
      const claimKey = `${FM1}|us-house|${FAMILY_PLAN}|votes`;
      const usWithQuoteEvidence = {
        ...us,
        position_claims: us.position_claims.map((claim) =>
          claim.source_key === claimKey
            ? {
                ...claim,
                evidence: [
                  ...claim.evidence,
                  { type: 'quote' as const, key: taintedQuote.source_key, counted: false as const },
                ],
              }
            : claim,
        ),
      };

      const bucket = createMemoryBucket();
      await writeHome(bucket, { quotes: allQuotes, rows: { US: usWithQuoteEvidence } });
      const { log, lines } = captureLogger();
      const outcome = await runBundle(bucket, { log });

      expect(failedNames(outcome)).toEqual([]);
      expect(outcome.published).toMatch(/-records$/);
      if (outcome.published === null) throw new Error('expected published bundle');

      const heldLog = lines.find(
        (line) => line.parsed.event === 'records.personal_data_rows_held_back',
      )?.parsed;
      expect(heldLog).toMatchObject({
        heldQuotes: 1,
        totalQuotes: 60,
        heldDocuments: 0,
        strippedClaimEvidence: 1,
        byFile: { person_quotes: 1 },
        keys: [`person_quotes ${taintedQuote.source_key} quote`],
      });
      const allRawLogs = lines.map((line) => line.raw).join('\n');
      expect(allRawLogs).not.toContain('202-555-0199');
      expect(allRawLogs).not.toContain('test@example.test');

      const publishedQuotes = await bundleRows(bucket, outcome.published, 'person_quotes');
      expect(publishedQuotes).toHaveLength(59);
      expect(publishedQuotes.some((row) => row.source_key === taintedQuote.source_key)).toBe(false);
      expect(
        publishedQuotes.find((row) => row.source_key === chainedClean.source_key)?.replaced_by_key,
      ).toBeNull();

      const publishedClaims = await bundleRows(
        bucket,
        outcome.published,
        'position_claims',
        'us-house',
      );
      const updatedClaim = publishedClaims.find((row) => row.source_key === claimKey) as
        { evidence: readonly { type: string; key: string }[] } | undefined;
      expect(updatedClaim?.evidence.some((entry) => entry.key === taintedQuote.source_key)).toBe(
        false,
      );
    });

    it('holds back an isolated person_documents row with personal data while publishing remaining documents cleanly', async () => {
      const cleanDocs = Array.from({ length: 59 }, (_, i) => makeDocument(i + 1));
      const taintedDoc = makeDocument(60, {
        title: 'Fixture statement, contact 202-555-0199 for office details',
      });
      const all = [...cleanDocs, taintedDoc];

      const bucket = createMemoryBucket();
      await writeHome(bucket);
      await writeStageOutput(bucket, DOCUMENTS_STAGE, 'US', {
        person_documents: all.map((entry) => entry.doc),
        document_texts: all.map((entry) => ({
          sha256: entry.doc.quote_text_sha256 ?? '',
          text: entry.text,
        })),
      });

      const { log, lines } = captureLogger();
      const outcome = await runBundle(bucket, { log });
      expect(failedNames(outcome)).toEqual([]);
      expect(outcome.published).toMatch(/-records$/);
      if (outcome.published === null) throw new Error('expected published bundle');

      const heldLog = lines.find(
        (line) => line.parsed.event === 'records.personal_data_rows_held_back',
      )?.parsed;
      expect(heldLog).toMatchObject({
        heldQuotes: 0,
        heldDocuments: 1,
        totalDocuments: 60,
        byFile: { person_documents: 1 },
        keys: [expect.stringMatching(/^person_documents doc:house-ethics:.+ title$/)],
      });
      expect(lines.map((line) => line.raw).join('\n')).not.toContain('202-555-0199');

      const manifest = await readManifest(bucket, outcome.published);
      const heldCheck = manifest.checks.find((c) => c.name === 'personal_data_rows_held_back');
      expect(heldCheck?.passed).toBe(true);
      expect(heldCheck?.detail).toContain(`person_documents ${taintedDoc.doc.source_key} title`);

      const publishedDocs = await bundleRows(bucket, outcome.published, 'person_documents');
      expect(publishedDocs).toHaveLength(59);
      expect(publishedDocs.some((row) => row.source_key === taintedDoc.doc.source_key)).toBe(false);
    });

    it('still hard-refuses personal_data and logs safe gateDetails (zero content) when above threshold or in record_bodies/roll_calls', async () => {
      // 1. Over the 2% quote threshold (1 of 3 = 33.3%) -> refuses and logs safe gateDetails.
      const quoteBucket = createMemoryBucket();
      const badQuote = personalQuote();
      await writeHome(quoteBucket, { quotes: [...fixtureQuotes(), badQuote] });
      const quoteLog = captureLogger();
      const quoteOutcome = await runBundle(quoteBucket, { log: quoteLog.log });
      expect(quoteOutcome.published).toBeNull();
      expect(failedNames(quoteOutcome)).toEqual(['personal_data']);
      const quoteRefusal = quoteLog.lines.find(
        (line) => line.parsed.event === 'records.bundle_refused',
      )?.parsed;
      expect(quoteRefusal).toMatchObject({
        reason: 'gates',
        gates: ['personal_data'],
        gateDetails: {
          personal_data: expect.stringContaining(`person_quotes ${badQuote.source_key} quote`),
        },
      });
      expect(quoteLog.lines.map((line) => line.raw).join('\n')).not.toContain('Main Street');

      // 2. Over the 50-row absolute cap even when <= 2% (51 bad out of 3,000 = 1.7%) -> over_threshold.
      const manyClean = Array.from({ length: 2949 }, (_, i) => makeCleanQuote(i + 1));
      const manyBad = Array.from({ length: 51 }, (_, i) => ({
        ...makeCleanQuote(3000 + i),
        source_key: personQuoteKey({
          personKey: FM1,
          issueId: 'medicare-for-all',
          quote: `Contact fixture${String(i)}@example.test about remark ${String(i)}.`,
        }),
        quote: `Contact fixture${String(i)}@example.test about remark ${String(i)}.`,
      }));
      const capped = filterPersonalDataRows({
        rows: { ...emptyRows(), person_quotes: [...manyClean, ...manyBad] },
        documents: [],
      });
      expect(capped).toMatchObject({
        kind: 'over_threshold',
        heldQuotes: 51,
        totalQuotes: 3000,
      });

      // 3. A single hit in roll_calls.motion_text -> ALWAYS hard-refuses with safe gateDetails.
      const rollCallBucket = createMemoryBucket();
      const us = fixtureScopeRows().US;
      await writeHome(rollCallBucket, {
        rows: {
          US: {
            ...us,
            roll_calls: us.roll_calls.map((rc) =>
              rc.source_key === RC.R1
                ? { ...rc, motion_text: 'On Passage, call 202-555-0199 for fixture clerk' }
                : rc,
            ),
          },
        },
      });
      const rcLog = captureLogger();
      const rcOutcome = await runBundle(rollCallBucket, { log: rcLog.log });
      expect(rcOutcome.published).toBeNull();
      expect(failedNames(rcOutcome)).toEqual(['personal_data']);
      const rcRefusal = rcLog.lines.find(
        (line) => line.parsed.event === 'records.bundle_refused',
      )?.parsed;
      expect(rcRefusal).toMatchObject({
        reason: 'gates',
        gates: ['personal_data'],
        gateDetails: {
          personal_data: expect.stringContaining(`roll_calls ${RC.R1} motion_text`),
        },
      });
      expect(rcLog.lines.map((line) => line.raw).join('\n')).not.toContain('202-555-0199');

      // 4. A single hit in record_bodies.name -> ALWAYS hard-refuses with safe gateDetails.
      const bodyBucket = createMemoryBucket();
      await writeHome(bodyBucket, {
        rows: {
          US: {
            ...us,
            record_bodies: us.record_bodies.map((body) =>
              body.source_key === 'us-house'
                ? { ...body, name: 'Fixture House test@example.test' }
                : body,
            ),
          },
        },
      });
      const bodyLog = captureLogger();
      const bodyOutcome = await runBundle(bodyBucket, { log: bodyLog.log });
      expect(bodyOutcome.published).toBeNull();
      expect(failedNames(bodyOutcome)).toEqual(['personal_data']);
      const bodyRefusal = bodyLog.lines.find(
        (line) => line.parsed.event === 'records.bundle_refused',
      )?.parsed;
      expect(bodyRefusal).toMatchObject({
        reason: 'gates',
        gates: ['personal_data'],
        gateDetails: {
          personal_data: expect.stringContaining('record_bodies us-house name'),
        },
      });
      expect(bodyLog.lines.map((line) => line.raw).join('\n')).not.toContain('test@example.test');

      // 5. Bounded local-minutes (`legistar:`) roll_calls.motion_text with a parcel street address
      //    (<= 2% and <= 50 rows) redacts only motion_text while preserving the roll call and keeping
      //    personal_data strict on all published rows.
      const baseRc = us.roll_calls[0];
      expect(baseRc).toBeDefined();
      if (baseRc !== undefined) {
        const cleanRcs = Array.from({ length: 99 }, (_, i) => ({
          ...baseRc,
          source_key: `legistar:minutes-fixture-town-zz-city-council:${String(1000 + i)}`,
          motion_text: `Approve fixture ordinance ${String(i + 1)}`,
        }));
        const dirtyLocalRc = {
          ...baseRc,
          source_key: 'legistar:minutes-fixture-town-zz-city-council:9999',
          motion_text: 'Motion to approve rezoning at 412 Elm Street',
        };
        const filtered = filterPersonalDataRows({
          rows: { ...emptyRows(), roll_calls: [...cleanRcs, dirtyLocalRc] },
          documents: [],
        });
        expect(filtered).toMatchObject({
          kind: 'held_back',
          redactedRollCalls: 1,
          totalRollCalls: 100,
          byFile: { roll_calls: 1 },
          keys: ['roll_calls legistar:minutes-fixture-town-zz-city-council:9999 motion_text'],
        });
        if (filtered.kind === 'held_back') {
          const redacted = filtered.rows.roll_calls.find(
            (rc) => rc.source_key === dirtyLocalRc.source_key,
          );
          expect(redacted?.motion_text).toBe(REDACTED_LOCAL_MOTION_TEXT);
        }
      }
    });
  },
);
