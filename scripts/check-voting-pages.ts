// Asks each address of data/voting-pages.yaml once: is the page still there? It prints one line for
// each row and exits with 1 when one is gone or has moved, naming its rows, or when no address
// answered at all. A site that refuses a program (403, a captcha) says nothing about its page, which is
// then "not checked". Run: pnpm exec tsx scripts/check-voting-pages.ts
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SafeUrlSchema } from '@citizenrun/shared';
import { parse } from 'yaml';
import { z } from 'zod';
import { repoRoot } from './lib/repo-root.ts';

const VotingPagesSchema = z.array(
  z.strictObject({
    state: z.string().regex(/^[A-Z]{2}$/),
    url: SafeUrlSchema.nullable(),
    hosts: z.array(z.string().regex(/^[a-z0-9.-]+\.[a-z]+$/)).default([]),
    checked_on: z.iso.date(),
    checked_with: z.enum(['request', 'browser']),
    notes: z.string().min(1).optional(),
    not_for: z
      .strictObject({
        offices: z.array(z.string()).min(1),
        page: SafeUrlSchema,
        says: z.string().trim().min(1),
      })
      .optional(),
    not_confirmed: z.array(z.string()).min(1).optional(),
  }),
);

export type VotingPageRow = z.infer<typeof VotingPagesSchema>[number];

export function readVotingPages(): VotingPageRow[] {
  const path = join(repoRoot(), 'data/voting-pages.yaml');
  return VotingPagesSchema.parse(parse(readFileSync(path, 'utf8')));
}

/** Whether an address is on one of the domains or under one. */
export function isUnder(url: string, domains: readonly string[]): boolean {
  const { hostname } = new URL(url);
  return domains.some((domain) => hostname === domain || hostname.endsWith(`.${domain}`));
}

export type PageState = 'there' | 'gone' | 'moved' | 'not checked';
export type PageCheck = { rows: string[]; url: string; state: PageState; why: string };

type Ask = (url: string, init: RequestInit) => Promise<Response>;

const TIMEOUT_MS = 30_000;
const MOST_HOPS = 5;
/** Fewer characters than any real page shows. */
const FEW_WORDS = 600;
/** The words of a page that asks whether a person is there. */
const CAPTCHA =
  /captcha|perfdrive|cf-chl|just a moment|incapsula|access denied|are you (?:a )?human/iu;
/** An address where a busy site keeps its visitors until it lets them in. */
const WAITING_ROOM = /queue-it|waiting-?room|[/.]queue[/.]/iu;
/** The path of a site's home page, in one of its languages or not. */
const HOME = /^\/(?:[a-z]{2}(?:-[a-z]{2})?\/?)?(?:(?:index|home|default)(?:\.[a-z]+)?\/?)?$/iu;
const HEADERS = { 'user-agent': 'Mozilla/5.0 (compatible; link-check)', accept: 'text/html,*/*' };

/** An address without what does not name its page: case of the host, "www.", a last slash, a query. */
function pageOf(url: string): string {
  const { hostname, pathname } = new URL(url);
  return `${hostname.replace(/^www\./, '')}${pathname.replace(/\/+$/, '')}`.toLowerCase();
}

/** Whether a page only asks if a person is there: it says so, and has next to no other words. */
function asksForPerson(html: string): boolean {
  const shown = html
    .replace(/<(script|style)\b[\s\S]*?<\/\1>/giu, ' ')
    .replace(/<[^>]*>/gu, ' ')
    .replace(/\s+/gu, ' ');
  return shown.length < FEW_WORDS && CAPTCHA.test(html);
}

/** The name of a failed request: ENOTFOUND, a timeout, a broken certificate. */
function failureOf(error: unknown): string {
  const cause = error instanceof Error ? error.cause : undefined;
  if (typeof cause === 'object' && cause !== null && 'code' in cause) {
    return String(cause.code);
  }
  return error instanceof Error ? error.name : 'failed';
}

const isHome = (url: string): boolean => HOME.test(new URL(url).pathname);

/**
 * What one address answers. A redirect for good to another page is a move, and so is any to the site's
 * home page or off the state's hosts; another one for now is followed.
 */
async function answerOf(
  url: string,
  hosts: readonly string[],
  ask: Ask,
): Promise<Pick<PageCheck, 'state' | 'why'>> {
  let at = url;
  for (let hop = 0; hop <= MOST_HOPS; hop += 1) {
    const response = await ask(at, {
      redirect: 'manual',
      headers: HEADERS,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const { status } = response;
    const to = status >= 300 && status < 400 ? response.headers.get('location') : null;
    if (to !== null) {
      await response.body?.cancel();
      const next = new URL(to, at).toString();
      if (CAPTCHA.test(next)) {
        return { state: 'not checked', why: 'asks for a person' };
      }
      const inside = isUnder(next, hosts);
      if (!inside && WAITING_ROOM.test(next)) {
        return { state: 'not checked', why: 'a waiting room' };
      }
      const forGood = status === 301 || status === 308;
      if (!inside || (forGood && pageOf(next) !== pageOf(at)) || (isHome(next) && !isHome(url))) {
        return { state: 'moved', why: `to ${next}` };
      }
      at = next;
      continue;
    }
    const why = `status ${String(status)}`;
    if (asksForPerson(await response.text())) {
      return { state: 'not checked', why: `${why}, asks for a person` };
    }
    if (status === 404 || status === 410) {
      return { state: 'gone', why };
    }
    return { state: response.ok ? 'there' : 'not checked', why };
  }
  return { state: 'not checked', why: 'too many redirects' };
}

/** What one address answers; a request or a page that breaks off says nothing, a host that is no more does. */
export async function checkPage(
  url: string,
  hosts: readonly string[],
  ask: Ask = fetch,
): Promise<Pick<PageCheck, 'state' | 'why'>> {
  try {
    return await answerOf(url, hosts, ask);
  } catch (error) {
    const why = failureOf(error);
    return { state: why === 'ENOTFOUND' ? 'gone' : 'not checked', why };
  }
}

/** Every address of the file, each asked once, one after the other. */
export async function checkVotingPages(
  rows: readonly VotingPageRow[],
  ask: Ask = fetch,
): Promise<PageCheck[]> {
  const asked = new Map<string, { rows: string[]; hosts: readonly string[] }>();
  for (const { state, url, hosts, not_for: notFor } of rows) {
    for (const [address, name] of [
      [url, state],
      [notFor?.page ?? null, `${state} not_for`],
    ] as const) {
      if (address === null) {
        continue;
      }
      const known = asked.get(address);
      if (known === undefined) {
        asked.set(address, { rows: [name], hosts });
      } else {
        known.rows.push(name);
      }
    }
  }
  const checks: PageCheck[] = [];
  for (const [url, { rows: names, hosts }] of asked) {
    checks.push({ rows: names, url, ...(await checkPage(url, hosts, ask)) });
  }
  return checks;
}

/** What is wrong with the file by its checks, a line each; empty when nothing is. */
export function problemsOf(checks: readonly PageCheck[]): string[] {
  const problems = checks
    .filter(({ state }) => state === 'gone' || state === 'moved')
    .map(({ rows, url, state, why }) => `${rows.join(', ')}: ${state}, ${why}: ${url}`);
  return checks.some(({ state }) => state !== 'not checked')
    ? problems
    : ['No address answered: nothing was checked.'];
}

async function main(): Promise<void> {
  const checks = await checkVotingPages(readVotingPages());
  for (const { rows, state, why } of checks) {
    console.log(`${state.padEnd(11)} ${rows.join(', ').padEnd(16)} ${why}`);
  }
  const problems = problemsOf(checks);
  if (problems.length > 0) {
    console.error(`\ndata/voting-pages.yaml needs a look:\n${problems.join('\n')}`);
    process.exitCode = 1;
  }
}

const entry = process.argv[1];
if (entry !== undefined && resolve(entry) === fileURLToPath(import.meta.url)) {
  await main();
}
