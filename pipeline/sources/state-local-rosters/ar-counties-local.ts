// One-command local runner for the 76 Arkansas county pages (`www.arcounties.org/county-search/`
// plus all 75 county profile pages). Runs from a local machine with `robots.txt` enforcement,
// polite rate limiting, challenge/refusal skipping, transient in-memory parsing (never saving raw
// HTML containing contact lines), and end-date / turnover gating so un-updated 2026 pages never
// publish as the new 2027 quorum court.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { z } from 'zod';
import { nodeTransport } from '../../lib/fetch/transport.ts';
import { userAgent } from '../../lib/fetch/user-agent.ts';
import { arCounties } from './ar.ts';
import {
  AR_AAC_INDEX_URL,
  AR_AAC_ORIGIN,
  gateArCountyRowsForTurnover,
  parseArAacCountyHtml,
  parseArAacIndexHtml,
} from './ar-aac-county-officers.ts';
import type { ArKnownNewWinner } from './ar-aac-county-officers.ts';
import { cleanRows, withoutContact } from './types.ts';
import type { DirectoryRow } from './types.ts';

export const AR_COUNTIES_ROBOTS_URL = `${AR_AAC_ORIGIN}/robots.txt`;
export const AR_COUNTIES_LOCAL_DEFAULT_DELAY_MS = 1_000;
const AR_COUNTIES_USER_AGENT = userAgent('1.0');

const HARD_CHALLENGE_RE =
  /cf-browser-verification|<title>\s*Just a moment\.\.\.\s*<\/title>|Attention Required!\s*\|\s*Cloudflare/iu;

function isChallengePage(html: string): boolean {
  if (HARD_CHALLENGE_RE.test(html)) return true;
  return /challenge-platform/iu.test(html) && !/Association of Arkansas Counties/iu.test(html);
}

const KnownNewWinnerSchema = z.strictObject({
  countyName: z.string().min(1),
  officeTitle: z.string().min(1),
  seat: z.string().min(1).nullable(),
  winnerName: z.string().min(1),
});

const KnownNewWinnersFileSchema = z.array(KnownNewWinnerSchema);

export type ArCountiesFetchFn = (
  url: string,
  init?: { readonly headers?: Readonly<Record<string, string>> },
) => Promise<{
  readonly ok: boolean;
  readonly status: number;
  readonly url?: string;
  readonly text: () => Promise<string>;
}>;

export type ArCountiesLocalOptions = {
  readonly today: string;
  readonly countySlugs?: readonly string[];
  readonly delayMs?: number;
  readonly dryRun?: boolean;
  readonly outPath?: string | null;
  readonly winnersPath?: string | null;
  readonly knownNewWinners?: readonly ArKnownNewWinner[];
  readonly fetchImpl?: ArCountiesFetchFn;
  readonly sleepImpl?: (ms: number) => Promise<void>;
};

export type ArCountiesLocalResult = {
  readonly ok: boolean;
  readonly today: string;
  readonly robotsAllowed: boolean;
  readonly pagesAttempted: number;
  readonly countiesParsed: number;
  readonly rowOfficers: number;
  readonly justicesOfThePeace: number;
  readonly droppedContact: number;
  readonly renewedCounties: readonly string[];
  readonly heldCounties: readonly string[];
  readonly refused: readonly string[];
  readonly failed: readonly string[];
  readonly unreadLines: readonly string[];
  readonly rows: readonly DirectoryRow[];
  readonly outPath: string | null;
};

/**
 * Checks whether a `robots.txt` file permits `User-agent: *` to read `/county-search/` and
 * `/counties/`. Returns `false` if either path is disallowed.
 */
export function robotsAllowsArCounties(robotsTxt: string): boolean {
  const lines = robotsTxt.split(/\r?\n/u);
  let inWildcard = false;
  const disallows: string[] = [];
  const allows: string[] = [];

  for (const rawLine of lines) {
    const line = rawLine.replace(/#.*$/u, '').trim();
    if (line === '') continue;
    const colon = line.indexOf(':');
    if (colon < 0) continue;
    const field = line.slice(0, colon).trim().toLowerCase();
    const value = line.slice(colon + 1).trim();
    if (field === 'user-agent') {
      inWildcard = value === '*';
    } else if (inWildcard && field === 'disallow') {
      if (value !== '') disallows.push(value);
    } else if (inWildcard && field === 'allow') {
      if (value !== '') allows.push(value);
    }
  }

  const pathsToCheck = ['/county-search/', '/counties/', '/counties/arkansas/'];
  for (const target of pathsToCheck) {
    let bestDisallow = -1;
    for (const rule of disallows) {
      if (target.startsWith(rule) && rule.length > bestDisallow) {
        bestDisallow = rule.length;
      }
    }
    let bestAllow = -1;
    for (const rule of allows) {
      if (target.startsWith(rule) && rule.length > bestAllow) {
        bestAllow = rule.length;
      }
    }
    if (bestDisallow >= 0 && bestDisallow > bestAllow) {
      return false;
    }
  }
  return true;
}

/** Loads an optional JSON file of known newly elected 2026 county winners for turnover gating. */
export function loadArKnownNewWinners(path: string): readonly ArKnownNewWinner[] {
  const raw: unknown = JSON.parse(readFileSync(path, 'utf8'));
  return KnownNewWinnersFileSchema.parse(raw);
}

function defaultSleep(ms: number): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

async function readBodyText(body: AsyncIterable<Uint8Array> | null): Promise<string> {
  if (body === null) return '';
  const chunks: Buffer[] = [];
  for await (const chunk of body) {
    chunks.push(Buffer.from(chunk));
  }
  return Buffer.concat(chunks).toString('utf8');
}

async function defaultFetch(
  url: string,
  init?: { readonly headers?: Readonly<Record<string, string>> },
): Promise<{
  readonly ok: boolean;
  readonly status: number;
  readonly url?: string;
  readonly text: () => Promise<string>;
}> {
  let currentUrl = url;
  const maxRedirects = 5;
  for (let hop = 0; hop <= maxRedirects; hop += 1) {
    const response = await nodeTransport.send({
      url: currentUrl,
      method: 'GET',
      headers: init?.headers ?? {},
      signal: AbortSignal.timeout(15_000),
    });
    const location = response.headers.get('location');
    if (
      response.status >= 300 &&
      response.status < 400 &&
      location !== null &&
      location.trim() !== '' &&
      hop < maxRedirects
    ) {
      // Drain body if present before following redirect.
      await readBodyText(response.body);
      currentUrl = new URL(location, currentUrl).toString();
      continue;
    }
    const ok = response.status >= 200 && response.status < 300;
    const finalUrl = currentUrl;
    let cachedText: Promise<string> | null = null;
    return {
      ok,
      status: response.status,
      url: finalUrl,
      text: () => {
        cachedText ??= readBodyText(response.body);
        return cachedText;
      },
    };
  }
  return {
    ok: false,
    status: 0,
    url: currentUrl,
    text: () => Promise.resolve(''),
  };
}

const CANONICAL_BY_SLUG = new Map(
  arCounties.map((entry) => {
    const slug = entry.url.split('/counties/')[1]?.replace(/\/$/u, '').toLowerCase() ?? '';
    return [slug, { slug, countyName: entry.county, url: entry.url }] as const;
  }),
);

/**
 * Runs the 76 Arkansas county pages locally from the home machine with `robots.txt` check,
 * polite rate limiting, refusal/challenge skipping, contact scrubbing, and turnover gating.
 */
export async function runArCountiesLocal(
  opts: ArCountiesLocalOptions,
): Promise<ArCountiesLocalResult> {
  const fetchImpl = opts.fetchImpl ?? defaultFetch;
  const sleepImpl = opts.sleepImpl ?? defaultSleep;
  const delayMs = opts.delayMs ?? AR_COUNTIES_LOCAL_DEFAULT_DELAY_MS;
  const headers = {
    'user-agent': AR_COUNTIES_USER_AGENT,
    accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    'accept-language': 'en-US,en;q=0.9',
  };
  const winners: readonly ArKnownNewWinner[] =
    opts.knownNewWinners ?? (opts.winnersPath ? loadArKnownNewWinners(opts.winnersPath) : []);

  const refused: string[] = [];
  const failed: string[] = [];
  let pagesAttempted = 0;

  // 1. Check robots.txt before touching any county page.
  let robotsAllowed = false;
  try {
    const robotsRes = await fetchImpl(AR_COUNTIES_ROBOTS_URL, { headers });
    if (robotsRes.ok) {
      const robotsTxt = await robotsRes.text();
      robotsAllowed = robotsAllowsArCounties(robotsTxt);
    } else if (robotsRes.status === 404) {
      robotsAllowed = true;
    } else {
      refused.push(AR_COUNTIES_ROBOTS_URL);
    }
  } catch {
    failed.push(AR_COUNTIES_ROBOTS_URL);
  }

  if (!robotsAllowed) {
    return {
      ok: false,
      today: opts.today,
      robotsAllowed: false,
      pagesAttempted: 0,
      countiesParsed: 0,
      rowOfficers: 0,
      justicesOfThePeace: 0,
      droppedContact: 0,
      renewedCounties: [],
      heldCounties: [],
      refused,
      failed,
      unreadLines: [],
      rows: [],
      outPath: null,
    };
  }

  // 2. Resolve target counties: explicit `--county` subset OR full index page + all 75 counties.
  let targets: { readonly slug: string; readonly countyName: string; readonly url: string }[] = [];
  if (opts.countySlugs !== undefined && opts.countySlugs.length > 0) {
    for (const rawSlug of opts.countySlugs) {
      const slug = rawSlug.trim().toLowerCase();
      const entry = CANONICAL_BY_SLUG.get(slug);
      if (!entry) {
        failed.push(`unknown-county:${slug}`);
        continue;
      }
      targets.push(entry);
    }
  } else {
    pagesAttempted += 1;
    try {
      const idxRes = await fetchImpl(AR_AAC_INDEX_URL, { headers });
      if (idxRes.status === 403 || idxRes.status === 429) {
        refused.push(AR_AAC_INDEX_URL);
      } else if (!idxRes.ok) {
        failed.push(AR_AAC_INDEX_URL);
      } else {
        const html = await idxRes.text();
        if (isChallengePage(html)) {
          refused.push(AR_AAC_INDEX_URL);
        } else {
          const parsedIndex = parseArAacIndexHtml(html);
          targets =
            parsedIndex.length > 0
              ? [...parsedIndex]
              : [...CANONICAL_BY_SLUG.values()].sort((a, b) =>
                  a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0,
                );
        }
      }
    } catch {
      failed.push(AR_AAC_INDEX_URL);
    }
  }

  const rawRows: DirectoryRow[] = [];
  const rawUnread: string[] = [];
  let countiesParsed = 0;

  for (let i = 0; i < targets.length; i += 1) {
    const entry = targets[i];
    if (!entry) continue;
    if (i > 0 || (opts.countySlugs === undefined && pagesAttempted > 0)) {
      await sleepImpl(delayMs);
    }
    pagesAttempted += 1;
    try {
      const res = await fetchImpl(entry.url, { headers });
      if (res.status === 403 || res.status === 429) {
        refused.push(entry.url);
        continue;
      }
      if (!res.ok) {
        failed.push(entry.url);
        continue;
      }
      const html = await res.text();
      if (isChallengePage(html)) {
        refused.push(entry.url);
        continue;
      }
      const parsed = parseArAacCountyHtml(html, entry.countyName, {
        sourceUrl: res.url ?? entry.url,
        readOn: opts.today,
      });
      if (parsed === null) {
        failed.push(entry.url);
        continue;
      }
      countiesParsed += 1;
      rawRows.push(...parsed.rows);
      rawUnread.push(...parsed.unread);
    } catch {
      failed.push(entry.url);
    }
  }

  const cleaned = cleanRows(rawRows);
  const gated = gateArCountyRowsForTurnover(cleaned.rows, opts.today, winners);
  const unreadLines = withoutContact(rawUnread);
  const justicesOfThePeace = gated.rows.filter(
    (r) => r.officeTitle === 'Justice of the Peace',
  ).length;
  const rowOfficers = gated.rows.length - justicesOfThePeace;

  let writtenOutPath: string | null = null;
  if (opts.outPath && !opts.dryRun) {
    mkdirSync(dirname(opts.outPath), { recursive: true });
    writeFileSync(
      opts.outPath,
      JSON.stringify(
        {
          today: opts.today,
          robotsAllowed,
          pagesAttempted,
          countiesParsed,
          rowOfficers,
          justicesOfThePeace,
          droppedContact: cleaned.droppedContact,
          renewedCounties: gated.renewedCounties,
          heldCounties: gated.heldCounties,
          refused,
          failed,
          unreadLines,
          rows: gated.rows,
        },
        null,
        2,
      ) + '\n',
      'utf8',
    );
    writtenOutPath = opts.outPath;
  }

  return {
    ok: countiesParsed > 0,
    today: opts.today,
    robotsAllowed,
    pagesAttempted,
    countiesParsed,
    rowOfficers,
    justicesOfThePeace,
    droppedContact: cleaned.droppedContact,
    renewedCounties: gated.renewedCounties,
    heldCounties: gated.heldCounties,
    refused,
    failed,
    unreadLines,
    rows: gated.rows,
    outPath: writtenOutPath,
  };
}
