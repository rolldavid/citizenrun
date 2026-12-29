import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { crc32, deflateSync } from 'node:zlib';

import { BRAND, brandVariant } from '@citizenrun/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { SCREENS } from '../e2e/screens/routes.ts';

import { androidSteps, devLink, iosSteps, parseArgs, pngSize, runCapture } from './capture.ts';
import type { CaptureOptions, Exec } from './capture.ts';
import { CAPTURE_SIZES, STORE_SHOTS, captureFileName, shotPath } from './shots.ts';
import type { StorePlatform, StoreShot, StoreTheme } from './shots.ts';

const UDID = '00000000-FIXTURE';
const SERIAL = 'emulator-fixture';
const DEVELOPMENT = brandVariant('development');
const PLATFORMS = ['ios', 'android'] as const satisfies readonly StorePlatform[];
const THEMES = ['light', 'dark'] as const satisfies readonly StoreTheme[];

function shotOf(order: number): StoreShot {
  const shot = STORE_SHOTS.find((each) => each.order === order);
  if (shot === undefined) {
    throw new Error(`no shot ${String(order)}`);
  }
  return shot;
}

function chunk(type: string, data: Buffer): Buffer {
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const sum = Buffer.alloc(4);
  sum.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, sum]);
}

/** A PNG of the size in one shade, 8-bit greyscale. */
function pngOf(width: number, height: number, shade = 0): Buffer {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.writeUInt8(8, 8);
  const pixels = Buffer.alloc((width + 1) * height, shade);
  for (let row = 0; row < height; row += 1) {
    pixels[row * (width + 1)] = 0; // the row's filter type: none
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(pixels)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/** Both devices, answering what the capture asks them; `calls` is every command run, in order. */
function fakeDevices(
  size?: { width: number; height: number },
  variant = 'staging',
  stale: (take: number) => boolean = () => false,
): { exec: Exec; calls: string[] } {
  const calls: string[] = [];
  let taken = 0;
  let opened = 0;
  const png = (platform: StorePlatform): Buffer => {
    const { width, height } = size ?? CAPTURE_SIZES[platform];
    taken += 1;
    return pngOf(width, height, stale(taken) ? 1 : opened);
  };
  const answer = (file: string, args: readonly string[]): string | Buffer => {
    if (file === 'curl') {
      return JSON.stringify({
        launchAsset: { url: 'http://localhost:8081/fixture.bundle' },
        extra: { expoClient: { extra: { variant } } },
      });
    }
    if (args.includes('list')) {
      const { device: name } = CAPTURE_SIZES.ios;
      return JSON.stringify({ devices: { fixture: [{ name, udid: UDID, state: 'Shutdown' }] } });
    }
    if (args.includes('screenshot')) {
      writeFileSync(args.at(-1) ?? '', png('ios'));
      return '';
    }
    if (args.includes('screencap')) {
      return png('android');
    }
    if (args.includes('devices')) {
      return `List of devices attached\n${SERIAL}\tdevice\n`;
    }
    return args.includes('avd') ? `${CAPTURE_SIZES.android.device}\r\nOK` : '';
  };
  const exec: Exec = (file, args) => {
    calls.push([file, ...args].join(' '));
    opened += args.some((arg) => arg.includes('://dev/')) ? 1 : 0;
    return Promise.resolve(Buffer.from(answer(file, args)));
  };
  return { exec, calls };
}

describe('shots', () => {
  it('six shots in the store order', () => {
    expect(STORE_SHOTS.map((shot) => shot.order)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(STORE_SHOTS.map((shot) => shot.id)).toEqual([
      'home',
      'office',
      'exploreMap',
      'runPlan',
      'campaigns',
      'thread',
    ]);
    for (const shot of STORE_SHOTS) {
      expect(shot.titleKey).toBe(`shots.${shot.id}`);
    }
  });

  it('file names', () => {
    const names = (shot: StoreShot): string[] =>
      PLATFORMS.flatMap((platform) =>
        THEMES.map((theme) => captureFileName(shot, platform, theme)),
      );
    expect(names(shotOf(3))).toEqual([
      '3-explore-map.ios.light.png',
      '3-explore-map.ios.dark.png',
      '3-explore-map.android.light.png',
      '3-explore-map.android.dark.png',
    ]);
    expect(new Set(STORE_SHOTS.flatMap(names)).size).toBe(24);
  });

  it('paths and links', () => {
    expect(shotPath(shotOf(3))).toBe('/dev/screens/explore/exploreMapStore');
    expect(devLink(shotOf(3), 'fixture-scheme')).toBe(
      'fixture-scheme://dev/screens/explore/exploreMapStore',
    );
  });

  it('every shot has a screenshot entry', () => {
    const paths = SCREENS.map((entry) => entry.path);
    for (const shot of STORE_SHOTS) {
      expect(paths, shot.id).toContain(shotPath(shot));
    }
  });
});

describe('parseArgs', () => {
  it('parses the command line', () => {
    const argv = ['--out', 'x', '--platform', 'ios', '--only', 'home,thread'];
    expect(parseArgs(argv)).toEqual({
      out: 'x',
      platforms: ['ios'],
      themes: ['light'],
      only: ['home', 'thread'],
      iosDevice: 'iPhone 18 Pro Max',
    });
    expect(parseArgs([...argv, '--theme', 'all']).themes).toEqual(['light', 'dark']);
    expect(parseArgs(['--out', 'x']).platforms).toEqual(['ios', 'android']);
  });

  it('refuses what it does not know', () => {
    for (const argv of [
      ['--out', 'x', '--platform', 'web'],
      ['--out', 'x', '--theme', 'sepia'],
      ['--out', 'x', '--only', 'home,profile'],
      ['--out', 'x', '--fast', 'yes'],
      ['--out', '--platform'],
      ['--platform', 'ios'],
    ]) {
      expect(() => parseArgs(argv), argv.join(' ')).toThrow('usage: capture.ts');
    }
  });
});

describe('steps', () => {
  it('iOS steps', () => {
    const steps = iosSteps({
      udid: UDID,
      bundleId: 'fixture.bundle',
      scheme: 'fixture-scheme',
      shot: shotOf(1),
      theme: 'light',
      out: 'captures',
    });
    expect(steps).toEqual([
      ['xcrun', 'simctl', 'openurl', UDID, devLink(shotOf(1), 'fixture-scheme')],
      ['xcrun', 'simctl', 'io', UDID, 'screenshot', '--type=png', 'captures/1-home.ios.light.png'],
    ]);
  });

  it('Android steps', () => {
    const shot = shotOf(6);
    const steps = androidSteps({
      serial: SERIAL,
      packageName: 'fixture.package',
      scheme: 'fixture-scheme',
      shot,
      theme: 'dark',
    });
    expect(steps.map((step) => step.join(' '))).toEqual([
      `adb -s ${SERIAL} shell am start -W -a android.intent.action.VIEW -d ` +
        `${devLink(shot, 'fixture-scheme')} fixture.package`,
      `adb -s ${SERIAL} exec-out screencap -p`,
    ]);
  });
});

describe('pngSize', () => {
  it('reads PNG sizes', () => {
    const png = pngOf(1, 1);
    expect(pngSize(png)).toEqual({ width: 1, height: 1 });
    const wrong = Buffer.from(png);
    wrong.writeUInt8(0, 0);
    expect(() => pngSize(wrong)).toThrow('signature');
    const noHeader = Buffer.from(png);
    noHeader.write('IDAT', 12, 'latin1');
    expect(() => pngSize(noHeader)).toThrow('IHDR');
    expect(() => pngSize(Buffer.alloc(0))).toThrow('signature');
  });
});

/** The commands with a shot's takes, which are the same command again and again, counted once. */
function oncePerShot(calls: readonly string[]): string[] {
  return calls.filter((call, index) => call !== calls[index - 1]);
}

describe('runCapture', () => {
  let out: string;

  beforeEach(() => {
    out = mkdtempSync(path.join(tmpdir(), 'store-capture-'));
    vi.useFakeTimers();
    vi.spyOn(process.stdout, 'write').mockReturnValue(true);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    rmSync(out, { recursive: true, force: true });
  });

  /** Runs the capture with its waits skipped; gives back the files, or the error it stopped with. */
  async function run(options: Partial<CaptureOptions>, exec: Exec): Promise<readonly string[]> {
    const all = parseArgs(['--out', out, '--theme', 'all']);
    const done = runCapture({ ...all, ...options }, exec);
    const settled = done.then(
      () => undefined,
      () => undefined,
    );
    await vi.runAllTimersAsync();
    await settled;
    return done;
  }

  it('stops on a wrong size', async () => {
    const small = fakeDevices({ width: 1, height: 1 });
    await expect(run({ platforms: ['ios'] }, small.exec)).rejects.toThrow(
      'home on ios is 1x1, not 1320x2868',
    );
    expect(small.calls).toContain(`xcrun simctl status_bar ${UDID} clear`);
    await expect(run({ platforms: ['android'] }, small.exec)).rejects.toThrow(
      'home on android is 1x1, not 1080x2400',
    );
    expect(small.calls).toContain(`adb -s ${SERIAL} shell wm size reset`);
  });

  it('switches the theme before its shots', async () => {
    const { exec, calls } = fakeDevices();
    await run({}, exec);
    const seen: Record<StorePlatform, StoreTheme[]> = { ios: [], android: [] };
    let theme: StoreTheme | null = null;
    for (const call of oncePerShot(calls)) {
      const set = /appearance (light|dark)$|uimode night (no|yes)$/.exec(call);
      if (set !== null) {
        theme = set[1] === 'dark' || set[2] === 'yes' ? 'dark' : 'light';
      }
      const file = /screenshot .*\.ios\.(light|dark)\.png$/.exec(call);
      if (file !== null) {
        expect(file[1]).toBe(theme);
      }
      if (theme !== null && (file !== null || call.endsWith('screencap -p'))) {
        seen[file === null ? 'android' : 'ios'].push(theme);
      }
    }
    const sixOfEach = THEMES.flatMap((each) => STORE_SHOTS.map(() => each));
    expect(seen).toEqual({ ios: sixOfEach, android: sixOfEach });
  });

  it('lets the emulator reach the server, the API and the letters of the map', async () => {
    const { exec, calls } = fakeDevices();
    await run({ platforms: ['android'] }, exec);
    expect(calls.filter((call) => call.includes(' reverse '))).toEqual(
      ['8081', '8080', '8090'].map((port) => `adb -s ${SERIAL} reverse tcp:${port} tcp:${port}`),
    );
  });

  it('restores the devices', async () => {
    const { exec, calls } = fakeDevices();
    const files = await run({}, exec);
    const last = (tool: string, count: number): string[] =>
      calls.filter((call) => call.startsWith(tool)).slice(-count);
    expect(last('xcrun', 2)).toEqual([
      `xcrun simctl status_bar ${UDID} clear`,
      `xcrun simctl ui ${UDID} appearance light`,
    ]);
    expect(last('adb', 4)).toEqual([
      `adb -s ${SERIAL} shell am broadcast -a com.android.systemui.demo -e command exit`,
      `adb -s ${SERIAL} shell wm size reset`,
      `adb -s ${SERIAL} shell wm density reset`,
      `adb -s ${SERIAL} shell cmd uimode night no`,
    ]);
    expect(files).toEqual(
      PLATFORMS.flatMap((platform) =>
        THEMES.flatMap((theme) =>
          STORE_SHOTS.map((shot) => path.join(out, captureFileName(shot, platform, theme))),
        ),
      ),
    );
    for (const file of files) {
      const platform = file.includes('.ios.') ? 'ios' : 'android';
      const { width, height } = CAPTURE_SIZES[platform];
      expect(pngSize(readFileSync(file))).toEqual({ width, height });
    }
  });

  it('puts a device back when a step before the first shot fails', async () => {
    const { exec, calls } = fakeDevices();
    const failing: Exec = async (file, args) => {
      const answer = await exec(file, args);
      if (args.join(' ').includes('expo-development-client')) {
        throw new Error('the app is not installed');
      }
      return answer;
    };
    await expect(run({ platforms: ['ios'] }, failing)).rejects.toThrow('not installed');
    await expect(run({ platforms: ['android'] }, failing)).rejects.toThrow('not installed');
    expect(calls).toContain(`xcrun simctl status_bar ${UDID} clear`);
    expect(calls).toContain(`adb -s ${SERIAL} shell wm density reset`);
  });

  it('stops when a shot is the picture before it, which is an app that draws nothing', async () => {
    const { exec, calls } = fakeDevices(undefined, 'staging', () => true);
    for (const platform of PLATFORMS) {
      await expect(run({ platforms: [platform] }, exec)).rejects.toThrow(
        `office on ${platform} is the same picture as home`,
      );
    }
    expect(calls).toContain(`xcrun simctl status_bar ${UDID} clear`);
    expect(calls).toContain(`adb -s ${SERIAL} shell wm size reset`);
  });

  it('takes a shot until the screen is at rest', async () => {
    const { exec, calls } = fakeDevices();
    let moving = 0;
    const fading: Exec = async (file, args) => {
      const png = await exec(file, args);
      moving += args.includes('screencap') ? 1 : 0;
      const { width, height } = CAPTURE_SIZES.android;
      return args.includes('screencap') && moving < 4 ? pngOf(width, height, 100 + moving) : png;
    };
    const options = { platforms: ['android'], themes: ['light'], only: ['home'] } as const;
    const [home = ''] = await run(options, fading);
    expect(calls.filter((call) => call.endsWith('screencap -p'))).toHaveLength(5);
    const { width, height } = CAPTURE_SIZES.android;
    expect(readFileSync(home).equals(pngOf(width, height, 1))).toBe(true);
  });

  it('gives the last take of a screen that never stops moving', async () => {
    const { exec, calls } = fakeDevices();
    const { width, height } = CAPTURE_SIZES.android;
    let shade = 0;
    const moving: Exec = async (file, args) => {
      const png = await exec(file, args);
      shade += args.includes('screencap') ? 1 : 0;
      return args.includes('screencap') ? pngOf(width, height, shade) : png;
    };
    const options = { platforms: ['android'], themes: ['light'], only: ['office'] } as const;
    const [office = ''] = await run(options, moving);
    expect(calls.filter((call) => call.endsWith('screencap -p'))).toHaveLength(6);
    expect(readFileSync(office).equals(pngOf(width, height, 6))).toBe(true);
  });

  it('takes a shot again while a slow device still shows the one before it', async () => {
    const { exec, calls } = fakeDevices(
      undefined,
      'staging',
      (taken) => taken === 3 || taken === 4,
    );
    const files = await run({ platforms: ['android'], only: ['home', 'office'] }, exec);
    expect(files).toHaveLength(4);
    expect(calls.filter((call) => call.endsWith('screencap -p'))).toHaveLength(10);
    const [home = '', office = ''] = files;
    expect(readFileSync(office).equals(readFileSync(home))).toBe(false);
  });

  it('opens the app once, with the link that loads the bundle', async () => {
    const { exec, calls } = fakeDevices();
    await run({ only: ['home'], themes: ['light'] }, exec);
    const opens = calls.filter((call) => / launch |monkey|openurl|am start/.test(call));
    expect(opens.map((call) => call.includes('expo-development-client'))).toEqual([
      true,
      false,
      true,
      false,
    ]);
  });

  it('refuses the development variant, which prints the state of the map', async () => {
    const { exec, calls } = fakeDevices(undefined, 'development');
    await expect(run({}, exec)).rejects.toThrow('APP_VARIANT=staging');
    expect(calls.filter((call) => call.includes('screenshot'))).toEqual([]);
  });

  it('takes only the shots asked for, each after its own link', async () => {
    const { exec, calls } = fakeDevices();
    await run({ platforms: ['ios'], themes: ['light'], only: ['home', 'thread'] }, exec);
    const { scheme } = DEVELOPMENT;
    expect(
      oncePerShot(calls).filter((call) => /openurl .*:\/\/dev\/|screenshot/.test(call)),
    ).toEqual([
      `xcrun simctl openurl ${UDID} ${devLink(shotOf(1), scheme)}`,
      `xcrun simctl io ${UDID} screenshot --type=png ${path.join(out, '1-home.ios.light.png')}`,
      `xcrun simctl openurl ${UDID} ${devLink(shotOf(6), scheme)}`,
      `xcrun simctl io ${UDID} screenshot --type=png ${path.join(out, '6-thread.ios.light.png')}`,
    ]);
  });
});

it('uses the brand module', () => {
  const source = readFileSync(path.join(import.meta.dirname, 'capture.ts'), 'utf8')
    // Import specifiers name the workspace scope, which is no brand value.
    .replace(/from '[^']*'/g, '');
  for (const variant of Object.values(BRAND.variants)) {
    for (const value of [
      variant.displayName,
      variant.iosBundleId,
      variant.androidPackage,
      `${variant.scheme}://`,
    ]) {
      expect(source).not.toContain(value);
    }
  }
});
