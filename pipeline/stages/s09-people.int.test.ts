import { createHash } from 'node:crypto';
import {
  BGivenNameAliasSchema,
  BOfficeholderSchema,
  BPersonAliasSchema,
  BPersonSchema,
  BResultSchema,
  personSlug,
} from '@citizenrun/shared';
import type { BPerson } from '@citizenrun/shared';
import sharp from 'sharp';
import { beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { bucketKeys } from '../lib/bucket.ts';
import type { DataBucket } from '../lib/bucket.ts';
import { readConflicts } from '../lib/conflicts.ts';
import type { FetchRequest } from '../lib/fetch/types.ts';
import { StageFailedSchema, readStageMeta, readStageRows, runStage } from '../lib/runner.ts';
import type { StageId, StageModule } from '../lib/runner.ts';
import { storedZip } from '../lib/zip.fixtures.ts';
import { LEGISLATORS_URL } from '../sources/congress.ts';
import { WEBALL_COLUMNS, weballFile } from '../sources/fec.ts';
import {
  OPENSTATES_PEOPLE_COMMIT_URL,
  OPENSTATES_PEOPLE_TARBALL,
} from '../sources/openstates-executive.ts';
import { getTestBucket, resetStorage, testRunId } from '../testing/setup.ts';
import {
  buildTarGz,
  saved,
  s09Context,
  scriptFetcher,
  zzExecutiveYaml,
  zzStatewideRef,
  zzTemplateOutput,
  zzText,
} from '../__fixtures__/s09/zz-s09.ts';
import type { Answer } from '../__fixtures__/s09/zz-s09.ts';
import { PartyLabelRowSchema } from './people/party.ts';
import { S09_FILES, makeS09People } from './s09-people.ts';
import { OFFICE_REFS_FILE, OfficeRefRowSchema } from './shared/office-ref.ts';
import { PERSON_SOURCES_FILE } from './shared/person-source.ts';

const COMMIT = '6c96e49451833e745fb4f529bb631fa04ae1148a';
const THUMB =
  'https://upload.wikimedia.org/wikipedia/commons/thumb/0/0f/Fixture_Senator_official_portrait.jpg/640px-Fixture_Senator_official_portrait.jpg';
const GOVERNOR_KEY = 'openstates:ocd-person/00000000-0000-4000-8000-000000000001';

function person(
  key: string,
  name: string,
  first: string,
  last: string,
  extra: Partial<BPerson> = {},
): BPerson {
  return BPersonSchema.parse({
    source_key: key,
    slug: personSlug(name, key),
    name,
    first_name: first,
    middle_name: null,
    last_name: last,
    suffix: null,
    party: null,
    photo: null,
    website: null,
    roster_only: false,
    origin: { created_by: 'bundle', key, datasets: ['congress-legislators'] },
    ...extra,
  });
}

/** A stage module that writes the given files for ZZ, to stand in for an earlier stage's output. */
function writer(
  id: StageId,
  files: Record<string, readonly Record<string, unknown>[]>,
): StageModule {
  return {
    id,
    milestone: 2,
    blockingChecks: [],
    states: () => Promise.resolve(['ZZ']),
    async run(_ctx, _state, opts) {
      const written = [];
      for (const [name, rows] of Object.entries(files)) {
        written.push(await opts.out.writeRows(name, rows));
      }
      return { files: written, checks: [], datasets: {} };
    },
  };
}

async function seedInputs(bucket: DataBucket): Promise<void> {
  const ctx = s09Context(
    bucket,
    scriptFetcher(bucket, () => undefined),
    { runId: testRunId() },
  );
  const senator = person('bioguide:Z000001', 'Fixture Q. Senator', 'Fixture', 'Senator');
  const director = person(
    'irs990:990000001:fixture director',
    'Fixture Director',
    'Fixture',
    'Director',
    {
      roster_only: true,
      origin: {
        created_by: 'bundle',
        key: 'irs990:990000001:fixture director',
        datasets: ['irs990'],
      },
    },
  );
  const stages: StageModule[] = [
    writer('s02-known', {
      people: [senator],
      [PERSON_SOURCES_FILE]: [
        {
          person_key: senator.source_key,
          bioguide: 'Z000001',
          wikipedia_urls: ['https://en.wikipedia.org/wiki/Fixture_Senator'],
          wikidata_qid: null,
          nickname_alias: 'Fix Senator',
        },
      ],
    }),
    writer('s02-coops', { people: [director] }),
    writer('s03-templates', { template: [await zzTemplateOutput()] }),
    writer('s04-expand', {
      [OFFICE_REFS_FILE]: [
        zzStatewideRef('governor', 'governor'),
        zzStatewideRef('treasurer', 'state-treasurer'),
      ],
    }),
  ];
  for (const stage of stages) {
    const result = await runStage(stage, ctx, ['ZZ'], { dryRun: false });
    expect(result.exitCode).toBe(0);
  }
}

async function script(): Promise<(req: FetchRequest) => Answer | undefined> {
  const portrait = (await saved('portrait.jpg')).bytes;
  const json = (body: string): Answer => ({ body, contentType: 'application/json' });
  const pageImages = await zzText('zz-wikipedia-pageimages.json');
  const commons = await zzText('zz-commons-senate-portrait.json');
  const holders = await zzText('zz-wikidata-holders.json');
  const tarball = buildTarGz(
    [
      {
        path: `people-${COMMIT}/data/zz/executive/Fixture-Governor-Person.yml`,
        body: zzExecutiveYaml({
          id: '00000000-0000-4000-8000-000000000001',
          name: 'Fixture Governor Person',
          given: 'Fixture',
          family: 'Person',
          role: 'governor',
          start: '2025-01-01',
        }),
      },
    ],
    { comment: COMMIT },
  );
  const excerpt = await saved('names-excerpt.csv');
  return (req) => {
    const host = new URL(req.url).hostname;
    if (req.url === OPENSTATES_PEOPLE_COMMIT_URL) return json(JSON.stringify({ sha: COMMIT }));
    if (req.url === OPENSTATES_PEOPLE_TARBALL)
      return { body: tarball, contentType: 'application/x-gzip' };
    if (host === 'en.wikipedia.org') return json(pageImages);
    if (host === 'commons.wikimedia.org') return json(commons);
    if (host === 'query.wikidata.org')
      return { body: holders, contentType: 'application/sparql-results+json' };
    if (req.url === THUMB) return { body: portrait, contentType: 'image/jpeg' };
    if (req.url === excerpt.meta.url)
      return { body: excerpt.bytes, contentType: 'text/plain; charset=utf-8' };
    return undefined;
  };
}

const LEGISLATOR_KEY = 'openstates:ocd-person/00000000-0000-4000-8000-0000000000a1';
const HOUSE_OFFICE = 'zz-state-house-district-7';
const MEDSL_DOI = 'https://doi.org/10.7910/DVN/FIXTURE';

/** The party sources (A6) for the party case: an invented member's CSV row and FEC line, and the tarball with a legislator's person file. */
function partyAnswers(fecParty = 'IND'): (req: FetchRequest) => Answer | undefined {
  const csv = [
    'bioguide_id,type,state,district,senate_class,party,first_name,middle_name,last_name,suffix,full_name,fec_ids',
    'Z000001,sen,ZZ,,1,Democrat,Fixture,Q.,Senator,,Fixture Q. Senator,S6ZZ00001',
    '',
  ].join('\n');
  const values: Partial<Record<(typeof WEBALL_COLUMNS)[number], string>> = {
    CAND_ID: 'S6ZZ00001',
    CAND_NAME: 'SENATOR, FIXTURE',
    CAND_ICI: 'I',
    CAND_PTY_AFFILIATION: fecParty,
    CAND_OFFICE_ST: 'ZZ',
    CAND_OFFICE_DISTRICT: '00',
    CVG_END_DT: '09/30/2026',
  };
  const line = WEBALL_COLUMNS.map((column) => values[column] ?? '0').join('|');
  const zip = (name: string, text: string): Answer => ({
    body: storedZip([{ name, data: new TextEncoder().encode(text) }]),
    contentType: 'application/zip',
  });
  const tarball = buildTarGz(
    [
      {
        path: `people-${COMMIT}/data/zz/executive/Fixture-Governor-Person.yml`,
        body: zzExecutiveYaml({
          id: '00000000-0000-4000-8000-000000000001',
          name: 'Fixture Governor Person',
          given: 'Fixture',
          family: 'Person',
          role: 'governor',
          start: '2025-01-01',
        }),
      },
      {
        path: `people-${COMMIT}/data/zz/legislature/Fixture-Ada-Legislator.yml`,
        body: [
          'id: ocd-person/00000000-0000-4000-8000-0000000000a1',
          'name: Fixture Ada Legislator',
          'party:',
          '  - name: Democratic',
          "    end_date: '2020-01-01'",
          '  - name: Republican',
          'roles:',
          '  - type: lower',
          "    district: '7'",
          "    start_date: '2025-01-08'",
          '',
        ].join('\n'),
      },
    ],
    { comment: COMMIT },
  );
  return (req) => {
    if (req.url === OPENSTATES_PEOPLE_TARBALL)
      return { body: tarball, contentType: 'application/x-gzip' };
    if (req.url === LEGISLATORS_URL) return { body: csv, contentType: 'text/csv' };
    if (req.url === weballFile(2026).url) return zip('weball26.txt', `${line}\n`);
    if (req.url === weballFile(2024).url) return zip('weball24.txt', '');
    return undefined;
  };
}

async function rows<T>(
  bucket: DataBucket,
  state: string,
  name: string,
  schema: z.ZodType<T>,
): Promise<T[]> {
  const out: T[] = [];
  for await (const row of readStageRows(bucket, 's09-people', state, name, schema)) {
    out.push(row);
  }
  return out;
}

const AssetRowSchema = z.strictObject({
  path: z.string(),
  sha256: z.string(),
  bytes: z.int(),
  width: z.int(),
  height: z.int(),
  content_type: z.literal('image/jpeg'),
});

beforeEach(async () => {
  await resetStorage();
});

describe('stage 9', () => {
  it("run('ZZ') writes the four files, the photo and the checks", async () => {
    const { bucket } = await getTestBucket('data');
    await seedInputs(bucket);
    const fetcher = scriptFetcher(bucket, await script());
    const ctx = s09Context(bucket, fetcher, { runId: testRunId() });
    const module = makeS09People({
      fecApiKey: () => null,
      nicknamesUrl: () => Promise.reject(new Error('not read for a state')),
    });
    const result = await runStage(module, ctx, ['ZZ'], { dryRun: false });
    expect(result.exitCode).toBe(0);

    const meta = await readStageMeta(bucket, 's09-people', 'ZZ');
    expect(meta?.files.map((file) => file.name)).toEqual([
      S09_FILES.people,
      S09_FILES.personAliases,
      S09_FILES.officeholders,
      S09_FILES.legislativeCommittees,
      S09_FILES.committeeMemberships,
      S09_FILES.assets,
      S09_FILES.partyLabels,
    ]);
    // The FEC and congress-legislators files are not served: the party step says so and goes on.
    expect(
      meta?.checks.find((check) => check.name === 'party_source:congress-legislators')?.passed,
    ).toBe(false);
    expect(meta?.checks.find((check) => check.name === 'photos')?.detail).toBe(
      'step1=0 step2=0 step3=1 reused=0 none=2 missing=1 no_page_image=2',
    );
    expect(meta?.checks.find((check) => check.name === 'holders')?.detail).toMatch(
      /^statewide=2 wikidata_ambiguous=0 executives=1 /,
    );
    expect(meta?.datasets).toMatchObject({
      'openstates-people': { edition: COMMIT, source_url: OPENSTATES_PEOPLE_TARBALL },
      wikidata: { edition: '2026-11-26', source_url: 'https://query.wikidata.org/' },
    });
    // No Congress.gov request is made without the key.
    expect(fetcher.requests.some((r) => new URL(r.req.url).hostname === 'api.congress.gov')).toBe(
      false,
    );

    const people = await rows(bucket, 'ZZ', S09_FILES.people, BPersonSchema);
    expect(people.map((p) => p.source_key)).toEqual([
      'bioguide:Z000001',
      'irs990:990000001:fixture director',
      GOVERNOR_KEY,
      'wikidata:Q99999002',
    ]);
    const senator = people[0];
    expect(senator?.photo).toMatchObject({ width: 320, height: 391, license: 'LicenseRef-PD' });
    expect(people.slice(1).every((p) => p.photo === null)).toBe(true);

    const assets = await rows(bucket, 'ZZ', S09_FILES.assets, AssetRowSchema);
    expect(assets).toHaveLength(1);
    const asset = assets[0];
    expect(asset?.path).toBe(`assets/photos/${asset?.sha256 ?? ''}.jpg`);
    expect(senator?.photo?.asset).toBe(`../../${asset?.path ?? ''}`);
    const stored = await bucket.getBytes(asset?.path ?? '');
    expect(stored).not.toBeNull();
    const bytes = stored ?? new Uint8Array();
    expect(createHash('sha256').update(bytes).digest('hex')).toBe(asset?.sha256);
    expect(asset).toMatchObject({
      bytes: bytes.byteLength,
      width: 320,
      height: 391,
      content_type: 'image/jpeg',
    });
    expect((await sharp(bytes).metadata()).width).toBe(320);

    const holders = await rows(bucket, 'ZZ', S09_FILES.officeholders, BOfficeholderSchema);
    expect(holders.map((row) => row.source_key)).toEqual([
      `zz-governor|${GOVERNOR_KEY}|`,
      'zz-treasurer|wikidata:Q99999002|',
    ]);
    const aliases = await rows(bucket, 'ZZ', S09_FILES.personAliases, BPersonAliasSchema);
    expect(aliases.filter((a) => a.person_key === 'bioguide:Z000001').map((a) => a.alias)).toEqual([
      'Fix Senator',
      'Fixture Q. Senator',
      'Fixture Senator',
    ]);

    // A second run finds the same Commons file and keeps the photo with no image request.
    const again = scriptFetcher(bucket, await script());
    const second = await runStage(
      module,
      s09Context(bucket, again, { runId: testRunId() }),
      ['ZZ'],
      {
        dryRun: false,
      },
    );
    expect(second.exitCode).toBe(0);
    expect(again.requests.some((r) => r.req.url === THUMB)).toBe(false);
    const kept = await rows(bucket, 'ZZ', S09_FILES.people, BPersonSchema);
    expect(kept[0]?.photo).toEqual(senator?.photo);
    expect((await readStageMeta(bucket, 's09-people', 'ZZ'))?.checks[0]?.detail).toBe(
      'step1=0 step2=0 step3=0 reused=1 none=2 missing=1 no_page_image=2',
    );
  });

  it("run('ZZ') with stage 6 holders writes the roster people, officeholders and aliases and the holders check", async () => {
    const { bucket } = await getTestBucket('data');
    await seedInputs(bucket);
    const commission = 'zz-fixture-county-board-of-commissioners';
    const local = OfficeRefRowSchema.parse({
      ...zzStatewideRef('county-commission', 'county-commission', 3),
      slug: commission,
      identity: `census:990001|${commission}|census:990001`,
      template_key: null,
      jurisdiction_key: 'census:990001',
      jurisdiction_kind: 'county',
      district_key: 'tiger:county:99001',
      partisan: false,
    });
    const holder = (office: string, name: string, kind: 'page' | 'scanned' = 'page') => ({
      office_key: office,
      name,
      unit_sha256: 'a'.repeat(64),
      url: 'https://example.test/zz/roster',
      quote: 'Fixture roster quote.',
      evidence_kind: kind,
      checked_at: '2026-11-20T00:00:00.000Z',
    });
    const seedCtx = s09Context(
      bucket,
      scriptFetcher(bucket, () => undefined),
      { runId: testRunId() },
    );
    for (const stage of [
      writer('s04-expand', {
        [OFFICE_REFS_FILE]: [
          zzStatewideRef('governor', 'governor'),
          zzStatewideRef('treasurer', 'state-treasurer'),
          local,
        ],
      }),
      writer('s06-extract', {
        facts: [],
        notices: [],
        holders: [
          holder(commission, 'Fixture Ann Alder'),
          holder(commission, 'Fixture Ben Birch'),
          holder(commission, 'Fixture Cal Cedar', 'scanned'),
          holder('zz-treasurer', 'Fixture Pat Treasurer'),
          holder('zz-governor', 'Fixture Other Governor'),
        ],
      }),
    ]) {
      expect((await runStage(stage, seedCtx, ['ZZ'], { dryRun: false })).exitCode).toBe(0);
    }
    const fetcher = scriptFetcher(bucket, await script());
    const ctx = s09Context(bucket, fetcher, { runId: testRunId() });
    const module = makeS09People({
      fecApiKey: () => null,
      nicknamesUrl: () => Promise.reject(new Error('not read for a state')),
    });
    expect(await module.states(ctx)).toEqual(['ZZ', 'US']);
    const result = await runStage(module, ctx, ['ZZ'], { dryRun: false });
    expect(result.exitCode).toBe(0);

    const alder = `roster:${commission}:fixture alder`;
    const birch = `roster:${commission}:fixture birch`;
    const people = await rows(bucket, 'ZZ', S09_FILES.people, BPersonSchema);
    expect(people.map((p) => p.source_key)).toEqual([
      'bioguide:Z000001',
      'irs990:990000001:fixture director',
      GOVERNOR_KEY,
      alder,
      birch,
      'wikidata:Q99999002',
    ]);
    expect(people.find((p) => p.source_key === alder)).toMatchObject({
      name: 'Fixture Ann Alder',
      photo: null,
      origin: { created_by: 'bundle', key: alder, datasets: ['crawl'] },
    });
    const holders = await rows(bucket, 'ZZ', S09_FILES.officeholders, BOfficeholderSchema);
    expect(holders.map((row) => row.source_key)).toEqual([
      `${commission}|${alder}|`,
      `${commission}|${birch}|`,
      `zz-governor|${GOVERNOR_KEY}|`,
      'zz-treasurer|wikidata:Q99999002|',
    ]);
    const aliases = await rows(bucket, 'ZZ', S09_FILES.personAliases, BPersonAliasSchema);
    expect(aliases.filter((a) => a.person_key === alder).map((a) => a.alias)).toEqual([
      'Fixture Alder',
      'Fixture Ann Alder',
    ]);
    const meta = await readStageMeta(bucket, 's09-people', 'ZZ');
    expect(meta?.checks.find((check) => check.name === 'holders')?.detail).toBe(
      'statewide=2 wikidata_ambiguous=0 executives=1 executive_ambiguous=0 wikidata=1 ' +
        'wikidata_failed=0 roster_local=2 roster_statewide=0 roster_confirmed=1 ' +
        'roster_mismatch=1 roster_ambiguous=0 holder_scanned=1 holder_unnamed=0 ' +
        'holder_dataset_office=0 holder_personal=0 holder_office_unknown=0 ' +
        'photo_terms_unsupported=0',
    );
    // Roster people are no photo candidates: the photos check is the same as without them.
    expect(meta?.checks.find((check) => check.name === 'photos')?.detail).toBe(
      'step1=0 step2=0 step3=1 reused=0 none=2 missing=1 no_page_image=2',
    );
  });

  it("run('ZZ') resolves each holder's party from its sources, with proof, labels and conflicts", async () => {
    const { bucket } = await getTestBucket('data');
    await seedInputs(bucket);
    const senator = person('bioguide:Z000001', 'Fixture Q. Senator', 'Fixture', 'Senator', {
      party: 'democratic',
    });
    const legislator = person(LEGISLATOR_KEY, 'Fixture Ada Legislator', 'Ada', 'Legislator', {
      party: 'republican',
      origin: { created_by: 'bundle', key: LEGISLATOR_KEY, datasets: ['openstates'] },
    });
    const holder = (office: string, key: string, since: string) =>
      BOfficeholderSchema.parse({
        source_key: `${office}|${key}|`,
        office_key: office,
        person_key: key,
        seat_label: null,
        since,
        until: null,
        seat_up_next: null,
        term_limited: null,
        not_running: null,
        cash_on_hand_cents: null,
        cash_as_of: null,
        cash_source_url: null,
      });
    const result = BResultSchema.parse({
      source_key: `${HOUSE_OFFICE}|2024-11-05|general|`,
      office_key: HOUSE_OFFICE,
      election_key: null,
      election_date: '2024-11-05',
      kind: 'general',
      party: null,
      turnout_class: 'presidential_general',
      total_votes: 1000,
      winner_votes: 600,
      margin_votes: 200,
      contested: true,
      candidates: [
        { name: 'ADA LEGISLATOR', party: 'republican', votes: 600, winner: true },
        { name: 'FIXTURE OTHER', party: 'democratic', votes: 400, winner: false },
      ],
      certified: true,
      source_url: MEDSL_DOI,
      checked_at: '2026-11-20T00:00:00.000Z',
    });
    const seedCtx = s09Context(
      bucket,
      scriptFetcher(bucket, () => undefined),
      { runId: testRunId() },
    );
    for (const stage of [
      writer('s02-known', {
        people: [senator, legislator],
        officeholders: [
          holder('zz-us-senate-class-1', senator.source_key, '2025-01-03'),
          holder(HOUSE_OFFICE, LEGISLATOR_KEY, '2025-01-08'),
        ],
        [PERSON_SOURCES_FILE]: [],
      }),
      writer('s07-results', { results: [result] }),
    ]) {
      expect((await runStage(stage, seedCtx, ['ZZ'], { dryRun: false })).exitCode).toBe(0);
    }

    const base = await script();
    const partyFiles = partyAnswers();
    const fetcher = scriptFetcher(bucket, (req) => partyFiles(req) ?? base(req));
    const ctx = s09Context(bucket, fetcher, { runId: testRunId() });
    const module = makeS09People({
      fecApiKey: () => null,
      nicknamesUrl: () => Promise.reject(new Error('not read for a state')),
    });
    const run = await runStage(module, ctx, ['ZZ'], { dryRun: false });
    expect(run.exitCode).toBe(0);

    const people = await rows(bucket, 'ZZ', S09_FILES.people, BPersonSchema);
    for (const row of people) {
      expect(row.party === null).toBe(row.field_meta.party === undefined);
    }
    const byKey = new Map(people.map((row) => [row.source_key, row]));
    // Two publishers disagree: the newer one wins at medium, the FEC's value stays in the proof.
    expect(byKey.get('bioguide:Z000001')).toMatchObject({
      party: 'democratic',
      field_meta: {
        party: {
          confidence: 'medium',
          source_url: LEGISLATORS_URL,
          quote: 'Z000001, party Democrat',
          conflict: [
            {
              value: 'independent',
              source_url: weballFile(2026).url,
              quote: 'S6ZZ00001, CAND_PTY_AFFILIATION IND',
            },
          ],
        },
      },
    });
    // Open States (its CSV and its person file, one source) and MEDSL agree: high.
    expect(byKey.get(LEGISLATOR_KEY)).toMatchObject({
      party: 'republican',
      field_meta: { party: { confidence: 'high', second_source_url: MEDSL_DOI } },
    });
    expect(byKey.get(GOVERNOR_KEY)).toMatchObject({
      party: 'democratic',
      field_meta: { party: { confidence: 'medium' } },
    });
    expect(byKey.get('wikidata:Q99999002')).toMatchObject({ party: null, field_meta: {} });

    expect(await bucket.head(bucketKeys.conflictsReport('s09-people', 'ZZ'))).not.toBeNull();
    const conflicts = (await readConflicts(ctx, 'ZZ')).filter((row) => row.stage === 's09-people');
    expect(conflicts).toHaveLength(1);
    expect(conflicts[0]).toMatchObject({
      table: 'people',
      row_key: 'bioguide:Z000001',
      field: 'party',
      chosen: { value: 'democratic' },
      others: [{ value: 'independent' }],
    });
    expect(JSON.stringify(conflicts)).not.toMatch(/Fixture|Senator/);

    const labels = await rows(bucket, 'ZZ', S09_FILES.partyLabels, PartyLabelRowSchema);
    expect(labels).toEqual(
      expect.arrayContaining([
        { key: 'democratic', label: 'Democrat', source_url: LEGISLATORS_URL, rank: 2 },
        {
          key: 'republican',
          label: 'Republican',
          source_url: 'https://github.com/openstates/people/tree/main/data/zz/legislature',
          rank: 2,
        },
      ]),
    );

    const meta = await readStageMeta(bucket, 's09-people', 'ZZ');
    expect(meta?.checks.find((check) => check.name === 'party')?.detail).toBe(
      'party_known=3 party_two_sources=1 party_conflict=1 party_unknown=2 ' +
        'party_result_name_unmatched=0 party_filing_name_unmatched=0 party_result_too_old=0 ' +
        'party_result_since_unknown=0',
    );
    expect(meta?.checks.filter((check) => !check.passed)).toEqual([]);
    expect(Object.keys(meta?.datasets ?? {})).toEqual(
      expect.arrayContaining(['congress-legislators', 'fec-weball:2026', 'fec-weball:2024']),
    );

    // The FEC file now agrees: the senator is high and the conflicts file stays, empty.
    const agreeing = partyAnswers('DEM');
    const again = await runStage(
      module,
      s09Context(
        bucket,
        scriptFetcher(bucket, (req) => agreeing(req) ?? base(req)),
        { runId: testRunId() },
      ),
      ['ZZ'],
      { dryRun: false },
    );
    expect(again.exitCode).toBe(0);
    const second = await rows(bucket, 'ZZ', S09_FILES.people, BPersonSchema);
    expect(second.find((row) => row.source_key === 'bioguide:Z000001')).toMatchObject({
      party: 'democratic',
      field_meta: {
        party: { confidence: 'high', second_source_url: weballFile(2026).url },
      },
    });
    expect(await bucket.head(bucketKeys.conflictsReport('s09-people', 'ZZ'))).not.toBeNull();
    expect((await readConflicts(ctx, 'ZZ')).filter((row) => row.stage === 's09-people')).toEqual(
      [],
    );
  });

  it("run('ZZ') --dry-run writes no conflicts file", async () => {
    const { bucket } = await getTestBucket('data');
    await seedInputs(bucket);
    const ctx = s09Context(bucket, scriptFetcher(bucket, await script()), { runId: testRunId() });
    const module = makeS09People({
      fecApiKey: () => null,
      nicknamesUrl: () => Promise.reject(new Error('not read for a state')),
    });
    const run = await runStage(module, ctx, ['ZZ'], { dryRun: true });
    expect(run.exitCode).toBe(0);
    expect(await bucket.head(bucketKeys.conflictsReport('s09-people', 'ZZ'))).toBeNull();
  });

  it("run('US') writes given_name_aliases from the pinned names.csv", async () => {
    const { bucket } = await getTestBucket('data');
    const excerpt = await saved('names-excerpt.csv');
    const commit = /\/([0-9a-f]{40})\//.exec(excerpt.meta.url)?.[1] ?? '';
    const url = `https://raw.githubusercontent.com/carltonnorthern/nicknames/${commit}/names.csv`;
    expect(url).toBe(excerpt.meta.url);
    const fetcher = scriptFetcher(bucket, await script());
    const module = makeS09People({
      fecApiKey: () => null,
      nicknamesUrl: () => Promise.resolve(url),
    });
    const result = await runStage(
      module,
      s09Context(bucket, fetcher, { runId: testRunId() }),
      ['US'],
      {
        dryRun: false,
      },
    );
    expect(result.exitCode).toBe(0);
    const meta = await readStageMeta(bucket, 's09-people', 'US');
    expect(meta?.files.map((file) => file.name)).toEqual([S09_FILES.givenNameAliases]);
    expect(meta?.datasets.nicknames).toMatchObject({ edition: commit, source_url: url });
    const aliases = await rows(bucket, 'US', S09_FILES.givenNameAliases, BGivenNameAliasSchema);
    expect(aliases.length).toBeGreaterThan(50);
    expect(aliases).toContainEqual({
      source_key: 'aaron|erin',
      canonical: 'aaron',
      alias: 'erin',
      source: 'nicknames',
    });
    // The supplement's pairs are added (data/nicknames-supplement.yaml).
    expect(aliases).toContainEqual({
      source_key: 'jose|pepe',
      canonical: 'jose',
      alias: 'pepe',
      source: 'supplement',
    });
  });

  it('an unpinned nicknames url fails nicknames_unpinned and writes nothing', async () => {
    const { bucket } = await getTestBucket('data');
    const fetcher = scriptFetcher(bucket, () => undefined);
    const ctx = s09Context(bucket, fetcher, { runId: testRunId() });
    const module = makeS09People({
      fecApiKey: () => null,
      nicknamesUrl: () => Promise.resolve('https://github.com/carltonnorthern/nicknames'),
    });
    const result = await runStage(module, ctx, ['US'], { dryRun: false });
    expect(result.exitCode).toBe(1);
    expect(result.summaries[0]?.failedChecks).toEqual(['nicknames_unpinned']);
    expect(fetcher.requests).toHaveLength(0);
    expect(await readStageMeta(bucket, 's09-people', 'US')).toBeNull();
    const failed = await bucket.getJson(
      `stage-out/s09-people/US/_failed-${ctx.runId}.json`,
      StageFailedSchema,
    );
    expect(failed?.checks.map((check) => check.name)).toEqual(['nicknames_unpinned']);
  });

  it('lists the states with a stage 2 output, then US', async () => {
    const { bucket } = await getTestBucket('data');
    await seedInputs(bucket);
    const module = makeS09People({
      fecApiKey: () => null,
      nicknamesUrl: () => Promise.resolve(''),
    });
    const ctx = s09Context(
      bucket,
      scriptFetcher(bucket, () => undefined),
    );
    expect(await module.states(ctx)).toEqual(['ZZ', 'US']);
  });
});
