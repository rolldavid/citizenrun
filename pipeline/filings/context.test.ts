import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BundleManifestSchema, BundlePointerSchema } from '@citizenrun/shared';
import type { BundleManifest } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { bucketKeys } from '../lib/bucket.ts';
import { encodeNdjsonGz } from '../lib/ndjson.ts';
import {
  filingsRunContext,
  memoryBucket,
  parseContextFromFile,
  writeStageOutput,
} from '../testing/filings.ts';
import { hasOpenFilingWindow, loadNationalParseContext, loadParseContext } from './context.ts';
import type { ParseContext } from './types.ts';

const OFFICE = 'zz-fixture-county-commissioner';
const ELECTION = `${OFFICE}|2027-11-02|general|`;

async function seeded() {
  const bucket = memoryBucket();
  await writeStageOutput(bucket, 's01-base', 'ZZ', {
    jurisdictions: [
      {
        source_key: 'state:ZZ',
        kind: 'state',
        name: 'Fixture State',
        parent_key: null,
        population: 10,
      },
      {
        source_key: 'census:000001',
        kind: 'county',
        name: 'Fixture County',
        parent_key: 'state:ZZ',
        population: 5,
      },
    ],
    districts: [
      {
        source_key: 'tiger:county:99001',
        jurisdiction_key: 'census:000001',
        name: 'Fixture County',
        level: 'county',
      },
    ],
  });
  await writeStageOutput(bucket, 's02-coops', 'ZZ', {
    jurisdictions: [
      {
        source_key: 'census:000001',
        kind: 'county',
        name: 'Fixture County Again',
        parent_key: null,
      },
      { source_key: 'coop:99999', kind: 'coop', name: 'Fixture Cooperative', parent_key: null },
    ],
    districts: [],
  });
  await writeStageOutput(bucket, 's04-expand', 'ZZ', {
    jurisdictions: [
      {
        source_key: 'party:ZZ:99001:democratic',
        kind: 'party',
        name: 'Fixture County Democratic Party',
        parent_key: 'census:000001',
      },
    ],
    districts: [
      {
        source_key: 'parent_fallback:census:000001:district-1',
        jurisdiction_key: 'census:000001',
        name: 'District 1',
      },
    ],
    offices: [
      {
        source_key: OFFICE,
        slug: OFFICE,
        jurisdiction_key: 'census:000001',
        district_key: 'parent_fallback:census:000001:district-1',
        office_type_id: 'county-commission',
        title: 'Fixture County Commissioner District 1',
        placeholder: false,
        seats: 1,
        term_years: 4,
      },
    ],
    elections: [
      {
        source_key: ELECTION,
        office_key: OFFICE,
        election_date: '2027-11-02',
        kind: 'general',
        party: null,
        turnout_class: 'general',
      },
    ],
  });
  await writeStageOutput(bucket, 's05-deadlines', 'ZZ', {
    filing_tracks: [
      {
        source_key: `${ELECTION}|nonpartisan`,
        election_key: ELECTION,
        track: 'nonpartisan',
        opens_on: '2027-05-03',
        closes_on: '2027-05-07',
      },
    ],
  });
  await writeStageOutput(bucket, 's09-people', 'ZZ', {
    officeholders: [
      {
        source_key: `${OFFICE}|person:a|`,
        office_key: OFFICE,
        person_key: 'person:a',
        seat_label: null,
        since: null,
        until: null,
        seat_up_next: true,
      },
    ],
  });
  return bucket;
}

describe('loadParseContext', () => {
  it('maps each field of the stage outputs', async () => {
    const bucket = await seeded();
    const ctx = filingsRunContext({ bucket, now: '2027-05-04T09:29:00.000Z' });
    const parse = await loadParseContext(ctx, 'ZZ', '2027-05-04');
    expect(parse.state).toBe('ZZ');
    expect(parse.today).toBe('2027-05-04');
    expect(parse.checkedAt).toBe('2027-05-04T09:29:00.000Z');
    expect(parse.offices).toEqual([
      {
        slug: OFFICE,
        title: 'Fixture County Commissioner District 1',
        jurisdictionKey: 'census:000001',
        districtKey: 'parent_fallback:census:000001:district-1',
        officeTypeId: 'county-commission',
        seats: 1,
        placeholder: false,
      },
    ]);
    expect(parse.elections).toEqual([
      { key: ELECTION, officeSlug: OFFICE, date: '2027-11-02', kind: 'general', party: null },
    ]);
    expect(parse.tracks).toEqual([
      { electionKey: ELECTION, opensOn: '2027-05-03', closesOn: '2027-05-07' },
    ]);
    expect(parse.officeholders).toEqual([
      {
        key: `${OFFICE}|person:a|`,
        officeSlug: OFFICE,
        personKey: 'person:a',
        seatLabel: null,
        seatUpNext: true,
        until: null,
      },
    ]);
    expect(parse.districts).toEqual([
      { key: 'tiger:county:99001', jurisdictionKey: 'census:000001', name: 'Fixture County' },
      {
        key: 'parent_fallback:census:000001:district-1',
        jurisdictionKey: 'census:000001',
        name: 'District 1',
      },
    ]);
  });

  it('takes jurisdictions from every unit stage, each key once, the first output winning', async () => {
    const ctx = filingsRunContext({ bucket: await seeded(), now: '2027-05-04T09:29:00.000Z' });
    const parse = await loadParseContext(ctx, 'ZZ', '2027-05-04');
    expect(parse.jurisdictions).toEqual([
      { key: 'state:ZZ', kind: 'state', name: 'Fixture State', parentKey: null },
      { key: 'census:000001', kind: 'county', name: 'Fixture County', parentKey: 'state:ZZ' },
      { key: 'coop:99999', kind: 'coop', name: 'Fixture Cooperative', parentKey: null },
      {
        key: 'party:ZZ:99001:democratic',
        kind: 'party',
        name: 'Fixture County Democratic Party',
        parentKey: 'census:000001',
      },
    ]);
  });

  it('reads stage 2’s known offices and elections after stage 4’s', async () => {
    const bucket = await seeded();
    const known = 'zz-fixture-state-house-district-1';
    const knownElection = `${known}|2028-11-07|general|`;
    await writeStageOutput(bucket, 's02-known', 'ZZ', {
      offices: [
        {
          source_key: known,
          slug: known,
          jurisdiction_key: 'state:ZZ',
          district_key: 'tiger:sldl:99001',
          office_type_id: 'state-house',
          title: 'Fixture State Representative, District 1',
          placeholder: false,
          seats: 1,
          term_years: 2,
        },
        {
          source_key: OFFICE,
          slug: OFFICE,
          jurisdiction_key: 'census:000001',
          district_key: 'tiger:county:99001',
          office_type_id: 'county-commission',
          title: 'Fixture County Commission, Known',
          placeholder: false,
          seats: 5,
          term_years: 4,
        },
      ],
      elections: [
        {
          source_key: knownElection,
          office_key: known,
          election_date: '2028-11-07',
          kind: 'general',
          party: null,
          turnout_class: 'general',
        },
      ],
    });
    const ctx = filingsRunContext({ bucket, now: '2027-05-04T09:29:00.000Z' });
    const parse = await loadParseContext(ctx, 'ZZ', '2027-05-04');
    // Stage 4's office keeps its slug's row; the known office follows it.
    expect(parse.offices.map((office) => [office.slug, office.title])).toEqual([
      [OFFICE, 'Fixture County Commissioner District 1'],
      [known, 'Fixture State Representative, District 1'],
    ]);
    expect(parse.elections.map((election) => election.key)).toEqual([ELECTION, knownElection]);
  });

  it('leaves out stage 2’s elections of an office stage 4 dates (D-1044)', async () => {
    const bucket = await seeded();
    const house = 'zz-fixture-u-s-representative-district-1';
    const senate = 'zz-fixture-u-s-senator-class-1';
    const office = (slug: string, type: string) => ({
      source_key: slug,
      slug,
      jurisdiction_key: 'state:ZZ',
      district_key: `tiger:fixture:${slug}`,
      office_type_id: type,
      title: `Fixture ${slug}`,
      placeholder: false,
      seats: 1,
      term_years: 2,
    });
    const election = (slug: string, date: string, kind: 'general' | 'primary') => ({
      source_key: `${slug}|${date}|${kind}|`,
      office_key: slug,
      election_date: date,
      kind,
      party: null,
      turnout_class: kind,
    });
    // An older stage 2 output dates both seats; stage 4, written since the state's rules module, dates the House seat.
    await writeStageOutput(bucket, 's02-known', 'ZZ', {
      offices: [office(house, 'us-house'), office(senate, 'us-senate')],
      elections: [
        election(house, '2028-11-07', 'general'),
        election(senate, '2028-11-07', 'general'),
      ],
    });
    const expand = election(house, '2028-03-07', 'primary');
    await writeStageOutput(bucket, 's04-expand', 'ZZ', {
      offices: [
        {
          source_key: OFFICE,
          slug: OFFICE,
          jurisdiction_key: 'census:000001',
          district_key: 'parent_fallback:census:000001:district-1',
          office_type_id: 'county-commission',
          title: 'Fixture County Commissioner District 1',
          placeholder: false,
          seats: 1,
          term_years: 4,
        },
      ],
      elections: [election(OFFICE, '2027-11-02', 'general'), expand],
    });
    const ctx = filingsRunContext({ bucket, now: '2027-05-04T09:29:00.000Z' });
    const parse = await loadParseContext(ctx, 'ZZ', '2027-05-04');
    expect(parse.offices.map((row) => row.slug)).toEqual([OFFICE, house, senate]);
    // The House seat has stage 4's election only; the Senate seat keeps stage 2's general.
    expect(parse.elections.map((row) => row.key)).toEqual([
      ELECTION,
      expand.source_key,
      `${senate}|2028-11-07|general|`,
    ]);
  });

  it('gives empty lists for a state with no outputs', async () => {
    const ctx = filingsRunContext({ bucket: memoryBucket(), now: '2027-05-04T09:29:00.000Z' });
    const parse = await loadParseContext(ctx, 'ZZ', '2027-05-04');
    expect(parse).toEqual({
      state: 'ZZ',
      today: '2027-05-04',
      checkedAt: '2027-05-04T09:29:00.000Z',
      jurisdictions: [],
      districts: [],
      offices: [],
      elections: [],
      tracks: [],
      officeholders: [],
    });
  });

  it('does not read a file whose bytes differ from its _meta.json', async () => {
    const bucket = await seeded();
    const key = bucketKeys.stageOut('s04-expand', 'ZZ', 'offices.ndjson.gz');
    const bytes = await bucket.getBytes(key);
    await bucket.putBytes(key, new Uint8Array([...(bytes ?? []), 0]), 'application/gzip');
    const ctx = filingsRunContext({ bucket, now: '2027-05-04T09:29:00.000Z' });
    const parse = await loadParseContext(ctx, 'ZZ', '2027-05-04');
    expect(parse.offices).toEqual([]);
    expect(parse.elections).toHaveLength(1);
  });
});

describe('loadParseContext and the precinct ramp', () => {
  const STAND_IN = 'zz-fixture-county-democratic-party-precinct-committee-member';
  const PRECINCT = `${STAND_IN}-precinct-1`;
  const PARTY = 'party:ZZ:99001:democratic';

  /** Stage 4's two forms of one county's precinct seat, each with its primary. */
  async function twoForms() {
    const bucket = memoryBucket();
    const office = (slug: string, districtKey: string, title: string) => ({
      source_key: slug,
      slug,
      jurisdiction_key: PARTY,
      district_key: districtKey,
      office_type_id: 'party-precinct-committee',
      title,
      placeholder: false,
      seats: 1,
      term_years: 2,
    });
    const election = (slug: string) => ({
      source_key: `${slug}|2028-03-07|primary|democratic`,
      office_key: slug,
      election_date: '2028-03-07',
      kind: 'primary',
      party: 'democratic',
      turnout_class: 'primary',
    });
    await writeStageOutput(bucket, 's04-expand', 'ZZ', {
      offices: [
        office(OFFICE, 'parent_fallback:census:000001:district-1', 'Fixture County Commissioner'),
        office(STAND_IN, `county_approx:${PARTY}`, 'Fixture County Democratic Party Member'),
        office(
          PRECINCT,
          'tiger:vtd:99001000001',
          'Fixture County Democratic Party Member, Precinct 1',
        ),
      ],
      elections: [election(STAND_IN), election(PRECINCT)],
      office_refs: [
        { slug: OFFICE },
        { slug: STAND_IN, ramp: 'county' },
        { slug: PRECINCT, ramp: 'precinct' },
      ],
    });
    return bucket;
  }

  /** A published full bundle carrying the precinct seats of `states`. */
  async function publishFull(bucket: ReturnType<typeof memoryBucket>, states: readonly string[]) {
    const version = '20261201T020000Z-full';
    const rows = states.map((state) => ({
      jurisdiction_key: `party:${state}:99001:democratic`,
      district_key: 'tiger:vtd:99001000001',
      office_type_id: 'party-precinct-committee',
    }));
    const bytes = encodeNdjsonGz(rows);
    await bucket.putBytes(`bundles/${version}/offices.ndjson.gz`, bytes, 'application/gzip');
    const manifest: BundleManifest = {
      format: 'citizenrun-bundle',
      kind: 'full',
      version,
      schema_version: 1,
      schema_revision: 24,
      created_at: '2026-12-01T02:00:00.000Z',
      git_sha: 'f'.repeat(40),
      geometry_version: null,
      tiger_vintage: null,
      states: [...states],
      files: [
        {
          name: 'offices',
          state: null,
          path: 'offices.ndjson.gz',
          sha256: createHash('sha256').update(bytes).digest('hex'),
          bytes: bytes.byteLength,
          rows: rows.length,
        },
      ],
      assets: [],
      datasets: {},
      checks: [],
      filing_sources: [],
      two_source_fields: 0,
      coverage_path: null,
      attribution_path: null,
    };
    await bucket.putJson(`bundles/${version}/manifest.json`, manifest, BundleManifestSchema);
    await bucket.putJson(
      bucketKeys.pointer('full'),
      {
        kind: 'full',
        version,
        manifest: `bundles/${version}/manifest.json`,
        published_at: '2026-12-01T02:10:00.000Z',
      },
      BundlePointerSchema,
    );
  }

  const slugs = (parse: ParseContext) => ({
    offices: parse.offices.map((o) => o.slug),
    elections: parse.elections.map((e) => e.officeSlug),
  });

  it('places against the county stand-in until the ramp admits the state', async () => {
    const bucket = await twoForms();
    const ctx = filingsRunContext({ bucket, now: '2027-05-04T09:29:00.000Z' });
    expect(slugs(await loadParseContext(ctx, 'ZZ', '2027-05-04'))).toEqual({
      offices: [OFFICE, STAND_IN],
      elections: [STAND_IN],
    });
    // A bundle carrying another state's precinct seats does not admit this one.
    const other = await twoForms();
    await publishFull(other, ['ZY']);
    const otherCtx = filingsRunContext({ bucket: other, now: '2027-05-04T09:29:00.000Z' });
    expect(slugs(await loadParseContext(otherCtx, 'ZZ', '2027-05-04')).offices).toEqual([
      OFFICE,
      STAND_IN,
    ]);
  });

  it('places against the precinct offices once the published bundle carries the state', async () => {
    const bucket = await twoForms();
    await publishFull(bucket, ['ZZ']);
    const ctx = filingsRunContext({ bucket, now: '2027-05-04T09:29:00.000Z' });
    expect(slugs(await loadParseContext(ctx, 'ZZ', '2027-05-04'))).toEqual({
      offices: [OFFICE, PRECINCT],
      elections: [PRECINCT],
    });
  });

  it('places against the stand-in when the published bundle cannot be read', async () => {
    const bucket = await twoForms();
    await publishFull(bucket, ['ZZ']);
    await bucket.putBytes(
      'bundles/20261201T020000Z-full/offices.ndjson.gz',
      encodeNdjsonGz([]),
      'application/gzip',
    );
    const ctx = filingsRunContext({ bucket, now: '2027-05-04T09:29:00.000Z' });
    expect(slugs(await loadParseContext(ctx, 'ZZ', '2027-05-04')).offices).toEqual([
      OFFICE,
      STAND_IN,
    ]);
  });
});

describe('hasOpenFilingWindow', () => {
  const parse: ParseContext = {
    state: 'ZZ',
    today: '2027-05-03',
    checkedAt: '2027-05-03T00:00:00.000Z',
    jurisdictions: [],
    districts: [],
    offices: [],
    elections: [],
    tracks: [
      { electionKey: ELECTION, opensOn: '2027-05-03', closesOn: '2027-05-07' },
      { electionKey: ELECTION, opensOn: null, closesOn: '2027-09-01' },
    ],
    officeholders: [],
  };

  it('is open from opens_on through closes_on plus seven days', () => {
    expect(hasOpenFilingWindow(parse, '2027-05-03')).toBe(true);
    expect(hasOpenFilingWindow(parse, '2027-05-14')).toBe(true);
  });

  it('is closed the day before opens_on and eight days after closes_on', () => {
    expect(hasOpenFilingWindow(parse, '2027-05-02')).toBe(false);
    expect(hasOpenFilingWindow(parse, '2027-05-15')).toBe(false);
  });

  it('never counts a track with an unknown date', () => {
    expect(hasOpenFilingWindow(parse, '2027-08-01')).toBe(false);
  });
});

describe('parseContextFromFile', () => {
  it('reads the ParseContext a fixtures file exports', async () => {
    const parse = await loadParseContext(
      filingsRunContext({ bucket: await seeded(), now: '2027-05-04T09:29:00.000Z' }),
      'ZZ',
      '2027-05-04',
    );
    const dir = mkdtempSync(join(tmpdir(), 'parse-context-'));
    try {
      const file = join(dir, 'parse-context.fixtures.ts');
      writeFileSync(
        file,
        `export const NOTE = 'fixture';\nexport const zzParseContext = ${JSON.stringify(parse)};\n`,
      );
      expect(parseContextFromFile(file)).toEqual(parse);
      writeFileSync(join(dir, 'none.fixtures.ts'), `export const NOTE = 'fixture';\n`);
      expect(() => parseContextFromFile(join(dir, 'none.fixtures.ts'))).toThrow();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('loadNationalParseContext', () => {
  const office = (state: string, slug: string, type: string) => ({
    slug,
    title: `Fixture ${slug}`,
    jurisdiction_key: `state:${state}`,
    district_key: `tiger:fixture:${slug}`,
    office_type_id: type,
    seats: 1,
    placeholder: false,
  });
  const election = (slug: string) => ({
    source_key: `${slug}|2028-11-07|general|`,
    office_key: slug,
    election_date: '2028-11-07',
    kind: 'general',
    party: null,
  });
  const track = (slug: string) => ({
    election_key: `${slug}|2028-11-07|general|`,
    opens_on: '2027-12-01',
    closes_on: '2027-12-11',
  });

  it('the national context holds federal offices only', async () => {
    const bucket = memoryBucket();
    // Two states: the House and Senate offices are known offices, a county office is expanded.
    for (const state of ['ZY', 'ZZ']) {
      const lower = state.toLowerCase();
      const house = `${lower}-us-representative-district-1`;
      const senate = `${lower}-us-senator-class-1`;
      const county = `${lower}-county-commissioner`;
      await writeStageOutput(bucket, 's02-known', state, {
        offices: [office(state, house, 'us-house'), office(state, senate, 'us-senate')],
        elections: [election(house), election(senate)],
        officeholders: [
          {
            source_key: `${house}|bioguide:Z000001|`,
            office_key: house,
            person_key: 'bioguide:Z000001',
            seat_label: null,
            seat_up_next: true,
            until: null,
          },
        ],
      });
      await writeStageOutput(bucket, 's04-expand', state, {
        offices: [office(state, county, 'county-commission')],
        elections: [election(county)],
        jurisdictions: [
          { source_key: `state:${state}`, kind: 'state', name: 'Fixture', parent_key: null },
        ],
      });
      await writeStageOutput(bucket, 's05-deadlines', state, {
        filing_tracks: [track(house), track(county)],
      });
    }
    const ctx = filingsRunContext({ bucket, now: '2027-12-06T09:29:00.000Z' });
    const parse = await loadNationalParseContext(ctx, '2027-12-06', ['us-house', 'us-senate']);
    expect(parse.state).toBe('US');
    expect(parse.today).toBe('2027-12-06');
    expect(parse.checkedAt).toBe('2027-12-06T09:29:00.000Z');
    expect(parse.offices.map((o) => [o.slug, o.officeTypeId])).toEqual([
      ['zy-us-representative-district-1', 'us-house'],
      ['zy-us-senator-class-1', 'us-senate'],
      ['zz-us-representative-district-1', 'us-house'],
      ['zz-us-senator-class-1', 'us-senate'],
    ]);
    expect(parse.elections.map((e) => e.officeSlug)).toEqual(parse.offices.map((o) => o.slug));
    expect(parse.tracks.map((t) => t.electionKey)).toEqual([
      'zy-us-representative-district-1|2028-11-07|general|',
      'zz-us-representative-district-1|2028-11-07|general|',
    ]);
    expect(parse.jurisdictions).toEqual([]);
    expect(parse.districts).toEqual([]);
    expect(parse.officeholders).toEqual([]);
  });

  it('a seat stage 4 dates has stage 4’s elections only, and an office both list stage 4’s row (D-1044)', async () => {
    const bucket = memoryBucket();
    const house = 'zz-us-representative-district-1';
    const senate = 'zz-us-senator-class-1';
    const dated = (slug: string, date: string) => ({
      source_key: `${slug}|${date}|general|`,
      office_key: slug,
      election_date: date,
      kind: 'general',
      party: null,
    });
    await writeStageOutput(bucket, 's02-known', 'ZZ', {
      offices: [office('ZZ', house, 'us-house'), office('ZZ', senate, 'us-senate')],
      elections: [dated(house, '2028-11-14'), dated(senate, '2028-11-14')],
    });
    await writeStageOutput(bucket, 's04-expand', 'ZZ', {
      offices: [{ ...office('ZZ', senate, 'us-senate'), title: 'Fixture senator, expanded' }],
      elections: [dated(house, '2028-11-07')],
    });
    const ctx = filingsRunContext({ bucket, now: '2027-12-06T09:29:00.000Z' });
    const parse = await loadNationalParseContext(ctx, '2027-12-06', ['us-house', 'us-senate']);
    expect(parse.offices.map((o) => [o.slug, o.title])).toEqual([
      [senate, 'Fixture senator, expanded'],
      [house, `Fixture ${house}`],
    ]);
    expect(parse.elections.map((e) => e.key)).toEqual([
      `${house}|2028-11-07|general|`,
      `${senate}|2028-11-14|general|`,
    ]);
  });
});
