import { REGIONS, tileOf, tilesInBox } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import {
  ADDED_LAYERS_METHOD,
  TILE_PERF_GROUPS,
  TILE_PERF_POINTS,
  TilesArgsError,
  assertLocalBaseUrl,
  buildRecord,
  environmentFor,
  main,
  nearestRankP95,
  parseTilesArgs,
  readPrewarmLine,
  ringOffsets,
  selectTiles,
  serverMsFrom,
  tilePath,
  tileZoomOf,
  zoomBandOf,
} from './tiles.ts';
import type { PerfGroup, PrewarmLine, RecordInput, TileSample, TilesDeps } from './tiles.ts';
import { PerfArgsError } from './api.ts';
import { PERF_POINTS } from './points.ts';

const BASE = 'http://localhost:8080';
const OUT = '/p/m03-tile-uncached.json';

function argsError(argv: readonly string[]): TilesArgsError {
  try {
    parseTilesArgs(argv);
  } catch (error) {
    if (error instanceof TilesArgsError) return error;
    throw error;
  }
  throw new Error('expected a TilesArgsError');
}

function samplesOf(group: PerfGroup, ms: (i: number) => number, status = 200): TileSample[] {
  return Array.from({ length: group.size }, (_, i) => ({
    z: group.zooms[i % group.zooms.length] ?? 0,
    x: i,
    y: i,
    status,
    serverMs: ms(i),
    bytes: 100,
  }));
}

const PREWARM: PrewarmLine = {
  version: 'abcdef123456',
  reason: 'score',
  tiles: { offices: { '3': 10, '4': 20, '8': 40 }, mask: { '5': 4, '6': 4, '7': 4 } },
  p95Ms: { offices: { '3': 12, '4': 30, '8': 90 }, mask: { '5': 40, '6': 70, '7': 50 } },
  total: 82,
  durationMs: 5000,
};

function input(
  ms: (group: number, i: number) => number,
  prewarm: PrewarmLine | null = PREWARM,
): RecordInput {
  return {
    date: '2026-11-30T12:00:00.000Z',
    gitSha: 'a'.repeat(40),
    baseUrl: BASE,
    device: 'Fixture CPU (darwin arm64)',
    tileVersion: 'abcdef123456',
    areas: ['lower48'],
    groups: TILE_PERF_GROUPS.map((group, g) => ({
      group,
      samples: samplesOf(group, (i) => ms(g, i)),
    })),
    prewarm,
    notes: [],
  };
}

describe('parseTilesArgs', () => {
  it('arguments', () => {
    expect(argsError([]).message).toBe('--base-url and --out are required');
    expect(argsError(['--out', OUT]).message).toContain('--base-url');
    expect(argsError(['--base-url', BASE]).message).toContain('--out');
    expect(argsError(['--base-url', BASE, '--out', OUT, '--fast']).message).toContain('--fast');
    expect(argsError(['--base-url', BASE, '--out', OUT, '--version', 'Bad!']).message).toContain(
      '--version',
    );
    expect(parseTilesArgs(['--base-url', `${BASE}/`, '--out', OUT])).toEqual({
      baseUrl: BASE,
      out: OUT,
      version: null,
      prewarmLog: null,
      requireFreshVersion: false,
      newVersion: false,
      addedLayers: false,
      adminUrl: 'http://localhost:8070',
    });
    expect(
      parseTilesArgs([
        '--base-url',
        BASE,
        '--out',
        OUT,
        '--version',
        'abcdef123456',
        '--prewarm-log',
        '/s/standin.log',
      ]),
    ).toMatchObject({
      baseUrl: BASE,
      out: OUT,
      version: 'abcdef123456',
      prewarmLog: '/s/standin.log',
    });
  });

  it('fresh-version flag parses', () => {
    const argv = [
      '--base-url',
      BASE,
      '--require-fresh-version',
      '--version',
      'ab12cd34ef56',
      '--prewarm-log',
      '/tmp/l.log',
      '--out',
      '/tmp/t.json',
    ];
    expect(parseTilesArgs(argv)).toMatchObject({
      requireFreshVersion: true,
      version: 'ab12cd34ef56',
      prewarmLog: '/tmp/l.log',
      out: '/tmp/t.json',
    });
    expect(argsError([...argv, '--require-fresh-version']).message).toContain('twice');
    const remote = argsError(argv.map((arg) => (arg === BASE ? 'https://example.org' : arg)));
    expect(remote.message).toContain('--base-url');
    expect(remote.message).not.toContain('example.org');
  });

  it('new version is a mode of its own', () => {
    const argv = ['--base-url', BASE, '--new-version'];
    expect(parseTilesArgs(argv)).toMatchObject({ newVersion: true, out: null });
    for (const extra of [
      ['--out', '/tmp/t.json'],
      ['--version', 'v1'],
      ['--prewarm-log', '/tmp/l.log'],
      ['--require-fresh-version'],
      ['--added-layers'],
    ]) {
      expect(argsError([...argv, ...extra]).message).toContain(extra[0]);
    }
    expect(argsError(['--new-version']).message).toContain('--base-url');
    for (const url of ['https://example.org', 'http://127.0.0.1:8080', `${BASE}/`]) {
      expect(argsError(['--base-url', url, '--new-version']).message).toContain('--base-url');
    }
  });

  it('the admin server is local only', () => {
    const argv = ['--base-url', BASE, '--new-version'];
    expect(parseTilesArgs(argv).adminUrl).toBe('http://localhost:8070');
    expect(parseTilesArgs([...argv, '--admin-url', 'http://localhost:8070']).adminUrl).toBe(
      'http://localhost:8070',
    );
    const remote = argsError([...argv, '--admin-url', 'https://example.org']);
    expect(remote.message).toContain('--admin-url');
    expect(remote.message).not.toContain('example.org');
    expect(
      argsError(['--base-url', BASE, '--out', OUT, '--admin-url', 'http://localhost:8070']).message,
    ).toContain('--admin-url');
  });
});

describe('assertLocalBaseUrl', () => {
  it('local stand-in only', () => {
    expect(() => {
      assertLocalBaseUrl('http://localhost:8080');
    }).not.toThrow();
    expect(() => {
      assertLocalBaseUrl('https://staging.example.org');
    }).toThrow(PerfArgsError);
  });
});

describe('tileZoomOf', () => {
  it('zoom of a tile key', () => {
    expect(tileZoomOf('tiles/ab12cd34ef56/districts-local/9/120/200')).toBe(9);
    expect(tileZoomOf('tiles/ab12cd34ef56/mask/3/1/2')).toBe(3);
    expect(tileZoomOf('other/key')).toBeNull();
    expect(tileZoomOf('tiles/ab12cd34ef56/mask/3/1')).toBeNull();
  });
});

describe('TILE_PERF_GROUPS', () => {
  it('groups sum to 200', () => {
    expect(TILE_PERF_GROUPS).toHaveLength(12);
    expect(TILE_PERF_GROUPS.reduce((n, group) => n + group.size, 0)).toBe(200);
    expect(TILE_PERF_GROUPS.map((group) => group.size)).toEqual([
      17, 17, 17, 17, 17, 17, 17, 17, 16, 16, 16, 16,
    ]);
    expect(TILE_PERF_GROUPS.map((group) => `${group.layer}:${String(group.band)}`)).toEqual([
      'offices:2',
      'offices:3',
      'offices:p',
      'districts-federal:2',
      'districts-federal:3',
      'districts-state:2',
      'districts-state:3',
      'districts-county:2',
      'districts-county:3',
      'districts-local:2',
      'districts-local:3',
      'mask:2',
    ]);
    expect(TILE_PERF_GROUPS[2]?.zooms).toEqual([13, 14]);
    expect(TILE_PERF_GROUPS[11]?.zooms).toEqual([9, 10]);
    for (const group of TILE_PERF_GROUPS) {
      expect(group.zooms.map((z) => zoomBandOf(z))).toEqual([group.band, group.band]);
    }
  });
});

describe('zoomBandOf', () => {
  it('zoom bands', () => {
    expect([3, 4, 5, 7, 8, 10, 11, 12, 13, 14].map((z) => zoomBandOf(z))).toEqual([
      0,
      0,
      1,
      1,
      2,
      2,
      3,
      3,
      'p',
      'p',
    ]);
    expect(() => zoomBandOf(2)).toThrow(RangeError);
    expect(() => zoomBandOf(15)).toThrow(RangeError);
  });
});

describe('selectTiles', () => {
  it('tiles are distinct per layer', () => {
    const taken = new Map<string, Set<string>>();
    for (const group of TILE_PERF_GROUPS) {
      const tiles = selectTiles(group, TILE_PERF_POINTS, ['lower48']);
      expect(tiles).toHaveLength(group.size);
      tiles.forEach((tile, i) => {
        expect(tile.z).toBe(group.zooms[i % 2]);
      });
      const seen = taken.get(group.layer) ?? new Set<string>();
      for (const tile of tiles) {
        const key = `${String(tile.z)}/${String(tile.x)}/${String(tile.y)}`;
        expect(seen.has(key)).toBe(false);
        seen.add(key);
      }
      taken.set(group.layer, seen);
    }
  });

  it('point tiles come first', () => {
    const first = TILE_PERF_POINTS[0];
    if (first === undefined) throw new Error('no point');
    expect(first).toEqual([PERF_POINTS[0]?.lng, PERF_POINTS[0]?.lat]);
    const offices = TILE_PERF_GROUPS[0];
    if (offices === undefined) throw new Error('no group');
    const tiles = selectTiles(offices, TILE_PERF_POINTS, ['lower48']);
    expect(tiles[0]).toEqual(tileOf(first, 9));
    expect(tiles[1]).toEqual(tileOf(first, 10));
  });

  it('neighbours follow the points ring by ring', () => {
    expect(ringOffsets(1)).toEqual([
      [0, -1],
      [1, -1],
      [1, 0],
      [1, 1],
      [0, 1],
      [-1, 1],
      [-1, 0],
      [-1, -1],
    ]);
    expect(ringOffsets(2)).toHaveLength(16);
    const point: [number, number] = [-78.6391, 35.7804];
    const group: PerfGroup = { layer: 'offices', band: 2, zooms: [9, 10], size: 6 };
    const centre9 = tileOf(point, 9);
    const centre10 = tileOf(point, 10);
    expect(selectTiles(group, [point, point], [])).toEqual([
      centre9,
      centre10,
      { z: 9, x: centre9.x, y: centre9.y - 1 },
      { z: 10, x: centre10.x, y: centre10.y - 1 },
      { z: 9, x: centre9.x + 1, y: centre9.y - 1 },
      { z: 10, x: centre10.x + 1, y: centre10.y - 1 },
    ]);
  });

  it('mask tiles are reproducible and inside the boxes', () => {
    const mask = TILE_PERF_GROUPS[11];
    if (mask === undefined) throw new Error('no group');
    const a = selectTiles(mask, TILE_PERF_POINTS, ['lower48']);
    const b = selectTiles(mask, TILE_PERF_POINTS, ['lower48']);
    expect(a).toEqual(b);
    expect(a).toHaveLength(16);
    const inside = new Set(
      [9, 10].flatMap((z) =>
        tilesInBox(REGIONS.lower48.max, z).map(
          (tile) => `${String(tile.z)}/${String(tile.x)}/${String(tile.y)}`,
        ),
      ),
    );
    for (const tile of a) {
      expect(inside.has(`${String(tile.z)}/${String(tile.x)}/${String(tile.y)}`)).toBe(true);
    }
    expect(
      new Set(a.map((tile) => `${String(tile.z)}/${String(tile.x)}/${String(tile.y)}`)).size,
    ).toBe(16);
  });

  it('the mask of Alaska draws from both sides of the antimeridian only inside its box', () => {
    const mask = TILE_PERF_GROUPS[11];
    if (mask === undefined) throw new Error('no group');
    const tiles = selectTiles(mask, TILE_PERF_POINTS, ['alaska']);
    expect(tiles).toHaveLength(16);
    const inside = new Set(
      [9, 10].flatMap((z) =>
        [[172, 50.5, 180, 72.5] as const, [-180, 50.5, -128, 72.5] as const].flatMap((box) =>
          tilesInBox(box, z).map((tile) => `${String(tile.z)}/${String(tile.x)}/${String(tile.y)}`),
        ),
      ),
    );
    for (const tile of tiles) {
      expect(inside.has(`${String(tile.z)}/${String(tile.x)}/${String(tile.y)}`)).toBe(true);
    }
  });
});

describe('serverMsFrom', () => {
  it('server time', () => {
    expect(serverMsFrom('app;dur=42')).toBe(42);
    expect(serverMsFrom('app;dur=7.5')).toBe(7.5);
    expect(() => serverMsFrom('app;dur=x')).toThrow();
    expect(() => serverMsFrom(null)).toThrow();
    expect(() => serverMsFrom('db;dur=3')).toThrow();
  });
});

describe('nearestRankP95', () => {
  it('nearest-rank p95', () => {
    const range = (n: number): number[] => Array.from({ length: n }, (_, i) => i + 1);
    expect(nearestRankP95(range(17))).toBe(17);
    expect(nearestRankP95(range(20))).toBe(19);
    expect(nearestRankP95([5])).toBe(5);
    expect(nearestRankP95([...range(20)].reverse())).toBe(19);
  });
});

describe('readPrewarmLine', () => {
  const line = (version: string, total: number): string =>
    JSON.stringify({
      time: '2026-11-30T12:00:00.000Z',
      level: 'info',
      service: 'worker',
      event: 'tiles.prewarm.done',
      version,
      reason: 'score',
      tiles: { offices: { '3': total } },
      p95Ms: { offices: { '3': 12.5 } },
      total,
      durationMs: 900,
    });

  it('the pre-warm line', () => {
    const prefixed = `worker | ${line('v1abcd', 1)}`;
    expect(readPrewarmLine([prefixed], 'v1abcd')).toEqual({
      version: 'v1abcd',
      reason: 'score',
      tiles: { offices: { '3': 1 } },
      p95Ms: { offices: { '3': 12.5 } },
      total: 1,
      durationMs: 900,
    });
    expect(readPrewarmLine([line('v1abcd', 2)], 'v1abcd')?.total).toBe(2);
    expect(
      readPrewarmLine(
        [`[worker] ${line('v1abcd', 1)}`, 'not json {', line('v1abcd', 3), line('v2abcd', 9)],
        'v1abcd',
      )?.total,
    ).toBe(3);
    expect(readPrewarmLine([line('v2abcd', 9)], 'v1abcd')).toBeNull();
    expect(readPrewarmLine(['[worker] {"event":"tiles.prewarm.started"}'], 'v1abcd')).toBeNull();
    expect(readPrewarmLine([], 'v1abcd')).toBeNull();
  });
});

describe('buildRecord', () => {
  it('the record', () => {
    const at150 = buildRecord(input((g, i) => (g === 4 && i === 0 ? 150 : 149)));
    // 17 samples: nearest rank 17 is the largest, so one 150 sets the group's p95.
    expect(at150.http.groups[4]?.p95Ms).toBe(150);
    expect(at150.http.groups[4]?.pass).toBe(false);
    expect(at150.pass).toBe(false);

    const all149 = buildRecord(input(() => 149));
    expect(all149.pass).toBe(true);
    expect(all149.http.sampleSize).toBe(200);
    expect(all149.http.groups).toHaveLength(12);
    expect(all149.budget).toBe('BUD-tile-uncached');
    expect(all149.target).toEqual({ statistic: 'p95', ms: 150, rule: 'under' });
    expect(all149.environment).toBe('local');

    expect(
      buildRecord({ ...input(() => 1), baseUrl: 'https://staging.example.test' }).environment,
    ).toBe('staging');
    expect(environmentFor('http://127.0.0.1:8080')).toBe('local');
    expect(environmentFor('http://[::1]:8080')).toBe('local');

    // The band rows of the pre-warm take the largest per-zoom p95; zoom 8 is its own row.
    expect(all149.prewarm?.rows).toEqual([
      { layer: 'offices', band: 0, zooms: [3, 4], p95UpperBoundMs: 30, pass: true },
      { layer: 'offices', band: 2, zooms: [8], p95UpperBoundMs: 90, pass: true },
      { layer: 'mask', band: 1, zooms: [5, 6, 7], p95UpperBoundMs: 70, pass: true },
    ]);
    const slowPrewarm = buildRecord(
      input(() => 149, { ...PREWARM, p95Ms: { ...PREWARM.p95Ms, mask: { '5': 40, '6': 150 } } }),
    );
    expect(slowPrewarm.prewarm?.rows.find((row) => row.layer === 'mask')?.pass).toBe(false);
    expect(slowPrewarm.pass).toBe(false);
  });

  it('a 503 fails its group whatever the p95', () => {
    const base = input(() => 10);
    const groups = base.groups.map((entry, g) =>
      g === 0
        ? {
            group: entry.group,
            samples: entry.samples.map((s, i) => (i === 0 ? { ...s, status: 503 } : s)),
          }
        : entry,
    );
    const record = buildRecord({ ...base, groups });
    expect(record.http.groups[0]?.p95Ms).toBe(10);
    expect(record.http.groups[0]?.pass).toBe(false);
    expect(record.pass).toBe(false);
  });
});

describe('tilePath', () => {
  it('names the routes of the three layers', () => {
    expect(tilePath('abcdef123456', 'offices', { z: 9, x: 1, y: 2 })).toBe(
      '/tiles/abcdef123456/offices/9/1/2.mvt',
    );
    expect(tilePath('abcdef123456', 'districts-local', { z: 11, x: 3, y: 4 })).toBe(
      '/tiles/abcdef123456/districts/local/11/3/4.mvt',
    );
    expect(tilePath('abcdef123456', 'mask', { z: 10, x: 5, y: 6 })).toBe(
      '/tiles/abcdef123456/mask/10/5/6.mvt',
    );
  });
});

describe('main', () => {
  type Reply = { status: number; headers: Record<string, string>; body?: string };

  function fakeDeps(
    tile: (path: string, index: number) => Reply,
    files: Record<string, string> = {},
    stored: { meta?: string; keys?: readonly string[]; listFails?: boolean } = {},
  ) {
    const printed: string[] = [];
    const written = new Map<string, string>();
    const tilePaths: string[] = [];
    const tileHeaders: unknown[] = [];
    const prefixes: string[] = [];
    const deps: TilesDeps = {
      fetch: (input: string | URL | Request, init?: RequestInit) => {
        const url = new URL(
          typeof input === 'string' ? input : input instanceof URL ? input.href : input.url,
        );
        let reply: Reply;
        if (url.pathname === '/v1/coverage') {
          reply = {
            status: 200,
            headers: {},
            body: JSON.stringify({ states: ['NC'], areas: ['lower48'] }),
          };
        } else if (url.pathname === '/v1/map/meta') {
          reply =
            stored.meta === undefined
              ? { status: 404, headers: {}, body: '{}' }
              : { status: 200, headers: {}, body: JSON.stringify({ tileVersion: stored.meta }) };
        } else {
          tilePaths.push(url.pathname);
          tileHeaders.push(init?.headers);
          reply = tile(url.pathname, tilePaths.length - 1);
        }
        return Promise.resolve(
          new Response(reply.body ?? null, { status: reply.status, headers: reply.headers }),
        );
      },
      readText: (path) => Promise.resolve(files[path] ?? written.get(path) ?? null),
      writeText: (path, text) => {
        written.set(path, text);
        return Promise.resolve();
      },
      print: (line) => printed.push(line),
      gitSha: () => 'b'.repeat(40),
      device: () => 'Fixture CPU (darwin arm64)',
      now: () => new Date('2026-11-30T12:00:00.000Z'),
      sleep: () => Promise.reject(new Error('a measurement does not wait')),
      nowMs: () => 0,
      mediaKeys: async function* (prefix) {
        prefixes.push(prefix);
        await Promise.resolve();
        if (stored.listFails === true) throw new Error('fixture-secret-endpoint');
        yield* stored.keys ?? [];
      },
      appVersion: () => Promise.resolve('1.2.3'),
    };
    return { deps, printed, written, tilePaths, tileHeaders, prefixes };
  }

  const ok: Reply = {
    status: 200,
    headers: {
      'Server-Timing': 'app;dur=12',
      'Cache-Control': 'public, max-age=31536000, immutable',
    },
    body: 'mvt',
  };

  it('measures 200 tiles one at a time and writes the record', async () => {
    const log = `[worker] ${JSON.stringify({ event: 'tiles.prewarm.done', version: 'abcdef123456', tiles: { offices: { '3': 2 } }, p95Ms: { offices: { '3': 5 } }, total: 2, durationMs: 10 })}`;
    const run = fakeDeps(() => ok, { '/s/standin.log': log });
    const code = await main(
      [
        '--base-url',
        BASE,
        '--out',
        OUT,
        '--version',
        'abcdef123456',
        '--prewarm-log',
        '/s/standin.log',
      ],
      run.deps,
    );
    expect(code).toBe(0);
    expect(run.tilePaths).toHaveLength(200);
    expect(run.tileHeaders[0]).toEqual({ 'Accept-Encoding': 'gzip' });
    const record = JSON.parse(run.written.get(OUT) ?? '{}') as {
      http: { sampleSize: number };
      prewarm: unknown;
      pass: boolean;
      environment: string;
    };
    expect(record.http.sampleSize).toBe(200);
    expect(record.environment).toBe('local');
    expect(record.pass).toBe(true);
    expect(record.prewarm).not.toBeNull();
    expect(run.printed.at(-1)).toContain('pass');

    // A second run for the same version would read cached tiles.
    const again = await main(['--base-url', BASE, '--out', OUT, '--version', 'abcdef123456'], {
      ...run.deps,
      readText: (path) => Promise.resolve(run.written.get(path) ?? null),
    });
    expect(again).toBe(3);
  });

  it('measures the added layers in a record of their own', async () => {
    const run = fakeDeps((path) =>
      path.includes('/precincts/') ? { status: 204, headers: ok.headers } : ok,
    );
    const args = ['--base-url', BASE, '--out', OUT, '--version', 'abcdef123456', '--added-layers'];
    expect(await main(args, run.deps)).toBe(0);
    const layers = new Set(run.tilePaths.map((path) => path.split('/').slice(3, -3).join('/')));
    expect([...layers]).toEqual(['labels', 'districts/special', 'precincts']);
    expect(run.tilePaths).toHaveLength(6 * 17);
    // Denver's zoom 9 tile comes first among the special districts'.
    expect(run.tilePaths.find((path) => path.includes('/special/'))).toContain(
      '/special/9/106/194',
    );
    const record = JSON.parse(run.written.get(OUT) ?? '{}') as { method: string; notes: string[] };
    expect(record.method).toBe(ADDED_LAYERS_METHOD);
    expect(record.notes).toContain('precincts band 3: 17 of 17 tiles are empty');
  });

  it('stops on a missing Server-Timing, a version that is not current, and a status other than 200, 204 or 503', async () => {
    const noTiming = fakeDeps(() => ({ status: 200, headers: { 'Cache-Control': 'immutable' } }));
    expect(
      await main(['--base-url', BASE, '--out', OUT, '--version', 'abcdef123456'], noTiming.deps),
    ).toBe(2);
    expect(noTiming.printed).toContain('perf:tiles: tile responses carry no Server-Timing');

    const retired = fakeDeps(() => ({
      status: 200,
      headers: { 'Server-Timing': 'app;dur=3', 'Cache-Control': 'public, max-age=300' },
    }));
    expect(
      await main(['--base-url', BASE, '--out', OUT, '--version', 'abcdef123456'], retired.deps),
    ).toBe(2);
    expect(retired.printed).toContain('perf:tiles: version is not current');
    expect(retired.written.size).toBe(0);

    const notFound = fakeDeps((_, i) =>
      i === 3 ? { status: 404, headers: { 'Server-Timing': 'app;dur=1' } } : ok,
    );
    expect(
      await main(['--base-url', BASE, '--out', OUT, '--version', 'abcdef123456'], notFound.deps),
    ).toBe(2);

    const unavailable = fakeDeps((_, i) =>
      i === 0 ? ok : i === 5 ? { status: 503, headers: { 'Server-Timing': 'app;dur=2001' } } : ok,
    );
    expect(
      await main(['--base-url', BASE, '--out', OUT, '--version', 'abcdef123456'], unavailable.deps),
    ).toBe(0);
    const record = JSON.parse(unavailable.written.get(OUT) ?? '{}') as {
      pass: boolean;
      prewarm: unknown;
      notes: string[];
    };
    expect(record.pass).toBe(false);
    expect(record.prewarm).toBeNull();
    expect(record.notes.some((note) => note.includes('503'))).toBe(true);
    expect(record.notes.some((note) => note.includes('--prewarm-log'))).toBe(true);
  });

  it('keeps a first 503 as a sample and checks the version on the first tile', async () => {
    const timedOut: Reply = {
      status: 503,
      headers: { 'Server-Timing': 'app;dur=2004', 'Cache-Control': 'no-store' },
    };
    const run = fakeDeps((_, i) => (i === 0 ? timedOut : ok));
    expect(
      await main(['--base-url', BASE, '--out', OUT, '--version', 'abcdef123456'], run.deps),
    ).toBe(0);
    const record = JSON.parse(run.written.get(OUT) ?? '{}') as {
      pass: boolean;
      http: { groups: { samples: { status: number; serverMs: number }[] }[] };
    };
    expect(record.http.groups[0]?.samples[0]).toMatchObject({ status: 503, serverMs: 2004 });
    expect(record.pass).toBe(false);

    const retiredAfter503 = fakeDeps((_, i) =>
      i === 0
        ? timedOut
        : {
            status: 200,
            headers: { 'Server-Timing': 'app;dur=3', 'Cache-Control': 'max-age=300' },
          },
    );
    expect(
      await main(
        ['--base-url', BASE, '--out', OUT, '--version', 'abcdef123456'],
        retiredAfter503.deps,
      ),
    ).toBe(2);
    expect(retiredAfter503.printed).toContain('perf:tiles: version is not current');
  });

  it('--require-fresh-version samples only a version with no stored tile at zoom 9 or above', async () => {
    const version = 'abcdef123456';
    const argv = ['--base-url', BASE, '--out', OUT, '--require-fresh-version'];
    const low = [`tiles/${version}/offices/3/1/2`, `tiles/${version}/mask/8/1/2`];

    const fresh = fakeDeps(() => ok, {}, { meta: version, keys: low });
    expect(await main(argv, fresh.deps)).toBe(0);
    expect(fresh.prefixes).toEqual([`tiles/${version}/`]);
    expect(fresh.tilePaths).toHaveLength(200);

    const cached = fakeDeps(
      () => ok,
      {},
      { meta: version, keys: [...low, `tiles/${version}/districts-local/9/1/2`] },
    );
    expect(await main(argv, cached.deps)).toBe(3);
    expect(cached.printed).toEqual(['current tile version already has tiles at zoom 9 or above']);
    expect(cached.tilePaths).toHaveLength(0);

    const other = fakeDeps(() => ok, {}, { meta: 'ab12cd34ef56', keys: low });
    expect(await main([...argv, '--version', version], other.deps)).toBe(2);
    expect(other.printed).toEqual(['perf:tiles: --version is not the current tile version']);
    expect(other.prefixes).toEqual([]);

    const down = fakeDeps(() => ok, {}, { meta: version, listFails: true });
    expect(await main(argv, down.deps)).toBe(2);
    expect(down.printed).toEqual(['perf:tiles: the media bucket could not be listed']);
    expect(down.tilePaths).toHaveLength(0);
  });

  it('asks for --version when the map meta route has no version', async () => {
    const run = fakeDeps(() => ok);
    expect(await main(['--base-url', BASE, '--out', OUT], run.deps)).toBe(2);
    expect(run.printed.at(-1)).toContain('pass --version');
    expect(run.tilePaths).toHaveLength(0);
  });
});

describe('--new-version', () => {
  const ADMIN = 'http://localhost:8070';
  const ARGV = ['--base-url', BASE, '--new-version'];
  const CODES: Readonly<Record<string, string>> = { [BASE]: '111222', [ADMIN]: '333444' };
  const BUNDLE = 'fixture-bundle';

  type Options = {
    /** GET /v1/map/meta's answers in order, the last repeated; null answers 503. */
    versions: readonly (string | null)[];
    accountExists?: boolean;
    reloadStatus?: number;
    bundles?: readonly { id: string }[];
  };

  /** The stand-in and the admin server, each with its own mailbox and session cookie. */
  function servers(options: Options) {
    let clock = 0;
    let metaReads = 0;
    let account = options.accountExists ?? false;
    const printed: string[] = [];
    const requests: { origin: string; line: string; headers: Headers; body: string }[] = [];
    const json = (status: number, body: unknown, cookie?: string): Response =>
      new Response(JSON.stringify(body), {
        status,
        headers: cookie === undefined ? {} : { 'Set-Cookie': `${cookie}; Path=/; HttpOnly` },
      });
    const error = (status: number, code: string): Response => json(status, { error: { code } });
    const sessionOf = (origin: string): string =>
      origin === ADMIN ? 'fixture_admin=adminCookie' : 'fixture_public=publicCookie';

    const deps: TilesDeps = {
      fetch: (input: string | URL | Request, init?: RequestInit) => {
        const url = new URL(
          typeof input === 'string' ? input : input instanceof URL ? input.href : input.url,
        );
        const { origin } = url;
        const line = `${init?.method ?? 'GET'} ${url.pathname}${url.search}`;
        const headers = new Headers(init?.headers);
        const raw = typeof init?.body === 'string' ? init.body : '';
        requests.push({ origin, line, headers, body: raw });
        const body = (raw === '' ? {} : JSON.parse(raw)) as Record<string, unknown>;
        const respond = (): Response => {
          if (line === 'GET /v1/map/meta' && origin === BASE) {
            const at = Math.min(metaReads, options.versions.length - 1);
            metaReads += 1;
            const tileVersion = options.versions[at] ?? null;
            return tileVersion === null ? error(503, 'unavailable') : json(200, { tileVersion });
          }
          if (line === 'POST /v1/auth/email/start') {
            return json(200, { pendingToken: 'fixturePending' });
          }
          if (line === 'POST /v1/dev/mailbox') {
            return json(200, { code: CODES[origin] });
          }
          if (line === 'POST /v1/auth/email/verify') {
            if (body.code !== CODES[origin]) return error(422, 'code_invalid');
            if (!account) {
              if (origin === ADMIN) return error(403, 'forbidden');
              if (body.signup === undefined) return error(422, 'signup_details_required');
              account = true;
            }
            return json(200, { token: null }, sessionOf(origin));
          }
          if (headers.get('Cookie') !== sessionOf(origin)) return error(401, 'unauthenticated');
          if (line.startsWith('GET /v1/admin/bundles?') && origin === ADMIN) {
            if (url.searchParams.get('kind') !== 'full') return error(400, 'invalid_request');
            if (url.searchParams.get('status') !== 'loaded') return error(400, 'invalid_request');
            return json(200, { items: options.bundles ?? [{ id: BUNDLE }], nextCursor: null });
          }
          if (line === `POST /v1/admin/bundles/${BUNDLE}/reload` && origin === ADMIN) {
            const status = options.reloadStatus ?? 202;
            return status === 202 ? json(202, {}) : error(status, 'bundle_busy');
          }
          return error(404, 'not_found');
        };
        return Promise.resolve(respond());
      },
      readText: () => Promise.reject(new Error('no file is read')),
      writeText: () => Promise.reject(new Error('no record is written')),
      print: (text) => printed.push(text),
      gitSha: () => 'b'.repeat(40),
      device: () => 'Fixture CPU (darwin arm64)',
      now: () => new Date('2026-11-30T12:00:00.000Z'),
      sleep: (ms) => {
        clock += ms;
        return Promise.resolve();
      },
      nowMs: () => clock,
      mediaKeys: () => {
        throw new Error('the bucket is not listed');
      },
      appVersion: () => Promise.resolve('1.2.3'),
    };
    return { deps, printed, requests, clock: () => clock };
  }

  it('new-version requests carry the origin', async () => {
    const run = servers({
      versions: ['aaaaaaaaaaaa', 'aaaaaaaaaaaa', null, 'aaaaaaaaaaaa', 'bbbbbbbbbbbb'],
    });
    expect(await main(ARGV, run.deps)).toBe(0);
    expect(run.printed).toEqual(['old tile version aaaaaaaaaaaa', 'new tile version bbbbbbbbbbbb']);
    expect(run.clock()).toBe(4 * 30_000);

    for (const request of run.requests) {
      expect([BASE, ADMIN]).toContain(request.origin);
      expect(request.headers.get('Origin')).toBe(request.origin);
      expect(request.headers.get('X-OS-Client')).toBe(
        request.origin === ADMIN ? 'web/1.2.3' : 'web',
      );
    }
    expect(run.requests.filter((r) => r.origin === ADMIN).map((r) => r.line)).toEqual([
      'POST /v1/auth/email/start',
      'POST /v1/dev/mailbox',
      'POST /v1/auth/email/verify',
      'GET /v1/admin/bundles?kind=full&status=loaded&limit=1',
      `POST /v1/admin/bundles/${BUNDLE}/reload`,
    ]);
    expect(run.requests.filter((r) => r.origin === BASE && r.line.includes('admin'))).toEqual([]);
    // The two servers' sessions never cross.
    for (const request of run.requests) {
      const cookie = request.headers.get('Cookie') ?? '';
      expect(cookie).not.toContain(request.origin === ADMIN ? 'publicCookie' : 'adminCookie');
    }
    const starts = run.requests.filter((r) => r.line === 'POST /v1/auth/email/start');
    expect(starts.map((r) => r.body)).toEqual(Array(2).fill('{"email":"admin@example.test"}'));
  });

  it('prints no code, cookie or bundle id when the reload is refused', async () => {
    const run = servers({ versions: ['aaaaaaaaaaaa'], accountExists: true, reloadStatus: 409 });
    expect(await main(ARGV, run.deps)).toBe(2);
    expect(run.printed).toEqual([
      'perf:tiles: POST /v1/admin/bundles/:id/reload answered 409 bundle_busy',
    ]);
  });

  it('stops when no full bundle is loaded', async () => {
    const run = servers({ versions: ['aaaaaaaaaaaa'], bundles: [] });
    expect(await main(ARGV, run.deps)).toBe(2);
    expect(run.requests.some((r) => r.line.endsWith('/reload'))).toBe(false);
  });

  it('exits 4 when no new version comes within 3 hours', async () => {
    const run = servers({ versions: ['aaaaaaaaaaaa'], accountExists: true });
    expect(await main(ARGV, run.deps)).toBe(4);
    expect(run.clock()).toBe(3 * 60 * 60_000);
    expect(run.printed.at(-1)).toBe('perf:tiles: no new tile version within 3 hours');
  });

  it('refuses a deployed host before any request', async () => {
    const run = servers({ versions: ['aaaaaaaaaaaa'] });
    expect(await main(['--base-url', 'https://example.org', '--new-version'], run.deps)).toBe(2);
    expect(run.requests).toEqual([]);
  });
});
