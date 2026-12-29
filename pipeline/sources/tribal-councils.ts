// Tribal council roster parsers and federal BIA tribal leadership helpers:
// 1. `parseTribalCouncilHtml`: council page parser with per-page title-side detection, other-board
//    heading stop, UI-word filtering, fuzzy spelling merge, and bad-page guards.
// 2. `parseTribalCouncilBareHtml` & `matchesFederalLeader`: second pass for pages listing council
//    members under a council heading without titles, using forgiving first+last leader proof.
// 3. `canReleaseHeldTribalLeader`: strict 3-part rule for releasing held leaders whose printed
//    election date passed (same first+last name, HEAD title, verified post-election modified date).
// 4. `parseOuOklahomaTribesHtml`, `parseItcaArizonaTribeHtml`, `parseOregonCisTribeHtml`: regional
//    tribal directory readers with federal-head agreement checks and staff/commission filtering.
// 5. `parseBiaTermLength` & `computeNextTribalElectionFromRule`: extracts explicit `"N year term"`
//    lengths and calculates next election dates from printed yearly / odd-year / even-year rules.
import { load } from 'cheerio';
import { looksPersonal } from '@citizenrun/shared';
import type { RunContext } from '../lib/runner.ts';
import { officialUrl, words } from './state-local-rosters/types.ts';

export const SOURCE_IDS = ['tribal-councils'] as const;

/** Maximum scored links followed per tribe website beyond the home page. */
export const MAX_TRIBAL_CRAWL_LINKS = 4;
/** Minimum council members required to accept a tribe's council page. */
export const MIN_TRIBAL_COUNCIL_MEMBERS = 3;
/** Default maximum council members accepted on a tribe's council page. */
export const MAX_TRIBAL_COUNCIL_MEMBERS = 16;
/** Weekly refresh interval in days for tribal council pages outside election months. */
export const TRIBAL_WEEKLY_CADENCE_DAYS = 7;
/** Alarm threshold: fraction of previously proven pages losing the federal leader. */
export const TRIBAL_LEADER_LOSS_ALARM_RATIO = 0.1;

const MAX_TRIBAL_PAGE_BYTES = 4_000_000;

/** BIA OBJECTIDs whose linked pages are known invalid/stale (association board or old roster). */
export const REJECTED_TRIBE_OIDS: ReadonlySet<number> = new Set([
  577, // San Carlos points to an Arizona association board
]);

export const HELD_TRIBE_OIDS: ReadonlySet<number> = new Set([
  523, // Mescalero shows an older roster
]);

/** Arizona tribes on ITCA whose listed head disagrees with the federal BIA directory. */
export const ITCA_HELD_TRIBES: ReadonlySet<string> = new Set([
  'quechan',
  'havasupai',
  'yavapai-apache',
]);

const ROLE_SRC =
  '(?:tribal |council |executive |interim |acting |first |second |1st |2nd |3rd |third )*(?:vice[- ]?)?(?:chair(?:man|woman|person)?|president|chief|principal chief|governor|lieutenant governor|lt\\.? governor|secretary(?:[ /&-]+treasurer)?|treasurer|council ?(?:member|man|woman|person)|councilor|councillor|legislator|representative|trustee|committee ?(?:member|man|woman|person)|member(?:[- ]at[- ]large)?|speaker|district [0-9a-z]+ (?:representative|council ?\\w*)|elder|sergeant[- ]at[- ]arms)(?: (?:of|for|at) [\\w ]{2,25})?';

const NAME_SRC =
  "(?:(?:Hon\\.|Dr\\.|Mr\\.|Mrs\\.|Ms\\.) )?[A-Z][A-Za-z'’.-]+(?: (?:[A-Z]\\.?|[\"“(][A-Za-z ]+[\"”)]|[A-Z][A-Za-z'’-]+|de|la|von|van)){0,3} [A-Z][A-Za-z'’-]+(?:,? (?:Sr|Jr|II|III|IV)\\.?)?";

const STOP_NAME_RE =
  /\b(?:tribe|tribal|council|nation|band|department|office|center|services?|program|meeting|minutes|agenda|health|housing|court|community|village|read|more|contact|about|home|news|events?|government|committee|board|history|culture|education|employment|enrollment|resources?|street|road|drive|box|phone|email|fax|suite|term|expires?|elected|elections?|january|february|march|april|may|june|july|august|september|october|november|december|members?|leadership|native|indian|general|administration|casino|gaming|commission|commissioners?|judges?|employees?|corporation|authority|elders?|youth|former|past|governor|lieutenant|director|manager|page|menu|copyright|rights|reserved|privacy|policy|enterprise|environmental|natural|police|human|social|constitution|ordinance|vision|mission|statement|facebook|new|the|our|view|all|us|directory)\b/i;

const NOT_NAME_RE =
  /\b(?:log in|sign in|letters?|bio|vice|chairman|chairwoman|president|officer|operating|financial|administrative|first|second|third|tribal|full name|read|email|council\w*|coming|soon|learn|click|here|corner|welcome|message|photo|image)\b|'s\b/i;

const OTHER_BOARD_HEADING_RE =
  /^(?!.*\b(?:council|business committee|executive committee|tribal committee|governing)\b).{0,60}\b(?:committee|commission|commissioners|board|court|judges|staff|administration|departments?|directors|employees|corporation|authority|elders? council|youth council|former|past)\b.{0,30}$|^.{0,40}\b(?:election|grievance|gaming|housing|enrollment|elders?|youth|health|trust|school|former|past)\b.{0,25}\b(?:council|committee|board|commission)\b.{0,20}$/i;

const IS_ROLE_RE = new RegExp(`^\\W*${ROLE_SRC}\\W*$`, 'i');
const IS_NAME_RE = new RegExp(`^${NAME_SRC}$`);
const BOTH_NAME_ROLE_RE = new RegExp(
  `^(?<n>${NAME_SRC})\\s*[,–—:|(-]+\\s*(?:${ROLE_SRC})\\b.{0,30}$`,
  'i',
);
const BOTH_ROLE_NAME_RE = new RegExp(
  `^(?:${ROLE_SRC})\\s*[:–—|,-]*\\s*(?<n>${NAME_SRC})\\W*$`,
  'i',
);

const HEAD_TITLE_RE =
  /\b(?:(?:tribal\s+)?chair(?:man|woman|person)?|president|principal\s+chief|chief|governor|mayor)\b/i;
const SUB_HEAD_TITLE_RE = /\b(?:vice|lt\.?|lieutenant|deputy|assistant|second|2nd|speaker)\b/i;

const BARE_BAD_RE =
  /\b(?:district|distict|segment|field|citizen|admin|donation|giving|legacy|farm|ranch|epa|counselor|sgt|memory|leaders|reports?|portal|provide|designs?|representative|cypress|hollywood|branch|departments?|secretary|treasurer|chief|president|chair\w*)\b|^[A-Z]- /i;

const BARE_HEADING_RE =
  /^(?:our |the |current |your |meet (?:the |our )?|\d{4} |[\w'’ -]{0,40})?(?:(?:tribal|village|traditional|business|executive|general|ira|tribe|community|nation)?\s*(?:council|business committee|executive committee|governing body|leadership|trustees|legislators?|legislature))(?: members?| officers| roster| list)?(?: \(?\d{4}.{0,12})?\W*$/i;

const SUFFIXES: ReadonlySet<string> = new Set(['jr', 'sr', 'ii', 'iii', 'iv']);

function asciiNameKey(raw: string): string {
  return raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Longest-common-subsequence similarity ratio matching Python's `difflib.SequenceMatcher.ratio()`. */
function similarityRatio(a: string, b: string): number {
  if (a === b) return 1;
  if (a.length === 0 || b.length === 0) return 0;
  const dp = new Uint16Array((a.length + 1) * (b.length + 1));
  const width = b.length + 1;
  for (let i = 1; i <= a.length; i += 1) {
    for (let j = 1; j <= b.length; j += 1) {
      if (a[i - 1] === b[j - 1]) {
        dp[i * width + j] = (dp[(i - 1) * width + (j - 1)] ?? 0) + 1;
      } else {
        const up = dp[(i - 1) * width + j] ?? 0;
        const left = dp[i * width + (j - 1)] ?? 0;
        dp[i * width + j] = up > left ? up : left;
      }
    }
  }
  const lcs = dp[a.length * width + b.length] ?? 0;
  return (2 * lcs) / (a.length + b.length);
}

/** True when two person names are spelling variants of the same individual. */
export function isSameTribalPerson(a: string, b: string): boolean {
  const ta = asciiNameKey(a)
    .split(' ')
    .filter((w) => w !== '' && !SUFFIXES.has(w));
  const tb = asciiNameKey(b)
    .split(' ')
    .filter((w) => w !== '' && !SUFFIXES.has(w));
  if (ta.length === 0 || tb.length === 0) return false;
  const lastA = ta[ta.length - 1] ?? '';
  const lastB = tb[tb.length - 1] ?? '';
  if (similarityRatio(lastA, lastB) <= 0.8) return false;
  return ta[0] === tb[0] || similarityRatio(ta.join(' '), tb.join(' ')) > 0.88;
}

/**
 * Matches a candidate name against the BIA federal leader's first AND last name, forgiving minor
 * spelling/spacing differences (e.g. two-word vs one-word surnames, trailing commas).
 * Never matches on surname alone.
 */
export function matchesFederalLeader(
  federalFirst: string | null | undefined,
  federalLast: string | null | undefined,
  candidateName: string,
): boolean {
  const tokens = asciiNameKey(candidateName).split(' ').filter(Boolean);
  if (tokens.length < 2) return false;

  const firstList = (federalLast ?? '').includes(',')
    ? (federalFirst ?? '').split(/[,;]\s*/)
    : [federalFirst ?? ''];
  const lastList = (federalLast ?? '').includes(',')
    ? (federalLast ?? '').split(/[,;]\s*/)
    : [federalLast ?? ''];

  const len = Math.min(firstList.length, lastList.length);
  for (let idx = 0; idx < len; idx += 1) {
    const fTokens = asciiNameKey(firstList[idx] ?? '')
      .split(' ')
      .filter(Boolean);
    const lJoined = asciiNameKey(lastList[idx] ?? '')
      .split(' ')
      .filter((w) => w !== '' && !SUFFIXES.has(w))
      .join('');
    if (fTokens.length === 0 || lJoined === '') continue;

    const firstPrefix = (fTokens[0] ?? '').slice(0, 3);
    if (firstPrefix.length < 2) continue;

    const firstMatches = tokens.some((tok) => tok.slice(0, firstPrefix.length) === firstPrefix);
    if (!firstMatches) continue;

    for (let i = 1; i < tokens.length; i += 1) {
      const tail = tokens
        .slice(i)
        .filter((w) => !SUFFIXES.has(w))
        .join('');
      if (tail !== '' && similarityRatio(lJoined, tail) >= 0.86) {
        return true;
      }
    }
  }
  return false;
}

function extractTribeLines(html: string): string[] {
  const cleaned = html
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<nav\b[\s\S]*?<\/nav>/gi, '')
    .replace(/<header\b[\s\S]*?<\/header>/gi, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<img[^>]+alt="([^"]{5,80})"[^>]*>/gi, '\n$1\n')
    .replace(/<\/?(?:b|i|em|strong|span|a|u|font|sup|small)\b[^>]*>/gi, '\uE000')
    .replace(/<[^>]+>/g, '\n');

  const decoded = load(`<div>${cleaned}</div>`)
    .root()
    .text()
    .replace(/\u00a0/g, ' ');
  const out: string[] = [];
  for (const line of decoded.split('\n')) {
    for (const part of line.split(/\uE000{2,}/)) {
      const text = part
        .replace(/\uE000/g, '')
        .replace(/\s+/g, ' ')
        .trim();
      if (text !== '') out.push(text);
    }
  }
  return out;
}

function isOkTribalName(raw: string): boolean {
  const cleaned = raw.replace(/^[ \t:,;–—\-*•]+|[ \t:,;–—\-*•]+$/g, '');
  return (
    cleaned.length > 0 &&
    cleaned.length < 45 &&
    IS_NAME_RE.test(cleaned) &&
    !IS_ROLE_RE.test(cleaned) &&
    !STOP_NAME_RE.test(cleaned) &&
    !NOT_NAME_RE.test(cleaned) &&
    !looksPersonal(cleaned)
  );
}

function isCouncilRole(raw: string): boolean {
  return raw.length < 60 && IS_ROLE_RE.test(raw) && !isOkTribalName(raw);
}

export type TribalCouncilMember = {
  readonly name: string;
  readonly title: string | null;
  readonly isHeadTitle: boolean;
  /**
   * When a printed term end is past `readOn`, the person is NOT hidden (officers often hold over
   * until a successor is sworn in); instead this records the date from which the seat is unconfirmed.
   */
  readonly termUnconfirmedSince: string | null;
};

export type TribalCouncilParseResult = {
  readonly kind: 'ok' | 'rejected_bad_page' | 'held_old_roster';
  readonly members: readonly TribalCouncilMember[];
  readonly stoppedAtOtherBoard: boolean;
  readonly pageModifiedDate: string | null;
};

/** Extracts an ISO modification date (`YYYY-MM-DD`) from HTML meta tags or JSON-LD `dateModified`. */
export function extractPageModifiedDate(html: string): string | null {
  const patterns: readonly RegExp[] = [
    /<meta[^>]+property=["']article:modified_time["'][^>]+content=["'](\d{4}-\d{2}-\d{2})/i,
    /<meta[^>]+content=["'](\d{4}-\d{2}-\d{2})[^"']*["'][^>]+property=["']article:modified_time["']/i,
    /"dateModified"\s*:\s*"(\d{4}-\d{2}-\d{2})/i,
    /"modified"\s*:\s*"(\d{4}-\d{2}-\d{2})/i,
  ];
  for (const re of patterns) {
    const m = re.exec(html);
    if (m?.[1] !== undefined) return m[1];
  }
  return null;
}

/**
 * Parses a tribe's council page for `(name, title)` pairs. Chooses per-page whether titles appear
 * above or below names, stops at headings of unrelated committees/boards, removes UI noise, and
 * merges spelling variants.
 */
export function parseTribalCouncilHtml(
  html: string,
  opts: { readonly oid?: number; readonly readOn?: string } = {},
): TribalCouncilParseResult {
  if (opts.oid !== undefined && REJECTED_TRIBE_OIDS.has(opts.oid)) {
    return {
      kind: 'rejected_bad_page',
      members: [],
      stoppedAtOtherBoard: false,
      pageModifiedDate: null,
    };
  }
  if (opts.oid !== undefined && HELD_TRIBE_OIDS.has(opts.oid)) {
    return {
      kind: 'held_old_roster',
      members: [],
      stoppedAtOtherBoard: false,
      pageModifiedDate: null,
    };
  }

  const pageModifiedDate = extractPageModifiedDate(html);
  const lines = extractTribeLines(html);
  const got: { index: number; name: string; title: string }[] = [];

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? '';
    for (const re of [BOTH_NAME_ROLE_RE, BOTH_ROLE_NAME_RE]) {
      const m = re.exec(line);
      const cand = m?.groups?.['n']?.trim();
      if (cand && isOkTribalName(cand)) {
        const title = line.replace(cand, '').replace(/^[ ,\-:–—|()]+|[ ,\-:–—|()]+$/g, '');
        got.push({ index: i, name: cand, title });
        break;
      }
    }
  }

  const roleIndices: number[] = [];
  for (let i = 0; i < lines.length; i += 1) {
    if (isCouncilRole(lines[i] ?? '')) roleIndices.push(i);
  }

  const up = new Map<number, string>();
  const dn = new Map<number, string>();
  for (const i of roleIndices) {
    const prev = i > 0 ? (lines[i - 1] ?? '') : '';
    const next = i + 1 < lines.length ? (lines[i + 1] ?? '') : '';
    if (prev !== '' && isOkTribalName(prev)) up.set(i, prev);
    if (next !== '' && isOkTribalName(next)) dn.set(i, next);
  }

  const upUnique = new Set(up.values()).size;
  const dnUnique = new Set(dn.values()).size;
  let chosen = upUnique >= dnUnique ? up : dn;
  if (up.size > 0 && dn.size > 0 && upUnique === dnUnique) {
    const minUp = Math.min(...up.keys());
    const minDn = Math.min(...dn.keys());
    const minR = Math.min(...roleIndices);
    chosen = minDn < minUp || (dn.has(minR) && !up.has(minR)) ? dn : up;
  }

  for (const [idx, nm] of chosen.entries()) {
    got.push({ index: idx, name: nm, title: lines[idx] ?? '' });
  }
  got.sort((a, b) => a.index - b.index);

  let cutIndex: number | null = null;
  const firstEntry = got[0];
  if (firstEntry !== undefined) {
    const firstIdx = firstEntry.index;
    for (let j = firstIdx + 1; j < lines.length; j += 1) {
      const l = lines[j] ?? '';
      if (
        OTHER_BOARD_HEADING_RE.test(l) &&
        !isCouncilRole(l) &&
        !isOkTribalName(l) &&
        l.length < 70 &&
        got.filter((g) => g.index < j).length >= 3
      ) {
        cutIndex = j;
        break;
      }
    }
  }

  const members: TribalCouncilMember[] = [];
  for (const item of got) {
    if (cutIndex !== null && item.index > cutIndex) continue;
    if (members.some((existing) => isSameTribalPerson(item.name, existing.name))) continue;
    const cleanTitle = words(item.title) || null;
    const isHeadTitle =
      cleanTitle !== null && HEAD_TITLE_RE.test(cleanTitle) && !SUB_HEAD_TITLE_RE.test(cleanTitle);

    // Check lines immediately following this entry for printed term expiration without hiding the member
    let termUnconfirmedSince: string | null = null;
    if (opts.readOn) {
      const nearby = lines.slice(item.index, Math.min(lines.length, item.index + 3)).join(' ');
      const exp = /\b(?:term\s+expires?|expires?)\s*:?\s*(20\d{2})\b/i.exec(nearby);
      if (exp?.[1] !== undefined && Number(exp[1]) < Number(opts.readOn.slice(0, 4))) {
        termUnconfirmedSince = exp[1];
      }
    }

    members.push({
      name: item.name,
      title: cleanTitle,
      isHeadTitle,
      termUnconfirmedSince,
    });
  }

  return {
    kind: 'ok',
    members,
    stoppedAtOtherBoard: cutIndex !== null,
    pageModifiedDate,
  };
}

/**
 * Second pass for council pages that list council members under a council heading WITHOUT titles.
 * Capped at 15 names, stops at staff/former/committee headings, and drops place/noise words.
 */
export function parseTribalCouncilBareHtml(html: string, maxNames = 15): readonly string[] {
  const lines = extractTribeLines(html);
  let best: string[] = [];

  for (let i = 0; i < lines.length; i += 1) {
    const heading = lines[i] ?? '';
    if (heading.length >= 70 || !BARE_HEADING_RE.test(heading)) continue;

    const got: string[] = [];
    let gap = 0;
    const end = Math.min(lines.length, i + 120);
    for (let j = i + 1; j < end; j += 1) {
      const rawLine = lines[j] ?? '';
      let candidate =
        rawLine
          .replace(/[,–-]\s*$/, '')
          .trim()
          .split(/\s[-–|]\s|,\s(?!Jr|Sr|I)/)[0] ?? '';
      candidate = candidate
        .replace(/(?<=[a-z])(?:President|Secretary|Treasurer|Vice.*|Chair\w*)$/, '')
        .trim();

      if (isOkTribalName(candidate) && !BARE_BAD_RE.test(candidate)) {
        if (!got.some((existing) => isSameTribalPerson(candidate, existing))) {
          got.push(candidate);
        }
        gap = 0;
        if (got.length >= maxNames) break;
      } else {
        gap += 1;
        if (
          gap > 5 ||
          (got.length > 0 &&
            rawLine.length < 60 &&
            /\b(?:staff|employees|former|past|in memory|departments?|commission|committee)\b/i.test(
              rawLine,
            ))
        ) {
          break;
        }
      }
    }
    if (got.length > best.length) best = got;
  }

  return best;
}

/**
 * Strict three-part rule for releasing a held BIA tribal leader whose printed `nextelection` date
 * is in the past:
 * 1) A second official page names the SAME first AND last name,
 * 2) In a HEAD title (Chair/President/Chief/Governor — not Vice/Secretary/Member), AND
 * 3) The page carries a verified modification date strictly AFTER `electionDate` (or a printed
 *    term extending strictly past `readOn`).
 */
export function canReleaseHeldTribalLeader(input: {
  readonly federalFirst: string;
  readonly federalLast: string;
  readonly electionDate: string;
  readonly pageModifiedDate: string | null;
  readonly members: readonly TribalCouncilMember[];
  readonly printedTermEnd?: string | null;
  readonly readOn?: string;
}): boolean {
  const modifiedAfterElection =
    input.pageModifiedDate !== null && input.pageModifiedDate > input.electionDate;
  const termBeyondReadOn =
    input.printedTermEnd !== undefined &&
    input.printedTermEnd !== null &&
    input.readOn !== undefined &&
    (input.printedTermEnd.length === 4
      ? input.printedTermEnd > input.readOn.slice(0, 4)
      : input.printedTermEnd > input.readOn);

  if (!modifiedAfterElection && !termBeyondReadOn) {
    return false;
  }
  return input.members.some(
    (member) =>
      member.isHeadTitle &&
      matchesFederalLeader(input.federalFirst, input.federalLast, member.name),
  );
}

// --- Oklahoma (OU), Arizona (ITCA), and Oregon (CIS) Regional Tribal Directories -----------------

export type RegionalTribeBlock = {
  readonly tribeName: string;
  readonly members: readonly { readonly role: string | null; readonly name: string }[];
  readonly heldReason: 'not_federally_recognized' | 'head_mismatch' | null;
};

/**
 * Parses the University of Oklahoma Native Nations Center Tribal Government Info HTML page.
 * Drops non-federally-recognized Euchee and holds an entire tribe block whenever its top leader
 * disagrees with the federal BIA leader.
 */
export function parseOuOklahomaTribesHtml(
  html: string,
  federalLeadersByTribe?: ReadonlyMap<string, { readonly first: string; readonly last: string }>,
): readonly RegionalTribeBlock[] {
  const cleaned = html
    .replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, '')
    .replace(/<[^>]+>/g, '\n');
  const lines = load(`<div>${cleaned}</div>`)
    .root()
    .text()
    .replace(/\u00a0/g, ' ')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);

  const blocks: RegionalTribeBlock[] = [];
  for (let i = 0; i < lines.length; i += 1) {
    if (lines[i] !== 'Leadership' && lines[i] !== 'Leadership:') continue;
    const tribeName = lines[i - 1] ?? '';
    let end = i + 1;
    while (
      end < lines.length &&
      !(lines[end] ?? '').startsWith('Government Detail') &&
      !(lines[end] ?? '').startsWith('Contact Info')
    ) {
      end += 1;
    }

    if (/\beuchee\b/i.test(tribeName)) {
      blocks.push({ tribeName, members: [], heldReason: 'not_federally_recognized' });
      continue;
    }

    let role: string | null = null;
    const members: { role: string | null; name: string }[] = [];
    for (let j = i + 1; j < end; j += 1) {
      const line = lines[j] ?? '';
      if (line.endsWith(':')) {
        role = line.slice(0, -1).trim();
      } else if (
        /^[A-Z][\w.'’"“”() ,-]{4,45}$/.test(line) &&
        line.split(/\s+/).length > 1 &&
        !looksPersonal(line)
      ) {
        members.push({ role, name: line.replace(/,\s*$/, '') });
      }
    }

    let heldReason: RegionalTribeBlock['heldReason'] = null;
    const firstMember = members[0];
    if (federalLeadersByTribe !== undefined && firstMember !== undefined) {
      const fed = federalLeadersByTribe.get(tribeName.toLowerCase());
      if (fed !== undefined && !matchesFederalLeader(fed.first, fed.last, firstMember.name)) {
        heldReason = 'head_mismatch';
      }
    }

    blocks.push({
      tribeName,
      members: heldReason === null ? members : [],
      heldReason,
    });
  }
  return blocks;
}

const OR_STAFF_TITLE_RE =
  /\b(?:chief\s+of\s+police|chief\s+executive|chief\s+of\s+staff|chief\s+financial|chief\s+administrative|interpreter|police\s+chief|general\s+manager|executive\s+director)\b/i;

/**
 * Parses an Inter Tribal Council of Arizona (ITCA) member-tribe page. Strips trailing commas
 * behind names (so Zuni and Yavapai-Prescott match), holds tribes whose ITCA head disagrees with
 * BIA (Quechan, Havasupai, Yavapai-Apache), and allows Gila River up to 18 members.
 */
export function parseItcaArizonaTribeHtml(
  html: string,
  opts: {
    readonly tribeKey: string;
    readonly federalFirst?: string;
    readonly federalLast?: string;
  },
): {
  readonly held: boolean;
  readonly members: readonly TribalCouncilMember[];
} {
  const key = opts.tribeKey.trim().toLowerCase();
  if (ITCA_HELD_TRIBES.has(key)) {
    return { held: true, members: [] };
  }
  const normalizedHtml = html.replace(/,\s*</g, '<');
  const parsed = parseTribalCouncilHtml(normalizedHtml);
  const maxAllowed = key.includes('gila river') ? 18 : 16;
  const trimmed = parsed.members.slice(0, maxAllowed);

  if (opts.federalFirst && opts.federalLast) {
    const headMatches = trimmed.some((m) =>
      matchesFederalLeader(opts.federalFirst, opts.federalLast, m.name),
    );
    if (!headMatches) {
      return { held: true, members: [] };
    }
  }
  return { held: false, members: trimmed };
}

/**
 * Parses Oregon Legislative Commission on Indian Services (CIS) tribe pages, removing the 7
 * state commission members repeated across every page and dropping non-council staff titles.
 */
export function parseOregonCisTribePages(
  pages: readonly { readonly slug: string; readonly html: string }[],
): ReadonlyMap<string, readonly TribalCouncilMember[]> {
  const perPage = pages.map((page) => ({
    slug: page.slug,
    members: parseTribalCouncilHtml(page.html).members,
  }));

  const nameCounts = new Map<string, number>();
  for (const page of perPage) {
    const seenOnPage = new Set<string>();
    for (const m of page.members) {
      const k = asciiNameKey(m.name);
      if (!seenOnPage.has(k)) {
        seenOnPage.add(k);
        nameCounts.set(k, (nameCounts.get(k) ?? 0) + 1);
      }
    }
  }

  const repeatedThreshold = pages.length >= 3 ? pages.length : Number.POSITIVE_INFINITY;
  const result = new Map<string, readonly TribalCouncilMember[]>();
  for (const page of perPage) {
    const filtered = page.members.filter((m) => {
      const k = asciiNameKey(m.name);
      if ((nameCounts.get(k) ?? 0) >= repeatedThreshold) return false;
      if (m.title !== null && OR_STAFF_TITLE_RE.test(m.title)) return false;
      return true;
    });
    result.set(page.slug, filtered);
  }
  return result;
}

// --- BIA Term Length & Rule-Based Next Election Calculation --------------------------------------

const WORD_YEARS: Readonly<Record<string, number>> = Object.freeze({
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
});

/**
 * Extracts an explicit leader term length in years (`"N year term"`, e.g. `"3 year term"`,
 * `"two-year term"`) from BIA directory `notes`. Deliberately ignores frequency phrases like
 * `"every two years"` (which describe election cadence, not term length).
 */
export function parseBiaTermLength(notes: string | null | undefined): number | null {
  if (!notes) return null;
  const m = /\b(1|2|3|4|5|6|one|two|three|four|five|six)[-\s]+years?\s+terms?\b/i.exec(notes);
  if (m?.[1] === undefined) return null;
  const raw = m[1].toLowerCase();
  const num = WORD_YEARS[raw] ?? Number(raw);
  return Number.isInteger(num) && num >= 1 && num <= 6 ? num : null;
}

const RULE_MONTHS: Readonly<Record<string, number>> = Object.freeze({
  january: 1,
  february: 2,
  march: 3,
  april: 4,
  may: 5,
  june: 6,
  july: 7,
  august: 8,
  september: 9,
  october: 10,
  november: 11,
  december: 12,
});

const RULE_DAYS: Readonly<Record<string, number>> = Object.freeze({
  sunday: 0,
  monday: 1,
  tuesday: 2,
  wednesday: 3,
  thursday: 4,
  friday: 5,
  saturday: 6,
});

const RULE_ORDINALS: Readonly<Record<string, number>> = Object.freeze({
  '1st': 1,
  first: 1,
  '2nd': 2,
  second: 2,
  '3rd': 3,
  third: 3,
  '4th': 4,
  fourth: 4,
  last: -1,
});

function nthWeekdayUtc(year: number, month: number, ordinal: number, weekday: number): Date | null {
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const matches: number[] = [];
  for (let d = 1; d <= daysInMonth; d += 1) {
    const dt = new Date(Date.UTC(year, month - 1, d));
    if (dt.getUTCDay() === weekday) matches.push(d);
  }
  const chosenDay = ordinal > 0 ? matches[ordinal - 1] : matches[matches.length - 1];
  if (chosenDay === undefined) return null;
  return new Date(Date.UTC(year, month - 1, chosenDay));
}

export type ComputedTribalElectionDate = {
  readonly cycle: 'every' | 'odd' | 'even';
  /** Exact ISO date (`YYYY-MM-DD`) or month-only (`YYYY-MM`) when dates vary within the month. */
  readonly nextDate: string;
  readonly precision: 'day' | 'month';
  readonly quote: string;
};

/**
 * Computes the next election date (exact day or `YYYY-MM`) from a printed yearly, odd-year, or
 * even-year rule in the BIA `notes` field on or after `asOfDate` (`YYYY-MM-DD`).
 * Returns null for ambiguous rules (`"every other year"`, `"every three years"`, `"term ends"`).
 */
export function computeNextTribalElectionFromRule(
  notes: string | null | undefined,
  asOfDate: string,
): ComputedTribalElectionDate | null {
  if (!notes) return null;
  const s = notes.toLowerCase();
  const monMatch =
    /\b(january|february|march|april|may|june|july|august|september|october|november|december)\b/.exec(
      s,
    );
  if (monMatch?.[1] === undefined) return null;
  if (
    s.includes('term ends') ||
    s.includes('expires') ||
    s.includes('elected ') ||
    s.includes('resign')
  ) {
    return null;
  }
  if (/every three|every 4|every four|every 3/.test(s)) return null;

  let cycle: 'every' | 'odd' | 'even';
  if (/\bodd\b/.test(s)) cycle = 'odd';
  else if (/\beven\b/.test(s)) cycle = 'even';
  else if (/annual|each year|every year|elected yearly/.test(s)) cycle = 'every';
  else return null;

  const month = RULE_MONTHS[monMatch[1]];
  if (month === undefined) return null;
  const vary = s.includes('vary');
  const tuesAfterFirstMon = /tuesday after (?:the )?(?:1st|first) mon/.test(s);
  const ordDay =
    /\b(1st|2nd|3rd|4th|first|second|third|fourth|last) (sunday|monday|tuesday|wednesday|thursday|friday|saturday)\b/.exec(
      s,
    );

  const asOfYear = Number(asOfDate.slice(0, 4));
  const asOfMonth = Number(asOfDate.slice(5, 7));

  for (let y = asOfYear; y <= asOfYear + 3; y += 1) {
    if (cycle !== 'every' && (y % 2 === 1) !== (cycle === 'odd')) continue;

    if (!vary && (tuesAfterFirstMon || ordDay !== null)) {
      let dt: Date | null = null;
      if (tuesAfterFirstMon) {
        const firstMon = nthWeekdayUtc(y, month, 1, 1);
        dt = firstMon === null ? null : new Date(firstMon.getTime() + 86_400_000);
      } else if (ordDay?.[1] !== undefined && ordDay[2] !== undefined) {
        const ord = RULE_ORDINALS[ordDay[1]];
        const wd = RULE_DAYS[ordDay[2]];
        if (ord !== undefined && wd !== undefined) {
          dt = nthWeekdayUtc(y, month, ord, wd);
        }
      }
      if (dt !== null) {
        const iso = dt.toISOString().slice(0, 10);
        if (iso >= asOfDate) {
          return { cycle, nextDate: iso, precision: 'day', quote: words(notes) };
        }
      }
    } else if (y > asOfYear || (y === asOfYear && month >= asOfMonth)) {
      const ym = `${String(y)}-${String(month).padStart(2, '0')}`;
      return { cycle, nextDate: ym, precision: 'month', quote: words(notes) };
    }
  }
  return null;
}

// --- Weekly Tribal Council Crawler & Caller ------------------------------------------------------

export type TribalLeaderSeed = {
  readonly oid: number;
  readonly tribeName: string;
  readonly state: string | null;
  readonly website: string;
  readonly federalFirst: string;
  readonly federalLast: string;
  readonly nextElection: string | null;
  readonly pastElectionDate: string | null;
  readonly knownCouncilUrl?: string | null;
};

export type TribalPageEvaluation = {
  readonly accepted: boolean;
  readonly reason:
    | 'ok'
    | 'rejected_bad_page'
    | 'held_old_roster'
    | 'too_few_members'
    | 'too_many_members'
    | 'leader_not_found';
  readonly members: readonly TribalCouncilMember[];
  readonly readBy: 'titles' | 'bare' | 'none';
  readonly leaderFound: boolean;
  /**
   * True when the federal leader appears on the council page under a non-head title or another
   * individual holds a HEAD title; callers load the council members while holding the head seat.
   */
  readonly headHeld: boolean;
  readonly headHoldReason: 'conflicting_head' | 'leader_has_lower_title' | null;
  readonly pageModifiedDate: string | null;
  readonly stoppedAtOtherBoard: boolean;
};

const LINK_HIGH_RE =
  /(?:tribal|village|business|executive|nation|general|traditional) ?-?(?:council|committee|board)|council[- ]?members|tribal[- ]leader|elected[- ](?:officials|leader)|leadership|board of (?:directors|trustees)|legislat|our[- ]council|\/council/iu;
const LINK_MED_RE = /council|chairman|governor|officials/iu;
const LINK_LOW_RE = /government|about|administration|our[- ]tribe|who we are/iu;
const LINK_MEMBER_RE = /member/iu;
const LINK_PENALTY_RE =
  /minute|agenda|news|calendar|resolution|youth|housing|login|\.(?:pdf|docx?|jpg|jpeg|png|gif|zip)|event|former|past|video|blog|20\d\d\/\d\d|department|health|school|gaming|wildlife/iu;

function normalizeTribeHost(rawUrl: string): string | null {
  try {
    return new URL(rawUrl).hostname.toLowerCase();
  } catch {
    return null;
  }
}

function sameTribeSiteHost(candidateUrl: string, baseUrl: string): boolean {
  const candHost = normalizeTribeHost(candidateUrl);
  const baseHost = normalizeTribeHost(baseUrl);
  if (candHost === null || baseHost === null) return false;
  if (candHost === baseHost) return true;
  const bareBase = baseHost.replace(/^www\./u, '');
  return candHost.endsWith(`.${bareBase}`) || candHost === bareBase;
}

/**
 * Extracts and scores same-host candidate links from a tribe webpage to locate its council page.
 * Mirrors the scoring heuristic validated across 432 tribal websites, skipping PDFs, calendars,
 * minutes, login pages, and off-site social domains.
 */
export function scoreTribalCouncilLinks(
  html: string,
  baseUrl: string,
): readonly { readonly url: string; readonly score: number }[] {
  const $ = load(html);
  const bestByUrl = new Map<string, number>();

  $('a[href]').each((_idx, el) => {
    const rawHref = ($(el).attr('href') ?? '').trim();
    if (
      rawHref === '' ||
      rawHref.startsWith('#') ||
      rawHref.startsWith('mailto:') ||
      rawHref.startsWith('tel:') ||
      rawHref.startsWith('javascript:')
    ) {
      return;
    }
    let resolved: URL;
    try {
      resolved = new URL(rawHref, baseUrl);
    } catch {
      return;
    }
    if (resolved.protocol !== 'http:' && resolved.protocol !== 'https:') return;
    if (!sameTribeSiteHost(resolved.href, baseUrl)) return;
    if (/\.(?:pdf|docx?|xlsx?|pptx?|jpg|jpeg|png|gif|zip)$/iu.test(resolved.pathname)) return;

    resolved.hash = '';
    const href = resolved.href;
    const text = words($(el).text());
    let decodedPath = resolved.pathname;
    try {
      decodedPath = decodeURIComponent(resolved.pathname);
    } catch {
      decodedPath = resolved.pathname;
    }
    const signal = `${text} ${decodedPath}`;

    let score = 0;
    if (LINK_HIGH_RE.test(signal)) score = 5;
    else if (LINK_MED_RE.test(signal)) score = 4;
    else if (LINK_LOW_RE.test(signal)) score = 2;
    if (score >= 4 && LINK_MEMBER_RE.test(signal)) score += 1;
    if (LINK_PENALTY_RE.test(signal)) score -= 5;

    if (score > 0) {
      const prev = bestByUrl.get(href) ?? 0;
      if (score > prev) bestByUrl.set(href, score);
    }
  });

  return [...bestByUrl.entries()]
    .map(([url, score]) => ({ url, score }))
    .sort((a, b) => b.score - a.score || a.url.length - b.url.length || (a.url < b.url ? -1 : 1));
}

/**
 * Evaluates a single tribal webpage against the federal BIA leader proof rules:
 * - Rejects known invalid/stale OIDs (e.g. San Carlos 577, Mescalero 523).
 * - Requires 3 to 16 members (18 for Gila River) and the federal leader's first AND last name.
 * - Falls back to untitled council heading extraction (`parseTribalCouncilBareHtml`) when the
 *   titled parser finds fewer than 3 members.
 * - Holds the head seat (while still loading the council) when another person is printed as HEAD
 *   or when the federal leader appears with a lower council title.
 */
export function evaluateTribalCouncilPage(
  html: string,
  opts: {
    readonly oid?: number;
    readonly tribeName?: string;
    readonly federalFirst: string;
    readonly federalLast: string;
    readonly readOn: string;
  },
): TribalPageEvaluation {
  const parsed = parseTribalCouncilHtml(html, {
    ...(opts.oid !== undefined ? { oid: opts.oid } : {}),
    readOn: opts.readOn,
  });

  if (parsed.kind === 'rejected_bad_page') {
    return {
      accepted: false,
      reason: 'rejected_bad_page',
      members: [],
      readBy: 'none',
      leaderFound: false,
      headHeld: false,
      headHoldReason: null,
      pageModifiedDate: null,
      stoppedAtOtherBoard: false,
    };
  }
  if (parsed.kind === 'held_old_roster') {
    return {
      accepted: false,
      reason: 'held_old_roster',
      members: [],
      readBy: 'none',
      leaderFound: false,
      headHeld: false,
      headHoldReason: null,
      pageModifiedDate: null,
      stoppedAtOtherBoard: false,
    };
  }

  const maxAllowed =
    opts.tribeName !== undefined && /gila\s+river/iu.test(opts.tribeName)
      ? 18
      : MAX_TRIBAL_COUNCIL_MEMBERS;

  let members = parsed.members;
  let readBy: 'titles' | 'bare' | 'none' = members.length > 0 ? 'titles' : 'none';

  if (members.length < MIN_TRIBAL_COUNCIL_MEMBERS) {
    const bareNames = parseTribalCouncilBareHtml(html, 15);
    if (bareNames.length >= MIN_TRIBAL_COUNCIL_MEMBERS) {
      members = bareNames.map((name) => ({
        name,
        title: null,
        isHeadTitle: false,
        termUnconfirmedSince: null,
      }));
      readBy = 'bare';
    }
  }

  if (members.length < MIN_TRIBAL_COUNCIL_MEMBERS) {
    return {
      accepted: false,
      reason: 'too_few_members',
      members,
      readBy,
      leaderFound: members.some((m) =>
        matchesFederalLeader(opts.federalFirst, opts.federalLast, m.name),
      ),
      headHeld: false,
      headHoldReason: null,
      pageModifiedDate: parsed.pageModifiedDate,
      stoppedAtOtherBoard: parsed.stoppedAtOtherBoard,
    };
  }

  if (members.length > maxAllowed) {
    return {
      accepted: false,
      reason: 'too_many_members',
      members: [],
      readBy,
      leaderFound: false,
      headHeld: false,
      headHoldReason: null,
      pageModifiedDate: parsed.pageModifiedDate,
      stoppedAtOtherBoard: parsed.stoppedAtOtherBoard,
    };
  }

  const matchedLeader = members.find((m) =>
    matchesFederalLeader(opts.federalFirst, opts.federalLast, m.name),
  );
  if (matchedLeader === undefined) {
    return {
      accepted: false,
      reason: 'leader_not_found',
      members: [],
      readBy,
      leaderFound: false,
      headHeld: false,
      headHoldReason: null,
      pageModifiedDate: parsed.pageModifiedDate,
      stoppedAtOtherBoard: parsed.stoppedAtOtherBoard,
    };
  }

  let headHeld = false;
  let headHoldReason: TribalPageEvaluation['headHoldReason'] = null;
  if (readBy === 'titles') {
    const otherHeads = members.filter(
      (m) => m.isHeadTitle && !matchesFederalLeader(opts.federalFirst, opts.federalLast, m.name),
    );
    if (otherHeads.length > 0 && !matchedLeader.isHeadTitle) {
      headHeld = true;
      headHoldReason = 'conflicting_head';
    } else if (!matchedLeader.isHeadTitle && matchedLeader.title !== null) {
      headHeld = true;
      headHoldReason = 'leader_has_lower_title';
    }
  }

  return {
    accepted: true,
    reason: 'ok',
    members,
    readBy,
    leaderFound: true,
    headHeld,
    headHoldReason,
    pageModifiedDate: parsed.pageModifiedDate,
    stoppedAtOtherBoard: parsed.stoppedAtOtherBoard,
  };
}

/**
 * Checks whether a WordPress REST endpoint (`/wp-json/wp/v2/pages?slug=<slug>`) on the same
 * official tribe host reports an ISO modification date for `pageUrl`.
 */
export async function fetchWordPressPageModifiedDate(
  ctx: RunContext,
  pageUrl: string,
): Promise<string | null> {
  let parsed: URL;
  try {
    parsed = new URL(pageUrl);
  } catch {
    return null;
  }
  const segments = parsed.pathname.split('/').filter(Boolean);
  const slug = segments.at(-1);
  if (!slug || !/^[a-z0-9_-]{2,80}$/iu.test(slug)) return null;

  const wpUrl = `${parsed.origin}/wp-json/wp/v2/pages?slug=${encodeURIComponent(slug)}&_fields=modified,modified_gmt`;
  const res = await ctx.fetcher.fetch({
    url: wpUrl,
    class: 'crawl',
    state: 'US',
    maxBytes: 250_000,
    expectedKind: 'json',
  });
  if (res.kind !== 'ok') return null;
  const bytes = await ctx.bucket.getBytes(res.cacheKey);
  if (bytes === null) return null;

  try {
    const data = JSON.parse(Buffer.from(bytes).toString('utf8')) as unknown;
    if (!Array.isArray(data) || data.length === 0) return null;
    const first = data[0] as { readonly modified?: unknown; readonly modified_gmt?: unknown };
    const candidate =
      typeof first.modified_gmt === 'string'
        ? first.modified_gmt
        : typeof first.modified === 'string'
          ? first.modified
          : null;
    if (candidate === null) return null;
    const match = /^(\d{4}-\d{2}-\d{2})/u.exec(candidate);
    return match?.[1] ?? null;
  } catch {
    return null;
  }
}

export type TribeCouncilCrawlOutcome = {
  readonly oid: number;
  readonly tribeName: string;
  readonly status:
    | 'proven'
    | 'rejected_bad_page'
    | 'held_old_roster'
    | 'skipped_shared_or_social_host'
    | 'unproven'
    | 'fetch_failed';
  readonly councilUrl: string | null;
  readonly members: readonly TribalCouncilMember[];
  readonly readBy: 'titles' | 'bare' | 'none';
  readonly headHeld: boolean;
  readonly headHoldReason: TribalPageEvaluation['headHoldReason'];
  readonly pageModifiedDate: string | null;
  readonly fetches: number;
};

/**
 * Crawls a single tribe's official website (starting at `knownCouncilUrl` when supplied, else
 * the home page plus at most `MAX_TRIBAL_CRAWL_LINKS` scored same-host links) through
 * `ctx.fetcher.fetch` (respecting `robots.txt` and never bypassing logins/CAPTCHAs).
 */
export async function crawlTribeCouncilPage(
  ctx: RunContext,
  seed: TribalLeaderSeed,
  opts: {
    readonly maxLinks?: number;
    readonly checkWordPressModified?: boolean;
  } = {},
): Promise<TribeCouncilCrawlOutcome> {
  if (REJECTED_TRIBE_OIDS.has(seed.oid)) {
    return {
      oid: seed.oid,
      tribeName: seed.tribeName,
      status: 'rejected_bad_page',
      councilUrl: null,
      members: [],
      readBy: 'none',
      headHeld: false,
      headHoldReason: null,
      pageModifiedDate: null,
      fetches: 0,
    };
  }
  if (HELD_TRIBE_OIDS.has(seed.oid)) {
    return {
      oid: seed.oid,
      tribeName: seed.tribeName,
      status: 'held_old_roster',
      councilUrl: null,
      members: [],
      readBy: 'none',
      headHeld: false,
      headHoldReason: null,
      pageModifiedDate: null,
      fetches: 0,
    };
  }

  const startUrl = officialUrl(seed.knownCouncilUrl ?? seed.website);
  if (startUrl === null) {
    return {
      oid: seed.oid,
      tribeName: seed.tribeName,
      status: 'fetch_failed',
      councilUrl: null,
      members: [],
      readBy: 'none',
      headHeld: false,
      headHoldReason: null,
      pageModifiedDate: null,
      fetches: 0,
    };
  }

  const maxLinks = Math.min(opts.maxLinks ?? MAX_TRIBAL_CRAWL_LINKS, MAX_TRIBAL_CRAWL_LINKS);
  const visited = new Set<string>();
  const pool = new Map<string, number>();
  let fetches = 0;

  let best: {
    readonly url: string;
    readonly evalResult: TribalPageEvaluation;
    readonly score: number;
  } | null = null;

  const fetchHtml = async (
    url: string,
  ): Promise<{ readonly url: string; readonly html: string } | null> => {
    fetches += 1;
    const res = await ctx.fetcher.fetch({
      url,
      class: 'crawl',
      state: seed.state ?? 'US',
      maxBytes: MAX_TRIBAL_PAGE_BYTES,
      expectedKind: 'html',
    });
    if (res.kind !== 'ok') return null;
    const bytes = await ctx.bucket.getBytes(res.cacheKey);
    if (bytes === null) return null;
    return { url: res.finalUrl, html: Buffer.from(bytes).toString('utf8') };
  };

  const inspectPage = (
    url: string,
    html: string,
    currentBest: {
      readonly url: string;
      readonly evalResult: TribalPageEvaluation;
      readonly score: number;
    } | null,
  ): {
    readonly url: string;
    readonly evalResult: TribalPageEvaluation;
    readonly score: number;
  } | null => {
    let nextBest = currentBest;
    const evalResult = evaluateTribalCouncilPage(html, {
      oid: seed.oid,
      tribeName: seed.tribeName,
      federalFirst: seed.federalFirst,
      federalLast: seed.federalLast,
      readOn: ctx.today,
    });
    if (evalResult.accepted) {
      const score =
        evalResult.members.length +
        (evalResult.readBy === 'titles' ? 10 : 0) +
        (evalResult.headHeld ? 0 : 3);
      if (nextBest === null || score > nextBest.score) {
        nextBest = { url, evalResult, score };
      }
    }
    for (const link of scoreTribalCouncilLinks(html, url)) {
      if (!visited.has(link.url)) {
        const prev = pool.get(link.url) ?? 0;
        if (link.score > prev) pool.set(link.url, link.score);
      }
    }
    return nextBest;
  };

  visited.add(startUrl);
  const firstPage = await fetchHtml(startUrl);
  if (firstPage === null) {
    return {
      oid: seed.oid,
      tribeName: seed.tribeName,
      status: 'fetch_failed',
      councilUrl: null,
      members: [],
      readBy: 'none',
      headHeld: false,
      headHoldReason: null,
      pageModifiedDate: null,
      fetches,
    };
  }
  visited.add(firstPage.url);
  best = inspectPage(firstPage.url, firstPage.html, best);

  for (let step = 0; step < maxLinks; step += 1) {
    if (
      best !== null &&
      best.evalResult.readBy === 'titles' &&
      best.evalResult.members.length >= 5 &&
      !best.evalResult.headHeld
    ) {
      break;
    }

    const candidates = [...pool.entries()]
      .filter(([u]) => !visited.has(u))
      .sort((a, b) => b[1] - a[1] || a[0].length - b[0].length);
    const next = candidates[0];
    if (next === undefined) break;

    const [nextUrl] = next;
    visited.add(nextUrl);
    const fetched = await fetchHtml(nextUrl);
    if (fetched !== null) {
      visited.add(fetched.url);
      best = inspectPage(fetched.url, fetched.html, best);
    }
  }

  if (best === null) {
    return {
      oid: seed.oid,
      tribeName: seed.tribeName,
      status: 'unproven',
      councilUrl: null,
      members: [],
      readBy: 'none',
      headHeld: false,
      headHoldReason: null,
      pageModifiedDate: null,
      fetches,
    };
  }

  let modifiedDate = best.evalResult.pageModifiedDate;
  if (modifiedDate === null && (opts.checkWordPressModified ?? true)) {
    modifiedDate = await fetchWordPressPageModifiedDate(ctx, best.url);
  }

  return {
    oid: seed.oid,
    tribeName: seed.tribeName,
    status: 'proven',
    councilUrl: best.url,
    members: best.evalResult.members,
    readBy: best.evalResult.readBy,
    headHeld: best.evalResult.headHeld,
    headHoldReason: best.evalResult.headHoldReason,
    pageModifiedDate: modifiedDate,
    fetches,
  };
}

/**
 * True when a tribe's council page is due for refresh: daily during the month of `nextElection`,
 * otherwise weekly (every `TRIBAL_WEEKLY_CADENCE_DAYS` days).
 */
export function isTribalCouncilRefreshDue(opts: {
  readonly today: string;
  readonly lastReadOn: string | null;
  readonly nextElection: string | null;
}): boolean {
  if (opts.lastReadOn === null) return true;
  if (opts.nextElection !== null && opts.nextElection.slice(0, 7) === opts.today.slice(0, 7)) {
    return opts.today > opts.lastReadOn;
  }
  const lastMs = Date.parse(`${opts.lastReadOn}T00:00:00Z`);
  const todayMs = Date.parse(`${opts.today}T00:00:00Z`);
  if (Number.isNaN(lastMs) || Number.isNaN(todayMs)) return true;
  return todayMs - lastMs >= TRIBAL_WEEKLY_CADENCE_DAYS * 86_400_000;
}

export type TribalCouncilReadResult = {
  readonly outcomes: readonly TribeCouncilCrawlOutcome[];
  readonly provenCount: number;
  readonly headHeldCount: number;
  readonly skippedHostCount: number;
  readonly previouslyProvenLostCount: number;
  /** True when >= 10% of previously proven pages lost their federal leader in this run. */
  readonly leaderLossAlarm: boolean;
};

/**
 * Runs the weekly tribal council reader across a list of BIA tribal leader seeds.
 * Skips Facebook domains and shared regional hosts serving > 2 tribes, follows at most 4 scored
 * links per tribe site, and raises `leaderLossAlarm` when >= 10% of previously proven tribes
 * fail to confirm their federal leader.
 */
export async function readTribalCouncils(
  ctx: RunContext,
  seeds: readonly TribalLeaderSeed[],
  opts: {
    readonly previouslyProvenOids?: ReadonlySet<number>;
    readonly maxTribes?: number;
    readonly checkWordPressModified?: boolean;
  } = {},
): Promise<TribalCouncilReadResult> {
  const hostCounts = new Map<string, number>();
  for (const seed of seeds) {
    const normalized = officialUrl(seed.website);
    const host = normalized !== null ? normalizeTribeHost(normalized) : null;
    if (host !== null) {
      hostCounts.set(host, (hostCounts.get(host) ?? 0) + 1);
    }
  }

  const limit = opts.maxTribes ?? seeds.length;
  const targets = seeds.slice(0, Math.max(0, limit));
  const outcomes: TribeCouncilCrawlOutcome[] = [];
  let skippedHostCount = 0;

  for (const seed of targets) {
    const normalized = officialUrl(seed.website);
    const host = normalized !== null ? normalizeTribeHost(normalized) : null;
    if (host === null || host.includes('facebook') || (hostCounts.get(host) ?? 0) > 2) {
      skippedHostCount += 1;
      outcomes.push({
        oid: seed.oid,
        tribeName: seed.tribeName,
        status: 'skipped_shared_or_social_host',
        councilUrl: null,
        members: [],
        readBy: 'none',
        headHeld: false,
        headHoldReason: null,
        pageModifiedDate: null,
        fetches: 0,
      });
      continue;
    }

    const outcome = await crawlTribeCouncilPage(ctx, seed, {
      ...(opts.checkWordPressModified !== undefined
        ? { checkWordPressModified: opts.checkWordPressModified }
        : {}),
    });
    outcomes.push(outcome);
  }

  const provenOids = new Set(outcomes.filter((o) => o.status === 'proven').map((o) => o.oid));
  let previouslyProvenLostCount = 0;
  if (opts.previouslyProvenOids !== undefined && opts.previouslyProvenOids.size > 0) {
    for (const prevOid of opts.previouslyProvenOids) {
      if (!provenOids.has(prevOid)) {
        previouslyProvenLostCount += 1;
      }
    }
  }

  const leaderLossAlarm =
    opts.previouslyProvenOids !== undefined &&
    opts.previouslyProvenOids.size > 0 &&
    previouslyProvenLostCount / opts.previouslyProvenOids.size >= TRIBAL_LEADER_LOSS_ALARM_RATIO;

  return {
    outcomes,
    provenCount: provenOids.size,
    headHeldCount: outcomes.filter((o) => o.status === 'proven' && o.headHeld).length,
    skippedHostCount,
    previouslyProvenLostCount,
    leaderLossAlarm,
  };
}
