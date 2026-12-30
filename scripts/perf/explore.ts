// How long a cold Explore takes, on a phone and on a computer, as a visitor and as a member:
//   tsx scripts/perf/explore.ts --base-url <url> [--loads <n>] [--email <address>] [--out <file>]
// Chromium opens the list (/explore) and the map (/explore?view=map), each time with nothing kept from
// before, and every number is the middle one of the loads. A phone is a phone's window with Lighthouse's
// slow network and processor; a computer has neither. The time counts from the start of the navigation:
// the list is usable once an office in view can be pressed, be it a link the server wrote or a cell of
// the app, and the map once it answers to a press. When the app's own list is there stands beside it.
// Without --email only a visitor is measured; with it the account is one of the measurement accounts and
// PERF_REVIEW_CODE signs it in. Nothing here prints an account, a token or an address of a request.
// Importing this file runs nothing.
import { realpathSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { repoRoot } from '../lib/repo-root.ts';
import { LIGHTHOUSE_THROTTLING } from './lighthouse-record.ts';
import { agreeToCurrentDocuments, webCall } from './map-features.ts';
import type { PwContext } from './map-features.ts';
import { PERF_ACCOUNT_PATTERN, ensureOnboarded, signIn } from './perf-account.ts';

const LOAD_LIMIT_MS = 90_000;
/** A page is loaded once nothing was on its way for so long. */
const QUIET_MS = 2_000;
const POLL_MS = 100;
const BETWEEN_LOADS_MS = 2_000;
const USAGE =
  'usage: tsx scripts/perf/explore.ts --base-url <url> [--loads <n>] [--email <address>] [--out <file>]';

export type ExploreArgs = {
  baseUrl: string;
  loads: number;
  email: string | null;
  out: string | null;
};

/** A bad argument; its message names the flag and never repeats a value. */
export class ExploreArgsError extends Error {}

const LOCAL_HOSTS: ReadonlySet<string> = new Set(['localhost', '127.0.0.1']);

export function parseExploreArgs(argv: readonly string[]): ExploreArgs {
  const given = new Map<string, string>();
  for (let at = 0; at < argv.length; at += 2) {
    const [flag, value] = [argv[at] ?? '', argv[at + 1]];
    if (!['--base-url', '--loads', '--email', '--out'].includes(flag)) {
      throw new ExploreArgsError('unknown argument');
    }
    if (value === undefined) {
      throw new ExploreArgsError(`${flag} needs a value`);
    }
    given.set(flag, value);
  }
  const base = given.get('--base-url') ?? '';
  const url = URL.canParse(base) ? new URL(base) : null;
  if (
    url === null ||
    !(url.protocol === 'https:' || (url.protocol === 'http:' && LOCAL_HOSTS.has(url.hostname)))
  ) {
    throw new ExploreArgsError('--base-url takes an https: address or one of this machine');
  }
  const loads = Number(given.get('--loads') ?? '5');
  if (!Number.isInteger(loads) || loads < 1 || loads > 20) {
    throw new ExploreArgsError('--loads takes a whole number from 1 to 20');
  }
  const email = given.get('--email') ?? null;
  if (email !== null && !PERF_ACCOUNT_PATTERN.test(email)) {
    throw new ExploreArgsError('--email takes a measurement account only');
  }
  return { baseUrl: url.origin, loads, email, out: given.get('--out') ?? null };
}

/** What one load showed; a time is null when that never came. */
export type Load = {
  requests: number;
  /** Requests to the app's own API. */
  apiRequests: number;
  /** Requests answered with an error, or not at all. */
  failed: number;
  /** Bytes of script as they came over the network, packed, without the headers. */
  scriptBytes: number;
  listMs: number | null;
  /** The app's own list, which also answers to its filters and its search. */
  appMs: number | null;
  mapMs: number | null;
};

/** The middle one, or the mean of the two in the middle; null when a value is missing. */
export function middle(values: readonly (number | null)[]): number | null {
  const known = values.filter((value) => value !== null).sort((a, b) => a - b);
  if (known.length === 0 || known.length < values.length) {
    return null;
  }
  const half = known.length / 2;
  const [low, high] = [known[Math.ceil(half) - 1] ?? 0, known[Math.floor(half)] ?? 0];
  return Math.round((low + high) / 2);
}

export type Row = { who: string; device: string; page: 'list' | 'map'; loads: Load[] };

const inSeconds = (ms: number | null): string => (ms === null ? '-' : (ms / 1_000).toFixed(1));

/** A table with the middle of each number, and the quickest and slowest time beside it. */
export function exploreMarkdown(rows: readonly Row[]): string {
  const line = (cells: readonly string[]): string => `| ${cells.join(' | ')} |`;
  const head = [
    'Who, on what',
    'Opened',
    'Requests (to the API)',
    'Script, kB',
    'Usable after, s',
    'Quickest to slowest, s',
    "App's own list after, s",
    'Failed requests',
  ];
  return [
    line(head),
    line(head.map(() => '---')),
    ...rows.map(({ who, device, page, loads }) => {
      const times = loads.map(({ listMs, mapMs }) => (page === 'list' ? listMs : mapMs));
      const known = times.filter((ms) => ms !== null);
      return line([
        `${who}, ${device}`,
        page,
        `${String(middle(loads.map(({ requests }) => requests)))} (${String(middle(loads.map(({ apiRequests }) => apiRequests)))})`,
        String(Math.round((middle(loads.map(({ scriptBytes }) => scriptBytes)) ?? 0) / 1_000)),
        inSeconds(middle(times)),
        known.length === 0
          ? '-'
          : `${inSeconds(Math.min(...known))} to ${inSeconds(Math.max(...known))}`,
        page === 'list' ? inSeconds(middle(loads.map(({ appMs }) => appMs))) : '-',
        String(loads.reduce((sum, { failed }) => sum + failed, 0)),
      ]);
    }),
  ].join('\n');
}

// The members of Playwright this script uses beside those of map-features.ts; the root does not
// depend on it.
type Request = {
  url(): string;
  response(): Promise<{ status(): number } | null>;
};
type CdpSession = { send(method: string, params: Record<string, unknown>): Promise<unknown> };
type Page = {
  goto(url: string, options: { timeout: number; waitUntil: 'commit' }): Promise<unknown>;
  addInitScript(script: { content: string }): Promise<void>;
  evaluate(expression: string): Promise<unknown>;
  on(event: 'request' | 'requestfinished' | 'requestfailed', heard: (it: Request) => void): unknown;
};
type StorageState = Record<string, unknown>;
type Context = Omit<PwContext, 'newPage'> & {
  newPage(): Promise<Page>;
  newCDPSession(page: Page): Promise<CdpSession>;
  storageState(): Promise<StorageState>;
  close(): Promise<void>;
};
type Browser = {
  newContext(options: Record<string, unknown>): Promise<Context>;
  version(): string;
  close(): Promise<void>;
};

const COMMON = { colorScheme: 'light', locale: 'en-US', timezoneId: 'America/New_York' } as const;
const DEVICES = {
  phone: {
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
  },
  computer: { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 },
} as const;
type Device = keyof typeof DEVICES;
const PATHS = { list: '/explore', map: '/explore?view=map' } as const;

// The browser's own list of what it loaded, by the size of each packed file.
const SCRIPT_BYTES = `performance.getEntriesByType('resource')
  .filter(({ name }) => /\\.m?js$/.test(new URL(name).pathname))
  .reduce((sum, { encodedBodySize }) => sum + encodedBodySize, 0)`;

// Runs in the page from its first moment and notes when the list and the map became usable.
const WATCH = `(() => {
  performance.setResourceTimingBufferSize(5000);
  const seen = { list: null, app: null, map: null };
  window.__firstUsable = seen;
  const office = /^explore\\.grid-[0-9a-f]{8}-[0-9a-f-]{27}$/;
  const canPress = (element) => {
    const box = element.getBoundingClientRect();
    const [left, right] = [Math.max(box.left, 0), Math.min(box.right, innerWidth)];
    const [top, bottom] = [Math.max(box.top, 0), Math.min(box.bottom, innerHeight)];
    if (right - left < 24 || bottom - top < 24) return false;
    const hit = document.elementFromPoint((left + right) / 2, (top + bottom) / 2);
    return hit !== null && element.contains(hit);
  };
  const look = () => {
    if (seen.list === null) {
      const links = document.querySelectorAll('#os-hero a[href^="/office/"], #os-hero a[href^="/c/"]');
      if ([...links].some(canPress)) seen.list = performance.now();
    }
    if (seen.app === null) {
      const cells = document.querySelectorAll('[data-testid^="explore.grid-"]');
      if ([...cells].some((cell) => office.test(cell.dataset.testid) && canPress(cell))) {
        seen.app = performance.now();
        seen.list ??= seen.app;
      }
    }
    if (seen.map === null) {
      const map = document.querySelector('[data-testid="explore.map"][data-map-state="ready"]');
      if (map !== null && canPress(map)) seen.map = performance.now();
    }
    if (seen.app === null || seen.map === null) requestAnimationFrame(look);
  };
  requestAnimationFrame(look);
})()`;

function timeOf(value: unknown, key: 'list' | 'app' | 'map'): number | null {
  const at: unknown = typeof value === 'object' && value !== null ? Reflect.get(value, key) : null;
  return typeof at === 'number' ? Math.round(at) : null;
}

async function slowDown(context: Context, page: Page): Promise<void> {
  const session = await context.newCDPSession(page);
  const { rttMs, throughputKbps, uploadThroughputKbps, cpuSlowdownMultiplier } =
    LIGHTHOUSE_THROTTLING;
  const bytes = (kbps: number): number => (kbps * 1_024) / 8;
  await session.send('Network.enable', {});
  await session.send('Network.emulateNetworkConditions', {
    offline: false,
    latency: rttMs,
    downloadThroughput: bytes(throughputKbps),
    uploadThroughput: bytes(uploadThroughputKbps),
  });
  await session.send('Emulation.setCPUThrottlingRate', { rate: cpuSlowdownMultiplier });
}

/** Opens the page with nothing kept, and waits until it is usable and nothing is on its way. */
async function loadOnce(
  browser: Browser,
  input: { baseUrl: string; device: Device; page: Row['page']; state: StorageState | null },
): Promise<Load> {
  const { baseUrl, device, state } = input;
  const context = await browser.newContext({
    ...COMMON,
    ...DEVICES[device],
    ...(state === null ? {} : { storageState: state }),
  });
  try {
    const page = await context.newPage();
    await page.addInitScript({ content: WATCH });
    if (device === 'phone') {
      await slowDown(context, page);
    }
    const load: Load = {
      requests: 0,
      apiRequests: 0,
      failed: 0,
      scriptBytes: 0,
      listMs: null,
      appMs: null,
      mapMs: null,
    };
    const onItsWay = new Set<Request>();
    let movedAt = performance.now();
    const counted: Promise<void>[] = [];
    page.on('request', (request) => {
      movedAt = performance.now();
      if (request.url().startsWith('http')) {
        onItsWay.add(request);
        load.requests += 1;
        load.apiRequests += new URL(request.url()).pathname.startsWith('/v1/') ? 1 : 0;
      }
    });
    page.on('requestfinished', (request) => {
      movedAt = performance.now();
      if (!onItsWay.delete(request)) {
        return;
      }
      counted.push(
        (async () => {
          const response = await request.response();
          load.failed += (response?.status() ?? 0) >= 400 ? 1 : 0;
        })(),
      );
    });
    page.on('requestfailed', (request) => {
      movedAt = performance.now();
      load.failed += onItsWay.delete(request) ? 1 : 0;
    });
    const start = performance.now();
    await page.goto(`${baseUrl}${PATHS[input.page]}`, {
      timeout: LOAD_LIMIT_MS,
      waitUntil: 'commit',
    });
    while (performance.now() - start < LOAD_LIMIT_MS) {
      await sleep(POLL_MS);
      const seen = await page.evaluate('window.__firstUsable');
      load.listMs = timeOf(seen, 'list');
      load.appMs = timeOf(seen, 'app');
      load.mapMs = timeOf(seen, 'map');
      const isUsable = (input.page === 'list' ? load.appMs : load.mapMs) !== null;
      if (isUsable && onItsWay.size === 0 && performance.now() - movedAt >= QUIET_MS) {
        break;
      }
    }
    await Promise.all(counted);
    load.scriptBytes = Number(await page.evaluate(SCRIPT_BYTES));
    return load;
  } finally {
    await context.close();
  }
}

/** Signs the measurement account in once; every load begins with its cookie and nothing else. */
async function memberState(browser: Browser, args: ExploreArgs): Promise<StorageState | null> {
  const code = process.env.PERF_REVIEW_CODE ?? '';
  if (args.email === null) {
    return null;
  }
  if (!/^[0-9]{6}$/.test(code)) {
    throw new ExploreArgsError('PERF_REVIEW_CODE is not set');
  }
  const context = await browser.newContext({ ...COMMON });
  try {
    const call = webCall(context, args.baseUrl);
    await signIn(call, args.email, code, 'web');
    await ensureOnboarded(call, { point: null });
    await agreeToCurrentDocuments(call);
    return await context.storageState();
  } finally {
    await context.close();
  }
}

async function measure(browser: Browser, args: ExploreArgs): Promise<Row[]> {
  const member = await memberState(browser, args);
  const people = [
    { who: 'visitor', state: null },
    ...(member === null ? [] : [{ who: 'member', state: member }]),
  ];
  const rows: Row[] = [];
  for (const { who, state } of people) {
    for (const device of ['phone', 'computer'] as const) {
      for (const page of ['list', 'map'] as const) {
        const loads: Load[] = [];
        for (let n = 0; n < args.loads; n += 1) {
          loads.push(await loadOnce(browser, { baseUrl: args.baseUrl, device, page, state }));
          await sleep(BETWEEN_LOADS_MS);
        }
        rows.push({ who, device, page, loads });
        console.log(`explore: ${who}, ${device}, ${page} done`);
      }
    }
  }
  return rows;
}

async function main(): Promise<number> {
  let browser: Browser | null = null;
  try {
    const args = parseExploreArgs(process.argv.slice(2));
    const load = createRequire(join(repoRoot(), 'apps', 'mobile', 'package.json'));
    const { chromium } = load('@playwright/test') as {
      chromium: { launch(options: { headless: boolean }): Promise<Browser> };
    };
    browser = await chromium.launch({ headless: true });
    const rows = await measure(browser, args);
    if (args.out !== null) {
      const record = { date: new Date().toISOString(), browser: browser.version(), rows };
      await writeFile(args.out, `${JSON.stringify(record, null, 2)}\n`);
    }
    console.log(exploreMarkdown(rows));
    // A page that never became usable is no measurement.
    const isWhole = rows.every(({ page, loads }) =>
      loads.every(({ appMs, mapMs }) => (page === 'list' ? appMs : mapMs) !== null),
    );
    return isWhole ? 0 : 1;
  } catch (error) {
    if (!(error instanceof ExploreArgsError)) {
      throw error;
    }
    process.stderr.write(`${error.message}\n${USAGE}\n`);
    return 2;
  } finally {
    await browser?.close();
  }
}

const invoked = process.argv[1];
if (invoked !== undefined && realpathSync(invoked) === fileURLToPath(import.meta.url)) {
  process.exitCode = await main();
}
