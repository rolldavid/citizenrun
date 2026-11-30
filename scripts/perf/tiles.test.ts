import { REGIONS, tileOf, tilesInBox } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import {
  TILE_PERF_GROUPS,
  TILE_PERF_POINTS,
  TilesArgsError,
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
  zoomBandOf,
} from './tiles.ts';
import type { PerfGroup, PrewarmLine, RecordInput, TileSample, TilesDeps } from './tiles.ts';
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
    ).toEqual({ baseUrl: BASE, out: OUT, version: 'abcdef123456', prewarmLog: '/s/standin.log' });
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
  ) {
    const printed: string[] = [];
    const written = new Map<string, string>();
    const tilePaths: string[] = [];
    const tileHeaders: unknown[] = [];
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
          reply = { status: 404, headers: {}, body: '{}' };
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
    };
    return { deps, printed, written, tilePaths, tileHeaders };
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

  it('asks for --version when the map meta route has no version', async () => {
    const run = fakeDeps(() => ok);
    expect(await main(['--base-url', BASE, '--out', OUT], run.deps)).toBe(2);
    expect(run.printed.at(-1)).toContain('pass --version');
    expect(run.tilePaths).toHaveLength(0);
  });
});
