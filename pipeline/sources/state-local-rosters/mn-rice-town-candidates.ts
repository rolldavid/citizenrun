// Rice County, Minnesota January candidate-story reader for the March annual town elections.
//
// Active strictly from January 13 through January 31 each year (after candidate filing closes in
// mid-January). Queries Faribault Daily News (`southernminn.com`) site search in JSON for the
// annual "township slate of candidates" story across all 14 Rice County townships, extracting
// town, office, seat label, filed candidate names, and offices where nobody filed.
//
// Pre-election candidate filings are NEVER emitted as sitting officeholders (`DirectoryRow`).
import { load } from 'cheerio';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import {
  countsOf,
  fetchBody,
  hasUnsafeComma,
  holderName,
  readFailure,
  withoutContact,
  words,
} from './types.ts';
import type { DirectoryRead } from './types.ts';

export const SOURCE_IDS = ['mn-rice-town-candidates'] as const;
export const MN_RICE_TOWN_CANDIDATES_KEY = SOURCE_IDS[0];

export const SOUTHERN_MINN_CANDIDATE_SEARCH_URL =
  'https://www.southernminn.com/search/?f=json&q=township+slate+of+candidates&t=article&s=start_time&sd=desc&l=10';

export const SOUTHERN_MINN_2026_CANDIDATE_STORY_URL =
  'https://www.southernminn.com/faribault_daily_news/news/2026-township-elections-just-weeks-away-slate-of-candidates-set/';

export type RiceTownSpec = {
  readonly town: string;
  readonly censusKey: string;
  readonly appointedClerk: boolean;
  readonly appointedTreasurer: boolean;
};

/** All 14 Rice County townships covered by the annual January candidate-slate story. */
export const RICE_COUNTY_TOWNSHIPS: readonly RiceTownSpec[] = Object.freeze([
  {
    town: 'Bridgewater',
    censusKey: 'census:129053',
    appointedClerk: true,
    appointedTreasurer: false,
  },
  {
    town: 'Cannon City',
    censusKey: 'census:168346',
    appointedClerk: false,
    appointedTreasurer: false,
  },
  { town: 'Erin', censusKey: 'census:168347', appointedClerk: false, appointedTreasurer: false },
  { town: 'Forest', censusKey: 'census:129054', appointedClerk: true, appointedTreasurer: true },
  {
    town: 'Morristown',
    censusKey: 'census:168348',
    appointedClerk: false,
    appointedTreasurer: false,
  },
  {
    town: 'Northfield',
    censusKey: 'census:168349',
    appointedClerk: true,
    appointedTreasurer: false,
  },
  {
    town: 'Richland',
    censusKey: 'census:107147',
    appointedClerk: false,
    appointedTreasurer: false,
  },
  {
    town: 'Shieldsville',
    censusKey: 'census:129055',
    appointedClerk: false,
    appointedTreasurer: false,
  },
  { town: 'Walcott', censusKey: 'census:168350', appointedClerk: false, appointedTreasurer: false },
  { town: 'Warsaw', censusKey: 'census:168351', appointedClerk: false, appointedTreasurer: false },
  { town: 'Webster', censusKey: 'census:129056', appointedClerk: true, appointedTreasurer: false },
  { town: 'Wells', censusKey: 'census:202028', appointedClerk: false, appointedTreasurer: false },
  {
    town: 'Wheatland',
    censusKey: 'census:168352',
    appointedClerk: false,
    appointedTreasurer: false,
  },
  {
    town: 'Wheeling',
    censusKey: 'census:168353',
    appointedClerk: false,
    appointedTreasurer: false,
  },
]);

export type MnRiceCandidateOffice = 'Supervisor' | 'Clerk' | 'Treasurer';

export type MnRiceCandidateContest = {
  readonly state: 'MN';
  readonly county: 'Rice';
  readonly town: string;
  readonly censusKey: string;
  readonly office: MnRiceCandidateOffice;
  readonly seat: string | null;
  readonly electionDate: string;
  readonly candidates: readonly string[];
  readonly nobodyFiled: boolean;
  readonly sourceUrl: string;
  readonly publishedDate: string;
};

export type MnRiceCandidateReadResult =
  | {
      readonly kind: 'inactive';
      readonly source: (typeof SOURCE_IDS)[number];
      readonly today: string;
      readonly contests: readonly [];
    }
  | {
      readonly kind: 'not_found';
      readonly source: (typeof SOURCE_IDS)[number];
      readonly today: string;
      readonly electionDate: string;
      readonly contests: readonly [];
    }
  | {
      readonly kind: 'fetch_error';
      readonly source: (typeof SOURCE_IDS)[number];
      readonly url: string;
      readonly contests: readonly [];
    }
  | {
      readonly kind: 'ok';
      readonly source: (typeof SOURCE_IDS)[number];
      readonly electionDate: string;
      readonly storyUrl: string;
      readonly publishedDate: string;
      readonly contests: readonly MnRiceCandidateContest[];
    };

/** Active strictly January 13 through January 31 inclusive (`MM-DD` in `01-13..01-31`). */
export function isRiceCandidateStoryWindow(today: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/u.exec(today.trim());
  if (m === null) return false;
  const month = Number(m[2]);
  const day = Number(m[3]);
  return month === 1 && day >= 13 && day <= 31;
}

/** Computes the second Tuesday in March (Minn. Stat. 205.075, subd. 1) as `YYYY-MM-DD`. */
export function marchTownElectionDate(year: number): string {
  const march1 = new Date(Date.UTC(year, 2, 1));
  const weekday = march1.getUTCDay(); // 0 = Sun, 2 = Tue
  const firstTuesdayOffset = (2 - weekday + 7) % 7;
  const secondTuesdayDay = 1 + firstTuesdayOffset + 7;
  return `${String(year)}-03-${String(secondTuesdayDay).padStart(2, '0')}`;
}

const SearchHitSchema = z.object({
  title: z.string().optional(),
  url: z.string().optional(),
  starttime: z.string().optional(),
  published: z.string().optional(),
});

const SearchPayloadSchema = z.object({
  rows: z.array(SearchHitSchema).optional(),
  results: z.array(SearchHitSchema).optional(),
});

export type CandidateStoryHit = {
  readonly title: string;
  readonly url: string;
  readonly publishedDate: string;
};

/** Parses Faribault Daily News (`southernminn.com`) JSON site search results for candidate-slate stories. */
export function parseSouthernMinnCandidateSearchJson(
  jsonText: string,
  targetYear: number,
  baseUrl = 'https://www.southernminn.com',
): readonly CandidateStoryHit[] {
  let raw: unknown;
  try {
    raw = JSON.parse(jsonText);
  } catch {
    return [];
  }
  const parsed = SearchPayloadSchema.safeParse(raw);
  if (!parsed.success) return [];
  const items = parsed.data.rows ?? parsed.data.results ?? [];
  const yearPrefix = `${String(targetYear)}-01-`;
  const hits: CandidateStoryHit[] = [];
  for (const item of items) {
    const title = words(item.title ?? '');
    const rawUrl = (item.url ?? '').trim();
    const rawDate = (item.starttime ?? item.published ?? '').trim().slice(0, 10);
    if (title === '' || rawUrl === '' || !rawDate.startsWith(yearPrefix)) continue;
    if (
      !/\btownship\b/iu.test(title) ||
      !/\b(?:candidate|candidates|slate|filing|filings|ballot)\b/iu.test(title)
    ) {
      continue;
    }
    let resolvedUrl: string;
    try {
      resolvedUrl = new URL(rawUrl, baseUrl).href;
    } catch {
      continue;
    }
    hits.push({ title, url: resolvedUrl, publishedDate: rawDate });
  }
  return hits.sort((a, b) => b.publishedDate.localeCompare(a.publishedDate));
}

const NOBODY_FILED_RE =
  /\b(?:no\s+(?:one|candidates?|filings?|person)\s+(?:has\s+)?filed|nobody\s+filed|no\s+filings?|none\s+filed|unfiled|^none$)\b/iu;

const UNSAFE_CANDIDATE_RE =
  /\b(?:no\s+one|nobody|none|vacant|write[\s-]?in|supervisor|clerk|treasurer|township|seat|filed|candidates?|incumbent|appointed|special|election|term|years?)\b/iu;

const OFFICE_LINE_RE =
  /^(Supervisor|Clerk|Treasurer)(?:\s+(?:Seat|Position)\s+([A-E1-5]))?(?:\s*\([^)]{1,40}\))?\s*[:\-–—]\s*(.+)$/iu;

function normTown(value: string): string {
  return value
    .toLowerCase()
    .replace(/\b(?:township|twp\.?|town\s+of)\b/gu, '')
    .replace(/[^a-z0-9]+/gu, ' ')
    .trim();
}

function matchRiceTown(line: string): RiceTownSpec | null {
  const cleaned = normTown(line);
  if (cleaned === '') return null;
  for (const spec of RICE_COUNTY_TOWNSHIPS) {
    if (cleaned === normTown(spec.town)) return spec;
  }
  return null;
}

function parseCandidateList(rawValue: string): {
  readonly candidates: readonly string[];
  readonly nobodyFiled: boolean;
} {
  const cleaned = words(rawValue);
  if (cleaned === '' || NOBODY_FILED_RE.test(cleaned)) {
    return { candidates: [], nobodyFiled: true };
  }
  const parts = cleaned
    .split(/\s*(?:,|;|\band\b|\bvs\.?\b|\bversus\b)\s*/iu)
    .map((part) =>
      part
        .replace(/\s*\((?:incumbent|i|write-in)\)\s*/giu, '')
        .replace(/^(?:incumbent|re-?election)\s+/giu, '')
        .replace(/[.]+$/u, '')
        .trim(),
    )
    .filter((part) => part !== '');

  const names: string[] = [];
  const seen = new Set<string>();
  for (const part of parts) {
    if (NOBODY_FILED_RE.test(part)) continue;
    const holder = holderName(part);
    if (holder === null || holder.full !== part) continue;
    if (UNSAFE_CANDIDATE_RE.test(part) || hasUnsafeComma(part, holder)) continue;
    const key = holder.full.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    names.push(holder.full);
  }
  return { candidates: names, nobodyFiled: names.length === 0 };
}

/**
 * Parses a Rice County January township candidate-slate story into structured pre-election contest
 * records, marking offices where nobody filed and skipping verified appointed clerk/treasurer posts.
 */
export function parseRiceCandidateStory(
  html: string,
  sourceUrl: string,
  publishedDate: string,
): readonly MnRiceCandidateContest[] {
  const year = Number(publishedDate.slice(0, 4));
  if (!Number.isFinite(year) || year < 2020 || year > 2100) return [];
  const electionDate = marchTownElectionDate(year);

  const $ = load(html);
  $('script, style, noscript, nav, footer, aside').remove();

  const contests: MnRiceCandidateContest[] = [];
  let currentTown: RiceTownSpec | null = null;

  $('h2, h3, h4, p, li, tr').each((_, el) => {
    const text = words($(el).text());
    if (text === '') return;

    const headCandidate = text.replace(/[:\-–—]\s*$/u, '').trim();
    const matchedTown = headCandidate.length <= 45 ? matchRiceTown(headCandidate) : null;
    if (matchedTown !== null) {
      currentTown = matchedTown;
      return;
    }

    // Inline prefix (`Bridgewater Township: Supervisor Seat A: Jane Doe, John Smith`)
    let line = text;
    const prefixMatch = /^([A-Z][A-Za-z .'-]{2,28}\s+Township)\s*[:\-–—]\s*(.+)$/u.exec(text);
    if (prefixMatch?.[1] !== undefined && prefixMatch[2] !== undefined) {
      const inlineTown = matchRiceTown(prefixMatch[1]);
      if (inlineTown !== null) {
        currentTown = inlineTown;
        line = prefixMatch[2].trim();
      }
    }

    if (currentTown === null) return;

    const clauses = line
      .split(/\s*;\s*/u)
      .map((c) => c.trim())
      .filter((c) => c !== '');
    for (const clause of clauses) {
      const m = OFFICE_LINE_RE.exec(clause);
      if (m?.[1] === undefined || m[3] === undefined) continue;
      const officeRaw = m[1].toLowerCase();
      const office: MnRiceCandidateOffice =
        officeRaw === 'supervisor' ? 'Supervisor' : officeRaw === 'clerk' ? 'Clerk' : 'Treasurer';
      if (office === 'Clerk' && currentTown.appointedClerk) continue;
      if (office === 'Treasurer' && currentTown.appointedTreasurer) continue;

      const seat = m[2] !== undefined ? `Seat ${m[2].toUpperCase()}` : null;
      const parsed = parseCandidateList(m[3]);
      contests.push({
        state: 'MN',
        county: 'Rice',
        town: currentTown.town,
        censusKey: currentTown.censusKey,
        office,
        seat,
        electionDate,
        candidates: parsed.candidates,
        nobodyFiled: parsed.nobodyFiled,
        sourceUrl,
        publishedDate,
      });
    }
  });

  return contests;
}

/**
 * Queries Faribault Daily News during the January 13–31 filing window for the annual Rice County
 * township candidate-slate story. Outside January 13–31, returns `inactive` without fetching.
 */
export async function readMnRiceTownCandidates(
  ctx: RunContext,
): Promise<MnRiceCandidateReadResult> {
  if (!isRiceCandidateStoryWindow(ctx.today)) {
    return { kind: 'inactive', source: SOURCE_IDS[0], today: ctx.today, contests: [] };
  }

  const year = Number(ctx.today.slice(0, 4));
  const electionDate = marchTownElectionDate(year);
  const decoder = new TextDecoder('utf-8');

  const searchRes = await fetchBody(ctx, SOUTHERN_MINN_CANDIDATE_SEARCH_URL, {
    class: 'adapter',
    maxBytes: 4_000_000,
    state: 'MN',
  });
  if (searchRes.kind !== 'ok') {
    return {
      kind: 'fetch_error',
      source: SOURCE_IDS[0],
      url: SOUTHERN_MINN_CANDIDATE_SEARCH_URL,
      contests: [],
    };
  }

  const hits = parseSouthernMinnCandidateSearchJson(decoder.decode(searchRes.bytes), year);
  const newest = hits[0];
  if (newest === undefined) {
    return {
      kind: 'not_found',
      source: SOURCE_IDS[0],
      today: ctx.today,
      electionDate,
      contests: [],
    };
  }

  const storyRes = await fetchBody(ctx, newest.url, {
    class: 'adapter',
    maxBytes: 4_000_000,
    state: 'MN',
  });
  if (storyRes.kind !== 'ok') {
    return { kind: 'fetch_error', source: SOURCE_IDS[0], url: newest.url, contests: [] };
  }

  const contests = parseRiceCandidateStory(
    decoder.decode(storyRes.bytes),
    newest.url,
    newest.publishedDate,
  );
  return {
    kind: 'ok',
    source: SOURCE_IDS[0],
    electionDate,
    storyUrl: newest.url,
    publishedDate: newest.publishedDate,
    contests,
  };
}

/**
 * Directory-registry wrapper for `readMnRiceTownCandidates`. Active only Jan 13–31 and NEVER
 * emits candidate filings as seated officeholders (`rows: []`).
 */
export async function readMnRiceTownCandidatesDirectory(ctx: RunContext): Promise<DirectoryRead> {
  const result = await readMnRiceTownCandidates(ctx);
  if (result.kind === 'inactive' || result.kind === 'not_found') {
    return {
      kind: 'ok',
      directory: MN_RICE_TOWN_CANDIDATES_KEY,
      rows: [],
      counts: countsOf([], 0, 0, 0),
      refused: [],
      failed: [],
      unreadLines: [],
    };
  }
  if (result.kind === 'fetch_error') {
    return readFailure(MN_RICE_TOWN_CANDIDATES_KEY, {
      kind: 'fetch_error',
      url: result.url,
    });
  }
  const summary = withoutContact([
    `Rice County candidate story ${result.publishedDate} for ${result.electionDate}: ${String(result.contests.length)} contests`,
  ]);
  return {
    kind: 'ok',
    directory: MN_RICE_TOWN_CANDIDATES_KEY,
    rows: [],
    counts: countsOf([], 1, 0, summary.length),
    refused: [],
    failed: [],
    unreadLines: summary,
  };
}
