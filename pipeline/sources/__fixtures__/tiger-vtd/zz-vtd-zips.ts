// Made-up voting district files of the fixture state ZZ (FIPS 99), built as the Census ships them:
// a VTD20 shapefile zip from `zz-vtd20.geojson` and a block assignment zip holding
// `zz-baf-vtd.txt` as its voting-district member. Four voting districts in two counties, one of
// them pseudo; two actual ones in different counties share the NAME20 `Fixture 1`.
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import mapshaper from 'mapshaper';
import { storedZip } from '../../../lib/zip.fixtures.ts';

const HERE = import.meta.dirname;

export type FixtureLayer = {
  type: 'FeatureCollection';
  features: { type: 'Feature'; properties: Record<string, string>; geometry: unknown }[];
};

/** The made-up layer, parsed afresh on each call so a test may change it. */
export async function fixtureLayer(): Promise<FixtureLayer> {
  return JSON.parse(await readFile(join(HERE, 'zz-vtd20.geojson'), 'utf8')) as FixtureLayer;
}

/** The made-up voting-district member's text. */
export async function fixtureAssignmentText(): Promise<string> {
  return readFile(join(HERE, 'zz-baf-vtd.txt'), 'utf8');
}

/** The made-up 2020 blocks of the assignment file, with P1, P3 and an internal point. */
export const FIXTURE_BLOCKS = [
  { geoid: '990010001001000', p1: 10, p3: 8, lng: 0.2, lat: 0.2 },
  { geoid: '990010001001001', p1: 20, p3: 15, lng: 0.6, lat: 0.7 },
  { geoid: '990010001002000', p1: 40, p3: 30, lng: 1.5, lat: 0.5 },
  { geoid: '990030001001000', p1: 80, p3: 60, lng: 0.5, lat: 1.5 },
  { geoid: '990030001001001', p1: 5, p3: 5, lng: 1.5, lat: 1.5 },
] as const;

/** The VTD20 zip bytes of `layer` (default: the made-up layer), with the ISO metadata member. */
export async function vtdZipBytes(layer?: FixtureLayer): Promise<Buffer> {
  const written = await mapshaper.applyCommands(
    '-i layer.json -o tl_2020_99_vtd20.shp format=shapefile',
    { 'layer.json': layer ?? (await fixtureLayer()) },
  );
  const entries = Object.entries(written).map(([name, data]) => ({
    name,
    data: typeof data === 'string' ? Buffer.from(data, 'utf8') : Buffer.from(data),
  }));
  return storedZip([
    { name: 'tl_2020_99_vtd20.shp.iso.xml', data: new Uint8Array() },
    ...entries,
  ]);
}

/** The block assignment zip bytes with `text` (default: the made-up member) as its VTD member. */
export async function bafZipBytes(text?: string): Promise<Buffer> {
  const member = Buffer.from(text ?? (await fixtureAssignmentText()), 'utf8');
  return storedZip([
    { name: 'BlockAssign_ST99_ZZ_CD.txt', data: Buffer.from('BLOCKID|DISTRICT\n', 'utf8') },
    { name: 'BlockAssign_ST99_ZZ_VTD.txt', data: member },
  ]);
}

/** Writes `bytes` as `name` in `dir` and returns the path. */
export async function writeFixture(dir: string, name: string, bytes: Uint8Array): Promise<string> {
  const path = join(dir, name);
  await writeFile(path, bytes);
  return path;
}
