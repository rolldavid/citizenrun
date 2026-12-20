import { createHash } from 'node:crypto';
import { join } from 'node:path';
import mapshaper from 'mapshaper';
import { describe, expect, it } from 'vitest';
import { storedZip } from '../lib/zip.fixtures.ts';
import { LayerFieldError } from '../stages/base/geometry.ts';
import { readSavedSample } from '../testing/saved-sample.ts';
import { scriptedRun } from './dataset.fixtures.ts';
import {
  PLAN_CHANGES,
  YEAR_EDITION_DATASETS,
  congressForElectionYear,
  layerFields,
  loadPastLayer,
  pastLayerDir,
  pickPastFile,
  planChangeFor,
} from './tiger-past.ts';
import type { PlanChange } from './tiger-past.ts';

const FIXTURES = join(import.meta.dirname, '..', '__fixtures__', 's07');

async function listing(name: string): Promise<string> {
  return Buffer.from((await readSavedSample(join(FIXTURES, name))).bytes).toString('latin1');
}

function page(names: readonly string[]): string {
  return `<html><body>${names.map((name) => `<a href="${name}">${name}</a>`).join('\n')}</body></html>`;
}

describe('past TIGER layers', () => {
  it('congressForElectionYear gives 116, 117, 118 and 119 for 2018 to 2024', () => {
    expect([2018, 2020, 2022, 2024].map(congressForElectionYear)).toEqual([116, 117, 118, 119]);
  });

  it('pickPastFile takes the largest cd number not above the elected Congress from the saved 2018 listing', async () => {
    const html = await listing('tiger2018-cd-listing.html');
    expect(pickPastFile(html, 2018, 'cd', '37')).toBe('tl_2018_us_cd116.zip');
    expect(
      pickPastFile(page(['tl_2020_us_cd116.zip', 'tl_2020_us_cd118.zip']), 2020, 'cd', '37'),
    ).toBe('tl_2020_us_cd116.zip');
  });

  it('pickPastFile takes the state cd file from a listing of per-state files', () => {
    const html = page(['tl_2024_37_cd119.zip', 'tl_2024_53_cd119.zip', 'tl_2024_us_cd119.zip']);
    expect(pickPastFile(html, 2024, 'cd', '37')).toBe('tl_2024_37_cd119.zip');
    expect(pickPastFile(html, 2024, 'cd', '53')).toBe('tl_2024_53_cd119.zip');
    expect(pickPastFile(html, 2024, 'cd', '06')).toBe('tl_2024_us_cd119.zip');
  });

  it("pickPastFile finds the state's sldl file in the saved 2022 listing and null for a state without one", async () => {
    const html = await listing('tiger2022-sldl-listing.html');
    expect(pickPastFile(html, 2022, 'sldl', '37')).toBe('tl_2022_37_sldl.zip');
    expect(pickPastFile(html, 2022, 'sldl', '31')).toBeNull();
    expect(pickPastFile(html, 2022, 'sldu', '37')).toBeNull();
  });

  it('a listing with no file for the state is missing and a refused listing is failed', async () => {
    const empty = scriptedRun(() => ({ kind: 'body', contentType: 'text/html', body: page([]) }));
    await expect(loadPastLayer(empty.ctx, 2022, 'sldl', '31')).resolves.toEqual({
      status: 'missing',
      detail: 'no_file',
    });
    const refused = scriptedRun(() => ({ kind: 'disallowed', reason: 'blocked_host' }));
    await expect(loadPastLayer(refused.ctx, 2022, 'sldl', '37')).resolves.toEqual({
      status: 'failed',
      detail: 'listing:blocked_host',
    });
  });

  it('the id and name fields are chosen per file and a year suffix is accepted', () => {
    expect(layerFields(['STATEFP', 'GEOID', 'NAMELSAD', 'CD119FP'], 'cd')).toEqual({
      id: 'GEOID',
      name: 'NAMELSAD',
      state: 'STATEFP',
    });
    expect(layerFields(['STATEFP20', 'GEOID20', 'CD118FP', 'NAMELSAD20'], 'cd')).toEqual({
      id: 'GEOID20',
      name: 'NAMELSAD20',
      state: 'STATEFP20',
    });
    expect(layerFields(['GEOID10', 'NAMELSAD10', 'GEOID'], 'sldl')).toMatchObject({
      id: 'GEOID',
      name: 'NAMELSAD10',
      state: null,
    });
    expect(() => layerFields(['NAME', 'NAMELSAD'], 'cd')).toThrow(LayerFieldError);
    expect(() => layerFields(['GEOID20', 'NAME'], 'cd')).toThrow(LayerFieldError);
  });

  /** A zipped one-feature-per-district layer of fixture squares with the given properties. */
  async function zippedLayer(properties: readonly Record<string, string>[]): Promise<Buffer> {
    const layer = {
      type: 'FeatureCollection',
      features: properties.map((props, i) => ({
        type: 'Feature',
        properties: props,
        geometry: {
          type: 'Polygon',
          coordinates: [
            [
              [i * 2, 0],
              [i * 2 + 1, 0],
              [i * 2 + 1, 1],
              [i * 2, 1],
              [i * 2, 0],
            ],
          ],
        },
      })),
    };
    const shapefile = await mapshaper.applyCommands(
      '-i layer.json -o tl_fixture.shp format=shapefile',
      { 'layer.json': layer },
    );
    return storedZip(
      Object.entries(shapefile).map(([name, data]) => ({
        name,
        data: typeof data === 'string' ? Buffer.from(data, 'utf8') : data,
      })),
    );
  }

  function served(year: number, file: string, zip: Buffer) {
    const dir = pastLayerDir(year, 'cd');
    return scriptedRun((url) => {
      if (url === dir) return { kind: 'body', contentType: 'text/html', body: page([file]) };
      if (url === `${dir}${file}`)
        return { kind: 'body', contentType: 'application/zip', body: zip };
      return undefined;
    });
  }

  it('a 2022 cd118 layer whose fields carry the 20 suffix is read', async () => {
    const zip = await zippedLayer([
      { STATEFP20: '37', GEOID20: '3701', CD118FP: '01', NAMELSAD20: 'Congressional District 1' },
      { STATEFP20: '37', GEOID20: '3702', CD118FP: '02', NAMELSAD20: 'Congressional District 2' },
    ]);
    const { ctx } = served(2022, 'tl_2022_37_cd118.zip', zip);
    const result = await loadPastLayer(ctx, 2022, 'cd', '37');
    if (result.status !== 'ok') throw new Error(JSON.stringify(result));
    expect(result.file).toBe('tl_2022_37_cd118.zip');
    expect(result.sha256).toBe(createHash('sha256').update(zip).digest('hex'));
    expect(result.features.map((f) => [f.geoid, f.code])).toEqual([
      ['3701', '01'],
      ['3702', '02'],
    ]);
    expect(result.features.every((f) => /^[0-9a-f]+$/.test(f.wkbHex))).toBe(true);
    const national = served(
      2022,
      'tl_2022_us_cd118.zip',
      await zippedLayer([
        { STATEFP20: '37', GEOID20: '3701', CD118FP: '01', NAMELSAD20: 'District 1' },
        { STATEFP20: '53', GEOID20: '5301', CD118FP: '01', NAMELSAD20: 'District 1' },
      ]),
    );
    const filtered = await loadPastLayer(national.ctx, 2022, 'cd', '53');
    expect(filtered.status === 'ok' ? filtered.features.map((f) => f.geoid) : filtered).toEqual([
      '5301',
    ]);
  });

  it('a layer with GEOID and NAMELSAD reads as before', async () => {
    const zip = await zippedLayer([
      { STATEFP: '37', GEOID: '3701', CD119FP: '01', NAMELSAD: 'Congressional District 1' },
      { STATEFP: '53', GEOID: '5301', CD119FP: '01', NAMELSAD: 'Congressional District 1' },
    ]);
    const state = served(2024, 'tl_2024_37_cd119.zip', zip);
    const result = await loadPastLayer(state.ctx, 2024, 'cd', '37');
    expect(result.status === 'ok' ? result.features.map((f) => [f.geoid, f.code]) : result).toEqual(
      [
        ['3701', '01'],
        ['5301', '01'],
      ],
    );
    const national = served(2024, 'tl_2024_us_cd119.zip', zip);
    const filtered = await loadPastLayer(national.ctx, 2024, 'cd', '53');
    expect(filtered.status === 'ok' ? filtered.features.map((f) => f.geoid) : filtered).toEqual([
      '5301',
    ]);
  });

  it('a layer with no id or name field throws LayerFieldError', async () => {
    const zip = await zippedLayer([{ STATEFP: '37', GEOIDFQ: 'x3701', CD119FP: '01', NAME: '1' }]);
    const { ctx } = served(2024, 'tl_2024_37_cd119.zip', zip);
    await expect(loadPastLayer(ctx, 2024, 'cd', '37')).rejects.toThrow(LayerFieldError);
  });
});

describe('plans in force at the 2020 general', () => {
  /** North Carolina's State Plane (NAD83, metres), the projection of the General Assembly's files. */
  const NC_STATE_PLANE =
    '+proj=lcc +x_0=609601.22 +lon_0=-79 +lat_1=34.33333333333334 +lat_2=36.16666666666666 +lat_0=33.75 +datum=NAD83';

  /** A zipped plan of fixture squares near 79W 35N, one per DISTRICT value, in State Plane with its `.prj`. */
  async function zippedPlan(districts: readonly (string | number)[]): Promise<Buffer> {
    const layer = {
      type: 'FeatureCollection',
      features: districts.map((district, i) => ({
        type: 'Feature',
        properties: { DISTRICT: district, POPULATION: 1 },
        geometry: {
          type: 'Polygon',
          coordinates: [
            [
              [-79 + i * 0.2, 35],
              [-78.9 + i * 0.2, 35],
              [-78.9 + i * 0.2, 35.1],
              [-79 + i * 0.2, 35.1],
              [-79 + i * 0.2, 35],
            ],
          ],
        },
      })),
    };
    const shapefile = await mapshaper.applyCommands(
      `-i layer.json -proj ${NC_STATE_PLANE} -o fixture-plan.shp format=shapefile`,
      { 'layer.json': layer },
    );
    expect(Object.keys(shapefile)).toContain('fixture-plan.prj');
    return storedZip(
      Object.entries(shapefile).map(([name, data]) => ({
        name,
        data: typeof data === 'string' ? Buffer.from(data, 'utf8') : data,
      })),
    );
  }

  /** The first point of a hex WKB multipolygon (little-endian, as multiPolygonToWkb writes it). */
  function firstPoint(wkbHex: string): [number, number] {
    const bytes = Buffer.from(wkbHex, 'hex');
    expect(bytes[0]).toBe(1);
    return [bytes.readDoubleLE(22), bytes.readDoubleLE(30)];
  }

  const NC_CD = PLAN_CHANGES.find((change) => change.state === 'NC' && change.layer === 'cd');

  /** Serves TIGER2020's CD listing and national file, and each plan URL given. */
  function servedPlans(plans: Readonly<Record<string, Buffer>>) {
    const dir = pastLayerDir(2020, 'cd');
    const file = 'tl_2020_us_cd116.zip';
    return scriptedRun((url) => {
      if (url === dir) return { kind: 'body', contentType: 'text/html', body: page([file]) };
      if (url === `${dir}${file}`)
        return { kind: 'body', contentType: 'application/zip', body: Buffer.from('PK fixture') };
      const plan = plans[url];
      return plan === undefined
        ? undefined
        : { kind: 'body', contentType: 'application/x-zip-compressed', body: plan };
    });
  }

  it('lists North Carolina three times with official files, and Virginia and Mississippi redrawn', () => {
    expect(
      PLAN_CHANGES.map((change) => [
        change.year,
        change.state,
        change.layer,
        change.plan === null ? null : change.plan.districts,
      ]),
    ).toEqual([
      [2020, 'NC', 'cd', 13],
      [2020, 'NC', 'sldu', 50],
      [2020, 'NC', 'sldl', 120],
      [2020, 'VA', 'sldl', null],
      [2020, 'MS', 'sldu', null],
    ]);
    for (const change of PLAN_CHANGES) {
      if (change.plan !== null) {
        expect(change.plan.url).toMatch(
          /^https:\/\/www\.ncleg\.gov\/Files\/GIS\/Plans_Main\/\S+\.zip$/,
        );
        expect(YEAR_EDITION_DATASETS).toContain(change.plan.dataset);
      }
    }
    expect(planChangeFor(2020, 'cd', '37')?.basis).toBe('nc-sl-2019-249');
    expect(planChangeFor(2018, 'cd', '37')).toBeNull();
    expect(planChangeFor(2022, 'sldl', '37')).toBeNull();
    expect(planChangeFor(2020, 'cd', '51')).toBeNull();
  });

  it('a state flagged with no official shape is redrawn before any request, so no district maps', async () => {
    const run = scriptedRun(() => {
      throw new Error('no request is made for a redrawn layer');
    });
    await expect(loadPastLayer(run.ctx, 2020, 'sldl', '51')).resolves.toEqual({
      status: 'redrawn',
      detail: 'va-bethune-hill-remedial-2019',
    });
    await expect(loadPastLayer(run.ctx, 2020, 'sldu', '28')).resolves.toEqual({
      status: 'redrawn',
      detail: 'ms-jr-202-2019',
    });
    expect(run.fetcher.requests).toEqual([]);
  });

  it("a state flagged with an official shape reads the plan's districts, reprojected to longitude and latitude", async () => {
    if (NC_CD?.plan == null) throw new Error('no North Carolina CD plan');
    const zip = await zippedPlan(Array.from({ length: 13 }, (_, i) => String(13 - i)));
    const run = servedPlans({ [NC_CD.plan.url]: zip });
    const result = await loadPastLayer(run.ctx, 2020, 'cd', '37');
    if (result.status !== 'ok') throw new Error(JSON.stringify(result));
    expect(result).toMatchObject({
      file: 'congress-sl-2019-249.zip',
      sha256: createHash('sha256').update(zip).digest('hex'),
      dataset: 'ncleg-district-plans',
      edition: '2020',
    });
    expect(result.features.map((f) => [f.geoid, f.code]).sort()).toEqual(
      Array.from({ length: 13 }, (_, i) => {
        const code = String(i + 1).padStart(2, '0');
        return [`37${code}`, code];
      }),
    );
    for (const feature of result.features) {
      const [x, y] = firstPoint(feature.wkbHex);
      expect(x).toBeGreaterThan(-79.01);
      expect(x).toBeLessThan(-76.4);
      expect(y).toBeGreaterThan(34.99);
      expect(y).toBeLessThan(35.11);
    }
    // The plan is stored as its own dataset's 2020 edition, beside the confirmed TIGER file.
    const keys: string[] = [];
    for await (const info of run.bucket.list('datasets/')) keys.push(info.key);
    expect(keys).toContain('datasets/ncleg-district-plans/2020/congress-sl-2019-249.zip');
    expect(keys).toContain('datasets/tiger-cd-past/2020/tl_2020_us_cd116.zip');
  });

  it('a legislative plan gives the three-digit GEOIDs of the TIGER SLD layers', async () => {
    const change: PlanChange = {
      year: 2020,
      state: 'NC',
      stateFips: '37',
      layer: 'sldu',
      basis: 'fixture',
      plan: {
        dataset: 'ncleg-district-plans',
        url: 'https://www.ncleg.gov/Files/GIS/Plans_Main/fixture-senate.zip',
        sourceUrl: 'https://www.ncleg.gov/Redistricting',
        file: 'fixture-senate.zip',
        districtField: 'DISTRICT',
        districts: 2,
      },
    };
    const dir = pastLayerDir(2020, 'sldu');
    const tiger = 'tl_2020_37_sldu.zip';
    const plan = await zippedPlan([2, 1]);
    const run = scriptedRun((url) => {
      if (url === dir) return { kind: 'body', contentType: 'text/html', body: page([tiger]) };
      if (url === `${dir}${tiger}`)
        return { kind: 'body', contentType: 'application/zip', body: Buffer.from('PK fixture') };
      if (url === change.plan?.url)
        return { kind: 'body', contentType: 'application/zip', body: plan };
      return undefined;
    });
    const result = await loadPastLayer(run.ctx, 2020, 'sldu', '37', [change]);
    expect(result.status === 'ok' ? result.features.map((f) => [f.geoid, f.code]) : result).toEqual(
      [
        ['37002', '002'],
        ['37001', '001'],
      ],
    );
  });

  it('a plan file whose districts are not the plan’s maps no district', async () => {
    if (NC_CD?.plan == null) throw new Error('no North Carolina CD plan');
    for (const districts of [
      ['1', '2'],
      Array.from({ length: 13 }, (_, i) => (i === 12 ? '1' : String(i + 1))),
      Array.from({ length: 13 }, (_, i) => (i === 12 ? 'X' : String(i + 1))),
    ]) {
      const run = servedPlans({ [NC_CD.plan.url]: await zippedPlan(districts) });
      const result = await loadPastLayer(run.ctx, 2020, 'cd', '37');
      expect(result.status).toBe('failed');
      expect(result.status === 'ok' ? '' : result.detail).toMatch(
        /^plan_shape:congress-sl-2019-249\.zip:/,
      );
    }
  });

  it('an unreachable plan file fails the layer and never falls back to the TIGER shape', async () => {
    const run = servedPlans({});
    await expect(loadPastLayer(run.ctx, 2020, 'cd', '37')).resolves.toEqual({
      status: 'failed',
      detail: 'plan:http_status:congress-sl-2019-249.zip',
    });
  });

  it('a state with no plan change reads the TIGER layer of the year as before', async () => {
    const zip = await zippedLayer2020();
    const dir = pastLayerDir(2020, 'cd');
    const file = 'tl_2020_us_cd116.zip';
    const run = scriptedRun((url) => {
      if (url === dir) return { kind: 'body', contentType: 'text/html', body: page([file]) };
      if (url === `${dir}${file}`)
        return { kind: 'body', contentType: 'application/zip', body: zip };
      return undefined;
    });
    const result = await loadPastLayer(run.ctx, 2020, 'cd', '53');
    expect(result).toMatchObject({ status: 'ok', dataset: 'tiger-cd-past', edition: '2020' });
    expect(result.status === 'ok' ? result.features.map((f) => f.geoid) : result).toEqual(['5301']);
  });

  /** A national cd116 fixture layer with one North Carolina and one Washington district. */
  async function zippedLayer2020(): Promise<Buffer> {
    const layer = {
      type: 'FeatureCollection',
      features: [
        { STATEFP: '37', GEOID: '3701', CD116FP: '01', NAMELSAD: 'Congressional District 1' },
        { STATEFP: '53', GEOID: '5301', CD116FP: '01', NAMELSAD: 'Congressional District 1' },
      ].map((properties, i) => ({
        type: 'Feature',
        properties,
        geometry: {
          type: 'Polygon',
          coordinates: [
            [
              [i * 2, 0],
              [i * 2 + 1, 0],
              [i * 2 + 1, 1],
              [i * 2, 1],
              [i * 2, 0],
            ],
          ],
        },
      })),
    };
    const shapefile = await mapshaper.applyCommands(
      '-i layer.json -o tl_fixture.shp format=shapefile',
      { 'layer.json': layer },
    );
    return storedZip(
      Object.entries(shapefile).map(([name, data]) => ({
        name,
        data: typeof data === 'string' ? Buffer.from(data, 'utf8') : data,
      })),
    );
  }
});
