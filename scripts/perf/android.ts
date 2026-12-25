// The Android budgets' measuring tool (TEST-perf-android), driving adb from the operator's machine
// with the emulator running or a phone connected:
//   tsx scripts/perf/android.ts cold-start|scroll|map --package <id> --out <file>
//     [--environment local|staging] [--render-mode default|composited] [--no-launch] [--ready-id <id>]
// It writes one record (D-195) labelled with the device it ran on, read from getprop: an emulator
// when ro.boot.qemu or ro.kernel.qemu is 1. The host is named by its model only, never its name.
// Importing this file runs nothing.
import { execFile, execFileSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BRAND } from '@citizenrun/shared';

export type AndroidMode = 'cold-start' | 'scroll' | 'map';
export type AndroidArgs = {
  mode: AndroidMode;
  packageId: string;
  out: string;
  environment: 'local' | 'staging'; // --environment, default 'local': where the build's API is (10 section 8)
  renderMode: 'default' | 'composited'; // --render-mode, map only, default 'default' (07b section 15.7 cut 4)
  launch: boolean; // map only: --no-launch sets false
  readyId: string; // scroll only: --ready-id, default 'feed.list'
};

/** A bad argument; its message names the flag or the mode. */
export class AndroidArgsError extends Error {}

const MODES: readonly AndroidMode[] = ['cold-start', 'scroll', 'map'];
const PACKAGE_ID = /^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/;
const TEST_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const VALUE_FLAGS: ReadonlySet<string> = new Set([
  '--package',
  '--out',
  '--environment',
  '--render-mode',
  '--ready-id',
]);

function isMode(value: string): value is AndroidMode {
  return (MODES as readonly string[]).includes(value);
}

/** Parses the run's arguments; any broken rule throws AndroidArgsError. */
export function parseAndroidArgs(argv: readonly string[]): AndroidArgs {
  const first = argv[0];
  if (first === undefined || first.startsWith('--')) {
    throw new AndroidArgsError('a mode is required first: cold-start, scroll or map');
  }
  if (!isMode(first)) {
    throw new AndroidArgsError('the mode must be cold-start, scroll or map');
  }
  const mode = first;
  const values = new Map<string, string>();
  let noLaunch = false;
  for (let i = 1; i < argv.length; i += 1) {
    const arg = argv[i] ?? '';
    if (arg === '--no-launch') {
      if (noLaunch) {
        throw new AndroidArgsError('--no-launch is given twice');
      }
      noLaunch = true;
      continue;
    }
    if (!VALUE_FLAGS.has(arg)) {
      throw new AndroidArgsError(
        `unknown argument: ${arg.startsWith('--') ? (arg.split('=')[0] ?? arg) : 'an argument that is not a flag'}`,
      );
    }
    const value = argv[i + 1];
    if (value === undefined || value.startsWith('--')) {
      throw new AndroidArgsError(`${arg} needs a value`);
    }
    if (values.has(arg)) {
      throw new AndroidArgsError(`${arg} is given twice`);
    }
    values.set(arg, value);
    i += 1;
  }

  const packageId = values.get('--package');
  if (packageId === undefined) {
    throw new AndroidArgsError('--package is required');
  }
  if (!PACKAGE_ID.test(packageId)) {
    throw new AndroidArgsError('--package must be an Android application id');
  }
  const out = values.get('--out');
  if (out === undefined) {
    throw new AndroidArgsError('--out is required');
  }
  if (!out.endsWith('.json')) {
    throw new AndroidArgsError('--out must end in .json');
  }
  const environment = values.get('--environment') ?? 'local';
  if (environment !== 'local' && environment !== 'staging') {
    throw new AndroidArgsError('--environment must be local or staging');
  }
  const renderModeText = values.get('--render-mode');
  if (renderModeText !== undefined && mode !== 'map') {
    throw new AndroidArgsError('--render-mode is accepted with map only');
  }
  const renderMode = renderModeText ?? 'default';
  if (renderMode !== 'default' && renderMode !== 'composited') {
    throw new AndroidArgsError('--render-mode must be default or composited');
  }
  if (noLaunch && mode !== 'map') {
    throw new AndroidArgsError('--no-launch is accepted with map only');
  }
  const readyIdText = values.get('--ready-id');
  if (readyIdText !== undefined && mode !== 'scroll') {
    throw new AndroidArgsError('--ready-id is accepted with scroll only');
  }
  const readyId = readyIdText ?? 'feed.list';
  if (!TEST_ID.test(readyId)) {
    throw new AndroidArgsError('--ready-id must be a test id');
  }
  return { mode, packageId, out, environment, renderMode, launch: !noLaunch, readyId };
}

// Older am output can omit LaunchState. A reported warm or failed launch invalidates the run.
function checkColdLaunch(output: string): void {
  const status = /^[ \t]*Status:[ \t]*(.*)$/m.exec(output)?.[1]?.trim();
  const state = /^[ \t]*LaunchState:[ \t]*(.*)$/m.exec(output)?.[1]?.trim();
  if ((status !== undefined && status !== 'ok') || (state !== undefined && state !== 'COLD')) {
    throw new RunError('am start did not report a successful cold launch');
  }
}

/** The integer after "TotalTime:" for a cold launch. */
export function parseTotalTime(amStartOutput: string): number {
  checkColdLaunch(amStartOutput);
  const match = /^\s*TotalTime:\s*([0-9]+)\s*$/m.exec(amStartOutput);
  if (match?.[1] === undefined) {
    throw new RunError('am start printed no TotalTime');
  }
  return Number(match[1]);
}

export type GfxStats = {
  totalFrames: number;
  jankyFrames: number;
  jankyPct: number;
  p95Ms: number;
  framesOver33Ms: number;
};

/** Use the first summary throughout, even when gfxinfo also reports individual windows. */
export function parseGfxinfo(text: string): GfxStats {
  return frameStats(text, false);
}

function frameStats(text: string, requireHistogram: boolean): GfxStats {
  const summary = text.split(/^[ \t]*Total frames rendered:/m, 2)[1] ?? '';
  const total = /^\s*([0-9]+)/.exec(summary);
  const janky = /^\s*Janky frames:\s*([0-9]+)\s*\(([0-9]+(?:\.[0-9]+)?)%\)/m.exec(summary);
  const p95 = /^\s*95th percentile:\s*([0-9]+(?:\.[0-9]+)?)ms/m.exec(summary);
  if (
    total?.[1] === undefined ||
    janky?.[1] === undefined ||
    janky[2] === undefined ||
    p95?.[1] === undefined
  ) {
    throw new RunError('gfxinfo printed no frame statistics');
  }
  const totalFrames = Number(total[1]);
  let framesOver33Ms = 0;
  const histogram = /^\s*HISTOGRAM:(.*)$/m.exec(summary)?.[1]?.trim() ?? '';
  let countedFrames = 0;
  for (const entry of histogram.split(/\s+/)) {
    const bucket = /^(\d+)ms=(\d+)$/.exec(entry);
    if (!bucket) {
      if (requireHistogram) throw new RunError('gfxinfo printed no usable frame histogram');
      continue;
    }
    const count = Number(bucket[2]);
    countedFrames += count;
    if (Number(bucket[1]) > 33) framesOver33Ms += count;
  }
  // Every rendered frame has to be in a bucket: frames left out say nothing about 33 ms.
  if (requireHistogram && (totalFrames === 0 || countedFrames !== totalFrames)) {
    throw new RunError('gfxinfo printed no usable frame histogram');
  }
  return {
    totalFrames,
    jankyFrames: Number(janky[1]),
    jankyPct: Number(janky[2]),
    p95Ms: Number(p95[1]),
    framesOver33Ms,
  };
}

/** The median (the mean of the 5th and 6th sorted samples of 10) and the maximum (TC-28). */
export function coldStartStatistic(samplesMs: readonly number[]): {
  medianMs: number;
  maxMs: number;
  pass: boolean;
} {
  if (samplesMs.length === 0) {
    throw new Error('no samples');
  }
  const sorted = [...samplesMs].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const medianMs =
    sorted.length % 2 === 0
      ? ((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2
      : (sorted[mid] ?? 0);
  const maxMs = sorted.at(-1) ?? 0;
  return { medianMs, maxMs, pass: medianMs < 2500 && maxMs <= 3000 };
}

/** BUD-feed-scroll: janky at most 1%, p95 at most 16 ms, no frame over 33 ms (TC-28). */
export function scrollPass(stats: GfxStats): boolean {
  return stats.jankyPct <= 1 && stats.p95Ms <= 16 && stats.framesOver33Ms === 0;
}

/** BUD-map-fps' gfxinfo half: janky at most 1%, p95 at most 16 ms (no 33 ms rule). */
export function mapPass(stats: GfxStats): boolean {
  return stats.jankyPct <= 1 && stats.p95Ms <= 16;
}

export type DeviceLabel = {
  kind: 'emulator' | 'hardware';
  model: string;
  apiLevel: number;
  avd: string | null;
  systemImage: string | null;
  hostModel: string | null;
};

/** The `[key]: [value]` lines of `adb shell getprop`. */
export function parseGetprop(text: string): Record<string, string> {
  const props: Record<string, string> = {};
  for (const match of text.matchAll(/^\[([^\]]+)\]:\s*\[([^\]]*)\]\s*$/gm)) {
    if (match[1] !== undefined && match[2] !== undefined) {
      props[match[1]] = match[2];
    }
  }
  return props;
}

/** The record's device: an emulator when ro.boot.qemu or ro.kernel.qemu is 1 (10 section 8.1). */
export function deviceLabel(
  props: Readonly<Record<string, string>>,
  hostModel: string | null,
): DeviceLabel {
  const emulator = props['ro.boot.qemu'] === '1' || props['ro.kernel.qemu'] === '1';
  const blankToNull = (value: string | undefined): string | null =>
    value === undefined || value === '' ? null : value;
  return {
    kind: emulator ? 'emulator' : 'hardware',
    model: props['ro.product.model'] ?? 'unknown',
    apiLevel: Number(props['ro.build.version.sdk'] ?? '0'),
    avd: blankToNull(props['ro.boot.qemu.avd_name']),
    systemImage: blankToNull(props['ro.build.flavor']),
    hostModel,
  };
}

export type UiNode = {
  resourceId: string;
  text: string;
  bounds: readonly [number, number, number, number];
};

function decodeXml(text: string): string {
  return text
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#([0-9]+);/g, (_, code: string) => String.fromCodePoint(Number(code)))
    .replace(/&amp;/g, '&');
}

/** The first node of a `uiautomator dump` whose resource id is the test id or ends with `/<test id>`. */
export function findUiNode(xml: string, testId: string): UiNode | null {
  for (const tag of xml.matchAll(/<node\b([^>]*?)\/?>/g)) {
    const attributes = new Map<string, string>();
    for (const attribute of (tag[1] ?? '').matchAll(/([A-Za-z][\w-]*)="([^"]*)"/g)) {
      if (attribute[1] !== undefined && attribute[2] !== undefined) {
        attributes.set(attribute[1], decodeXml(attribute[2]));
      }
    }
    const resourceId = attributes.get('resource-id') ?? '';
    if (resourceId !== testId && !resourceId.endsWith(`/${testId}`)) {
      continue;
    }
    const bounds = /^\[(-?[0-9]+),(-?[0-9]+)\]\[(-?[0-9]+),(-?[0-9]+)\]$/.exec(
      attributes.get('bounds') ?? '',
    );
    if (bounds === null) {
      continue;
    }
    return {
      resourceId,
      text: attributes.get('text') ?? '',
      bounds: [Number(bounds[1]), Number(bounds[2]), Number(bounds[3]), Number(bounds[4])],
    };
  }
  return null;
}

export type Gesture =
  | {
      kind: 'pan';
      from: readonly [number, number];
      to: readonly [number, number];
      durationMs: number;
    }
  | { kind: 'doubleTap'; at: readonly [number, number] };

const PAN_HALF = 400;
const PAN_MS = 300;
const MIN_MAP_SIDE = 2 * PAN_HALF + 80;

/** 20 pans of 800 px in 300 ms and 10 double taps, a double tap after every two pans (10 section 8). */
export function mapGesturePlan(bounds: readonly [number, number, number, number]): Gesture[] {
  const [left, top, right, bottom] = bounds;
  if (right - left < MIN_MAP_SIDE || bottom - top < MIN_MAP_SIDE) {
    throw new Error(`the map is smaller than ${String(MIN_MAP_SIDE)} px on a side`);
  }
  const cx = Math.round((left + right) / 2);
  const cy = Math.round((top + bottom) / 2);
  const pan = (from: [number, number], to: [number, number]): Gesture => ({
    kind: 'pan',
    from,
    to,
    durationMs: PAN_MS,
  });
  const pans = [
    pan([cx + PAN_HALF, cy], [cx - PAN_HALF, cy]), // left
    pan([cx - PAN_HALF, cy], [cx + PAN_HALF, cy]), // right
    pan([cx, cy + PAN_HALF], [cx, cy - PAN_HALF]), // up
    pan([cx, cy - PAN_HALF], [cx, cy + PAN_HALF]), // down
  ];
  const plan: Gesture[] = [];
  for (let k = 0; k < 10; k += 1) {
    const first = pans[(2 * k) % 4];
    const second = pans[(2 * k + 1) % 4];
    if (first !== undefined && second !== undefined) {
      plan.push(first, second, { kind: 'doubleTap', at: [cx, cy] });
    }
  }
  return plan;
}

/** The deep-link scheme of the brand variant whose Android package is the given id. */
export function schemeForPackage(packageId: string): string {
  for (const variant of Object.values(BRAND.variants)) {
    if (variant.androidPackage === packageId) {
      return variant.scheme;
    }
  }
  throw new AndroidArgsError('--package is not the Android package of a brand variant');
}

export type SurfaceFlingerFrames = { refreshPeriodNs: number; presentNs: number[] };

const PENDING_FENCE = '9223372036854775807';

/** `dumpsys SurfaceFlinger --latency <layer>`: the refresh period, then the actual present times. */
export function parseSurfaceFlingerLatency(output: string): SurfaceFlingerFrames {
  const lines = output
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '');
  const refreshPeriodNs = Number(lines[0]);
  if (lines[0] === undefined || !Number.isFinite(refreshPeriodNs) || refreshPeriodNs <= 0) {
    throw new Error('SurfaceFlinger printed no refresh period');
  }
  const presentNs: number[] = [];
  for (const line of lines.slice(1)) {
    const columns = line.split(/\s+/);
    if (
      columns.length < 3 ||
      columns.some((column) => column === '0' || column === PENDING_FENCE)
    ) {
      continue;
    }
    const present = Number(columns[1]);
    if (Number.isFinite(present)) {
      presentNs.push(present);
    }
  }
  return { refreshPeriodNs, presentNs };
}

/** Intervals between consecutive present times in ms; a gap over `idleGapMs` is the map at rest. */
export function frameIntervalsMs(presentNs: readonly number[], idleGapMs = 100): number[] {
  const intervals: number[] = [];
  for (let i = 1; i < presentNs.length; i += 1) {
    const ms = ((presentNs[i] ?? 0) - (presentNs[i - 1] ?? 0)) / 1e6;
    if (ms > 0 && ms <= idleGapMs) {
      intervals.push(Math.round(ms * 1000) / 1000);
    }
  }
  return intervals;
}

/** BUD-map-fps' SurfaceView half: intervals over 1.5 refresh periods at most 1%, p95 at most a period plus 1 ms. */
export function surfaceViewStats(
  intervalsMs: readonly number[],
  refreshPeriodMs: number,
): { frames: number; jankyShare: number; p95Ms: number; pass: boolean } {
  if (intervalsMs.length === 0) {
    return { frames: 0, jankyShare: 0, p95Ms: 0, pass: false };
  }
  const sorted = [...intervalsMs].sort((a, b) => a - b);
  const p95Ms = sorted[Math.ceil(0.95 * sorted.length) - 1] ?? 0;
  const janky = intervalsMs.filter((ms) => ms > 1.5 * refreshPeriodMs).length;
  const jankyShare = janky / intervalsMs.length;
  return {
    frames: intervalsMs.length,
    jankyShare,
    p95Ms,
    pass: jankyShare <= 0.01 && p95Ms <= refreshPeriodMs + 1,
  };
}

/** The app's SurfaceView layer in `dumpsys SurfaceFlinger --list`: the `(BLAST)` one where there is one. */
export function findSurfaceViewLayer(listOutput: string, packageId: string): string | null {
  const prefix = `SurfaceView[${packageId}`;
  const candidates = listOutput
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => {
      if (!line.startsWith(prefix)) {
        return false;
      }
      const next = line.charAt(prefix.length);
      return next === '/' || next === ']';
    });
  return candidates.find((line) => line.includes('(BLAST)')) ?? candidates[0] ?? null;
}

export type AndroidDeps = {
  adb: (args: readonly string[]) => Promise<{ code: number; stdout: string; stderr: string }>;
  sleep: (ms: number) => Promise<void>;
  nowIso: () => string;
  writeFile: (path: string, text: string) => Promise<void>;
  print: (line: string) => void;
  gitSha: () => string;
  hostModel: () => string | null;
};

type Budget = 'BUD-cold-start' | 'BUD-feed-scroll' | 'BUD-map-fps';

type SurfaceViewFigure = {
  layer: string;
  refreshPeriodMs: number;
  frames: number;
  jankyShare: number;
  p95Ms: number;
  pass: boolean;
  intervalsMs: number[];
};

type AndroidRecord = {
  budget: Budget;
  date: string;
  gitSha: string;
  environment: 'local' | 'staging';
  device: DeviceLabel;
  method: string;
  renderMode: 'default' | 'composited' | null;
  sampleSize: number;
  samples: number[] | GfxStats[];
  statistic:
    | { kind: 'median and maximum of 10'; medianMs: number; maxMs: number }
    | { kind: 'gfxinfo'; jankyPct: number; p95Ms: number; framesOver33Ms: number };
  target:
    | { medianMsLt: number; maxMsMax: number }
    | { jankyPctMax: number; p95MsMax: number; framesOver33MsMax: number }
    | { jankyPctMax: number; p95MsMax: number };
  pass: boolean;
  surfaceView: SurfaceViewFigure | null;
  gestures: { pans: number; doubleTaps: number; doubleTapsMissed: number | null } | null;
  notes: string[];
};

/** The run could not be made; no record is written. Its message names no value of the device. */
class RunError extends Error {}

const EXIT_PASS = 0;
const EXIT_MISS = 1;
const EXIT_ARGS = 2;
const EXIT_RUN = 4;

const DUMP_PATH = '/sdcard/cr-ui.xml';
const POLL_MS = 2_000;
const SCROLL_READY_MS = 60_000;
const MAP_READY_MS = 90_000;
const IDLE_RETRIES = 5;
const COLD_LAUNCHES = 10;
const COLD_PAUSE_MS = 2_000;
const SWIPES = 30;
const SWIPE_HALF = 600;
const SWIPE_PAUSE_MS = 500;
const GESTURE_SETTLE_MS = 1_500;
const DOUBLE_TAP_MIN_INTERVALS = 5;
const DOUBLE_TAPS_MISSED_MAX = 2;
const MAP_READY_TEXT = 'ready 0';
const MAP_TEST_ID = 'explore.map';
const MAP_STATUS_TEST_ID = 'explore.map-status';

const METHOD: Readonly<Record<AndroidMode, string>> = {
  'cold-start':
    'adb shell am force-stop, 2 s, then adb shell am start -S -W -n <package>/.MainActivity, ten times; TotalTime of each launch',
  scroll:
    '30 swipes of 1,200 px in 300 ms on the feed with adb input, 500 ms apart, from the top after a cold start; gfxinfo reset and read',
  map: "20 pans of 800 px and 10 double-tap zooms on the Explore map with adb input, 1.5 s apart; gfxinfo reset and read; SurfaceFlinger latency per gesture on the map's SurfaceView",
};

async function adbOk(deps: AndroidDeps, args: readonly string[], what: string): Promise<string> {
  const result = await deps.adb(args);
  if (result.code !== 0) {
    throw new RunError(`${what} failed (adb exit ${String(result.code)})`);
  }
  return result.stdout;
}

/**
 * One `uiautomator dump` read back, retried while the screen is not idle; null when it never worked.
 * uiautomator prints "could not get idle state" on stderr and still exits 0, so both streams are
 * read, and the dump file is removed first so a failed dump can never return an earlier screen.
 */
async function dumpScreen(deps: AndroidDeps): Promise<string | null> {
  for (let attempt = 0; attempt <= IDLE_RETRIES; attempt += 1) {
    await adbOk(deps, ['shell', 'rm', '-f', DUMP_PATH], 'removing the screen dump');
    const dump = await deps.adb(['shell', 'uiautomator', 'dump', DUMP_PATH]);
    const notIdle = `${dump.stdout}\n${dump.stderr}`.includes('could not get idle state');
    if (dump.code === 0 && !notIdle) {
      const read = await deps.adb(['exec-out', 'cat', DUMP_PATH]);
      return read.code === 0 && read.stdout.includes('<hierarchy') ? read.stdout : null;
    }
    if (!notIdle || attempt === IDLE_RETRIES) {
      return null;
    }
    await deps.sleep(POLL_MS);
  }
  return null;
}

/** Polls the screen every 2 s until `accept` holds for a dump, at most `limitMs`; null on timeout. */
async function pollScreen(
  deps: AndroidDeps,
  limitMs: number,
  accept: (xml: string) => boolean,
): Promise<string | null> {
  for (let waited = 0; ; waited += POLL_MS) {
    const xml = await dumpScreen(deps);
    if (xml !== null && accept(xml)) {
      return xml;
    }
    if (waited + POLL_MS > limitMs) {
      return null;
    }
    await deps.sleep(POLL_MS);
  }
}

async function screenSize(deps: AndroidDeps): Promise<{ w: number; h: number }> {
  const text = await adbOk(deps, ['shell', 'wm', 'size'], 'wm size');
  const override = /Override size:\s*([0-9]+)x([0-9]+)/.exec(text);
  const physical = /Physical size:\s*([0-9]+)x([0-9]+)/.exec(text);
  const size = override ?? physical;
  if (size?.[1] === undefined || size[2] === undefined) {
    throw new RunError('wm size printed no screen size');
  }
  return { w: Number(size[1]), h: Number(size[2]) };
}

async function readGfx(deps: AndroidDeps, args: AndroidArgs): Promise<GfxStats> {
  const text = await adbOk(
    deps,
    ['shell', 'dumpsys', 'gfxinfo', args.packageId],
    'dumpsys gfxinfo',
  );
  // Only the scroll budget requires proof that no frame took more than 33 ms.
  return frameStats(text, args.mode === 'scroll');
}

type Measured = Pick<
  AndroidRecord,
  | 'budget'
  | 'sampleSize'
  | 'samples'
  | 'statistic'
  | 'target'
  | 'pass'
  | 'surfaceView'
  | 'gestures'
  | 'renderMode'
> & { notes: string[]; summary: string };

function startActivity(deps: AndroidDeps, packageId: string): Promise<string> {
  return adbOk(
    deps,
    ['shell', 'am', 'start', '-S', '-W', '-n', `${packageId}/.MainActivity`],
    'am start',
  );
}

async function measureColdStart(deps: AndroidDeps, args: AndroidArgs): Promise<Measured> {
  const samples: number[] = [];
  for (let i = 0; i < COLD_LAUNCHES; i += 1) {
    await adbOk(deps, ['shell', 'am', 'force-stop', args.packageId], 'am force-stop');
    await deps.sleep(COLD_PAUSE_MS);
    samples.push(parseTotalTime(await startActivity(deps, args.packageId)));
  }
  const statistic = coldStartStatistic(samples);
  return {
    budget: 'BUD-cold-start',
    renderMode: null,
    sampleSize: COLD_LAUNCHES,
    samples,
    statistic: {
      kind: 'median and maximum of 10',
      medianMs: statistic.medianMs,
      maxMs: statistic.maxMs,
    },
    target: { medianMsLt: 2500, maxMsMax: 3000 },
    pass: statistic.pass,
    surfaceView: null,
    gestures: null,
    notes: [],
    summary: `median ${String(statistic.medianMs)} ms, max ${String(statistic.maxMs)} ms (target median under 2500 ms, none over 3000 ms)`,
  };
}

function gfxSummary(stats: GfxStats): string {
  return `janky ${String(stats.jankyPct)}%, p95 ${String(stats.p95Ms)} ms, ${String(stats.framesOver33Ms)} frames over 33 ms`;
}

async function measureScroll(deps: AndroidDeps, args: AndroidArgs): Promise<Measured> {
  checkColdLaunch(await startActivity(deps, args.packageId));
  const ready = await pollScreen(deps, SCROLL_READY_MS, (xml) => {
    const list = findUiNode(xml, args.readyId);
    if (!list) return false;
    // Home also mounts feed.list around the loading skeletons.
    if (args.readyId !== 'feed.list') return true;
    const [left, top, right, bottom] = list.bounds;
    return ['feed.canvas-live', 'feed.item', 'feed.item-box', 'feed.suggestions'].some((id) => {
      const item = findUiNode(xml, id);
      if (!item) return false;
      const [x1, y1, x2, y2] = item.bounds;
      return Math.min(right, x2) > Math.max(left, x1) && Math.min(bottom, y2) > Math.max(top, y1);
    });
  });
  if (ready === null) {
    throw new RunError(`${args.readyId} is not on screen`);
  }
  const { w, h } = await screenSize(deps);
  const x = Math.round(w / 2);
  const y = Math.round(h / 2);
  await adbOk(deps, ['shell', 'dumpsys', 'gfxinfo', args.packageId, 'reset'], 'gfxinfo reset');
  for (let i = 0; i < SWIPES; i += 1) {
    await adbOk(
      deps,
      ['shell', 'input', 'swipe', ...[x, y + SWIPE_HALF, x, y - SWIPE_HALF, PAN_MS].map(String)],
      'input swipe',
    );
    await deps.sleep(SWIPE_PAUSE_MS);
  }
  const stats = await readGfx(deps, args);
  return {
    budget: 'BUD-feed-scroll',
    renderMode: null,
    sampleSize: 1,
    samples: [stats],
    statistic: {
      kind: 'gfxinfo',
      jankyPct: stats.jankyPct,
      p95Ms: stats.p95Ms,
      framesOver33Ms: stats.framesOver33Ms,
    },
    target: { jankyPctMax: 1, p95MsMax: 16, framesOver33MsMax: 0 },
    pass: scrollPass(stats),
    surfaceView: null,
    gestures: null,
    notes: [],
    summary: `${gfxSummary(stats)} (target janky at most 1%, p95 at most 16 ms, no frame over 33 ms)`,
  };
}

// A layer name goes to the device shell in double quotes, so it may hold none of these.
const UNSAFE_IN_QUOTES = /["$`\\]/;

async function surfaceFlinger(
  deps: AndroidDeps,
  args: readonly string[],
  what: string,
): Promise<string> {
  return adbOk(deps, ['shell', 'dumpsys', 'SurfaceFlinger', ...args], what);
}

async function measureMap(deps: AndroidDeps, args: AndroidArgs): Promise<Measured> {
  const notes: string[] = [];
  const isReady = (xml: string): boolean =>
    findUiNode(xml, MAP_STATUS_TEST_ID)?.text === MAP_READY_TEXT;
  let ready: string | null;
  if (args.launch) {
    const link = `${schemeForPackage(args.packageId)}://explore?view=map`;
    await adbOk(
      deps,
      [
        'shell',
        'am',
        'start',
        '-W',
        '-a',
        'android.intent.action.VIEW',
        '-d',
        `"${link}"`,
        args.packageId,
      ],
      'am start',
    );
    ready = await pollScreen(deps, MAP_READY_MS, isReady);
  } else {
    const xml = await dumpScreen(deps);
    ready = xml !== null && isReady(xml) ? xml : null;
  }
  if (ready === null) {
    throw new RunError('the Explore map is not ready');
  }

  const { w, h } = await screenSize(deps);
  let bounds = findUiNode(ready, MAP_TEST_ID)?.bounds ?? null;
  if (bounds === null) {
    bounds = [0, Math.round(0.3 * h), w, Math.round(0.88 * h)];
    notes.push(
      `${MAP_TEST_ID} was not in the screen dump, so the gestures use the band from 30% to 88% of the screen's height`,
    );
  }
  let plan: Gesture[];
  try {
    plan = mapGesturePlan(bounds);
  } catch (error) {
    throw new RunError(error instanceof Error ? error.message : 'the map is too small');
  }

  const surface = args.renderMode === 'default';
  let layer: string | null = null;
  if (surface) {
    layer = findSurfaceViewLayer(
      await surfaceFlinger(deps, ['--list'], 'dumpsys SurfaceFlinger --list'),
      args.packageId,
    );
    if (layer === null || UNSAFE_IN_QUOTES.test(layer)) {
      throw new RunError(`no SurfaceView layer for ${args.packageId}`);
    }
  }

  await adbOk(deps, ['shell', 'dumpsys', 'gfxinfo', args.packageId, 'reset'], 'gfxinfo reset');
  const pooled: number[] = [];
  let refreshPeriodMs: number | null = null;
  let doubleTapsMissed = 0;
  let pans = 0;
  let doubleTaps = 0;
  for (const gesture of plan) {
    if (layer !== null) {
      await surfaceFlinger(
        deps,
        ['--latency-clear', `"${layer}"`],
        'SurfaceFlinger --latency-clear',
      );
    }
    if (gesture.kind === 'pan') {
      pans += 1;
      await adbOk(
        deps,
        [
          'shell',
          'input',
          'swipe',
          ...[...gesture.from, ...gesture.to, gesture.durationMs].map(String),
        ],
        'input swipe',
      );
    } else {
      doubleTaps += 1;
      const [x, y] = gesture.at.map(String);
      const tap = `input tap ${x ?? ''} ${y ?? ''}`;
      // One shell session, and the second tap starts 0.1 s after the first without waiting for it to
      // be handled, so it falls inside Android's 300 ms double-tap window on a busy device too.
      await adbOk(deps, ['shell', `${tap} & sleep 0.1; ${tap}; wait`], 'input tap');
    }
    await deps.sleep(GESTURE_SETTLE_MS);
    if (layer !== null) {
      let frames: SurfaceFlingerFrames;
      try {
        frames = parseSurfaceFlingerLatency(
          await surfaceFlinger(deps, ['--latency', `"${layer}"`], 'SurfaceFlinger --latency'),
        );
      } catch (error) {
        throw new RunError(
          error instanceof RunError ? error.message : 'SurfaceFlinger printed no frame times',
        );
      }
      refreshPeriodMs ??= frames.refreshPeriodNs / 1e6;
      const intervals = frameIntervalsMs(frames.presentNs);
      pooled.push(...intervals);
      if (gesture.kind === 'doubleTap' && intervals.length < DOUBLE_TAP_MIN_INTERVALS) {
        doubleTapsMissed += 1;
      }
    }
  }
  if (doubleTapsMissed > DOUBLE_TAPS_MISSED_MAX) {
    throw new RunError(
      `double taps not recognised (${String(doubleTapsMissed)} of ${String(doubleTaps)})`,
    );
  }
  const stats = await readGfx(deps, args);
  // Two taps read as single ones can open the office under them; the frames after that are not the map's.
  const after = await dumpScreen(deps);
  if (after === null) {
    throw new RunError(
      'the screen after the gestures could not be read, so the run is not a map figure',
    );
  }
  if (findUiNode(after, MAP_STATUS_TEST_ID) === null) {
    throw new RunError('the gestures left the Explore map');
  }

  let surfaceView: SurfaceViewFigure | null = null;
  if (layer !== null && refreshPeriodMs !== null) {
    const period = Math.round(refreshPeriodMs * 1000) / 1000;
    const figure = surfaceViewStats(pooled, period);
    surfaceView = {
      layer,
      refreshPeriodMs: period,
      frames: figure.frames,
      jankyShare: Math.round(figure.jankyShare * 10_000) / 10_000,
      p95Ms: figure.p95Ms,
      pass: figure.pass,
      intervalsMs: pooled,
    };
  }
  if (!surface) {
    notes.push('composited: gfxinfo counts the map frames, and double taps are not checked');
  }
  // With the default surface gfxinfo does not see the map's frames, so both halves must pass.
  const pass = mapPass(stats) && (surface ? surfaceView?.pass === true : true);
  const svText =
    surfaceView === null
      ? ''
      : `; SurfaceView janky ${String(Math.round(surfaceView.jankyShare * 10_000) / 100)}%, p95 ${String(surfaceView.p95Ms)} ms`;
  const svTarget =
    surfaceView === null
      ? ''
      : `; SurfaceView janky at most 1%, p95 at most ${String(Math.round((surfaceView.refreshPeriodMs + 1) * 1000) / 1000)} ms`;
  return {
    budget: 'BUD-map-fps',
    renderMode: args.renderMode,
    sampleSize: 1,
    samples: [stats],
    statistic: {
      kind: 'gfxinfo',
      jankyPct: stats.jankyPct,
      p95Ms: stats.p95Ms,
      framesOver33Ms: stats.framesOver33Ms,
    },
    target: { jankyPctMax: 1, p95MsMax: 16 },
    pass,
    surfaceView,
    gestures: { pans, doubleTaps, doubleTapsMissed: surface ? doubleTapsMissed : null },
    notes,
    summary: `janky ${String(stats.jankyPct)}%, p95 ${String(stats.p95Ms)} ms${svText} (target janky at most 1%, p95 at most 16 ms${svTarget})`,
  };
}

/** 0 pass, 1 a budget missed (record written), 2 bad arguments, 4 the run could not be made (no record). */
export async function main(argv: readonly string[], deps: AndroidDeps): Promise<number> {
  let args: AndroidArgs;
  try {
    args = parseAndroidArgs(argv);
    if (args.mode === 'map' && args.launch) {
      schemeForPackage(args.packageId);
    }
  } catch (error) {
    if (error instanceof AndroidArgsError) {
      deps.print(`perf:android: ${error.message}`);
      return EXIT_ARGS;
    }
    throw error;
  }

  let measured: Measured;
  let device: DeviceLabel;
  try {
    const state = await deps.adb(['get-state']);
    if (state.code !== 0 || state.stdout.trim() !== 'device') {
      throw new RunError('no device attached');
    }
    const props = await adbOk(deps, ['shell', 'getprop'], 'getprop');
    device = deviceLabel(parseGetprop(props), deps.hostModel());
    const installed = await deps.adb(['shell', 'pm', 'path', args.packageId]);
    if (installed.code !== 0 || !installed.stdout.includes('package:')) {
      throw new RunError('the package is not installed');
    }
    measured =
      args.mode === 'cold-start'
        ? await measureColdStart(deps, args)
        : args.mode === 'scroll'
          ? await measureScroll(deps, args)
          : await measureMap(deps, args);
  } catch (error) {
    if (error instanceof RunError) {
      deps.print(`perf:android: ${error.message}`);
      return EXIT_RUN;
    }
    throw error;
  }

  const record: AndroidRecord = {
    budget: measured.budget,
    date: deps.nowIso(),
    gitSha: deps.gitSha(),
    environment: args.environment,
    device,
    method: METHOD[args.mode],
    renderMode: measured.renderMode,
    sampleSize: measured.sampleSize,
    samples: measured.samples,
    statistic: measured.statistic,
    target: measured.target,
    pass: measured.pass,
    surfaceView: measured.surfaceView,
    gestures: measured.gestures,
    notes: measured.notes,
  };
  await deps.writeFile(args.out, `${JSON.stringify(record, null, 2)}\n`);
  deps.print(`${record.budget} ${measured.summary}: ${record.pass ? 'pass' : 'miss'}`);
  return record.pass ? EXIT_PASS : EXIT_MISS;
}

/** The host's model on macOS (`sysctl -n hw.model`), else null; never the host's name (D-411). */
function hostModelOf(): string | null {
  if (process.platform !== 'darwin') {
    return null;
  }
  try {
    return execFileSync('sysctl', ['-n', 'hw.model'], { encoding: 'utf8' }).trim() || null;
  } catch {
    return null;
  }
}

function runAdb(
  args: readonly string[],
): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((resolvePromise) => {
    execFile(
      'adb',
      [...args],
      { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 },
      (error, stdout, stderr) => {
        const code = error === null ? 0 : typeof error.code === 'number' ? error.code : 127;
        resolvePromise({ code, stdout, stderr });
      },
    );
  });
}

const entry = process.argv[1];
if (entry !== undefined && realpathSync(entry) === fileURLToPath(import.meta.url)) {
  process.exitCode = await main(process.argv.slice(2), {
    adb: runAdb,
    sleep: (ms) =>
      new Promise((resolvePromise) => {
        setTimeout(resolvePromise, ms);
      }),
    nowIso: () => new Date().toISOString(),
    writeFile: async (path, text) => {
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, text);
    },
    print: (line) => {
      console.log(line);
    },
    gitSha: () => execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
    hostModel: hostModelOf,
  });
}
