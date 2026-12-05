import { join } from 'node:path';
import mapshaper from 'mapshaper';
import { describe, expect, it } from 'vitest';
import { storedZip } from '../lib/zip.fixtures.ts';
import { LayerFieldError } from '../stages/base/geometry.ts';
import { readSavedSample } from '../testing/saved-sample.ts';
import { scriptedRun } from './dataset.fixtures.ts';
import {
  congressForElectionYear,
  layerFields,
  loadPastLayer,
  pastLayerDir,
  pickPastFile,
} from './tiger-past.ts';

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
