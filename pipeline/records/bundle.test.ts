// The records bundle writer's cases on the memory bucket (the same cases run against the store in
// bundle.int.test.ts, and the person-documents cases in documents.int.test.ts), then the local
// bodies' parts, the review queues, and the local datasets and credits.
import { describe, expect, it } from 'vitest';
import type { DataBucket } from '../lib/bucket.ts';
import type { RecordsBodyEntry } from '../lib/data-files-records.ts';
import { readStageMeta } from '../lib/runner.ts';
import type { RunContext } from '../lib/runner.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import type { FinalRows } from './bundle-assemble.ts';
import { recordsBundleCases } from './bundle-cases.ts';
import { recordsDocumentsBundleCases } from './bundle-documents-cases.ts';
import { MergedPriorOfficeQueueSchema, localDatasets } from './bundle-local.ts';
import { writeScopeOutput } from './bundle-rows.ts';
import type { ScopeQueues } from './bundle-rows.ts';
import {
  bundleContext,
  failedNames,
  keysUnder,
  recordsBundleKeys,
  runBundle,
  writeHome,
} from './bundle-testing.ts';
import {
  encodeRecordsFiles,
  localMeasurePart,
  localMeasureParts,
  readSourcesFile,
  renderRecordsAttribution,
  rowParts,
} from './bundle-write.ts';
import { buildLocalBodies } from './build-local.ts';
import { LOCAL_STAGE, localTagJobs } from './local.ts';
import { readPeopleFacts } from './own-words-people.ts';
import {
  fixtureChecks,
  fixtureDatasets,
  fixtureQuotes,
  fixtureReports,
  fixtureScopeRows,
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
    expect(file('measures', 'ZZ')?.rows).toBe(0);
    expect(file('measure_labels', CITY)?.rows).toBe(1);
    expect(file('roll_calls', CITY)).toMatchObject({
      path: 'roll_calls/legistar_fixture-city.ndjson.gz',
    });
    expect(file('roll_calls', CITY)?.rows).toBe(rows.roll_calls.length);
    // A legistar measure whose client is no local body of bodies.yaml has no part.
    expect(rowParts(rows, new Map(), new Set()).unknown.length).toBeGreaterThan(0);
  });

  it('an empty body part is written', () => {
    const localParts = [CITY];
    const files = encodeRecordsFiles(emptyRows(), {
      scopes: ['NC'],
      bodies: ['nc-house', CITY],
      partOf: rowParts(emptyRows(), new Map(), new Set(localParts)).partOf,
      localParts,
    });
    for (const name of BODY_PART_FILES) {
      for (const body of ['nc-house', CITY]) {
        const found = files.find((entry) => entry.name === name && entry.part === body);
        expect(found, `${name} ${body}`).toMatchObject({
          path: `${name}/${body.replaceAll(':', '_')}.ndjson.gz`,
          rows: 0,
        });
      }
    }
    for (const name of MEASURE_PART_FILES) {
      for (const part of ['NC', CITY]) {
        const found = files.find((entry) => entry.name === name && entry.part === part);
        expect(found?.rows, `${name} ${part}`).toBe(0);
      }
    }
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
