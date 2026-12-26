import { createHash } from 'node:crypto';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { stableJson } from './stable-json.ts';
import {
  MapAssetError,
  SPRITE_FILE,
  STYLE_FILE,
  etagOf,
  ifNoneMatchHits,
  loadMapAssets,
  mapAssetsDir,
  mapOrigin,
  mapSources,
  servedStyle,
} from './style.ts';

// L-map-style against the committed generated files.

const ORIGIN = 'https://example.test';
const HOSTS = {
  tilesUrl: 'https://tiles.example.test/planet',
  glyphsUrl: 'https://tiles.example.test/fonts/{fontstack}/{range}.pbf',
};
const ASSET_FILES = [
  'style-light.json',
  'style-dark.json',
  'sprite.inputs.sha256',
  'sprite.json',
  'sprite.png',
  'sprite@2x.json',
  'sprite@2x.png',
  'previous/sprite.inputs.sha256',
  'previous/sprite.json',
  'previous/sprite.png',
  'previous/sprite@2x.json',
  'previous/sprite@2x.png',
];
const SOURCE_IDS = [
  'cr-offices',
  'cr-districts-federal',
  'cr-districts-state',
  'cr-districts-county',
  'cr-districts-local',
  'cr-mask',
];

type Style = {
  glyphs: string;
  sprite: string;
  layers: unknown[];
  sources: Record<string, Record<string, unknown>>;
};

const temporaryDirs: string[] = [];

afterEach(() => {
  for (const dir of temporaryDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

// A copy of the committed folder, without the files named in `omit`.
function copyOfAssets(omit: readonly string[] = []): string {
  const dir = mkdtempSync(join(tmpdir(), 'map-assets-'));
  temporaryDirs.push(dir);
  for (const file of ASSET_FILES) {
    if (!omit.includes(file)) {
      mkdirSync(dirname(join(dir, file)), { recursive: true });
      copyFileSync(join(mapAssetsDir(), file), join(dir, file));
    }
  }
  return dir;
}

function thrown(step: () => unknown): MapAssetError {
  try {
    step();
  } catch (error) {
    if (error instanceof MapAssetError) {
      return error;
    }
    throw error;
  }
  throw new Error('no MapAssetError was thrown');
}

describe('L-map-style', () => {
  it('six sources at the current version', () => {
    const sources = mapSources(ORIGIN, 'abc123');
    expect(sources.map((source) => source.id)).toEqual(SOURCE_IDS);
    expect(sources.map((source) => source.tiles)).toEqual([
      'https://example.test/tiles/abc123/offices/{z}/{x}/{y}.mvt',
      'https://example.test/tiles/abc123/districts/federal/{z}/{x}/{y}.mvt',
      'https://example.test/tiles/abc123/districts/state/{z}/{x}/{y}.mvt',
      'https://example.test/tiles/abc123/districts/county/{z}/{x}/{y}.mvt',
      'https://example.test/tiles/abc123/districts/local/{z}/{x}/{y}.mvt',
      'https://example.test/tiles/abc123/mask/{z}/{x}/{y}.mvt',
    ]);
    expect(sources.map((source) => [source.minzoom, source.maxzoom])).toEqual([
      [3, 14],
      [3, 12],
      [3, 12],
      [5, 12],
      [8, 12],
      [3, 10],
    ]);
    expect(sources.map((source) => [source.layer, source.level])).toEqual([
      ['offices', null],
      ['districts', 'federal'],
      ['districts', 'state'],
      ['districts', 'county'],
      ['districts', 'local'],
      ['mask', null],
    ]);
  });

  it('the fill', () => {
    const assets = loadMapAssets(mapAssetsDir());
    const committed = JSON.parse(assets.styleText.light) as Style; // the committed generated file
    const { body, etag } = servedStyle(assets, 'light', ORIGIN, HOSTS, 'abc123');
    expect(body).not.toContain('{{');
    const style = JSON.parse(body) as Style; // the body built by servedStyle
    expect(style.glyphs).toBe(HOSTS.glyphsUrl);
    expect(style.sprite).toBe(`${ORIGIN}/map/sprite-${assets.spriteHash}`);
    expect(style.sources.openmaptiles).toEqual({ type: 'vector', url: HOSTS.tilesUrl });
    expect(Object.keys(style.sources).sort()).toEqual(['openmaptiles', ...SOURCE_IDS].sort());
    for (const source of mapSources(ORIGIN, 'abc123')) {
      expect(style.sources[source.id]).toEqual({
        type: 'vector',
        tiles: [source.tiles],
        minzoom: source.minzoom,
        maxzoom: source.maxzoom,
        attribution: '',
      });
      expect(style.sources[source.id]).not.toHaveProperty('promoteId');
    }
    expect(style.layers).toEqual(committed.layers);
    expect(body).toBe(stableJson(style));
    expect(etag).toBe(etagOf(body));
    // Every other key of the committed file is kept.
    for (const key of Object.keys(committed)) {
      if (!['glyphs', 'sprite', 'sources'].includes(key)) {
        expect(Reflect.get(style, key), key).toEqual(Reflect.get(committed, key));
      }
    }
  });

  it('the dark file is filled the same way', () => {
    const assets = loadMapAssets(mapAssetsDir());
    const light = JSON.parse(servedStyle(assets, 'light', ORIGIN, HOSTS, 'abc123').body) as Style; // built here
    const dark = JSON.parse(servedStyle(assets, 'dark', ORIGIN, HOSTS, 'abc123').body) as Style; // built here
    expect(dark.sources).toEqual(light.sources);
    expect(dark.glyphs).toBe(light.glyphs);
    expect(dark.sprite).toBe(light.sprite);
    expect(dark.layers).not.toEqual(light.layers);
  });

  it('version none', () => {
    const assets = loadMapAssets(mapAssetsDir());
    for (const source of mapSources(ORIGIN, 'none')) {
      expect(source.tiles).toContain('/tiles/none/');
    }
    const style = JSON.parse(servedStyle(assets, 'dark', ORIGIN, HOSTS, 'none').body) as Style; // built here
    for (const id of SOURCE_IDS) {
      const tiles = style.sources[id]?.tiles as string[]; // the source set by servedStyle
      expect(tiles[0]).toContain('/tiles/none/');
    }
  });

  it('etags', () => {
    const first = etagOf('{"a":1}\n');
    expect(first).toMatch(/^"[0-9a-f]{16}"$/);
    expect(first).toBe(
      `"${createHash('sha256').update('{"a":1}\n', 'utf8').digest('hex').slice(0, 16)}"`,
    );
    expect(etagOf('{"a":2}\n')).not.toBe(first);
    expect(ifNoneMatchHits(first, first)).toBe(true);
    expect(ifNoneMatchHits(`"0000000000000000", ${first}`, first)).toBe(true);
    expect(ifNoneMatchHits(`W/${first}`, first)).toBe(true);
    expect(ifNoneMatchHits('*', first)).toBe(true);
    expect(ifNoneMatchHits('"0000000000000000"', first)).toBe(false);
    expect(ifNoneMatchHits(undefined, first)).toBe(false);
  });

  it('origins', () => {
    const requestUrl = 'http://192.168.1.20:8080/map/style-light.json?v=abc';
    expect(
      mapOrigin(
        { PUBLIC_URL: 'https://app.example.test', mapUrlsFromRequestOrigin: true },
        requestUrl,
      ),
    ).toBe('http://192.168.1.20:8080');
    expect(
      mapOrigin(
        { PUBLIC_URL: 'https://app.example.test', mapUrlsFromRequestOrigin: false },
        requestUrl,
      ),
    ).toBe('https://app.example.test');
  });

  it('assets', () => {
    const assets = loadMapAssets(mapAssetsDir());
    const inputs = readFileSync(join(mapAssetsDir(), 'sprite.inputs.sha256'), 'utf8').trim();
    expect(assets.spriteHash).toBe(inputs.slice(0, 12));
    expect(assets.spriteHash).toMatch(/^[0-9a-f]{12}$/);
    expect([...assets.spriteFiles.keys()].sort()).toEqual(
      ['sprite.json', 'sprite.png', 'sprite@2x.json', 'sprite@2x.png'].sort(),
    );
    expect(assets.spriteFiles.get('sprite@2x.png')?.contentType).toBe('image/png');
    expect(assets.spriteFiles.get('sprite.json')?.contentType).toBe('application/json');

    // The sprite of the release before, for a page that still draws with its style.
    const before = readFileSync(join(mapAssetsDir(), 'previous/sprite.inputs.sha256'), 'utf8');
    expect(assets.previousSprite.hash).toBe(before.slice(0, 12));
    expect(assets.previousSprite.hash).not.toBe(assets.spriteHash);
    expect([...assets.previousSprite.files.keys()]).toEqual([...assets.spriteFiles.keys()]);
    expect(thrown(() => loadMapAssets(copyOfAssets(['previous/sprite@2x.json']))).file).toBe(
      'previous/sprite@2x.json',
    );

    const missing = thrown(() => loadMapAssets(copyOfAssets(['sprite@2x.png'])));
    expect(missing.file).toBe('sprite@2x.png');
    expect(missing.message).toContain('sprite@2x.png');

    const moved = copyOfAssets();
    const light = readFileSync(join(moved, 'style-light.json'), 'utf8');
    writeFileSync(
      join(moved, 'style-light.json'),
      light.replace(
        '"{{MAP_GLYPHS_URL}}"',
        '"https://glyphs.example.test/{fontstack}/{range}.pbf"',
      ),
    );
    const notPlaceholder = thrown(() => loadMapAssets(moved));
    expect(notPlaceholder.file).toBe('style-light.json');

    const badHash = copyOfAssets();
    writeFileSync(join(badHash, 'sprite.inputs.sha256'), 'ABC\n');
    expect(thrown(() => loadMapAssets(badHash)).file).toBe('sprite.inputs.sha256');
  });

  it('the file name patterns', () => {
    expect(STYLE_FILE.test('style-light.json')).toBe(true);
    expect(STYLE_FILE.test('style-dark.json')).toBe(true);
    expect(STYLE_FILE.test('style-sepia.json')).toBe(false);
    expect(SPRITE_FILE.exec('sprite-0123456789ab@2x.png')?.slice(1)).toEqual([
      '0123456789ab',
      '@2x',
      'png',
    ]);
    expect(SPRITE_FILE.test('sprite-0123456789ab.json')).toBe(true);
    expect(SPRITE_FILE.test('sprite-0123456789a.json')).toBe(false);
    expect(SPRITE_FILE.test('sprite-0123456789AB.json')).toBe(false);
  });
});
