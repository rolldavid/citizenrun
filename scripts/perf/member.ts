// What a member with a full account waits for, on a slow phone:
//   tsx scripts/perf/member.ts [--loads <n>] [--likes <n>] [--messages <n>] [--follows <n>]
//     [--files <n>] [--out <file>]
// Asks the seeded stack on this machine (pnpm build:web && pnpm build:services, then
// scripts/e2e-stack.ts), whose database is made anew at each of its starts, and writes one made-up
// account into it. Then two things, in Chromium with a phone's window and Lighthouse's slow network and
// processor:
// - The first load of Explore, Campaigns, Chats and an office, each time in a new browser that holds
//   nothing but the session. A page stands once something of its content in view can be pressed, be it
//   drawn by the server or by the app; the app has taken over once its own content can be.
// - The time to save a like: from the press of a heart on Explore until it is drawn filled, and until the
//   server's answer to the saving is there. The account is read again to see that it was saved.
// The browser reaches the stack through ./packed.ts, which packs its answers as staging's edge does.
// Writes tables to GITHUB_STEP_SUMMARY, or to the terminal, and exits 1 when a page did not stand in time.
// The file of --out also holds when each answer of the API came. Importing this file runs nothing.
import { appendFileSync, realpathSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { FLAG_CACHE_MS, createPool } from '@citizenrun/db';
import { MeSchema } from '@citizenrun/shared';
import { stackDatabaseUrl } from '../e2e-stack.ts';
import { repoRoot } from '../lib/repo-root.ts';
import { middle } from './explore.ts';
import { FULL_ACCOUNT, fillAccount } from './full-account.ts';
import type { AccountSize } from './full-account.ts';
import { LIGHTHOUSE_THROTTLING } from './lighthouse-record.ts';
import { startPacked } from './packed.ts';

const STACK_PORT = 8080;
const ORIGIN = `http://localhost:${String(STACK_PORT)}`;
const LOAD_LIMIT_MS = 60_000;
/** A page is loaded once nothing was on its way for so long. */
const QUIET_MS = 2_000;
const POLL_MS = 100;
/** The goal for a first load, until the page stands and answers a press. */
export const STANDS_LIMIT_MS = 3_000;
/** A topic the account does not have. */
const TOPIC = 'policing-justice';
const HEART = `[data-testid="explore.topics"] [data-testid="explore.issue-heart-${TOPIC}"]`;
const USAGE =
  'usage: tsx scripts/perf/member.ts [--loads <n>] [--likes <n>] [--messages <n>] [--follows <n>] [--files <n>] [--out <file>]';

export type MemberArgs = {
  /** Loads of each page, each in a browser of its own. */
  loads: number;
  /** Likes in each of as many browsers as there are loads. */
  likes: number;
  size: AccountSize;
  out: string | null;
};

/** A bad argument; its message names the flag and never repeats a value. */
export class MemberArgsError extends Error {}

export function parseMemberArgs(argv: readonly string[]): MemberArgs {
  const given = new Map<string, string>();
  for (let at = 0; at < argv.length; at += 2) {
    const [flag, value] = [argv[at] ?? '', argv[at + 1]];
    if (!['--loads', '--likes', '--messages', '--follows', '--files', '--out'].includes(flag)) {
      throw new MemberArgsError('unknown argument');
    }
    if (value === undefined) {
      throw new MemberArgsError(`${flag} needs a value`);
    }
    given.set(flag, value);
  }
  const count = (flag: string, otherwise: number, least: number, most: number): number => {
    const value = Number(given.get(flag) ?? otherwise);
    if (!Number.isInteger(value) || value < least || value > most) {
      throw new MemberArgsError(
        `${flag} takes a whole number from ${String(least)} to ${String(most)}`,
      );
    }
    return value;
  };
  const size = {
    ...FULL_ACCOUNT,
    messages: count('--messages', FULL_ACCOUNT.messages, 200, 100_000),
    follows: count('--follows', FULL_ACCOUNT.follows, 200, 20_000),
    files: count('--files', FULL_ACCOUNT.files, 0, 200),
  };
  return {
    loads: count('--loads', 5, 1, 20),
    likes: count('--likes', 4, 1, 20),
    size,
    out: given.get('--out') ?? null,
  };
}

/** One answer of the API, in ms from the start of the navigation. */
export type Answer = { path: string; asked: number; came: number };

/** What one load showed; a time is null when that never came. */
export type MemberLoad = {
  standsMs: number | null;
  appMs: number | null;
  requests: number;
  /** Requests answered with an error, or not at all. */
  failed: number;
  /** When the last script was there. */
  scriptsMs: number;
  answers: Answer[];
};
export type PageResult = { page: string; loads: MemberLoad[] };

/** Times from one press, in ms. */
export type Like = { filledMs: number; savedMs: number };

export type MemberReport = {
  size: AccountSize;
  browser: string;
  pages: PageResult[];
  likesAsked: number;
  likes: Like[];
};

/** The pages that did not stand in time and the likes that were not saved, in words; none is a pass. */
export function missedMemberLimits({ pages, likesAsked, likes }: MemberReport): string[] {
  const missed = pages.flatMap(({ page, loads }) => {
    const stands = middle(loads.map(({ standsMs }) => standsMs));
    if (stands === null || loads.some(({ appMs }) => appMs === null)) {
      return [`${page}: a load never got there`];
    }
    return stands > STANDS_LIMIT_MS ? [`${page}: stands after ${String(stands)} ms`] : [];
  });
  return likes.length === likesAsked
    ? missed
    : [...missed, `likes: ${String(likes.length)} of ${String(likesAsked)} were saved`];
}

const inSeconds = (ms: number | null): string => (ms === null ? '-' : (ms / 1_000).toFixed(2));

function slowest(values: readonly (number | null)[]): number | null {
  const known = values.filter((value) => value !== null);
  return known.length < values.length || known.length === 0 ? null : Math.max(...known);
}

export function memberMarkdown(report: MemberReport): string {
  const { size, pages, likes } = report;
  const line = (cells: readonly string[]): string => `| ${cells.join(' | ')} |`;
  const table = (head: readonly string[], rows: readonly string[][]): string[] => [
    line(head),
    line(head.map(() => '---')),
    ...rows.map(line),
  ];
  const missed = missedMemberLimits(report);
  const count = (n: number): string => n.toLocaleString('en-US');
  const likeRow = (what: string, times: readonly number[]): string[] => [
    what,
    String(middle(times) ?? '-'),
    String(slowest(times) ?? '-'),
  ];
  return [
    '## A member with a full account, on a slow phone',
    '',
    `The account follows ${count(size.follows)}, has ${count(size.chats)} chats, ${count(size.messages)} messages and ${count(size.files)} files. The middle of ${String(pages[0]?.loads.length ?? 0)} loads, each in a new browser.`,
    '',
    ...table(
      [
        'Page',
        'Stands and answers a press, s',
        'Slowest, s',
        'App has taken over, s',
        'Slowest, s',
        'Requests',
        'Failed requests',
        'Over 3 s',
      ],
      pages.map(({ page, loads }) => {
        const [stands, app] = [loads.map((l) => l.standsMs), loads.map((l) => l.appMs)];
        const standsMs = middle(stands);
        return [
          page,
          inSeconds(standsMs),
          inSeconds(slowest(stands)),
          inSeconds(middle(app)),
          inSeconds(slowest(app)),
          String(middle(loads.map(({ requests }) => requests))),
          String(loads.reduce((sum, { failed }) => sum + failed, 0)),
          standsMs !== null && standsMs <= STANDS_LIMIT_MS ? 'no' : '**yes**',
        ];
      }),
    ),
    '',
    `A like, from the press, ${String(likes.length)} times:`,
    '',
    ...table(
      ['Until', 'Middle, ms', 'Slowest, ms'],
      [
        likeRow(
          'the heart is drawn filled',
          likes.map(({ filledMs }) => filledMs),
        ),
        likeRow(
          "the server's answer is there",
          likes.map(({ savedMs }) => savedMs),
        ),
      ],
    ),
    '',
    missed.length === 0 ? 'Every page stands in time, and every like was saved.' : 'Not kept:',
    ...missed.map((each) => `- ${each}`),
    '',
  ].join('\n');
}

// The members of Playwright this script uses; the root does not depend on it.
type Request = { url(): string; response(): Promise<{ status(): number } | null> };
type CdpSession = { send(method: string, params: Record<string, unknown>): Promise<unknown> };
type Locator = {
  first(): Locator;
  click(options?: { timeout: number }): Promise<void>;
  waitFor(options: { state: 'visible'; timeout: number }): Promise<void>;
};
type Page = {
  goto(url: string, options: { timeout: number; waitUntil: 'commit' }): Promise<unknown>;
  addInitScript(script: { content: string }): Promise<void>;
  evaluate(expression: string): Promise<unknown>;
  locator(selector: string): Locator;
  on(event: 'request' | 'requestfinished' | 'requestfailed', heard: (it: Request) => void): unknown;
};
type Context = {
  newPage(): Promise<Page>;
  newCDPSession(page: Page): Promise<CdpSession>;
  close(): Promise<void>;
};
type Browser = {
  newContext(options: Record<string, unknown>): Promise<Context>;
  version(): string;
  close(): Promise<void>;
};

const PHONE = {
  viewport: { width: 390, height: 844 },
  deviceScaleFactor: 2,
  isMobile: true,
  hasTouch: true,
  colorScheme: 'light',
  locale: 'en-US',
  timezoneId: 'America/New_York',
} as const;

/** What the server drew of a page's content; its navigation does not count. */
const DRAWN_BY_SERVER = '#os-hero :is(a[href], button):not(nav *)';

type Target = { page: string; path: string; own: string };

const targetsOf = (officeSlug: string): Target[] => [
  { page: 'Explore', path: '/explore', own: '[data-testid^="explore.grid-"]' },
  { page: 'Campaigns', path: '/campaigns', own: '[data-testid="campaigns.row"]' },
  { page: 'Chats', path: '/chats', own: '[data-testid="messages.row"]' },
  {
    page: 'Office',
    path: `/office/${officeSlug}`,
    own: '[data-testid^="office."]:is(a, button, [role="button"], [role="link"])',
  },
];

// Runs in the page from its first moment and notes when it stands and when the app's own content does.
const watchFor = (own: string): string => `(() => {
  performance.setResourceTimingBufferSize(5000);
  const seen = { stands: null, app: null };
  window.__firstUsable = seen;
  const canPress = (element) => {
    const box = element.getBoundingClientRect();
    const [left, right] = [Math.max(box.left, 0), Math.min(box.right, innerWidth)];
    const [top, bottom] = [Math.max(box.top, 0), Math.min(box.bottom, innerHeight)];
    if (right - left < 24 || bottom - top < 24) return false;
    const hit = document.elementFromPoint((left + right) / 2, (top + bottom) / 2);
    return hit !== null && element.contains(hit);
  };
  const some = (selector) => [...document.querySelectorAll(selector)].some(canPress);
  const look = () => {
    if (seen.stands === null && some(${JSON.stringify(DRAWN_BY_SERVER)})) {
      seen.stands = performance.now();
    }
    if (some(${JSON.stringify(own)})) {
      seen.app = performance.now();
      seen.stands ??= seen.app;
      return;
    }
    requestAnimationFrame(look);
  };
  requestAnimationFrame(look);
})()`;

const TIMINGS = `performance.getEntriesByType('resource').map(({ name, startTime, responseEnd }) =>
  [new URL(name).pathname, startTime, responseEnd])`;

// Presses the heart and notes, on the page's own clock, when it is drawn filled and when the answer to
// the saving came.
const PRESS = `new Promise((resolve, reject) => {
  const heart = () => document.querySelector(${JSON.stringify(HEART)});
  const was = heart().getAttribute('aria-label');
  const times = { start: null, filled: null, saved: null };
  const end = () => {
    if (times.filled === null || times.saved === null) return;
    clearTimeout(limit);
    network.disconnect();
    resolve({ filledMs: times.filled - times.start, savedMs: times.saved - times.start });
  };
  const limit = setTimeout(() => reject(new Error('The like was not saved.')), 30000);
  const network = new PerformanceObserver((list) => {
    for (const { name, startTime, responseEnd } of list.getEntries()) {
      if (times.start !== null && startTime >= times.start && new URL(name).pathname === '/v1/me/issues') {
        times.saved ??= responseEnd;
      }
    }
    end();
  });
  network.observe({ type: 'resource' });
  const look = () => {
    const now = heart()?.getAttribute('aria-label') ?? was;
    if (now === was) return requestAnimationFrame(look);
    // The frame with the change is drawn when the one after it begins.
    requestAnimationFrame(() => { times.filled = performance.now(); end(); });
  };
  times.start = performance.now();
  heart().click();
  requestAnimationFrame(look);
})`;

function numberOf(value: unknown, key: string): number | null {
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

type Loaded = { load: MemberLoad; page: Page };

/** Opens a page in a browser of its own, waits until the app has it and all is quiet, and goes on there. */
async function openCold<T>(
  browser: Browser,
  { token, target }: { token: string; target: Target },
  use: (loaded: Loaded) => Promise<T>,
): Promise<T> {
  const cookie = { name: 'os_session', value: token, domain: 'localhost', path: '/', expires: -1 };
  const context = await browser.newContext({
    ...PHONE,
    storageState: {
      cookies: [{ ...cookie, httpOnly: true, secure: false, sameSite: 'Lax' }],
      origins: [],
    },
  });
  try {
    const page = await context.newPage();
    await page.addInitScript({ content: watchFor(target.own) });
    await slowDown(context, page);
    const onItsWay = new Set<Request>();
    const answered: Promise<void>[] = [];
    let [requests, failed, movedAt] = [0, 0, performance.now()];
    page.on('request', (request) => {
      movedAt = performance.now();
      if (request.url().startsWith('http')) {
        onItsWay.add(request);
        requests += 1;
      }
    });
    page.on('requestfinished', (request) => {
      movedAt = performance.now();
      if (onItsWay.delete(request)) {
        answered.push(
          request.response().then((response) => {
            failed += (response?.status() ?? 0) >= 400 ? 1 : 0;
          }),
        );
      }
    });
    page.on('requestfailed', (request) => {
      movedAt = performance.now();
      failed += onItsWay.delete(request) ? 1 : 0;
    });
    const start = performance.now();
    await page.goto(`${ORIGIN}${target.path}`, { timeout: LOAD_LIMIT_MS, waitUntil: 'commit' });
    let seen: unknown = null;
    while (performance.now() - start < LOAD_LIMIT_MS) {
      await sleep(POLL_MS);
      seen = await page.evaluate('window.__firstUsable');
      const isQuiet = onItsWay.size === 0 && performance.now() - movedAt >= QUIET_MS;
      if (numberOf(seen, 'app') !== null && isQuiet) {
        break;
      }
    }
    await Promise.all(answered);
    const timings = (await page.evaluate(TIMINGS)) as [string, number, number][];
    const load: MemberLoad = {
      standsMs: numberOf(seen, 'stands'),
      appMs: numberOf(seen, 'app'),
      requests,
      failed,
      scriptsMs: Math.round(
        Math.max(0, ...timings.filter(([path]) => path.endsWith('.js')).map(([, , end]) => end)),
      ),
      answers: timings
        .filter(([path]) => path.startsWith('/v1/'))
        .map(([path, asked, came]) => ({ path, asked: Math.round(asked), came: Math.round(came) })),
    };
    return await use({ load, page });
  } finally {
    await context.close();
  }
}

/** Whether the server holds the topic among those of the account. */
async function hasTopic(token: string): Promise<boolean> {
  const answer = await fetch(`${ORIGIN}/v1/me`, {
    headers: { Cookie: `os_session=${token}`, 'X-OS-Client': 'web' },
  });
  return MeSchema.parse(await answer.json()).issues.some(({ issueId }) => issueId === TOPIC);
}

/** Likes the topic so many times in one browser; it is taken back in between, which is not counted. */
async function likeIn({
  page,
  token,
  times,
  likes,
}: {
  page: Page;
  token: string;
  times: number;
  likes: Like[];
}): Promise<void> {
  await page.locator('[data-testid="explore.topics-open"]').first().click({ timeout: 10_000 });
  await page.locator(HEART).waitFor({ state: 'visible', timeout: 10_000 });
  await sleep(QUIET_MS);
  for (let n = 0; n < times; n += 1) {
    const pressed = await page.evaluate(PRESS);
    if (!(await hasTopic(token))) {
      throw new Error('The like is not in the account.');
    }
    likes.push({
      filledMs: numberOf(pressed, 'filledMs') ?? Number.NaN,
      savedMs: numberOf(pressed, 'savedMs') ?? Number.NaN,
    });
    await sleep(QUIET_MS);
    await page.evaluate(PRESS);
    await sleep(QUIET_MS);
  }
}

/** Writes the account into the stack's database; gives its session and an office it follows. */
async function prepare(size: AccountSize): Promise<{ token: string; officeSlug: string }> {
  const pool = createPool(stackDatabaseUrl('seeded', process.env), { max: 4 });
  try {
    const { rows } = await pool.query<{ slug: string }>(
      `select slug from offices where retired_at is null and next_filing_deadline is not null
       order by slug limit 1`,
    );
    const officeSlug = rows[0]?.slug;
    if (officeSlug === undefined) {
      throw new Error('The stack holds no office with a date.');
    }
    const { token } = await fillAccount(pool, 'full', size);
    return { token, officeSlug };
  } finally {
    await pool.end();
  }
}

async function measure(args: MemberArgs): Promise<MemberReport> {
  const { token, officeSlug } = await prepare(args.size);
  // The API reads the switches of chats again only after a while.
  await sleep(FLAG_CACHE_MS);
  const load = createRequire(join(repoRoot(), 'apps', 'mobile', 'package.json'));
  const { chromium } = load('@playwright/test') as {
    chromium: { launch(options: { headless: boolean; args: string[] }): Promise<Browser> };
  };
  const packed = await startPacked(STACK_PORT);
  // The address stays the stack's own, for its cookies and its checks of where a request comes from.
  const browser = await chromium.launch({
    headless: true,
    args: [
      `--host-resolver-rules=MAP localhost:${String(STACK_PORT)} 127.0.0.1:${String(packed.port)}`,
    ],
  });
  try {
    const targets = targetsOf(officeSlug);
    const pages: PageResult[] = [];
    for (const target of targets) {
      const loads: MemberLoad[] = [];
      for (let n = 0; n < args.loads; n += 1) {
        loads.push(
          await openCold(browser, { token, target }, ({ load: one }) => Promise.resolve(one)),
        );
      }
      pages.push({ page: target.page, loads });
      console.log(`member: ${target.page} done`);
    }
    const [explore] = targets;
    const likes: Like[] = [];
    try {
      for (let n = 0; explore !== undefined && n < args.loads; n += 1) {
        await openCold(browser, { token, target: explore }, ({ page }) =>
          likeIn({ page, token, times: args.likes, likes }),
        );
      }
    } catch (error) {
      // The pages are measured all the same; the report counts the likes that are missing.
      console.error(`member: ${error instanceof Error ? error.message : 'a like failed'}`);
    }
    return {
      size: args.size,
      browser: browser.version(),
      pages,
      likesAsked: args.loads * args.likes,
      likes,
    };
  } finally {
    await browser.close();
    await packed.close();
  }
}

async function main(): Promise<number> {
  let args: MemberArgs;
  try {
    args = parseMemberArgs(process.argv.slice(2));
  } catch (error) {
    if (!(error instanceof MemberArgsError)) {
      throw error;
    }
    process.stderr.write(`${error.message}\n${USAGE}\n`);
    return 2;
  }
  const report = await measure(args);
  if (args.out !== null) {
    writeFileSync(args.out, `${JSON.stringify(report, null, 2)}\n`);
  }
  const summary = process.env.GITHUB_STEP_SUMMARY;
  if (summary === undefined || summary === '') {
    console.log(memberMarkdown(report));
  } else {
    appendFileSync(summary, memberMarkdown(report));
  }
  const missed = missedMemberLimits(report);
  for (const each of missed) {
    console.error(`member: ${each}`);
  }
  return missed.length === 0 ? 0 : 1;
}

const invoked = process.argv[1];
if (invoked !== undefined && realpathSync(invoked) === fileURLToPath(import.meta.url)) {
  process.exitCode = await main();
}
