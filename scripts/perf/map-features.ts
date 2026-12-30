// BUD-map-features' measuring tool (TEST-perf-map-features), run from the operator's machine:
//   pnpm exec tsx scripts/perf/map-features.ts --base-url <url> --out <file> [--email <address>]
// Playwright's library API drives Chromium at 1440 by 900, signed in as an allow-listed measurement
// account with PERF_REVIEW_CODE from the environment (TC-32). At each of the ten capitols, given to
// the browser as its geolocation, the camera moves through the map's own controls and each view's
// rendered feature count is read from the map container's `data-map-features` (TC-38). The record
// holds state codes, zooms and counts only. Importing this file runs nothing.
import { execFileSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { cpus } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { LEGAL_VERSIONS, REGIONS } from '@citizenrun/shared';
import { repoRoot } from '../lib/repo-root.ts';
import { PERF_ACCOUNT_PATTERN, PerfAccountError, ensureOnboarded, signIn } from './perf-account.ts';
import type { ApiCall } from './perf-account.ts';
import { PERF_POINTS } from './points.ts';

export type MapFeaturesArgs = { baseUrl: string; out: string; email: string };

/** A bad argument; its message names the flag and never repeats a value. */
class MapFeaturesArgsError extends Error {}

const DEFAULT_EMAIL = 'perf_01@example.test';
const VALUE_FLAGS: ReadonlySet<string> = new Set(['--base-url', '--out', '--email']);

/** --base-url and --out (.json) are required; --email defaults to perf_01@example.test and must match PERF_ACCOUNT_PATTERN. */
export function parseMapFeaturesArgs(argv: readonly string[]): MapFeaturesArgs {
  const values = new Map<string, string>();
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i] ?? '';
    if (!VALUE_FLAGS.has(arg)) {
      throw new MapFeaturesArgsError(
        `unknown argument: ${arg.startsWith('--') ? (arg.split('=')[0] ?? arg) : 'an argument that is not a flag'}`,
      );
    }
    const value = argv[i + 1];
    if (value === undefined || value.startsWith('--')) {
      throw new MapFeaturesArgsError(`${arg} needs a value`);
    }
    if (values.has(arg)) {
      throw new MapFeaturesArgsError(`${arg} is given twice`);
    }
    values.set(arg, value);
    i += 1;
  }
  const baseUrl = values.get('--base-url');
  if (baseUrl === undefined) {
    throw new MapFeaturesArgsError('--base-url is required');
  }
  try {
    environmentOf(baseUrl);
  } catch {
    throw new MapFeaturesArgsError('--base-url must be localhost, 127.0.0.1 or an https: URL');
  }
  const out = values.get('--out');
  if (out === undefined) {
    throw new MapFeaturesArgsError('--out is required');
  }
  if (!out.endsWith('.json')) {
    throw new MapFeaturesArgsError('--out must end in .json');
  }
  const email = values.get('--email') ?? DEFAULT_EMAIL;
  if (!PERF_ACCOUNT_PATTERN.test(email)) {
    throw new MapFeaturesArgsError(
      '--email must be perf_01@example.test or one of load_01@example.test to load_50@example.test',
    );
  }
  return { baseUrl: baseUrl.replace(/\/+$/, ''), out, email };
}

/** `local` for localhost or 127.0.0.1, `staging` for any other https: URL; otherwise it throws. */
function environmentOf(baseUrl: string): 'local' | 'staging' {
  const url = new URL(baseUrl);
  if (
    (url.protocol === 'http:' || url.protocol === 'https:') &&
    (url.hostname === 'localhost' || url.hostname === '127.0.0.1')
  ) {
    return 'local';
  }
  if (url.protocol === 'https:') {
    return 'staging';
  }
  throw new Error('not a measurement origin');
}

export const MAP_FEATURES_VIEWPORT = { width: 1440, height: 900 } as const; // 10 section 8: desktop viewport
export const FEATURES_LIMIT = 2000; // TC-29: "about 2,000" tested as at most 2,000
export const CAMERA = { minZoom: 3, maxZoom: 16, nearMeZoom: 11 } as const; // MAP-camera (07b section 12.1)

export type ViewStep = { action: 'nearMe' | 'zoomOut' | 'zoomIn'; zoom: number; measured: boolean };

/** Near me (11, measured); zoom out to 10, 9, ..., 3 (measured); Near me (11, not measured); zoom in to 12 ... 16 (measured): 15 steps, 14 measured. */
export function viewPlan(): ViewStep[] {
  const steps: ViewStep[] = [{ action: 'nearMe', zoom: CAMERA.nearMeZoom, measured: true }];
  for (let zoom = CAMERA.nearMeZoom - 1; zoom >= CAMERA.minZoom; zoom -= 1) {
    steps.push({ action: 'zoomOut', zoom, measured: true });
  }
  steps.push({ action: 'nearMe', zoom: CAMERA.nearMeZoom, measured: false });
  for (let zoom = CAMERA.nearMeZoom + 1; zoom <= CAMERA.maxZoom; zoom += 1) {
    steps.push({ action: 'zoomIn', zoom, measured: true });
  }
  return steps;
}

const WORLD_PX_AT_3 = 4096; // 512-px tiles at zoom 3

function mercY(latDeg: number): number {
  const phi = (latDeg * Math.PI) / 180;
  return Math.log(Math.tan(Math.PI / 4 + phi / 2));
}

/** The lowest zoom at which the region's max box covers a map of this size, when the library constrains the viewport (07b section 12.4). */
export function effectiveMinZoom(
  map: { width: number; height: number },
  maxBox: readonly [number, number, number, number],
): number {
  const [west, south, east, north] = maxBox;
  const spanX = (WORLD_PX_AT_3 * (east - west)) / 360;
  const spanY = (WORLD_PX_AT_3 * (mercY(north) - mercY(south))) / (2 * Math.PI);
  return Math.max(
    CAMERA.minZoom,
    CAMERA.minZoom + Math.log2(Math.max(map.width / spanX, map.height / spanY)),
  );
}

export type FeatureSample = {
  viewport: string;
  requestedZoom: number;
  effectiveZoom: number;
  clamped: boolean;
  features: number;
  styleErrors: number;
  note: string | null;
};
export type FeaturesRecord = {
  budget: 'BUD-map-features';
  date: string;
  gitSha: string;
  environment: 'local' | 'staging';
  device: {
    kind: 'host' | 'runner';
    model: string | null;
    cpu: string | null;
    browser: string;
    viewport: string;
    mapSize: string;
  };
  method: string;
  sampleSize: number;
  samples: FeatureSample[];
  statistic: { kind: 'maximum'; value: number; viewport: string; requestedZoom: number };
  target: { max: number };
  pass: boolean;
  notes: string[];
};

/** The record: the largest count over every sample and where it is, against at most 2,000. */
export function buildFeaturesRecord(
  samples: readonly FeatureSample[],
  meta: Omit<FeaturesRecord, 'budget' | 'sampleSize' | 'samples' | 'statistic' | 'target' | 'pass'>,
): FeaturesRecord {
  const first = samples[0];
  if (first === undefined) {
    throw new Error('no samples');
  }
  let largest = first;
  for (const sample of samples) {
    if (sample.features > largest.features) {
      largest = sample;
    }
  }
  return {
    budget: 'BUD-map-features',
    date: meta.date,
    gitSha: meta.gitSha,
    environment: meta.environment,
    device: meta.device,
    method: meta.method,
    sampleSize: samples.length,
    samples: [...samples],
    statistic: {
      kind: 'maximum',
      value: largest.features,
      viewport: largest.viewport,
      requestedZoom: largest.requestedZoom,
    },
    target: { max: FEATURES_LIMIT },
    pass: largest.features <= FEATURES_LIMIT,
    notes: [...meta.notes],
  };
}

// The members of Playwright this script uses, typed here because the root does not depend on it.

export type PwResponse = { status(): number; text(): Promise<string> };
export type PwRequestContext = {
  fetch(
    url: string,
    options: {
      method: string;
      headers: Record<string, string>;
      data?: string;
      failOnStatusCode: boolean;
      maxRedirects: number;
    },
  ): Promise<PwResponse>;
};
export type PwPage = {
  goto(url: string, options: { timeout: number }): Promise<unknown>;
  waitForSelector(
    selector: string,
    options: { timeout: number; state: 'attached' },
  ): Promise<unknown>;
  click(selector: string, options: { timeout: number }): Promise<void>;
  evaluate(expression: string): Promise<unknown>;
  waitForTimeout(ms: number): Promise<void>;
  on(event: 'request' | 'requestfinished' | 'requestfailed', listener: () => void): unknown;
};
export type PwContext = {
  readonly request: PwRequestContext;
  newPage(): Promise<PwPage>;
  setGeolocation(geolocation: { latitude: number; longitude: number }): Promise<void>;
};
export type PwContextOptions = {
  viewport: { width: number; height: number };
  deviceScaleFactor: number;
  colorScheme: 'light';
  reducedMotion: 'reduce';
  locale: string;
  timezoneId: string;
  permissions: string[];
};
export type PwBrowser = {
  newContext(options: PwContextOptions): Promise<PwContext>;
  version(): string;
  close(): Promise<void>;
};

export type MapFeaturesDeps = {
  /** Starts Chromium; throws when the browser or Playwright is missing. */
  launchBrowser: () => Promise<PwBrowser>;
  nowIso: () => string;
  gitSha: () => string;
  hostInfo: () => { kind: 'host' | 'runner'; model: string | null; cpu: string | null };
  writeFile: (path: string, text: string) => Promise<void>;
  print: (line: string) => void;
  env: Readonly<Record<string, string | undefined>>;
};

const EXIT_PASS = 0;
const EXIT_OVER = 1;
const EXIT_ARGS = 2;
const EXIT_SIGN_IN = 3;
const EXIT_VIEW = 4;

const MAP = '[data-testid="explore.map"]';
const READY_SELECTOR = `${MAP}[data-map-state="ready"]`;
const CONTROL: Readonly<Record<ViewStep['action'], string>> = {
  nearMe: '[data-testid="explore.map-near-me"]',
  zoomOut: '[data-testid="explore.map-zoom-out"]',
  zoomIn: '[data-testid="explore.map-zoom-in"]',
};
const READY_TIMEOUT_MS = 90_000;
const POLL_MS = 100;
const QUIET_MS = 750;
const SETTLE_LIMIT_MS = 30_000;
const FLOOR_WAIT_MS = 5_000;
const INSTALL_HINT = 'run pnpm --filter @citizenrun/mobile exec playwright install chromium';

// Expressions run in the page. The container is RN-web's view with the testID (PM-map sets its
// attributes); the observer counts every write of data-map-features, which PM-map makes at `idle`.
const INSTALL_COUNTER = `(() => {
  const el = document.querySelector('${MAP}');
  if (el === null) return false;
  window.__crMapWrites = 0;
  new MutationObserver((records) => {
    for (const record of records) {
      if (record.attributeName === 'data-map-features') window.__crMapWrites += 1;
    }
  }).observe(el, { attributes: true, attributeFilter: ['data-map-features'] });
  return true;
})()`;
const READ_MAP = `(() => {
  const el = document.querySelector('${MAP}');
  if (el === null) return null;
  const box = el.getBoundingClientRect();
  return {
    writes: window.__crMapWrites ?? 0,
    features: el.getAttribute('data-map-features'),
    state: el.getAttribute('data-map-state'),
    styleErrors: el.getAttribute('data-map-style-errors'),
    width: Math.round(box.width),
    height: Math.round(box.height),
  };
})()`;

type MapRead = {
  writes: number;
  features: string | null;
  state: string | null;
  styleErrors: string | null;
  width: number;
  height: number;
};

/** A view that failed; its message names the viewport and zoom only. */
class ViewError extends Error {}

function field(value: unknown, key: string): unknown {
  return typeof value === 'object' && value !== null
    ? (value as Record<string, unknown>)[key]
    : undefined;
}

async function readMap(page: PwPage): Promise<MapRead> {
  const value = await page.evaluate(READ_MAP);
  const text = (key: string): string | null => {
    const item = field(value, key);
    return typeof item === 'string' ? item : null;
  };
  const number = (key: string): number => {
    const item = field(value, key);
    return typeof item === 'number' && Number.isFinite(item) ? item : 0;
  };
  if (value === null || typeof value !== 'object') {
    throw new ViewError('the map container is not on the page');
  }
  return {
    writes: number('writes'),
    features: text('features'),
    state: text('state'),
    styleErrors: text('styleErrors'),
    width: number('width'),
    height: number('height'),
  };
}

/** An ApiCall on the context's request client, so the session cookie lands in the context. */
export function webCall(context: Pick<PwContext, 'request'>, baseUrl: string): ApiCall {
  return async (method, path, body) => {
    let response: PwResponse;
    try {
      response = await context.request.fetch(`${baseUrl}${path}`, {
        method,
        headers: {
          'X-OS-Client': 'web',
          Origin: baseUrl,
          ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        },
        ...(body === undefined ? {} : { data: JSON.stringify(body) }),
        failOnStatusCode: false,
        maxRedirects: 0,
      });
    } catch {
      throw new PerfAccountError(`${method} ${path} failed: no answer`);
    }
    const text = await response.text();
    let parsed: unknown = null;
    if (text !== '') {
      try {
        parsed = JSON.parse(text);
      } catch {
        parsed = null;
      }
    }
    return { status: response.status(), body: parsed };
  };
}

const AGREEMENT_KINDS = ['terms', 'content_policy', 'privacy_policy'] as const;

/** Records the account's agreement to each document asked again (E-ME-11): the notice covers the map. */
export async function agreeToCurrentDocuments(call: ApiCall): Promise<void> {
  const me = await call('GET', '/v1/me');
  const needed = (me.body as { consents?: { needed?: unknown } } | null)?.consents?.needed;
  if (me.status !== 200 || !Array.isArray(needed)) {
    throw new PerfAccountError(`GET /v1/me answered ${String(me.status)} without its agreements`);
  }
  for (const kind of AGREEMENT_KINDS.filter((each) => needed.includes(each))) {
    const answer = await call('POST', '/v1/me/consents', {
      kind,
      version: LEGAL_VERSIONS[kind],
      granted: true,
    });
    if (answer.status !== 200) {
      throw new PerfAccountError(`POST /v1/me/consents answered ${String(answer.status)}`);
    }
  }
}

/** Counts the page's requests in flight. */
function trackRequests(page: PwPage): () => number {
  let inFlight = 0;
  page.on('request', () => {
    inFlight += 1;
  });
  const done = (): void => {
    inFlight = Math.max(0, inFlight - 1);
  };
  page.on('requestfinished', done);
  page.on('requestfailed', done);
  return () => inFlight;
}

/**
 * Presses a control and waits until the container's count has been written and then 750 ms pass
 * with no further write and no request in flight (at most 30 s). With `floor`, a press that brings
 * no write within 5 s is the camera already at its minimum, read as it stands.
 */
async function pressAndSettle(
  page: PwPage,
  inFlight: () => number,
  selector: string,
  floor: boolean,
  label: string,
): Promise<{ read: MapRead; atFloor: boolean }> {
  const before = await readMap(page);
  try {
    await page.click(selector, { timeout: SETTLE_LIMIT_MS });
  } catch {
    throw new ViewError(`the control for ${label} could not be pressed within 30 s`);
  }
  let lastWrites = before.writes;
  let written = false;
  let quiet = 0;
  for (let waited = 0; waited < SETTLE_LIMIT_MS;) {
    await page.waitForTimeout(POLL_MS);
    waited += POLL_MS;
    const read = await readMap(page);
    if (read.writes !== lastWrites) {
      lastWrites = read.writes;
      written = true;
      quiet = 0;
    } else if (inFlight() === 0) {
      quiet += POLL_MS;
    } else {
      quiet = 0;
    }
    if (written && quiet >= QUIET_MS) {
      return { read, atFloor: false };
    }
    if (!written && floor && waited >= FLOOR_WAIT_MS) {
      return { read, atFloor: true };
    }
  }
  throw new ViewError(`the view at ${label} did not settle within 30 s`);
}

/** Opens Explore, waits for the map and installs the write counter; the map's first read. */
async function openExplore(page: PwPage, url: string): Promise<MapRead> {
  await page.goto(url, { timeout: READY_TIMEOUT_MS });
  try {
    await page.waitForSelector(READY_SELECTOR, { timeout: READY_TIMEOUT_MS, state: 'attached' });
  } catch {
    throw new ViewError('the Explore map was not ready within 90 s');
  }
  const first = await readMap(page);
  if (first.styleErrors !== '0') {
    throw new ViewError('the map reports style errors');
  }
  if ((await page.evaluate(INSTALL_COUNTER)) !== true) {
    throw new ViewError('the map container is not on the page');
  }
  return first;
}

const METHOD =
  'Chromium at 1440 by 900 with reduced motion, signed in as an allow-listed measurement account; at each of the ten capitols, given as the browser geolocation, on Explore opened again: Near me (zoom 11), the zoom-out button down to 3, Near me again (not measured), the zoom-in button up to 16; each view read from the map container data-map-features once it has been written, the map is idle and no request is in flight';

/** 0 pass, 1 over the limit (record written), 2 arguments or browser, 3 sign-in, 4 a view failed. */
export async function main(argv: readonly string[], deps: MapFeaturesDeps): Promise<number> {
  let args: MapFeaturesArgs;
  try {
    args = parseMapFeaturesArgs(argv);
  } catch (error) {
    if (error instanceof MapFeaturesArgsError) {
      deps.print(`map-features: ${error.message}`);
      return EXIT_ARGS;
    }
    throw error;
  }
  const code = deps.env.PERF_REVIEW_CODE;
  if (code === undefined || !/^[0-9]{6}$/.test(code)) {
    deps.print('map-features: PERF_REVIEW_CODE is not set');
    return EXIT_SIGN_IN;
  }
  const environment = environmentOf(args.baseUrl);

  let browser: PwBrowser;
  try {
    browser = await deps.launchBrowser();
  } catch {
    deps.print(`map-features: Chromium could not start; ${INSTALL_HINT}`);
    return EXIT_ARGS;
  }
  try {
    const context = await browser.newContext({
      viewport: { ...MAP_FEATURES_VIEWPORT },
      deviceScaleFactor: 1,
      colorScheme: 'light',
      reducedMotion: 'reduce',
      locale: 'en-US',
      timezoneId: 'America/New_York',
      permissions: ['geolocation'],
    });
    const call = webCall(context, args.baseUrl);
    try {
      await signIn(call, args.email, code, 'web');
      await ensureOnboarded(call, { point: null });
      await agreeToCurrentDocuments(call);
    } catch (error) {
      if (error instanceof PerfAccountError) {
        deps.print(`map-features: ${error.message}`);
        return EXIT_SIGN_IN;
      }
      throw error;
    }

    const page = await context.newPage();
    const inFlight = trackRequests(page);
    let samples: FeatureSample[];
    let minZoom: number;
    let mapSize: string;
    try {
      samples = [];
      minZoom = CAMERA.minZoom;
      mapSize = '';
      for (const point of PERF_POINTS.slice(0, 10)) {
        await context.setGeolocation({ latitude: point.lat, longitude: point.lng });
        // A new document for each capitol: the browser answers Near me from the document's last
        // fix while it is younger than the location module's maximum age.
        const first = await openExplore(page, `${args.baseUrl}/explore`);
        minZoom = effectiveMinZoom(
          { width: first.width, height: first.height },
          REGIONS.lower48.max,
        );
        mapSize = `${String(first.width)}x${String(first.height)}`;
        const counts: number[] = [];
        for (const step of viewPlan()) {
          const label = `${point.state} zoom ${String(step.zoom)}`;
          const { read, atFloor } = await pressAndSettle(
            page,
            inFlight,
            CONTROL[step.action],
            step.action === 'zoomOut' && step.zoom < minZoom,
            label,
          );
          if (!step.measured) {
            continue;
          }
          if (read.state !== 'ready') {
            throw new ViewError(`the map is not ready at ${label}`);
          }
          if (read.styleErrors !== '0') {
            throw new ViewError(`the map reports style errors at ${label}`);
          }
          const features = Number(read.features);
          if (read.features === null || !Number.isInteger(features) || features < 0) {
            throw new ViewError(`the map wrote no feature count at ${label}`);
          }
          counts.push(features);
          samples.push({
            viewport: point.state,
            requestedZoom: step.zoom,
            effectiveZoom: Math.round(Math.max(step.zoom, minZoom) * 100) / 100,
            clamped: step.zoom < minZoom,
            features,
            styleErrors: 0,
            note: atFloor ? 'camera at its minimum' : null,
          });
        }
        deps.print(`${point.state} ${counts.join(' ')}`);
      }
    } catch (error) {
      if (error instanceof ViewError) {
        deps.print(`map-features: ${error.message}`);
        return EXIT_VIEW;
      }
      throw error;
    }

    const host = deps.hostInfo();
    const record = buildFeaturesRecord(samples, {
      date: deps.nowIso(),
      gitSha: deps.gitSha(),
      environment,
      device: {
        kind: host.kind,
        model: host.model,
        cpu: host.cpu,
        browser: `chromium ${browser.version()}`,
        viewport: `${String(MAP_FEATURES_VIEWPORT.width)}x${String(MAP_FEATURES_VIEWPORT.height)}`,
        mapSize,
      },
      method: METHOD,
      notes: [
        `zoom 3 is clamped to ${minZoom.toFixed(2)} by the lower 48's max box when the library constrains the viewport (MAP-spike item 8 records which)`,
      ],
    });
    await deps.writeFile(args.out, `${JSON.stringify(record, null, 2)}\n`);
    deps.print(
      `BUD-map-features max ${String(record.statistic.value)} at ${record.statistic.viewport} zoom ${String(record.statistic.requestedZoom)} (target at most ${String(FEATURES_LIMIT)}): ${record.pass ? 'pass' : 'miss'}`,
    );
    return record.pass ? EXIT_PASS : EXIT_OVER;
  } finally {
    await browser.close();
  }
}

/** Chromium from the app's Playwright install; the root does not depend on Playwright. */
async function launchChromium(): Promise<PwBrowser> {
  const load = createRequire(join(repoRoot(), 'apps', 'mobile', 'package.json'));
  const playwright = load('@playwright/test') as {
    chromium: { launch(options: { headless: boolean }): Promise<PwBrowser> };
  };
  return playwright.chromium.launch({ headless: true });
}

const entry = process.argv[1];
if (entry !== undefined && realpathSync(entry) === fileURLToPath(import.meta.url)) {
  process.exitCode = await main(process.argv.slice(2), {
    launchBrowser: launchChromium,
    nowIso: () => new Date().toISOString(),
    gitSha: () => execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
    hostInfo: () => {
      let model: string | null = null;
      if (process.platform === 'darwin') {
        try {
          model = execFileSync('sysctl', ['-n', 'hw.model'], { encoding: 'utf8' }).trim() || null;
        } catch {
          model = null;
        }
      }
      return {
        kind: process.env.CI === 'true' ? 'runner' : 'host',
        model,
        cpu: cpus()[0]?.model ?? null,
      };
    },
    writeFile: async (path, text) => {
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, text);
    },
    print: (line) => {
      console.log(line);
    },
    env: process.env,
  });
}
