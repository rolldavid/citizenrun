// A precinct map that fails its check goes back alone.
import { rm } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';
import { BundleManifestSchema, partsBehindOf } from '@citizenrun/shared';
import type { BDistrict, BGeometry, BOffice, BOfficeholder, BPerson } from '@citizenrun/shared';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { bucketKeys } from '../lib/bucket.ts';
import type { DataBucket } from '../lib/bucket.ts';
import * as oregon from '../sources/or-precincts.ts';
import { captureLogger } from '../testing/capture-log.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import { emptyRows } from './assemble.ts';
import type { Assembled } from './assemble.ts';
import { readFallbackHistory } from './fallback.ts';
import { NEW_YORK_CITY, isOfMap, restoreHeldMaps } from './held-maps.ts';
import { applyPrecinctRamp, isPrecinctOffice } from './merge.ts';
import { accept, changeEdition, writeMinimalState } from './testing/editions.ts';
import {
  district,
  geometry,
  holder,
  jurisdiction,
  office,
  officeRef,
  person,
} from './testing/rows.ts';
import {
  rewriteStageOutput,
  writeZzStageOutputs,
  zzBundleDeps,
  zzContext,
  zzTemplatesDir,
} from './testing/zz-outputs.ts';
import { runBundle } from './writer.ts';

const tempDirs: string[] = [];

afterAll(async () => {
  await Promise.all(tempDirs.map((dir) => rm(dir, { recursive: true, force: true })));
});
afterEach(() => {
  vi.restoreAllMocks();
});

const UNIT = 'party:NY:36061:democratic';
const ED = 'precinct:NY:20261102:36061:65001';
const SEAT = 'ny-fixture-committee-65001';
const TODAY = '2026-11-26';

const unit = jurisdiction(UNIT, { kind: 'party', state: 'NY' });
const drawn = district(ED, { jurisdiction_key: 'state:NY', level: 'special' });
const seat = office(SEAT, {
  office_type_id: 'party-precinct-committee',
  jurisdiction_key: UNIT,
  district_key: ED,
});

describe('the rows of a held map', () => {
  const state = jurisdiction('state:NY', { kind: 'state', state: 'NY' });
  const accepted = {
    rows: {
      ...emptyRows(),
      jurisdictions: [state, unit],
      districts: [drawn, district('tiger:county:36061', { jurisdiction_key: 'state:NY' })],
      offices: [seat, office('ny-old', { jurisdiction_key: 'state:NY' })],
      people: [person('fixture:both', { name: 'Fixture Older' }), person('fixture:gone')],
      officeholders: [holder(SEAT, 'fixture:both'), holder('ny-old', 'fixture:gone')],
    },
    geometry: new Map([['NY', [geometry(ED), geometry('tiger:county:36061')]]]),
  };
  const fresh = {
    rows: { ...emptyRows(), jurisdictions: [state, unit], offices: [office('ny-new')] },
    geometry: [geometry('tiger:state:36')],
  };
  const restore = (
    older: Parameters<typeof restoreHeldMaps>[1] = accepted,
    newer: Parameters<typeof restoreHeldMaps>[0] = fresh,
    people: readonly string[] = [],
    unseated: readonly string[] = [],
  ) =>
    restoreHeldMaps(newer, older, [NEW_YORK_CITY], new Set(people), TODAY, () => new Set(unseated));

  it('come back with their people and shapes, and no other row of the state does', () => {
    const back = restore();
    if (!back.ok) expect.fail(back.reason);
    expect(back.rows.offices.map((row) => row.source_key)).toEqual([SEAT, 'ny-new']);
    expect(back.rows.districts.map((row) => row.source_key)).toEqual([ED]);
    expect(back.rows.officeholders.map((row) => row.office_key)).toEqual([SEAT]);
    expect(back.rows.people.map((row) => row.name)).toEqual(['Fixture Older']);
    expect(back.geometry.map((row) => row.source_key)).toEqual([ED, 'tiger:state:36']);
    // Whose holding of the map went earlier comes back too, and no other person without a seat.
    const { rows: before } = accepted;
    const seatless = [person('fixture:seatless'), person('fixture:old-key')];
    const rows = { ...before, people: [...before.people, ...seatless] };
    const all = restore({ ...accepted, rows }, fresh, [], ['fixture:seatless']);
    expect(all.ok && all.rows.people.map((row) => row.source_key)).toEqual([
      'fixture:both',
      'fixture:seatless',
    ]);
    const known = restore(accepted, fresh, ['fixture:both']);
    expect(known.ok && known.rows.people).toEqual([]);
    expect(known.ok && known.rows.officeholders).toHaveLength(1);
  });

  it('do not without their unit, their district, their shape or any office', () => {
    const { rows } = accepted;
    const older = (changed: Partial<typeof rows>, shapes = accepted.geometry) => ({
      rows: { ...rows, ...changed },
      geometry: shapes,
    });
    const other = new Map([['NY', [geometry(ED, { geom_hash: 'b'.repeat(64) })]]]);
    expect(restore(older({ offices: [] }))).toMatchObject({ ok: false, reason: 'no_offices' });
    expect(restore(older({ districts: [] }))).toMatchObject({ ok: false, reason: 'no_district' });
    expect(restore(older({}, new Map()))).toMatchObject({ ok: false, reason: 'no_shape' });
    expect(restore(older({}, other))).toMatchObject({ ok: false, reason: 'no_shape' });
    expect(
      restore(accepted, { ...fresh, rows: { ...fresh.rows, jurisdictions: [state] } }),
    ).toMatchObject({ ok: false, reason: 'no_unit' });
  });
});

describe('a map that fails its check in the ramp', () => {
  /** Oregon with the seats of two counties by precinct and by county; the second lacks one. */
  function twoCounties(): Assembled {
    const rows = emptyRows();
    const refs = new Map<string, ReturnType<typeof officeRef>>();
    const shapes: BGeometry[] = [];
    for (const map of [oregon.MULTNOMAH, oregon.LANE]) {
      const own = oregon.oregonMaps.find((each) => each.county === map.county);
      if (own === undefined) throw new Error('no such map');
      for (const code of own.codes) {
        const key = own.prefix + code;
        rows.districts.push(district(key, { jurisdiction_key: 'state:OR', level: 'special' }));
        shapes.push(geometry(key));
      }
      for (const party of ['democratic', 'republican']) {
        const partyUnit = `party:OR:${own.county}:${party}`;
        for (const code of [null, ...own.codes]) {
          const slug = `${party}-${own.county}-${code ?? 'county'}`;
          const count = code === null ? null : own.count(code);
          const common = {
            jurisdiction_key: partyUnit,
            district_key: code === null ? `county_approx:${partyUnit}` : own.prefix + code,
            seats: count ?? 1,
            office_type_id: 'party-precinct-committee',
          };
          rows.offices.push(office(slug, { ...common, placeholder: count === null }));
          const ramp = code === null ? 'county' : 'precinct';
          refs.set(slug, officeRef(slug, { ...common, template_seats: count, ramp }));
        }
      }
    }
    rows.offices.pop();
    return {
      states: [{ state: 'OR', rows, facts: [], origins: new Map(), counts: {} }],
      officeRefs: refs,
      geometry: new Map([['OR', shapes]]),
      assets: [],
      electorContests: [],
      nationPeople: new Map(),
      givenNameAliases: [],
      powerPhrases: [],
      searchSynonyms: [],
      zipCentroids: [],
    };
  }
  const ramp = (counties: readonly string[]) => {
    vi.spyOn(oregon, 'completeMultnomah').mockReturnValue(true);
    vi.spyOn(oregon, 'completeOregonCounty').mockReturnValue(true);
    const before = { offices: 220, states: new Set(['OR']), oregonCounties: new Set(counties) };
    return applyPrecinctRamp(twoCounties(), ['OR'], before, 0, undefined, {
      holdFailedMaps: true,
    });
  };
  const officesOf = ({ assembled }: ReturnType<typeof ramp>, county: string): BOffice[] =>
    (assembled.states[0]?.rows.offices ?? []).filter((row) =>
      row.jurisdiction_key.startsWith(`party:OR:${county}:`),
    );
  const districtsOf = ({ assembled }: ReturnType<typeof ramp>, prefix: string): BDistrict[] =>
    (assembled.states[0]?.rows.districts ?? []).filter((row) => row.source_key.startsWith(prefix));

  it('leaves no row of its own for the older ones, and the other county fresh', () => {
    const result = ramp(['41051', '41039']);
    expect(result.heldMaps).toMatchObject([
      { state: 'OR', restore: true, rule: 'Incomplete Oregon precinct offices' },
    ]);
    expect(result.heldMaps[0]?.map.name).toBe('OR-41039');
    expect(officesOf(result, '41039')).toEqual([]);
    expect(districtsOf(result, oregon.LANE.prefix)).toEqual([]);
    expect(officesOf(result, '41051').filter(isPrecinctOffice)).toHaveLength(220);
    expect(districtsOf(result, oregon.MULTNOMAH.prefix)).toHaveLength(110);
    expect(result.assembled.geometry.get('OR')).toHaveLength(110);
  });

  it('stays in its county form when no edition had it', () => {
    const result = ramp(['41051']);
    expect(result.heldMaps).toMatchObject([{ state: 'OR', restore: false }]);
    expect(officesOf(result, '41039').map((row) => row.district_key)).toEqual([
      'county_approx:party:OR:41039:democratic',
      'county_approx:party:OR:41039:republican',
    ]);
    expect(districtsOf(result, oregon.LANE.prefix)).toEqual([]);
    expect(officesOf(result, '41051').filter(isPrecinctOffice)).toHaveLength(220);
  });
});

describe('an edition with a held map', () => {
  const V1 = '20261221T180000Z-full';
  let runs = 0;

  async function rowsOf<T>(bucket: DataBucket, key: string): Promise<T[]> {
    return gunzipSync((await bucket.getBytes(key)) ?? new Uint8Array())
      .toString('utf8')
      .split('\n')
      .filter((line) => line !== '')
      .map((line) => JSON.parse(line) as T);
  }

  /** An accepted edition with New York by the city's map, and fresh rows of the state without it. */
  async function setup(withUnit: boolean) {
    const bucket = createMemoryBucket();
    await writeZzStageOutputs(bucket);
    await bucket.putBytes(
      bucketKeys.loaderInfo(),
      Buffer.from(
        JSON.stringify({
          schema_version: 1,
          schema_revision: 9,
          updated_at: '2026-12-21T14:00:00.000Z',
        }),
      ),
      'application/json',
    );
    const write = async (title: string, at: string, units: readonly object[]) => {
      await writeMinimalState(bucket, 'NY', '36', title, at);
      await rewriteStageOutput(
        await zzContext(bucket, new Date(at), `unit-${title.toLowerCase().replaceAll(' ', '-')}`),
        's01-base',
        'NY',
        { jurisdictions: (rows) => [...rows, ...units.map((row) => ({ ...row }))] },
      );
    };
    await write('Governor older', '2026-12-21T17:00:00.000Z', [unit]);
    const templatesDir = await zzTemplatesDir();
    tempDirs.push(templatesDir);
    const deps = zzBundleDeps(templatesDir, { writerRevision: 9 });
    const run = async (at: string) => {
      runs += 1;
      const { lines, log } = captureLogger();
      const ctx = { ...(await zzContext(bucket, new Date(at), `held-map-${String(runs)}`)), log };
      const result = await runBundle(
        ctx,
        { kind: 'full', dryRun: false, states: [] },
        { ...deps, clock: () => new Date('2026-11-26T16:31:00.000Z') },
      );
      if (result.status !== 'published' || result.fullVersion === null) {
        expect.fail(JSON.stringify([result, lines.map((line) => line.raw).slice(-5)]));
      }
      const manifest = await bucket.getJson(
        bucketKeys.bundleFile(result.fullVersion, 'manifest.json'),
        BundleManifestSchema,
      );
      if (manifest === null) expect.fail('no manifest');
      const file = <T>(name: string) =>
        rowsOf<T>(bucket, bucketKeys.bundleFile(manifest.version, `${name}.ndjson.gz`));
      return { manifest, file, events: lines.map((line) => line.parsed.event) };
    };
    const first = await run('2026-12-21T18:00:00.000Z');
    expect(first.manifest.version).toBe(V1);
    const shape = geometry(ED);
    await changeEdition(bucket, first.manifest.geometry_version ?? '', {
      'geometry:NY': (rows) => [...rows, { ...shape }],
    });
    await changeEdition(bucket, V1, {
      districts: (rows) => [...rows, { ...drawn }],
      offices: (rows) => [...rows, { ...seat }],
      people: (rows) => [
        ...rows,
        { ...person('fixture:sits') },
        { ...person('fixture:past', { slug: 'fixture-past-00000001' }) },
      ],
      officeholders: (rows) => [
        ...rows,
        { ...holder(SEAT, 'fixture:sits') },
        { ...holder(SEAT, 'fixture:past', { term_end: '2026-10-22' }) },
      ],
    });
    await accept(bucket, V1);
    await write('Governor fresh', '2026-12-22T17:00:00.000Z', withUnit ? [unit] : []);
    return { bucket, run };
  }

  it('has the older rows of that map alone, and says on the third day that they are old', async () => {
    const { bucket, run } = await setup(true);
    const { manifest, file, events } = await run('2026-12-22T18:00:00.000Z');
    const offices = await file<BOffice>('offices');
    expect(offices.find((row) => row.source_key === 'ny-governor')?.title).toBe('Governor fresh');
    expect(offices.filter((row) => isOfMap(NEW_YORK_CITY, row))).toHaveLength(1);
    expect((await file<BDistrict>('districts')).some((row) => row.source_key === ED)).toBe(true);
    const seated = (await file<BOfficeholder>('officeholders')).filter(
      (row) => row.office_key === SEAT,
    );
    // Sixty-one days after the term the holding goes, and the person stays.
    expect(seated.map((row) => row.person_key)).toEqual(['fixture:sits']);
    const past = async (from: typeof file) =>
      (await from<BPerson>('people')).filter((row) => row.source_key === 'fixture:past');
    expect(await past(file)).toHaveLength(1);
    const names = manifest.checks.map((check) => check.name);
    expect(names).toContain('precinct_map_held:NY-city');
    expect(names).not.toContain('state_fallback:NY');
    expect(events).toContain('bundle.precinct_map_held');
    expect(partsBehindOf(manifest.checks)).toEqual({});
    const shapes = await rowsOf<BGeometry>(
      bucket,
      bucketKeys.bundleFile(manifest.geometry_version ?? '', 'geometry/NY.ndjson.gz'),
    );
    expect(shapes.map((row) => row.source_key)).toEqual([ED, 'tiger:state:36']);
    // A night without an edition, and the map still fails.
    // It is built on the edition in which that person has no seat any more.
    await accept(bucket, manifest.version);
    const third = await run('2026-12-24T18:00:00.000Z');
    expect(await past(third.file)).toHaveLength(1);
    expect(partsBehindOf(third.manifest.checks)).toEqual({ 'NY-city': 3 });
    expect(await readFallbackHistory(bucket)).toMatchObject({
      states: {},
      maps: {
        'NY-city': {
          first_day: '2026-12-22',
          last_day: '2026-12-24',
          people: ['fixture:past'],
        },
      },
    });
  }, 90_000);

  it('has the older rows of the whole state when the map cannot stand among the fresh ones', async () => {
    const { run } = await setup(false);
    const { manifest, file } = await run('2026-12-22T18:00:00.000Z');
    const offices = await file<BOffice>('offices');
    expect(offices.find((row) => row.source_key === 'ny-governor')?.title).toBe('Governor older');
    expect(offices.some((row) => row.source_key === SEAT)).toBe(true);
    const own = manifest.checks.find((check) => check.name === 'state_fallback:NY');
    expect(own?.detail).toContain('precinct_map_held:NY-city');
  }, 90_000);
});
