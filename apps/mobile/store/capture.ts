// DS-store-assets: takes the store screenshots from the development build, on the iOS simulator and
// the Android emulator. It needs the development build installed on each device and the development
// servers running: the app loads its bundle from them, and Explore draws the local API's map. The
// bundle is served as the staging variant, still calling the local API, because the development
// variant prints the map's state on Explore:
//
//   APP_VARIANT=staging EXPO_PUBLIC_API_ORIGIN=http://localhost:8080 pnpm dev
//
//   pnpm --filter @citizenrun/mobile exec tsx store/capture.ts --out store/captures \
//     [--platform ios|android|all] [--theme light|dark|all] [--ios-device <name>] [--only <shot id,...>]
import { execFile } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { brandVariant } from '@citizenrun/shared';

import { CAPTURE_SIZES, STORE_SHOTS, captureFileName, shotPath } from './shots.ts';
import type { StorePlatform, StoreShot, StoreShotId, StoreTheme } from './shots.ts';

export type CaptureOptions = {
  out: string;
  platforms: readonly StorePlatform[];
  themes: readonly StoreTheme[];
  iosDevice: string;
  only: readonly StoreShotId[] | null;
};

/** Runs one program with its arguments, never through a shell, and gives back what it printed. */
export type Exec = (
  file: string,
  args: readonly string[],
  opts?: { binary?: boolean },
) => Promise<Buffer>;

type Step = readonly string[];

const USAGE =
  'usage: capture.ts --out <dir> [--platform ios|android|all] [--theme light|dark|all] ' +
  '[--ios-device <name>] [--only <shot id,...>]';

const PLATFORMS = ['ios', 'android'] as const satisfies readonly StorePlatform[];
const THEMES = ['light', 'dark'] as const satisfies readonly StoreTheme[];

const DEV_SERVER_PORT = 8081;
const API_PORT = 8080;
/** Where the local stack serves the map's letters: without them a map has no names and no counts. */
const MAP_FILES_PORT = 8090;
const DEV_SERVER = `http://localhost:${String(DEV_SERVER_PORT)}`;
/** The longest the development server may take to build a bundle, in seconds. */
const BUNDLE_SECONDS = 900;
/** The development client's own switches, for this run of the app only: no first-run sheet, no tools
 *  button over the screen, no menu at launch. */
const QUIET = '__expo_disable_onboarding=1&__expo_disable_fab=1&__expo_disable_auto_launch=1';

const LOAD_MS = 20_000;
const THEME_MS = 3000;
const REST_MS = 1500;

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** The values a flag names: one of `all`, or every one of them for the word `all`. */
function oneOrAll<T extends string>(flag: string, value: string, all: readonly T[]): readonly T[] {
  if (value === 'all') {
    return all;
  }
  const one = all.find((each) => each === value);
  if (one === undefined) {
    throw new Error(`${flag} takes ${all.join(', ')} or all, not ${value}\n${USAGE}`);
  }
  return [one];
}

function shotIds(value: string): readonly StoreShotId[] {
  return value.split(',').map((name) => {
    const shot = STORE_SHOTS.find((each) => each.id === name);
    if (shot === undefined) {
      throw new Error(`--only names no shot ${name}\n${USAGE}`);
    }
    return shot.id;
  });
}

export function parseArgs(argv: readonly string[]): CaptureOptions {
  let out: string | null = null;
  let platforms: readonly StorePlatform[] = PLATFORMS;
  let themes: readonly StoreTheme[] = ['light'];
  let iosDevice = CAPTURE_SIZES.ios.device;
  let only: readonly StoreShotId[] | null = null;
  for (let index = 0; index < argv.length; index += 2) {
    const flag = argv[index] ?? '';
    const value = argv[index + 1];
    if (value === undefined || value === '' || value.startsWith('--')) {
      throw new Error(`${flag} takes a value\n${USAGE}`);
    }
    switch (flag) {
      case '--out':
        out = value;
        break;
      case '--platform':
        platforms = oneOrAll(flag, value, PLATFORMS);
        break;
      case '--theme':
        themes = oneOrAll(flag, value, THEMES);
        break;
      case '--ios-device':
        iosDevice = value;
        break;
      case '--only':
        only = shotIds(value);
        break;
      default:
        throw new Error(`unknown flag ${flag}\n${USAGE}`);
    }
  }
  if (out === null) {
    throw new Error(`--out is missing\n${USAGE}`);
  }
  return { out, platforms, themes, iosDevice, only };
}

/** `<scheme>://dev/screens/<screen>/<fixture>` */
export function devLink(shot: StoreShot, scheme: string): string {
  return `${scheme}:/${shotPath(shot)}`;
}

/** The development client's link that loads the app from the development server. */
function loadLink(scheme: string): string {
  return `${scheme}://expo-development-client/?url=${encodeURIComponent(DEV_SERVER)}&${QUIET}`;
}

/** One iOS shot: opens its link, then takes the picture. */
export function iosSteps(input: {
  udid: string;
  bundleId: string;
  scheme: string;
  shot: StoreShot;
  theme: StoreTheme;
  out: string;
}): readonly Step[] {
  const { udid, scheme, shot, theme, out } = input;
  const file = path.join(out, captureFileName(shot, 'ios', theme));
  return [
    ['xcrun', 'simctl', 'openurl', udid, devLink(shot, scheme)],
    ['xcrun', 'simctl', 'io', udid, 'screenshot', '--type=png', file],
  ];
}

/** Opens a link in the app. The device's own shell reads the words after `shell`, so a link is quoted. */
function androidView(serial: string, link: string, packageName: string): Step {
  const words = ['am', 'start', '-W', '-a', 'android.intent.action.VIEW', '-d', link, packageName];
  return ['adb', '-s', serial, 'shell', ...words];
}

/** One Android shot: opens its link, then prints the picture. */
export function androidSteps(input: {
  serial: string;
  packageName: string;
  scheme: string;
  shot: StoreShot;
  theme: StoreTheme;
}): readonly Step[] {
  const { serial, packageName, scheme, shot } = input;
  return [
    androidView(serial, devLink(shot, scheme), packageName),
    ['adb', '-s', serial, 'exec-out', 'screencap', '-p'],
  ];
}

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** The size a PNG's IHDR chunk gives. */
export function pngSize(png: Buffer): { width: number; height: number } {
  const signature = png.subarray(0, PNG_SIGNATURE.length);
  if (png.length < 24 || !signature.equals(PNG_SIGNATURE)) {
    throw new Error('not a PNG: the signature is wrong');
  }
  if (png.toString('latin1', 12, 16) !== 'IHDR') {
    throw new Error('not a PNG: the first chunk is not IHDR');
  }
  return { width: png.readUInt32BE(16), height: png.readUInt32BE(20) };
}

/** The most takes of one shot; the last one counts on a screen that never stops moving. */
const TAKES = 6;

type Taken = { png: Buffer; shot: StoreShot };

function checkSize(png: Buffer, shot: StoreShot, platform: StorePlatform): void {
  const got = pngSize(png);
  const want = CAPTURE_SIZES[platform];
  if (got.width !== want.width || got.height !== want.height) {
    throw new Error(
      `${shot.id} on ${platform} is ${String(got.width)}x${String(got.height)}, ` +
        `not ${String(want.width)}x${String(want.height)}`,
    );
  }
}

/**
 * Takes one platform's pictures, in order. A shot is taken again until two takes are the same, so
 * that no scroll bar is still fading and a slow device has drawn; a screen with a moving ground is
 * never the same twice, and gives its last take. One that still shows the shot before it is an app
 * that draws nothing, and stops the capture.
 */
function pictureTaker(
  platform: StorePlatform,
): (shot: StoreShot, take: () => Promise<Buffer>) => Promise<Buffer> {
  const taken: Taken[] = [];
  return async (shot, take) => {
    const before = taken.at(-1);
    const isBefore = (png: Buffer): boolean => before?.png.equals(png) === true;
    const next = async (): Promise<Buffer> => {
      const png = await take();
      checkSize(png, shot, platform);
      return png;
    };
    await wait(shot.settleMs);
    let png = await next();
    for (let count = 1; count < TAKES; count += 1) {
      const last = png;
      await wait(REST_MS);
      png = await next();
      if (png.equals(last) && !isBefore(png)) {
        break;
      }
    }
    if (isBefore(png)) {
      throw new Error(
        `${shot.id} on ${platform} is the same picture as ${before?.shot.id ?? ''}: the app is not drawing`,
      );
    }
    taken.push({ png, shot });
    return png;
  };
}

/** Runs every step, whether or not the ones before it worked; for putting a device back as it was. */
async function runAll(exec: Exec, steps: readonly Step[]): Promise<void> {
  const failed: string[] = [];
  for (const [file = '', ...args] of steps) {
    try {
      await exec(file, args);
    } catch (error) {
      failed.push(error instanceof Error ? error.message : String(error));
    }
  }
  if (failed.length > 0) {
    process.stderr.write(`the device was not put back as it was:\n${failed.join('\n')}\n`);
  }
}

/** The development server's bundle for one platform, built before the app waits for it. */
async function warmBundle(exec: Exec, platform: StorePlatform): Promise<void> {
  const manifest = await exec('curl', [
    '-fsS',
    '-H',
    `expo-platform: ${platform}`,
    '-H',
    'accept: application/expo+json,application/json',
    `${DEV_SERVER}/`,
  ]);
  const { launchAsset, extra } = JSON.parse(manifest.toString('utf8')) as {
    launchAsset?: { url?: string };
    extra?: { expoClient?: { extra?: { variant?: string } } };
  }; // the development server's own manifest, read for two keys that are checked below
  if (launchAsset?.url === undefined) {
    throw new Error('the development server names no bundle: start it with pnpm dev');
  }
  const variant = extra?.expoClient?.extra?.variant;
  if (variant === undefined || variant === 'development') {
    throw new Error(
      'the bundle is the development variant: start the servers with APP_VARIANT=staging',
    );
  }
  const url = launchAsset.url;
  await exec('curl', ['-fsS', '--max-time', String(BUNDLE_SECONDS), '-o', '/dev/null', url]);
}

type SimctlDevices = {
  devices: Record<string, readonly { name: string; udid: string; state: string }[]>;
};

async function findSimulator(exec: Exec, name: string): Promise<{ udid: string; booted: boolean }> {
  const listed = await exec('xcrun', ['simctl', 'list', 'devices', 'available', '-j']);
  const { devices } = JSON.parse(listed.toString('utf8')) as SimctlDevices; // simctl's own JSON
  const found = Object.values(devices)
    .flat()
    .find((device) => device.name === name);
  if (found === undefined) {
    throw new Error(`no available simulator is named ${name}`);
  }
  return { udid: found.udid, booted: found.state === 'Booted' };
}

type Run = {
  exec: Exec;
  out: string;
  shots: readonly StoreShot[];
  themes: readonly StoreTheme[];
};

function written(file: string): string {
  process.stdout.write(`${file}\n`);
  return file;
}

async function captureIos(run: Run, deviceName: string): Promise<readonly string[]> {
  const { exec, out, shots, themes } = run;
  const { scheme, iosBundleId: bundleId } = brandVariant('development');
  const { udid, booted } = await findSimulator(exec, deviceName);
  const simctl = (...args: string[]): Promise<Buffer> => exec('xcrun', ['simctl', ...args]);
  const picture = pictureTaker('ios');
  const files: string[] = [];
  await warmBundle(exec, 'ios');
  if (!booted) {
    await simctl('boot', udid);
  }
  await simctl('bootstatus', udid, '-b');
  try {
    await simctl(
      'status_bar',
      udid,
      'override',
      '--time',
      '9:41',
      '--dataNetwork',
      'wifi',
      '--wifiMode',
      'active',
      '--wifiBars',
      '3',
      '--cellularMode',
      'active',
      '--cellularBars',
      '4',
      '--batteryState',
      'discharging',
      '--batteryLevel',
      '100',
    );
    // Without this the simulator asks whether to open the app at the first link of a scheme.
    await simctl(
      'spawn',
      udid,
      'defaults',
      'write',
      'com.apple.launchservices.schemeapproval',
      `com.apple.CoreSimulator.CoreSimulatorBridge-->${scheme}`,
      bundleId,
    );
    // The load link starts the app. A development build that is launched plainly opens its last server
    // by itself, and a link that arrives while it does so leaves the app with nothing drawn.
    await simctl('terminate', udid, bundleId).catch(() => undefined); // it fails when nothing runs
    await simctl('openurl', udid, loadLink(scheme));
    await wait(LOAD_MS);
    for (const theme of themes) {
      await simctl('ui', udid, 'appearance', theme);
      await wait(THEME_MS);
      for (const shot of shots) {
        const steps = iosSteps({ udid, bundleId, scheme, shot, theme, out });
        const [[open = '', ...link] = [], [screen = '', ...args] = []] = steps;
        const target = path.join(out, captureFileName(shot, 'ios', theme));
        await exec(open, link);
        await picture(shot, async () => {
          await exec(screen, args);
          return readFileSync(target);
        });
        files.push(written(target));
      }
    }
  } finally {
    await runAll(exec, [
      ['xcrun', 'simctl', 'status_bar', udid, 'clear'],
      ['xcrun', 'simctl', 'ui', udid, 'appearance', 'light'],
    ]);
  }
  return files;
}

/** The one device adb lists, which must be the emulator the captures are sized for. */
async function findEmulator(exec: Exec): Promise<string> {
  const name = CAPTURE_SIZES.android.device;
  const listed = (await exec('adb', ['devices'])).toString('utf8');
  const serials = [...listed.matchAll(/^(\S+)\tdevice$/gm)].map((match) => match[1] ?? '');
  const [serial] = serials;
  if (serial === undefined || serials.length !== 1) {
    throw new Error(
      `adb lists ${String(serials.length)} devices: start the ${name} emulator alone (RB-local-dev)`,
    );
  }
  const answer = (await exec('adb', ['-s', serial, 'emu', 'avd', 'name'])).toString('utf8');
  if (answer.split(/\r?\n/)[0] !== name) {
    throw new Error(`the connected device is not the ${name} emulator (RB-local-dev)`);
  }
  return serial;
}

/** The status bar's demo mode, one broadcast per part of it. */
const DEMO: readonly Step[] = [
  ['enter'],
  ['clock', '-e', 'hhmm', '0941'],
  ['battery', '-e', 'level', '100', '-e', 'plugged', 'false'],
  // `fully`: the network has internet, so the icon carries no warning mark.
  ['network', '-e', 'wifi', 'show', '-e', 'level', '4', '-e', 'fully', 'true'],
  ['network', '-e', 'mobile', 'show', '-e', 'datatype', 'none', '-e', 'level', '4'],
  ['notifications', '-e', 'visible', 'false'],
];

async function captureAndroid(run: Run): Promise<readonly string[]> {
  const { exec, out, shots, themes } = run;
  const { scheme, androidPackage: packageName } = brandVariant('development');
  const size = CAPTURE_SIZES.android;
  const serial = await findEmulator(exec);
  const adb = (...args: string[]): Step => ['adb', '-s', serial, ...args];
  const shell = (...args: string[]): Step => adb('shell', ...args);
  const demo = (...args: readonly string[]): Step =>
    shell('am', 'broadcast', '-a', 'com.android.systemui.demo', '-e', 'command', ...args);
  const night = (theme: StoreTheme): Step =>
    shell('cmd', 'uimode', 'night', theme === 'dark' ? 'yes' : 'no');
  const start = async ([file = '', ...args]: Step): Promise<void> => {
    await exec(file, args);
  };
  const picture = pictureTaker('android');
  const files: string[] = [];
  await warmBundle(exec, 'android');
  try {
    await start(shell('wm', 'size', `${String(size.width)}x${String(size.height)}`));
    await start(shell('wm', 'density', '420'));
    await start(shell('settings', 'put', 'global', 'sysui_demo_allowed', '1'));
    for (const part of DEMO) {
      await start(demo(...part));
    }
    // The emulator reaches each of them at its own localhost.
    for (const port of [DEV_SERVER_PORT, API_PORT, MAP_FILES_PORT]) {
      await start(adb('reverse', `tcp:${String(port)}`, `tcp:${String(port)}`));
    }
    // The load link starts the app, as on iOS.
    await start(shell('am', 'force-stop', packageName));
    await start(androidView(serial, `'${loadLink(scheme)}'`, packageName));
    await wait(LOAD_MS);
    for (const theme of themes) {
      await start(night(theme));
      await wait(THEME_MS);
      for (const shot of shots) {
        const [open = [], screen = []] = androidSteps({ serial, packageName, scheme, shot, theme });
        const [file = '', ...args] = screen;
        await start(open);
        const png = await picture(shot, () => exec(file, args, { binary: true }));
        const target = path.join(out, captureFileName(shot, 'android', theme));
        writeFileSync(target, png);
        files.push(written(target));
      }
    }
  } finally {
    await runAll(exec, [
      demo('exit'),
      shell('wm', 'size', 'reset'),
      shell('wm', 'density', 'reset'),
      night('light'),
    ]);
  }
  return files;
}

/** Takes the shots of every platform and theme asked for, and gives back the files written. */
export async function runCapture(options: CaptureOptions, exec: Exec): Promise<readonly string[]> {
  const { out, platforms, themes, iosDevice, only } = options;
  const shots = STORE_SHOTS.filter((shot) => only === null || only.includes(shot.id));
  const run: Run = { exec, out, shots, themes };
  mkdirSync(out, { recursive: true });
  const files: string[] = [];
  for (const platform of platforms) {
    files.push(
      ...(platform === 'ios' ? await captureIos(run, iosDevice) : await captureAndroid(run)),
    );
  }
  return files;
}

const execProgram: Exec = (file, args, opts = {}) =>
  new Promise((resolve, reject) => {
    const settings = { encoding: 'buffer', maxBuffer: 64 * 1024 * 1024 } as const;
    execFile(file, [...args], settings, (error, stdout, stderr) => {
      if (error !== null) {
        const said = stderr.toString('utf8').trim();
        reject(new Error(`${[file, ...args.slice(0, 2)].join(' ')}: ${said || error.message}`));
        return;
      }
      resolve(opts.binary === true ? stdout : Buffer.from(stdout.toString('utf8').trim(), 'utf8'));
    });
  });

const entry = process.argv[1];
if (entry !== undefined && import.meta.url === pathToFileURL(entry).href) {
  try {
    await runCapture(parseArgs(process.argv.slice(2)), execProgram);
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  }
}
