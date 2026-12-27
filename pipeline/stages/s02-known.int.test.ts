import { createHash } from 'node:crypto';
import { join } from 'node:path';
import {
  BDistrictSchema,
  BElectionSchema,
  BGeometrySchema,
  BJurisdictionSchema,
  BOfficeholderSchema,
  BOfficeSchema,
} from '@citizenrun/shared';
import { beforeEach, describe, expect, it } from 'vitest';
import { bucketKeys } from '../lib/bucket.ts';
import type { DataBucket } from '../lib/bucket.ts';
import type { FetchResult, Fetcher } from '../lib/fetch/types.ts';
import { StageFailedSchema, readStageMeta, readStageRows, runStage } from '../lib/runner.ts';
import type { StageModule } from '../lib/runner.ts';
import { CONGRESS_REQUIRED, LEGISLATORS_URL } from '../sources/congress.ts';
import { numberedGeoid } from '../sources/openstates-districts/numbered.ts';
import { OPENSTATES_HEADER } from '../sources/openstates.ts';
import type { TemplateOutput } from '../templates/output.ts';
import { box, exactGeometry } from '../__fixtures__/s04/zz-units.ts';
import { fakeFetcher, fixtureContext } from '../templates/__fixtures__/zz-fake-fetcher.ts';
import type { FakeAnswer } from '../templates/__fixtures__/zz-fake-fetcher.ts';
import { readSavedSample } from '../testing/saved-sample.ts';
import { getTestBucket, resetStorage, testRunId } from '../testing/setup.ts';
import { readConflicts } from '../lib/conflicts.ts';
import { LEGISLATORS_YAML_URL } from '../sources/congress-terms.ts';
import {
  OPENSTATES_PEOPLE_COMMIT_URL,
  OPENSTATES_PEOPLE_TARBALL,
} from '../sources/openstates-executive.ts';
import { buildTarGz } from '../__fixtures__/s09/zz-s09.ts';
import {
  CONGRESS_PAY_HOUSE,
  CONGRESS_PAY_SENATE,
  CONGRESS_TERM_START,
  HOUSE_ELIGIBILITY,
  HOUSE_TERM,
  SENATE_TERM,
} from './federal.ts';
import { S02_KNOWN_FILES, makeS02Known } from './s02-known.ts';
import { KNOWN_FIXTURES, zzDistricts, zzTemplateOutput } from './s02-known.fixtures.ts';

const OPENSTATES_URL = 'https://data.openstates.org/people/current/zz.csv';

function openStatesCsv(header: readonly string[]): string {
  const blank = ','.repeat(OPENSTATES_HEADER.length - 7);
  return [
    header.join(','),
    `ocd-person/zz-1,Fixture Senator One,Democratic,1,upper,Fixture,Senator One${blank}`,
    `ocd-person/zz-2,Fixture Senator Two,Republican,2,upper,Fixture,Senator Two${blank}`,
    `ocd-person/zz-3,Fixture Representative Three,Independent,1,lower,Fixture,Representative Three${blank}`,
    '',
  ].join('\n');
}

const LEGISLATORS_CSV = [
  [...CONGRESS_REQUIRED, 'nickname', 'wikipedia_id'].join(','),
  'Z000001,rep,ZZ,1,,Democrat,Fixture,,Member One,,Fixture Member One,,',
  'Z000002,sen,ZZ,,1,Republican,Fixture,,Member Two,,Fixture Member Two,Fixie,Fixture Member Two',
  '',
].join('\n');

const STATE_ROW = BJurisdictionSchema.parse({
  source_key: 'state:ZZ',
  kind: 'state',
  name: 'Fixture State',
  state: 'ZZ',
  census_id: null,
  parent_key: null,
  population: 5000,
  website: null,
  timezone: null,
  budget_cents: null,
  budget_year: null,
  census_active: null,
  label_lng: null,
  label_lat: null,
  field_meta: {},
});

/** Stage 1's output for ZZ, written through the runner so it has its `_meta.json`. */
const fixtureBase: StageModule = {
  id: 's01-base',
  milestone: 2,
  blockingChecks: [],
  states: () => Promise.resolve(['ZZ']),
  async run(_ctx, _state, opts) {
    return {
      files: [
        await opts.out.writeRows('districts', zzDistricts()),
        await opts.out.writeRows('jurisdictions', [STATE_ROW]),
      ],
      checks: [],
      datasets: {},
    };
  },
};

/** Each constitution URL answered with its saved page. */
async function constitutionPages(): Promise<Record<string, FakeAnswer>> {
  const page = async (name: string): Promise<FakeAnswer> => {
    const { bytes, meta } = await readSavedSample(join(KNOWN_FIXTURES, name));
    return { body: new TextDecoder('utf-8').decode(bytes), contentType: meta.contentType };
  };
  return {
    [HOUSE_TERM.source_url]: await page('constitution-transcript.html'),
    [SENATE_TERM.source_url]: await page('amendments-11-27.html'),
    [CONGRESS_PAY_HOUSE.source_url]: {
      body: '<table><tr><td>Members of the House of Representatives</td><td>174,000</td></tr><tr><td>Delegates to the House of Representatives</td><td>174,000</td></tr></table>',
      contentType: 'text/html; charset=utf-8',
    },
    [CONGRESS_PAY_SENATE.source_url]: {
      body: '<html><body><p>Fixture salary table: 2026 | $174,000 per annum</p></body></html>',
      contentType: 'text/html; charset=utf-8',
    },
  };
}

/** The template test fetcher for pages, with downloads of the two files written to their key. */
function datasetFetcher(
  bucket: DataBucket,
  pages: Readonly<Record<string, FakeAnswer>>,
  files: Readonly<Record<string, string | Uint8Array | Exclude<FetchResult, { kind: 'ok' }>>>,
): Fetcher {
  const pageFetcher = fakeFetcher(bucket, pages);
  return {
    fetch: (req) => pageFetcher.fetch(req),
    stream: () => Promise.reject(new Error('this fixture streams nothing')),
    async download(req, key) {
      const file = files[req.url];
      if (file === undefined) {
        return { kind: 'error', status: null, reason: 'network' };
      }
      if (typeof file !== 'string' && !(file instanceof Uint8Array)) {
        return file;
      }
      const bytes = typeof file === 'string' ? new TextEncoder().encode(file) : file;
      await bucket.putBytes(key, bytes, 'text/csv');
      return {
        kind: 'ok',
        finalUrl: req.url,
        status: 200,
        contentType: 'text/csv; charset=utf-8',
        etag: null,
        lastModified: null,
        sha256: createHash('sha256').update(bytes).digest('hex'),
        bytes: bytes.byteLength,
        cacheKey: key,
      };
    },
  };
}

function context(bucket: DataBucket, fetcher: Fetcher) {
  return fixtureContext({
    bucket,
    fetcher,
    now: new Date('2026-11-21T23:30:00.000Z'),
    runId: testRunId(),
  });
}

const stage = () => makeS02Known({ rulesFor: () => null });

/** Stage 1's output for ZZ with the geometry rows of its two SLDL districts. */
const fixtureBaseWithGeometry: StageModule = {
  ...fixtureBase,
  async run(ctx, state, opts) {
    const result = await fixtureBase.run(ctx, state, opts);
    return {
      ...result,
      files: [
        ...result.files,
        await opts.out.writeRows('geometry', [
          exactGeometry('tiger:sldl:99001', box(-80, 35, -79.5, 35.5)),
          exactGeometry('tiger:sldl:99002', box(-79.5, 35, -79, 35.5)),
        ]),
      ],
    };
  },
};

/** Stage 3's output for ZZ: the fixture template whose House has one floterial district. */
async function floterialTemplate(components: readonly string[]): Promise<TemplateOutput> {
  const out = await zzTemplateOutput();
  return {
    ...out,
    template: {
      ...out.template,
      legislature: out.template.legislature.map((chamber) =>
        chamber.office_type === 'state-house'
          ? {
              ...chamber,
              title: 'State Representative, District {label}',
              seats_per_district: null,
              floterial_districts: [
                {
                  label: 'F1',
                  components: [...components],
                  count: {
                    value: 1,
                    source_url: 'https://example.test/zz/code',
                    quote: 'Fixture text: the floterial district elects one representative.',
                    citation: 'ZZ Fixture Code 41',
                  },
                },
              ],
            }
          : chamber,
      ),
    },
  };
}

function templateStage(output: TemplateOutput): StageModule {
  return {
    id: 's03-templates',
    milestone: 2,
    blockingChecks: [],
    states: () => Promise.resolve(['ZZ']),
    async run(_ctx, _state, opts) {
      return { files: [await opts.out.writeRows('template', [output])], checks: [], datasets: {} };
    },
  };
}

/** A fresh context whose fetcher answers the two files with `openStates` as the Open States CSV. */
async function knownContext(bucket: DataBucket, openStates: string) {
  return context(
    bucket,
    datasetFetcher(bucket, await constitutionPages(), {
      [OPENSTATES_URL]: openStates,
      [LEGISLATORS_URL]: LEGISLATORS_CSV,
    }),
  );
}

async function rowsOf<T>(
  bucket: DataBucket,
  name: string,
  schema: Parameters<typeof readStageRows<T>>[4],
) {
  const rows: T[] = [];
  for await (const row of readStageRows(bucket, 's02-known', 'ZZ', name, schema)) {
    rows.push(row);
  }
  return rows;
}

beforeEach(async () => {
  await resetStorage();
});

describe('stage 2 known bodies', () => {
  it('writes the seven files and _meta.json, then keeps them when the header changes', async () => {
    const { bucket } = await getTestBucket('data');
    const base = await runStage(fixtureBase, context(bucket, fakeFetcher(bucket, {})), ['ZZ'], {
      dryRun: false,
    });
    expect(base.exitCode).toBe(0);

    const pages = await constitutionPages();
    const first = context(
      bucket,
      datasetFetcher(bucket, pages, {
        [OPENSTATES_URL]: openStatesCsv(OPENSTATES_HEADER),
        [LEGISLATORS_URL]: LEGISLATORS_CSV,
      }),
    );
    const known = stage();
    expect(await known.states(first)).toEqual(['ZZ']);
    const done = await runStage(known, first, ['ZZ'], { dryRun: false });
    expect(done.exitCode).toBe(0);

    const meta = await readStageMeta(bucket, 's02-known', 'ZZ');
    expect(meta?.run_id).toBe(first.runId);
    // A state writes every file of the stage but the nation's elector contests.
    expect(meta?.files.map((f) => f.name).sort()).toEqual(
      Object.values(S02_KNOWN_FILES)
        .filter((name) => name !== S02_KNOWN_FILES.electorContests)
        .sort(),
    );
    const check = meta?.checks.find((c) => c.name === 'known');
    expect(check?.passed).toBe(true);
    expect(check?.detail).toContain('legislators=3');
    expect(check?.detail).toContain('members=2');
    expect(check?.detail).toContain('legislator_unmapped=0');
    expect(check?.detail).toContain('federal_elections=5');
    expect(meta?.datasets).toEqual({
      openstates: {
        edition: '2026-11-21',
        downloaded_on: '2026-11-21',
        source_url: OPENSTATES_URL,
      },
      'congress-legislators': {
        edition: '2026-11-21',
        downloaded_on: '2026-11-21',
        source_url: LEGISLATORS_URL,
      },
    });

    const offices = [];
    for await (const row of readStageRows(bucket, 's02-known', 'ZZ', 'offices', BOfficeSchema)) {
      offices.push(row);
    }
    expect(offices.map((o) => o.office_type_id).sort()).toEqual([
      'state-house',
      'state-house',
      'state-senate',
      'state-senate',
      'state-senate',
      'state-senate',
      'us-house',
      'us-house',
      'us-senate',
    ]);
    const house = offices.find((o) => o.office_type_id === 'us-house');
    expect(house).toMatchObject({ pay_kind: 'salary', pay_annual_cents: 17_400_000 });
    expect(house?.field_meta['pay_annual_cents']).toMatchObject({
      source_url: CONGRESS_PAY_HOUSE.source_url,
      confidence: 'medium',
      checked_at: '2026-11-21T23:30:00.000Z',
    });
    expect(house?.field_meta['term_years']).toMatchObject({
      confidence: 'medium',
      checked_at: '2026-11-21T23:30:00.000Z',
    });
    const senate = offices.find((o) => o.office_type_id === 'us-senate');
    expect(senate?.field_meta['term_years']).toMatchObject({ confidence: 'medium' });
    expect(senate?.slug).toBe('zz-fixture-state-u-s-senator-class-1');
    expect(senate).toMatchObject({ pay_kind: 'salary', pay_annual_cents: 17_400_000 });
    expect(senate?.field_meta['pay_annual_cents']).toMatchObject({
      source_url: CONGRESS_PAY_SENATE.source_url,
      confidence: 'medium',
      checked_at: '2026-11-21T23:30:00.000Z',
    });

    const elections = [];
    for await (const row of readStageRows(
      bucket,
      's02-known',
      'ZZ',
      'elections',
      BElectionSchema,
    )) {
      elections.push(row);
    }
    expect(elections.map((e) => [e.office_key, e.election_date])).toEqual([
      ['zz-fixture-state-u-s-representative-congressional-district-1', '2026-11-03'],
      ['zz-fixture-state-u-s-representative-congressional-district-1', '2028-11-07'],
      ['zz-fixture-state-u-s-representative-congressional-district-2', '2026-11-03'],
      ['zz-fixture-state-u-s-representative-congressional-district-2', '2028-11-07'],
      ['zz-fixture-state-u-s-senator-class-1', '2030-11-05'],
    ]);

    const renamed = OPENSTATES_HEADER.map((name) =>
      name === 'current_district' ? 'district' : name,
    );
    const second = context(
      bucket,
      datasetFetcher(bucket, pages, {
        [OPENSTATES_URL]: openStatesCsv(renamed),
        [LEGISLATORS_URL]: LEGISLATORS_CSV,
      }),
    );
    const failed = await runStage(stage(), second, ['ZZ'], { dryRun: false });
    expect(failed.exitCode).toBe(1);
    expect(failed.summaries[0]?.failedChecks).toEqual(['openstates_header']);
    const record = await bucket.getJson(
      bucketKeys.stageFailed('s02-known', 'ZZ', second.runId),
      StageFailedSchema,
    );
    expect(record?.checks).toEqual([
      { name: 'openstates_header', passed: false, detail: 'missing=current_district' },
    ]);
    const kept = await readStageMeta(bucket, 's02-known', 'ZZ');
    expect(kept?.run_id).toBe(first.runId);
    let rows = 0;
    for await (const row of readStageRows(bucket, 's02-known', 'ZZ', 'offices', BOfficeSchema)) {
      expect(row.jurisdiction_key).toBe('state:ZZ');
      rows += 1;
    }
    expect(rows).toBe(offices.length);
  });

  it('a floterial error fails the state and keeps its last good output', async () => {
    const { bucket } = await getTestBucket('data');
    const setup = context(bucket, fakeFetcher(bucket, {}));
    expect(
      (await runStage(fixtureBaseWithGeometry, setup, ['ZZ'], { dryRun: false })).exitCode,
    ).toBe(0);
    await runStage(templateStage(await floterialTemplate(['1', '2'])), setup, ['ZZ'], {
      dryRun: false,
    });

    const first = await knownContext(bucket, openStatesCsv(OPENSTATES_HEADER));
    expect((await runStage(stage(), first, ['ZZ'], { dryRun: false })).exitCode).toBe(0);
    const districts = await rowsOf(bucket, 'districts', BDistrictSchema);
    const geometry = await rowsOf(bucket, 'geometry', BGeometrySchema);
    expect(districts.map((d) => [d.source_key, d.population, d.geometry_quality])).toEqual([
      ['sldl_union:ZZ:f1', 2001 + 2002, 'exact'],
    ]);
    expect(geometry.map((g) => g.source_key)).toEqual(['sldl_union:ZZ:f1']);
    expect(districts[0]?.geom_hash).toBe(geometry[0]?.geom_hash);
    const firstMeta = await readStageMeta(bucket, 's02-known', 'ZZ');
    expect(firstMeta?.checks.find((c) => c.name === 'floterial_districts')).toMatchObject({
      passed: true,
      detail: 'districts=1',
    });

    await runStage(templateStage(await floterialTemplate(['1', '9'])), setup, ['ZZ'], {
      dryRun: false,
    });
    const second = await knownContext(bucket, openStatesCsv(OPENSTATES_HEADER));
    const failed = await runStage(stage(), second, ['ZZ'], { dryRun: false });
    expect(failed.exitCode).toBe(1);
    expect(failed.summaries[0]?.failedChecks).toEqual(['floterial_districts']);
    const record = await bucket.getJson(
      bucketKeys.stageFailed('s02-known', 'ZZ', second.runId),
      StageFailedSchema,
    );
    expect(record?.checks).toEqual([
      { name: 'floterial_districts', passed: false, detail: 'floterial_component_unknown:9' },
    ]);
    expect((await readStageMeta(bucket, 's02-known', 'ZZ'))?.run_id).toBe(first.runId);
    expect(await rowsOf(bucket, 'districts', BDistrictSchema)).toEqual(districts);
    expect(await rowsOf(bucket, 'geometry', BGeometrySchema)).toEqual(geometry);
  });

  it("a mapper's sldl_union key links the floterial representative", async () => {
    const { bucket } = await getTestBucket('data');
    const setup = context(bucket, fakeFetcher(bucket, {}));
    await runStage(fixtureBaseWithGeometry, setup, ['ZZ'], { dryRun: false });
    await runStage(templateStage(await floterialTemplate(['1', '2'])), setup, ['ZZ'], {
      dryRun: false,
    });
    const blank = ','.repeat(OPENSTATES_HEADER.length - 7);
    const csv = [
      OPENSTATES_HEADER.join(','),
      `ocd-person/zz-9,Fixture Representative Nine,Democratic,F1,lower,Fixture,Representative Nine${blank}`,
      '',
    ].join('\n');
    const known = makeS02Known({
      rulesFor: () => null,
      mapperFor: (_state, stateFips) => (_chamber, label) =>
        label === 'F1' ? 'sldl_union:ZZ:f1' : numberedGeoid(stateFips, label),
    });
    const ctx = await knownContext(bucket, csv);
    expect((await runStage(known, ctx, ['ZZ'], { dryRun: false })).exitCode).toBe(0);

    const offices = await rowsOf(bucket, 'offices', BOfficeSchema);
    const floterial = offices.filter((o) => o.district_key === 'sldl_union:ZZ:f1');
    expect(floterial.map((o) => [o.office_type_id, o.seats])).toEqual([['state-house', 1]]);
    const holders = await rowsOf(bucket, 'officeholders', BOfficeholderSchema);
    const onFloterial = holders.filter((h) => h.office_key === floterial[0]?.slug);
    expect(onFloterial.map((h) => h.person_key)).toEqual(['openstates:ocd-person/zz-9']);
    const meta = await readStageMeta(bucket, 's02-known', 'ZZ');
    expect(meta?.checks.find((c) => c.name === 'known')?.detail).toContain('legislator_unmapped=0');
  });

  it('a file the fetcher cannot get fails dataset_unavailable', async () => {
    const { bucket } = await getTestBucket('data');
    await runStage(fixtureBase, context(bucket, fakeFetcher(bucket, {})), ['ZZ'], {
      dryRun: false,
    });
    const ctx = context(
      bucket,
      datasetFetcher(bucket, await constitutionPages(), {
        [OPENSTATES_URL]: { kind: 'disallowed', reason: 'blocked_host' },
        [LEGISLATORS_URL]: LEGISLATORS_CSV,
      }),
    );
    const result = await runStage(stage(), ctx, ['ZZ'], { dryRun: false });
    expect(result.exitCode).toBe(1);
    expect(result.summaries[0]?.failedChecks).toEqual(['dataset_unavailable:openstates']);
    expect(await readStageMeta(bucket, 's02-known', 'ZZ')).toBeNull();
  });

  it('the stage output parses with the new officeholder rows and lists its conflicts', async () => {
    const { bucket } = await getTestBucket('data');
    await runStage(fixtureBase, context(bucket, fakeFetcher(bucket, {})), ['ZZ'], {
      dryRun: false,
    });
    const blank = ','.repeat(OPENSTATES_HEADER.length - 7);
    const legislatorId = 'ocd-person/00000000-0000-4000-8000-0000000000a1';
    const openStates = [
      OPENSTATES_HEADER.join(','),
      `${legislatorId},Fixture Senator One,Democratic,1,upper,Fixture,Senator One${blank}`,
      '',
    ].join('\n');
    const termsYaml = [
      '- id:',
      '    bioguide: Z000001',
      '  terms:',
      '  - type: rep',
      "    start: '2023-01-03'",
      "    end: '2025-01-03'",
      '    state: ZZ',
      '    district: 1',
      '  - type: rep',
      "    start: '2025-01-03'",
      "    end: '2027-01-03'",
      '    state: ZZ',
      '    district: 1',
      '- id:',
      '    bioguide: Z000002',
      '  terms:',
      '  - type: sen',
      "    start: '2025-01-03'",
      "    end: '2026-12-15'",
      '    state: ZZ',
      '    class: 1',
      '',
    ].join('\n');
    const commit = '0'.repeat(40);
    const tarball = buildTarGz(
      [
        {
          path: `people-${commit}/data/zz/legislature/${legislatorId.slice('ocd-person/'.length)}.yml`,
          body: [
            `id: ${legislatorId}`,
            'roles:',
            '- start_date: 2023-01-01',
            '  type: upper',
            "  district: '1'",
            '',
          ].join('\n'),
          pathBy: 'pax',
        },
      ],
      { comment: commit },
    );
    const ctx = context(
      bucket,
      datasetFetcher(
        bucket,
        {
          ...(await constitutionPages()),
          [OPENSTATES_PEOPLE_COMMIT_URL]: {
            body: JSON.stringify({ sha: commit }),
            contentType: 'application/json',
          },
        },
        {
          [OPENSTATES_URL]: openStates,
          [LEGISLATORS_URL]: LEGISLATORS_CSV,
          [LEGISLATORS_YAML_URL]: termsYaml,
          [OPENSTATES_PEOPLE_TARBALL]: tarball,
        },
      ),
    );
    const done = await runStage(stage(), ctx, ['ZZ'], { dryRun: false });
    expect(done.exitCode).toBe(0);

    const holders = await rowsOf(bucket, S02_KNOWN_FILES.officeholders, BOfficeholderSchema);
    const byPerson = new Map(holders.map((h) => [h.person_key, h]));
    expect(byPerson.get('bioguide:Z000001')).toMatchObject({
      since: '2023-01-03',
      term_end: '2027-01-03',
      field_meta: {
        term_end: { confidence: 'high', second_source_url: CONGRESS_TERM_START.source_url },
      },
    });
    expect(byPerson.get('bioguide:Z000002')).toMatchObject({
      since: '2025-01-03',
      term_end: '2026-12-15',
      field_meta: { term_end: { confidence: 'medium' } },
    });
    expect(byPerson.get(`openstates:${legislatorId}`)).toMatchObject({
      since: '2023-01-01',
      term_end: null,
      field_meta: { since: { confidence: 'medium' } },
    });
    for (const holder of holders) {
      expect(holder.source_key.endsWith('|')).toBe(true);
    }

    const conflicts = await readConflicts(ctx, 'ZZ');
    expect(conflicts.map((row) => [row.stage, row.row_key, row.field, row.chosen.value])).toEqual([
      ['s02-known', byPerson.get('bioguide:Z000002')?.source_key, 'term_end', '2026-12-15'],
    ]);
    expect(conflicts[0]?.others.map((other) => other.value)).toEqual(['2031-01-03']);

    const offices = await rowsOf(bucket, S02_KNOWN_FILES.offices, BOfficeSchema);
    const house = offices.find((o) => o.office_type_id === 'us-house');
    expect(house?.eligibility?.map((item) => [item.kind, item.quote, item.confidence])).toEqual(
      HOUSE_ELIGIBILITY.map((item) => [item.kind, item.quote, 'medium']),
    );
    const meta = await readStageMeta(bucket, 's02-known', 'ZZ');
    expect(meta?.datasets['congress-legislators-terms']).toMatchObject({
      edition: '2026-11-21',
      source_url: LEGISLATORS_YAML_URL,
    });
    expect(meta?.datasets['openstates-people']).toMatchObject({ edition: commit });
    expect(meta?.checks.find((c) => c.name === 'known')?.detail).toContain(
      'holders_term_end_conflict=1',
    );

    // A later run with no disagreement replaces the list with an empty one.
    const resolved = context(
      bucket,
      datasetFetcher(bucket, await constitutionPages(), {
        [OPENSTATES_URL]: openStates,
        [LEGISLATORS_URL]: LEGISLATORS_CSV,
        [LEGISLATORS_YAML_URL]: termsYaml.replace("end: '2026-12-15'", "end: '2031-01-03'"),
      }),
    );
    expect((await runStage(stage(), resolved, ['ZZ'], { dryRun: false })).exitCode).toBe(0);
    expect(await bucket.head(bucketKeys.conflictsReport('s02-known', 'ZZ'))).not.toBeNull();
    expect(await readConflicts(resolved, 'ZZ')).toEqual([]);
  });

  it('a holder file the fetcher cannot get leaves the dates null and the state loaded', async () => {
    const { bucket } = await getTestBucket('data');
    await runStage(fixtureBase, context(bucket, fakeFetcher(bucket, {})), ['ZZ'], {
      dryRun: false,
    });
    const ctx = await knownContext(bucket, openStatesCsv(OPENSTATES_HEADER));
    const done = await runStage(stage(), ctx, ['ZZ'], { dryRun: false });
    expect(done.exitCode).toBe(0);
    const meta = await readStageMeta(bucket, 's02-known', 'ZZ');
    expect(
      meta?.checks.filter((c) => c.name.startsWith('holder_dates:')).map((c) => [c.name, c.passed]),
    ).toEqual([
      ['holder_dates:congress-legislators-terms', false],
      ['holder_dates:openstates-people', false],
      ['holder_dates:house-clerk-members', false],
    ]);
    const holders = await rowsOf(bucket, S02_KNOWN_FILES.officeholders, BOfficeholderSchema);
    // `since` is the file's fact alone; a seat's term end still follows from the cited rule.
    expect(holders.every((h) => h.since === null)).toBe(true);
    const member = holders.find((h) => h.person_key === 'bioguide:Z000001');
    expect(member).toMatchObject({
      term_end: '2027-01-03',
      field_meta: {
        term_end: { confidence: 'medium', rule_citation: CONGRESS_TERM_START.citation },
      },
    });
    expect(
      holders.filter((h) => h.person_key.startsWith('openstates:')).map((h) => h.term_end),
    ).toEqual([null, null, null]);
    // A state that never disagreed leaves no conflicts file.
    expect(await bucket.head(bucketKeys.conflictsReport('s02-known', 'ZZ'))).toBeNull();
    expect(await readConflicts(ctx, 'ZZ')).toEqual([]);
  });
});
