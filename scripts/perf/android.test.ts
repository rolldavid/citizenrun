import type * as Shared from '@citizenrun/shared';
import { describe, expect, it, vi } from 'vitest';
import {
  AndroidArgsError,
  coldStartStatistic,
  deviceLabel,
  findSurfaceViewLayer,
  findUiNode,
  frameIntervalsMs,
  main,
  mapGesturePlan,
  mapPass,
  parseAndroidArgs,
  parseGetprop,
  parseGfxinfo,
  parseSurfaceFlingerLatency,
  parseTotalTime,
  schemeForPackage,
  scrollPass,
  surfaceViewStats,
} from './android.ts';
import type { AndroidDeps, GfxStats } from './android.ts';

// The brand's development variant is a fixture, so no real identifier is needed here.
vi.mock('@citizenrun/shared', async (importOriginal) => {
  const real = await importOriginal<typeof Shared>();
  return {
    ...real,
    BRAND: {
      ...real.BRAND,
      variants: {
        ...real.BRAND.variants,
        development: {
          ...real.BRAND.variants.development,
          androidPackage: 'org.example.dev',
          scheme: 'exampledev',
        },
      },
    },
  };
});

const PKG = 'org.example.dev';

function argsError(argv: readonly string[]): AndroidArgsError {
  try {
    parseAndroidArgs(argv);
  } catch (error) {
    if (error instanceof AndroidArgsError) {
      return error;
    }
    throw error;
  }
  throw new Error('expected an AndroidArgsError');
}

describe('arguments', () => {
  it('arguments', () => {
    expect(argsError([]).message).toContain('mode');
    expect(argsError(['--package', PKG, '--out', 'x.json']).message).toContain('mode');
    expect(argsError(['fly', '--package', PKG, '--out', 'x.json']).message).toContain('mode');
    expect(argsError(['map', '--out', 'x.json']).message).toContain('--package');
    expect(argsError(['map', '--package', 'Not.An.Id', '--out', 'x.json']).message).toContain(
      '--package',
    );
    expect(argsError(['map', '--package', PKG]).message).toContain('--out');
    expect(argsError(['map', '--package', PKG, '--out', 'x.txt']).message).toContain('--out');
    expect(
      argsError(['scroll', '--package', PKG, '--out', 'x.json', '--render-mode', 'composited'])
        .message,
    ).toContain('--render-mode');
    expect(
      argsError(['cold-start', '--package', PKG, '--out', 'x.json', '--no-launch']).message,
    ).toContain('--no-launch');
    expect(
      argsError(['map', '--package', PKG, '--out', 'x.json', '--ready-id', 'a']).message,
    ).toContain('--ready-id');
    expect(
      argsError(['map', '--package', PKG, '--out', 'x.json', '--environment', 'production'])
        .message,
    ).toContain('--environment');

    expect(parseAndroidArgs(['map', '--package', PKG, '--out', 'x.json'])).toEqual({
      mode: 'map',
      packageId: PKG,
      out: 'x.json',
      environment: 'local',
      renderMode: 'default',
      launch: true,
      readyId: 'feed.list',
    });
    const composited = parseAndroidArgs([
      'map',
      '--package',
      PKG,
      '--out',
      'x.json',
      '--render-mode',
      'composited',
      '--no-launch',
      '--environment',
      'staging',
    ]);
    expect(composited.renderMode).toBe('composited');
    expect(composited.launch).toBe(false);
    expect(composited.environment).toBe('staging');
    expect(
      parseAndroidArgs(['scroll', '--package', PKG, '--out', 'x.json', '--ready-id', 'home.list'])
        .readyId,
    ).toBe('home.list');
  });
});

describe('parsers', () => {
  it('TotalTime', () => {
    expect(parseTotalTime('Status: ok\nLaunchState: COLD\nTotalTime: 1834\nWaitTime: 1840')).toBe(
      1834,
    );
    expect(() => parseTotalTime('Status: ok\nWaitTime: 1840')).toThrow();
  });

  it('gfxinfo', () => {
    const text = [
      'Applications Graphics Acceleration Info:',
      'Stats since: 123456789ns',
      'Total frames rendered: 1500',
      'Janky frames: 12 (0.80%)',
      'Janky frames (legacy): 40 (2.67%)',
      '50th percentile: 6ms',
      '90th percentile: 9ms',
      '95th percentile: 14ms',
      '99th percentile: 20ms',
      'HISTOGRAM: 5ms=900 6ms=300 7ms=200 8ms=70 32ms=3 34ms=2 36ms=1',
      'GPU HISTOGRAM: 1ms=100 40ms=7',
    ].join('\n');
    expect(parseGfxinfo(text)).toEqual({
      totalFrames: 1500,
      jankyFrames: 12,
      jankyPct: 0.8,
      p95Ms: 14,
      framesOver33Ms: 3,
    });
    expect(() =>
      parseGfxinfo('Janky frames (legacy): 40 (2.67%)\n95th percentile: 14ms'),
    ).toThrow();
  });

  it('emulator label', () => {
    const emulator = parseGetprop(
      [
        '[ro.boot.qemu]: [1]',
        '[ro.product.model]: [sdk_gphone64_arm64]',
        '[ro.build.version.sdk]: [34]',
        '[ro.boot.qemu.avd_name]: [pixel6a-api34]',
        '[ro.build.flavor]: [sdk_gphone64_arm64-userdebug]',
      ].join('\n'),
    );
    expect(deviceLabel(emulator, 'Mac14,2')).toEqual({
      kind: 'emulator',
      model: 'sdk_gphone64_arm64',
      apiLevel: 34,
      avd: 'pixel6a-api34',
      systemImage: 'sdk_gphone64_arm64-userdebug',
      hostModel: 'Mac14,2',
    });
    expect(deviceLabel({ 'ro.kernel.qemu': '1' }, null).kind).toBe('emulator');
    const phone = deviceLabel(
      parseGetprop('[ro.product.model]: [Pixel 6a]\n[ro.build.version.sdk]: [34]'),
      null,
    );
    expect(phone).toEqual({
      kind: 'hardware',
      model: 'Pixel 6a',
      apiLevel: 34,
      avd: null,
      systemImage: null,
      hostModel: null,
    });
  });

  it('finds a node by test id', () => {
    const xml =
      '<?xml version="1.0" encoding="UTF-8"?><hierarchy rotation="0">' +
      '<node index="0" text="ready 0" resource-id="org.example.dev:id/explore.map-status" class="android.widget.TextView" bounds="[0,200][1080,240]" />' +
      '<node index="1" text="" resource-id="explore.map" class="android.view.ViewGroup" bounds="[0,400][1080,2100]"></node>' +
      '</hierarchy>';
    expect(findUiNode(xml, 'explore.map-status')).toEqual({
      resourceId: 'org.example.dev:id/explore.map-status',
      text: 'ready 0',
      bounds: [0, 200, 1080, 240],
    });
    expect(findUiNode(xml, 'explore.map')).toEqual({
      resourceId: 'explore.map',
      text: '',
      bounds: [0, 400, 1080, 2100],
    });
    expect(findUiNode(xml, 'feed.list')).toBeNull();
  });
});

describe('statistics', () => {
  it('cold-start statistic', () => {
    const samples = [1800, 3000, 2400, 1900, 2500, 2600, 2000, 2700, 2100, 2800];
    expect(coldStartStatistic(samples)).toEqual({ medianMs: 2450, maxMs: 3000, pass: true });
    expect(coldStartStatistic(samples.map((s) => (s === 3000 ? 3001 : s))).pass).toBe(false);
    expect(
      coldStartStatistic([2500, 2500, 2500, 2500, 2500, 2500, 2500, 2500, 2500, 2500]).pass,
    ).toBe(false);
  });

  it('scroll and map pass rules', () => {
    const base: GfxStats = {
      totalFrames: 100,
      jankyFrames: 1,
      jankyPct: 1,
      p95Ms: 16,
      framesOver33Ms: 0,
    };
    expect(scrollPass(base)).toBe(true);
    expect(mapPass(base)).toBe(true);
    expect(scrollPass({ ...base, framesOver33Ms: 1 })).toBe(false);
    expect(mapPass({ ...base, framesOver33Ms: 1 })).toBe(true);
    expect(scrollPass({ ...base, p95Ms: 17 })).toBe(false);
    expect(mapPass({ ...base, p95Ms: 17 })).toBe(false);
    expect(mapPass({ ...base, jankyPct: 1.01 })).toBe(false);
  });
});

describe('gestures and the brand', () => {
  it('the gesture plan', () => {
    const bounds = [0, 500, 1080, 2100] as const;
    const plan = mapGesturePlan(bounds);
    expect(plan).toHaveLength(30);
    expect(plan.filter((g) => g.kind === 'pan')).toHaveLength(20);
    expect(plan.filter((g) => g.kind === 'doubleTap')).toHaveLength(10);
    plan.forEach((gesture, index) => {
      expect(gesture.kind, String(index)).toBe(index % 3 === 2 ? 'doubleTap' : 'pan');
      const points = gesture.kind === 'pan' ? [gesture.from, gesture.to] : [gesture.at];
      for (const [x, y] of points) {
        expect(x).toBeGreaterThanOrEqual(bounds[0]);
        expect(x).toBeLessThanOrEqual(bounds[2]);
        expect(y).toBeGreaterThanOrEqual(bounds[1]);
        expect(y).toBeLessThanOrEqual(bounds[3]);
      }
      if (gesture.kind === 'pan') {
        expect(Math.hypot(gesture.to[0] - gesture.from[0], gesture.to[1] - gesture.from[1])).toBe(
          800,
        );
        expect(gesture.durationMs).toBe(300);
      } else {
        expect(gesture.at).toEqual([540, 1300]);
      }
    });
    // Left, right, up, down in turn: the first four pans cover every direction.
    const firstPans = plan.flatMap((g) =>
      g.kind === 'pan' ? [[g.to[0] - g.from[0], g.to[1] - g.from[1]]] : [],
    );
    expect(firstPans.slice(0, 4)).toEqual([
      [-800, 0],
      [800, 0],
      [0, -800],
      [0, 800],
    ]);
    expect(() => mapGesturePlan([0, 0, 800, 2000])).toThrow();
    expect(() => mapGesturePlan([0, 0, 1080, 800])).toThrow();
  });

  it('the scheme comes from the brand', () => {
    expect(schemeForPackage('org.example.dev')).toBe('exampledev');
    expect(() => schemeForPackage('org.example.unknown')).toThrow(AndroidArgsError);
    try {
      schemeForPackage('org.example.unknown');
    } catch (error) {
      expect((error as Error).message).toContain('--package');
    }
  });
});

describe('SurfaceFlinger', () => {
  it('parses SurfaceFlinger latency', () => {
    const output = [
      '16666666',
      '1000 2000 1500',
      '1016666666 1016700000 1016600000',
      '0 0 0',
      '1033333333 9223372036854775807 1033300000',
      '',
    ].join('\n');
    expect(parseSurfaceFlingerLatency(output)).toEqual({
      refreshPeriodNs: 16666666,
      presentNs: [2000, 1016700000],
    });
    expect(() => parseSurfaceFlingerLatency('')).toThrow();
  });

  it('frame intervals drop rests', () => {
    const ms = [0, 16.7, 33.4, 500].map((value) => Math.round(value * 1e6));
    expect(frameIntervalsMs(ms)).toEqual([16.7, 16.7]);
    expect(frameIntervalsMs(ms, 1000)).toEqual([16.7, 16.7, 466.6]);
  });

  it('janky share and p95', () => {
    const one = [...Array<number>(99).fill(16.7), 33.4];
    expect(surfaceViewStats(one, 16.667)).toEqual({
      frames: 100,
      jankyShare: 0.01,
      p95Ms: 16.7,
      pass: true,
    });
    const two = [...Array<number>(98).fill(16.7), 33.4, 33.4];
    expect(surfaceViewStats(two, 16.667).pass).toBe(false);
    expect(surfaceViewStats(Array<number>(100).fill(17.8), 16.667).pass).toBe(false);
    expect(surfaceViewStats([], 16.667).pass).toBe(false);
  });

  it('finds the SurfaceView layer', () => {
    const list = [
      'Display 0 (HWC display 0): port=0',
      'SurfaceView[org.example.dev/org.example.dev.MainActivity]#120',
      'SurfaceView[org.example.dev/org.example.dev.MainActivity](BLAST)#123',
      'SurfaceView[org.example.dev2/org.example.dev2.MainActivity](BLAST)#9',
    ].join('\n');
    expect(findSurfaceViewLayer(list, PKG)).toBe(
      'SurfaceView[org.example.dev/org.example.dev.MainActivity](BLAST)#123',
    );
    expect(findSurfaceViewLayer('SurfaceView[org.example.dev/x.Main]#1\n', PKG)).toBe(
      'SurfaceView[org.example.dev/x.Main]#1',
    );
    expect(findSurfaceViewLayer('SurfaceView[org.example.other/x]#1\n', PKG)).toBeNull();
  });
});

// A scripted adb: a recorded call list, a fake clock and the answers a map run needs.

const LAYER = 'SurfaceView[org.example.dev/org.example.dev.MainActivity](BLAST)#123';
const PROPS = [
  '[ro.boot.qemu]: [1]',
  '[ro.product.model]: [sdk_gphone64_arm64]',
  '[ro.build.version.sdk]: [34]',
  '[ro.boot.qemu.avd_name]: [pixel6a-api34]',
].join('\n');
const READY_DUMP =
  '<hierarchy><node text="ready 0" resource-id="org.example.dev:id/explore.map-status" bounds="[40,300][300,340]" />' +
  '<node text="" resource-id="org.example.dev:id/explore.map" bounds="[0,400][1080,2100]" /></hierarchy>';
const LOADING_DUMP =
  '<hierarchy><node text="loading 0" resource-id="explore.map-status" bounds="[40,300][300,340]" /></hierarchy>';

function gfx(janky = '12 (0.80%)'): string {
  return `Total frames rendered: 1500\nJanky frames: ${janky}\n95th percentile: 14ms\nHISTOGRAM: 5ms=1498 34ms=2\n`;
}

/** A latency window of `frames` present times 16.67 ms apart. */
function latency(frames: number): string {
  const rows = Array.from({ length: frames }, (_, i) => {
    const present = 5_000_000_000 + i * 16_666_667;
    return `${String(present - 1000)} ${String(present)} ${String(present - 2000)}`;
  });
  return ['16666667', ...rows, ''].join('\n');
}

type Script = {
  dump?: (index: number) => string;
  /** Whether the `uiautomator dump` of this index fails with "could not get idle state". */
  notIdle?: (index: number) => boolean;
  /** A dump file an earlier run left on the device. */
  staleDump?: string;
  latency?: (index: number) => string;
  gfx?: string;
  list?: string;
  installed?: boolean;
  state?: string;
};

function fakeAdb(script: Script = {}) {
  const calls: string[][] = [];
  const sleeps: number[] = [];
  const printed: string[] = [];
  const written = new Map<string, string>();
  let dumps = 0;
  let uiDumps = 0;
  let latencies = 0;
  // The device's dump file: null when absent, 'fresh' after a dump that worked.
  let dumpFile: string | null = script.staleDump ?? null;
  const adb: AndroidDeps['adb'] = (args) => {
    calls.push([...args]);
    const line = args.join(' ');
    const answer = (
      stdout: string,
      code = 0,
      stderr = '',
    ): Promise<{ code: number; stdout: string; stderr: string }> =>
      Promise.resolve({ code, stdout, stderr });
    if (line === 'get-state') return answer(`${script.state ?? 'device'}\n`);
    if (line === 'shell getprop') return answer(PROPS);
    if (line === `shell pm path ${PKG}`) {
      return script.installed === false ? answer('', 1) : answer('package:/data/app/base.apk\n');
    }
    if (line === 'shell rm -f /sdcard/cr-ui.xml') {
      dumpFile = null;
      return answer('');
    }
    if (line.startsWith('shell uiautomator dump')) {
      const index = uiDumps;
      uiDumps += 1;
      // uiautomator prints the idle error on stderr and still exits 0; the file is not written.
      if (script.notIdle?.(index) === true)
        return answer('', 0, 'ERROR: could not get idle state.\n');
      dumpFile = 'fresh';
      return answer('UI hierchary dumped to: /sdcard/cr-ui.xml\n');
    }
    if (line === 'exec-out cat /sdcard/cr-ui.xml') {
      // exec-out carries no exit status: a missing file reads back as nothing.
      if (dumpFile === null) return answer('');
      if (dumpFile !== 'fresh') return answer(dumpFile);
      const xml = (script.dump ?? (() => READY_DUMP))(dumps);
      dumps += 1;
      return answer(xml);
    }
    if (line === 'shell wm size') return answer('Physical size: 1080x2400\n');
    if (line === 'shell dumpsys SurfaceFlinger --list') return answer(script.list ?? `${LAYER}\n`);
    if (line.startsWith('shell dumpsys SurfaceFlinger --latency-clear')) return answer('');
    if (line.startsWith('shell dumpsys SurfaceFlinger --latency ')) {
      const text = (script.latency ?? (() => latency(30)))(latencies);
      latencies += 1;
      return answer(text);
    }
    if (line === `shell dumpsys gfxinfo ${PKG} reset`) return answer('');
    if (line === `shell dumpsys gfxinfo ${PKG}`) return answer(script.gfx ?? gfx());
    if (line.startsWith('shell input ') || line.startsWith('shell am ')) return answer('');
    if (line.startsWith('shell input tap')) return answer('');
    return answer('', 97);
  };
  const deps: AndroidDeps = {
    adb,
    sleep: (ms) => {
      sleeps.push(ms);
      return Promise.resolve();
    },
    nowIso: () => '2026-12-01T00:00:00.000Z',
    writeFile: (path, text) => {
      written.set(path, text);
      return Promise.resolve();
    },
    print: (line) => {
      printed.push(line);
    },
    gitSha: () => 'a'.repeat(40),
    hostModel: () => 'Fixture1,1',
  };
  return { deps, calls, sleeps, printed, written, joined: () => calls.map((c) => c.join(' ')) };
}

const MAP_ARGS = ['map', '--package', PKG, '--out', '/p/m03-BUD-map-fps.json'];

function recordOf(
  written: Map<string, string>,
  path = '/p/m03-BUD-map-fps.json',
): Record<string, unknown> {
  const text = written.get(path);
  expect(text?.endsWith('\n')).toBe(true);
  return JSON.parse(text ?? '{}') as Record<string, unknown>;
}

describe('main', () => {
  it('the map run, with a fake adb', async () => {
    const h = fakeAdb();
    expect(await main(MAP_ARGS, h.deps)).toBe(0);
    const record = recordOf(h.written);
    expect(Object.keys(record)).toEqual([
      'budget',
      'date',
      'gitSha',
      'environment',
      'device',
      'method',
      'renderMode',
      'sampleSize',
      'samples',
      'statistic',
      'target',
      'pass',
      'surfaceView',
      'gestures',
      'notes',
    ]);
    expect(record.budget).toBe('BUD-map-fps');
    expect(record.environment).toBe('local');
    expect(record.device).toEqual({
      kind: 'emulator',
      model: 'sdk_gphone64_arm64',
      apiLevel: 34,
      avd: 'pixel6a-api34',
      systemImage: null,
      hostModel: 'Fixture1,1',
    });
    expect(record.sampleSize).toBe(1);
    expect(record.renderMode).toBe('default');
    expect(record.statistic).toEqual({
      kind: 'gfxinfo',
      jankyPct: 0.8,
      p95Ms: 14,
      framesOver33Ms: 2,
    });
    expect(record.target).toEqual({ jankyPctMax: 1, p95MsMax: 16 });
    expect(record.pass).toBe(true);
    const surfaceView = record.surfaceView as Record<string, unknown>;
    expect(surfaceView.pass).toBe(true);
    expect(surfaceView.layer).toBe(LAYER);
    expect(surfaceView.frames).toBe(30 * 29);
    expect(surfaceView.refreshPeriodMs).toBe(16.667);
    expect(record.gestures).toEqual({ pans: 20, doubleTaps: 10, doubleTapsMissed: 0 });
    expect(record.notes).toEqual([]);

    const lines = h.joined();
    expect(lines.some((l) => l.includes('exampledev://explore?view=map'))).toBe(true);
    expect(lines).toContain(
      `shell am start -W -a android.intent.action.VIEW -d "exampledev://explore?view=map" ${PKG}`,
    );
    const reset = lines.indexOf(`shell dumpsys gfxinfo ${PKG} reset`);
    const firstGesture = lines.findIndex((l) => l.startsWith('shell input'));
    const read = lines.lastIndexOf(`shell dumpsys gfxinfo ${PKG}`);
    const lastGesture = lines.findLastIndex((l) => l.startsWith('shell input'));
    expect(reset).toBeGreaterThan(-1);
    expect(reset).toBeLessThan(firstGesture);
    expect(read).toBeGreaterThan(lastGesture);
    expect(lines.filter((l) => l.startsWith('shell input swipe'))).toHaveLength(20);
    const taps = h.calls.filter((c) => c[0] === 'shell' && c[1]?.startsWith('input tap'));
    expect(taps).toHaveLength(10);
    // Both taps of a double tap go in one shell session, one argument, and the second does not wait
    // for the first to be handled: on a busy device that alone can pass the 300 ms window.
    for (const tap of taps) {
      expect(tap).toEqual(['shell', 'input tap 540 1250 & sleep 0.1; input tap 540 1250; wait']);
    }
    expect(
      lines.filter((l) => l.startsWith('shell dumpsys SurfaceFlinger --latency-clear')),
    ).toHaveLength(30);
    expect(
      lines.filter((l) => l.startsWith('shell dumpsys SurfaceFlinger --latency "')),
    ).toHaveLength(30);
    expect(lines).toContain(`shell dumpsys SurfaceFlinger --latency "${LAYER}"`);
    expect(h.sleeps.filter((ms) => ms === 1500)).toHaveLength(30);
    expect(h.printed.at(-1)).toMatch(/^BUD-map-fps janky 0\.8%, p95 14 ms; SurfaceView .*: pass$/);
  });

  it('missed double taps stop the run', async () => {
    // Each window after a double tap is the third of its group; three of them hold two intervals.
    const h = fakeAdb({ latency: (index) => latency(index % 3 === 2 && index < 9 ? 3 : 30) });
    expect(await main(MAP_ARGS, h.deps)).toBe(4);
    expect(h.printed.at(-1)).toBe('perf:android: double taps not recognised (3 of 10)');
    expect(h.written.size).toBe(0);

    const two = fakeAdb({ latency: (index) => latency(index % 3 === 2 && index < 6 ? 3 : 30) });
    expect(await main(MAP_ARGS, two.deps)).toBe(0);
    expect(recordOf(two.written).gestures).toEqual({
      pans: 20,
      doubleTaps: 10,
      doubleTapsMissed: 2,
    });
  });

  it('gestures that leave the map stop the run', async () => {
    // A tap that opened an office: the screen after the gestures is another one.
    const office =
      '<hierarchy><node text="" resource-id="office.page" bounds="[0,0][1080,2400]" /></hierarchy>';
    const h = fakeAdb({ dump: (index) => (index === 0 ? READY_DUMP : office) });
    expect(await main(MAP_ARGS, h.deps)).toBe(4);
    expect(h.printed.at(-1)).toBe('perf:android: the gestures left the Explore map');
    expect(h.written.size).toBe(0);
    // The screen is read after the frame figures, so the dump is not counted in them.
    const lines = h.joined();
    expect(lines.findLastIndex((l) => l.startsWith('shell uiautomator dump'))).toBeGreaterThan(
      lines.lastIndexOf(`shell dumpsys gfxinfo ${PKG}`),
    );
  });

  it('a screen after the gestures that cannot be read stops the run', async () => {
    // The first dump finds the ready map; the screen is never idle again after the gestures.
    const h = fakeAdb({ notIdle: (index) => index > 0 });
    expect(await main(MAP_ARGS, h.deps)).toBe(4);
    expect(h.printed.at(-1)).toBe(
      'perf:android: the screen after the gestures could not be read, so the run is not a map figure',
    );
    expect(h.written.size).toBe(0);
  });

  it('a map that is not ready stops the run', async () => {
    const h = fakeAdb({ dump: () => LOADING_DUMP });
    expect(await main(MAP_ARGS, h.deps)).toBe(4);
    expect(h.printed.at(-1)).toBe('perf:android: the Explore map is not ready');
    expect(h.written.size).toBe(0);
    // Polled every 2 s for 90 s on the fake clock.
    expect(h.sleeps.reduce((sum, ms) => sum + ms, 0)).toBe(90_000);
    expect(h.joined().filter((l) => l.startsWith('exec-out cat'))).toHaveLength(46);
    expect(h.joined().some((l) => l.startsWith('shell input'))).toBe(false);

    const once = fakeAdb({ dump: () => LOADING_DUMP });
    expect(await main([...MAP_ARGS, '--no-launch'], once.deps)).toBe(4);
    expect(once.joined().filter((l) => l.startsWith('exec-out cat'))).toHaveLength(1);
    expect(once.joined().some((l) => l.startsWith('shell am start'))).toBe(false);
  });

  it('a dump that is not idle is retried 5 times, 2 s apart, and never reads an earlier dump', async () => {
    // Three dumps fail, the fourth works: one fresh read, three 2 s pauses before it.
    const h = fakeAdb({ notIdle: (index) => index < 3, staleDump: READY_DUMP });
    expect(await main([...MAP_ARGS, '--no-launch'], h.deps)).toBe(0);
    const lines = h.joined();
    const firstGesture = lines.findIndex((l) => l.startsWith('shell input'));
    const before = lines.slice(0, firstGesture);
    expect(before.filter((l) => l.startsWith('shell uiautomator dump'))).toHaveLength(4);
    expect(before.filter((l) => l === 'shell rm -f /sdcard/cr-ui.xml')).toHaveLength(4);
    expect(before.filter((l) => l.startsWith('exec-out cat'))).toHaveLength(1);
    // Each dump follows the removal of the file.
    before.forEach((l, i) => {
      if (l.startsWith('shell uiautomator dump')) {
        expect(before[i - 1]).toBe('shell rm -f /sdcard/cr-ui.xml');
      }
    });
    expect(h.sleeps.slice(0, 3)).toEqual([2000, 2000, 2000]);

    // Never idle, with a ready dump from an earlier run on the device: not ready, nothing read.
    const stale = fakeAdb({ notIdle: () => true, staleDump: READY_DUMP });
    expect(await main([...MAP_ARGS, '--no-launch'], stale.deps)).toBe(4);
    expect(stale.printed.at(-1)).toBe('perf:android: the Explore map is not ready');
    expect(stale.joined().filter((l) => l.startsWith('shell uiautomator dump'))).toHaveLength(6);
    expect(stale.joined().some((l) => l.startsWith('exec-out cat'))).toBe(false);
    expect(stale.sleeps).toEqual([2000, 2000, 2000, 2000, 2000]);
    expect(stale.written.size).toBe(0);
    expect(stale.joined().some((l) => l.startsWith('shell input'))).toBe(false);
  });

  it('a miss writes its record', async () => {
    const h = fakeAdb({ gfx: gfx('30 (2.00%)') });
    expect(await main(MAP_ARGS, h.deps)).toBe(1);
    const record = recordOf(h.written);
    expect(record.pass).toBe(false);
    expect(h.printed.at(-1)).toMatch(/: miss$/);

    // A SurfaceView miss alone is a miss: gfxinfo does not see the map's frames.
    const slow = fakeAdb({ latency: () => latency(30).replace(/16666667\n/, '8333333\n') });
    expect(await main(MAP_ARGS, slow.deps)).toBe(1);
    expect((recordOf(slow.written).surfaceView as { pass: boolean }).pass).toBe(false);
  });

  it('composited mode reads no SurfaceFlinger', async () => {
    const h = fakeAdb();
    expect(await main([...MAP_ARGS, '--render-mode', 'composited'], h.deps)).toBe(0);
    expect(h.joined().some((l) => l.includes('SurfaceFlinger'))).toBe(false);
    const record = recordOf(h.written);
    expect(record.surfaceView).toBeNull();
    expect(record.renderMode).toBe('composited');
    expect(record.gestures).toEqual({ pans: 20, doubleTaps: 10, doubleTapsMissed: null });
  });

  it('a missing layer, device or package stops the run', async () => {
    const noLayer = fakeAdb({ list: 'Display 0\n' });
    expect(await main(MAP_ARGS, noLayer.deps)).toBe(4);
    expect(noLayer.printed.at(-1)).toBe(`perf:android: no SurfaceView layer for ${PKG}`);

    const noDevice = fakeAdb({ state: 'unknown' });
    expect(await main(MAP_ARGS, noDevice.deps)).toBe(4);
    expect(noDevice.printed.at(-1)).toBe('perf:android: no device attached');

    const notInstalled = fakeAdb({ installed: false });
    expect(await main(MAP_ARGS, notInstalled.deps)).toBe(4);
    expect(notInstalled.printed.at(-1)).toBe('perf:android: the package is not installed');
  });

  it('a map node missing from the dump takes the screen band and says so', async () => {
    const h = fakeAdb({
      dump: () =>
        '<hierarchy><node text="ready 0" resource-id="explore.map-status" bounds="[40,300][300,340]" /></hierarchy>',
    });
    expect(await main(MAP_ARGS, h.deps)).toBe(0);
    expect((recordOf(h.written).notes as string[])[0]).toContain('explore.map');
    // The band of a 1080 by 2400 screen is [0, 720, 1080, 2112]; its centre is (540, 1416).
    expect(h.calls.find((c) => c[1]?.startsWith('input tap'))).toEqual([
      'shell',
      'input tap 540 1416 & sleep 0.1; input tap 540 1416; wait',
    ]);
  });

  it('a cold-start run', async () => {
    const times = [1800, 3000, 2400, 1900, 2500, 2600, 2000, 2700, 2100, 2800];
    const h = fakeAdb();
    let launch = 0;
    const deps: AndroidDeps = {
      ...h.deps,
      adb: (args) => {
        if (args.join(' ') === `shell am start -S -W -n ${PKG}/.MainActivity`) {
          const total = times[launch] ?? 0;
          launch += 1;
          return Promise.resolve({
            code: 0,
            stdout: `Status: ok\nTotalTime: ${String(total)}\n`,
            stderr: '',
          });
        }
        return h.deps.adb(args);
      },
    };
    expect(await main(['cold-start', '--package', PKG, '--out', '/p/c.json'], deps)).toBe(0);
    const record = recordOf(h.written, '/p/c.json');
    expect(record.budget).toBe('BUD-cold-start');
    expect(record.sampleSize).toBe(10);
    expect(record.samples).toEqual(times);
    expect(record.statistic).toEqual({
      kind: 'median and maximum of 10',
      medianMs: 2450,
      maxMs: 3000,
    });
    expect(record.target).toEqual({ medianMsLt: 2500, maxMsMax: 3000 });
    expect(record.surfaceView).toBeNull();
    expect(record.gestures).toBeNull();
    expect(record.renderMode).toBeNull();
    expect(h.joined().filter((l) => l === `shell am force-stop ${PKG}`)).toHaveLength(10);
  });

  it.each(['Status: timeout', 'LaunchState: WARM', 'LaunchState: HOT'])(
    'rejects a launch reporting %s even with a TotalTime and a visible feed',
    async (status) => {
      const stdout = `${status}\nTotalTime: 1200\n`;
      expect(() => parseTotalTime(stdout)).toThrow();
      for (const mode of ['cold-start', 'scroll']) {
        const h = fakeAdb({
          dump: () =>
            '<hierarchy><node resource-id="feed.list" bounds="[0,0][1080,2400]">' +
            '<node resource-id="feed.item" bounds="[0,180][1080,1700]" /></node></hierarchy>',
        });
        const deps: AndroidDeps = {
          ...h.deps,
          adb: (args) =>
            args.join(' ') === `shell am start -S -W -n ${PKG}/.MainActivity`
              ? Promise.resolve({ code: 0, stdout, stderr: '' })
              : h.deps.adb(args),
        };
        expect(await main([mode, '--package', PKG, '--out', '/p/run.json'], deps)).toBe(4);
        expect(h.joined().some((line) => line.startsWith('shell input swipe'))).toBe(false);
        expect(h.written.size).toBe(0);
      }
    },
  );

  it('a scroll run', async () => {
    const loading = '<hierarchy><node text="" resource-id="feed.list" bounds="[0,0][1080,2400]" />';
    const h = fakeAdb({
      dump: (index) =>
        index === 0
          ? loading + '</hierarchy>'
          : loading + '<node resource-id="feed.item" bounds="[0,180][1080,1700]" /></hierarchy>',
      gfx: gfx(),
    });
    expect(await main(['scroll', '--package', PKG, '--out', '/p/s.json'], h.deps)).toBe(1);
    const record = recordOf(h.written, '/p/s.json');
    expect(record.budget).toBe('BUD-feed-scroll');
    // The fixture's histogram holds two frames over 33 ms, which the scroll budget does not allow.
    expect(record.pass).toBe(false);
    expect(record.target).toEqual({ jankyPctMax: 1, p95MsMax: 16, framesOver33MsMax: 0 });
    const commands = h.joined();
    const launch = commands.indexOf(`shell am start -S -W -n ${PKG}/.MainActivity`);
    const reset = commands.indexOf(`shell dumpsys gfxinfo ${PKG} reset`);
    expect(launch).toBeGreaterThanOrEqual(0);
    expect(
      commands.slice(launch, reset).filter((line) => line.startsWith('shell uiautomator dump')),
    ).toHaveLength(2);
    expect(commands.slice(0, reset).some((line) => line.startsWith('shell input swipe'))).toBe(
      false,
    );
    const swipes = h.joined().filter((l) => l.startsWith('shell input swipe'));
    expect(swipes).toHaveLength(30);
    expect(swipes[0]).toBe('shell input swipe 540 1800 540 600 300');

    const missing = fakeAdb({ dump: () => '<hierarchy></hierarchy>' });
    expect(await main(['scroll', '--package', PKG, '--out', '/p/s.json'], missing.deps)).toBe(4);
    expect(missing.printed.at(-1)).toBe('perf:android: feed.list is not on screen');
  });

  it('never swipes a loading list or accepts a scroll without a frame histogram', async () => {
    const args = ['scroll', '--package', PKG, '--out', '/p/s.json'];
    const list = '<hierarchy><node resource-id="feed.list" bounds="[0,0][1080,2400]" />';
    const loading = fakeAdb({ dump: () => list + '</hierarchy>' });
    expect(await main(args, loading.deps)).toBe(4);
    expect(loading.joined().some((line) => line.startsWith('shell input swipe'))).toBe(false);
    expect(loading.written.size).toBe(0);
    const incomplete = fakeAdb({
      dump: () =>
        list + '<node resource-id="feed.canvas-live" bounds="[0,180][1080,1700]" /></hierarchy>',
      gfx: gfx().replace('HISTOGRAM:', 'GPU HISTOGRAM:'),
    });
    expect(await main(args, incomplete.deps)).toBe(4);
    expect(incomplete.printed.at(-1)).toContain('gfxinfo');
    expect(incomplete.written.size).toBe(0);
  });

  it('requires measured frame counts from the same gfxinfo summary as the scroll statistics', async () => {
    const args = ['scroll', '--package', PKG, '--out', '/p/s.json'];
    const dump = () =>
      '<hierarchy><node resource-id="feed.list" bounds="[0,0][1080,2400]">' +
      '<node resource-id="feed.item-box" bounds="[0,180][1080,1700]" /></node></hierarchy>';
    const summary = gfx().split('HISTOGRAM:')[0] ?? '';
    const valid = summary + 'HISTOGRAM: 5ms=1380 14ms=108 33ms=12 34ms=0\n';
    for (const invalid of [
      summary + 'HISTOGRAM: 5ms=0 34ms=0\n',
      summary + valid,
      // A histogram that holds 1 or 1,501 of the 1,500 frames rendered.
      summary + 'HISTOGRAM: 5ms=1\n',
      summary + 'HISTOGRAM: 5ms=1380 14ms=108 33ms=13 34ms=0\n',
    ]) {
      const h = fakeAdb({ dump, gfx: invalid });
      expect(await main(args, h.deps)).toBe(4);
      expect(h.written.size).toBe(0);
    }
    const h = fakeAdb({ dump, gfx: valid + gfx() });
    expect(await main(args, h.deps)).toBe(0);
    expect(recordOf(h.written, '/p/s.json').statistic).toEqual({
      kind: 'gfxinfo',
      jankyPct: 0.8,
      p95Ms: 14,
      framesOver33Ms: 0,
    });
  });

  it('bad arguments exit 2 before adb is called', async () => {
    const h = fakeAdb();
    expect(await main([], h.deps)).toBe(2);
    expect(h.printed.at(-1)).toContain('mode');
    expect(await main(['map', '--package', 'org.example.unknown', '--out', 'x.json'], h.deps)).toBe(
      2,
    );
    expect(h.printed.at(-1)).toContain('--package');
    expect(h.calls).toEqual([]);
  });
});
