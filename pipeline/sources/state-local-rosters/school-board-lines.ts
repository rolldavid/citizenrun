// Winner-free HTML visible-line school board member parser (`school-board-lines`).
//
// Extracts `(name, role, area)` tuples from plain HTML school board pages without requiring an
// external list of election winners. Works on visible text lines after stripping navigation,
// scripts, headers, footers, and contact lines:
// 1. Same-line pairs separated by `, `, ` - `, ` – `, ` — `, `: `, ` | `, or ` (`
//    (for example `"Jordan Mercer, Board President"` or `"Trustee Area 2: Morgan Reid"`).
// 2. Role-on-its-own-line layouts where a role or area line sits at a uniform line offset
//    (`-1`, `+1`, `-2`, `+2`, `-3`) from the member's name across the board page.
//
// Guardrails:
// - Rejects pages with fewer than 3 members (`too_few`), more than 13 members (`mixed_page`),
//   or more than one non-vice president/chair (`mixed_page`).
// - Strips emails, phones, and contact/UI lines before matching, and validates every emitted
//   `DirectoryRow` through `cleanRows` so zero PII ever leaks.
import { looksPersonal, nameKey } from '@citizenrun/shared';
import { load } from 'cheerio';
import { cleanRows, directoryRow, hasUnsafeComma, holderName, words } from './types.ts';
import type { DirectoryRow, HolderName } from './types.ts';

const ROLE_CORE = String.raw`(?:(?:school )?(?:board|governing board)(?: of (?:education|trustees|directors))?(?:'s)?[ -]*)?(?:(?:1st|2nd|first|second|asst\.?|assistant|deputy) )?(?:vice[- ]?(?:president|chair(?:man|woman|person)?)|president(?: pro tem)?|chair(?:man|woman|person)?|clerk|secretary|treasurer|parliamentarian|trustee|director|member(?: at large)?|legislative (?:liaison|representative)|board member)(?: of the board| elect)?`;
const AREA_CORE = String.raw`(?:(?:trustee |director |board )?(?:area|district|zone|ward|seat|position|place|region|dist\.?)(?: no\.?)? ?#? ?(?:\d{1,2}|[A-K])\b|at[- ]large)`;
const UNIT_CORE = `(?:${ROLE_CORE}|${AREA_CORE})`;

const ROLE_LINE_RE = new RegExp(
  `^\\W*(?:represent(?:s|ing) )?${UNIT_CORE}(?:\\s*[/,&|:()\\u2013-]*\\s*(?:and )?${UNIT_CORE}){0,3}\\W*(?:\\(?\\d{4}.*)?$`,
  'iu',
);

const AREA_EXTRACT_RE = new RegExp(`(${AREA_CORE})`, 'iu');

const NAME_TOKEN = String.raw`(?:[A-Z][\w’'ñéíóáüö-]*\.?|[“"(][A-Z][\w’' .-]*[”")]|de|del|la|van|von|der)`;
const CANDIDATE_NAME_RE = new RegExp(
  `^(?:(?:Mr|Mrs|Ms|Miss|Dr|Rev|Hon|Pastor|Col|Judge)\\.? )?(${NAME_TOKEN}(?: ${NAME_TOKEN}){1,4})(?:,? (?:Jr|Sr|II|III|IV|Ph\\.?D|Ed\\.?D|Esq|M\\.?D|DDS|DVM|CPA)\\.?)*$`,
  'u',
);

const LAST_FIRST_RE = /^([A-Z][\w’'-]+), ([A-Z][\w.]+(?: [A-Z]\.?)?)$/u;
const CONTACT_OR_UI_LINE_RE =
  /@|\[email|^\(?\d{3}\)?[ .-]\d{3}|^(?:email|send|phone|call|cell|fax|home|address|view|read|bio|contact|click)\b|^[A-Z][A-Za-z .'-]{1,40},\s*[A-Z]{2}\s+\d{5}(?:-\d{4})?$/iu;
const DISQUALIFYING_PAGE_RE =
  /\b(?:former|previous|past|historical|archived?|emerit(?:us|a)|vacan\w*|open seat|parent teacher|pta|pto|foundation|booster|alumni|student (?:board |school board )?(?:member|representative)s?|subcommittee)\b/iu;
const TERM_LINE_RE = /\b(?:term\s+(?:ends?|expires?|expiration)|expires?)\b/iu;
const UNKNOWN_TERM_RE = /\b(?:unknown|tbd|tba|n\/a|none|pending)\b/iu;
const VICE_CHAIR_OR_PRESIDENT_RE = /\bvice[- ]?(?:president|chair(?:man|woman|person)?)\b/iu;
const EMAIL_OR_CONTACT_NAME_RE = /^(?:e-?mail|contact)\s+(.+)$/iu;
const FOUR_DIGIT_YEAR_RE = /\b(19\d{2}|20\d{2})\b/gu;
const SCHOOL_YEAR_SPAN_RE = /\b(20\d{2})\s*[-–—/]\s*(?:(20\d{2})|(\d{2}))\b/gu;
const NON_MEMBER_STAFF_ROLE_RE =
  /^(?:appointed )?(?:board secretary(?:[- /]treasurer)?|secretary to the board|recording secretary|board treasurer(?:[- /]secretary)?|bookkeeper|superintendent)$/iu;

const STOP_WORDS: ReadonlySet<string> = new Set(
  (
    'board school schools district education trustee trustees member members president vice clerk ' +
    'secretary treasurer chair term terms expires expire email phone contact meeting meetings agenda ' +
    "agendas minutes policy policies view profile read more home about district's superintendent " +
    'principal committee committees elected january february march april may june july august ' +
    'september october november december street road avenue drive high middle elementary public ' +
    "central community county city county's news calendar staff skip main content our mission " +
    'vision statement department office information governing election elections unified independent ' +
    'area zone ward position seat send message bio biography download photo click here meet council ' +
    'services administration resources welcome strategic plan budget finance video live stream ' +
    'township parent student students director directors represents currently vacant monday tuesday ' +
    "wednesday thursday friday assistant executive superintendent's liaison regular special tbd tba bookkeeper"
  ).split(' '),
);

const SAME_LINE_SEPS = [', ', ' - ', ' \u2013 ', ' \u2014 ', ': ', ' | ', ' ('] as const;
const OFFSETS = [-1, 1, -2, 2, -3] as const;

export type SchoolBoardLineStatus = 'ok' | 'too_few' | 'mixed_page' | 'no_head';

export type SchoolBoardLineMember = {
  readonly name: string;
  readonly holder: HolderName;
  readonly roleLine: string;
  readonly seat: string | null;
};

export type SchoolBoardLineResult = {
  readonly status: SchoolBoardLineStatus;
  readonly members: readonly SchoolBoardLineMember[];
  readonly mode?: 'inline' | 'offset';
};

export type ParseSchoolBoardLinesOptions = {
  readonly today?: string;
};

function titleCaseAllCaps(raw: string): string {
  return raw
    .split(' ')
    .map((part) => {
      if (/^(?:II|III|IV|V|VI),?$/u.test(part)) return part;
      if (/^[A-Z]\.?$/u.test(part)) return part;
      return part.charAt(0).toUpperCase() + part.slice(1).toLowerCase();
    })
    .join(' ');
}

const SPLIT_VICE_PREFIX_RE =
  /^(?:(?:school\s+)?(?:board|governing\s+board|committee)\s+)?vice[- ]?$/iu;
const SPLIT_CHAIR_OR_PRES_SUFFIX_RE =
  /^(?:chair(?:person|man|woman)?|president)(?:\s*(?:[,–—|/-].*|\(.*\)))?$/iu;

function recombineSplitOfficerLines(lines: readonly string[]): string[] {
  const out: string[] = [];
  for (let i = 0; i < lines.length; i += 1) {
    const cur = lines[i] ?? '';
    const next = lines[i + 1];
    if (
      next !== undefined &&
      SPLIT_VICE_PREFIX_RE.test(cur) &&
      SPLIT_CHAIR_OR_PRES_SUFFIX_RE.test(next)
    ) {
      const merged = words(`${cur.replace(/-\s*$/u, '').trim()} ${next.trim()}`);
      out.push(merged);
      i += 1;
      continue;
    }
    out.push(cur);
  }
  return out;
}

function extractRawVisibleLines(html: string): string[] {
  const $ = load(html);
  $(
    'script, style, noscript, svg, nav, footer, header, select, del, s, strike, [hidden], [aria-hidden="true"], .hidden, .d-none',
  ).remove();
  $('[style]').each((_, el) => {
    if (/(?:display:\s*none|visibility:\s*hidden|line-through)/iu.test($(el).attr('style') ?? '')) {
      $(el).remove();
    }
  });

  // Insert explicit newlines around block-level tags before extracting decoded text.
  const bodyHtml = $.root().html() ?? '';
  const withBreaks = bodyHtml.replace(
    /<\/?(?:p|div|li|tr|h[1-6]|br|td|th|ul|table|section|article|figure|figcaption|dt|dd|button|a)\b[^>]*>/giu,
    '\n',
  );
  const text = load(`<div>${withBreaks}</div>`)
    .text()
    .replaceAll('\u00A0', ' ')
    .replace(/[\u200B\u00AD\uFEFF]/gu, '');

  const out: string[] = [];
  for (const rawLine of text.split('\n')) {
    const cleaned = words(rawLine).replace(/^[•·*|\s]+|[•·*|\s]+$/gu, '');
    if (cleaned === '') continue;
    if (out.length === 0 || out[out.length - 1] !== cleaned) {
      out.push(cleaned);
    }
  }
  return recombineSplitOfficerLines(out);
}

/** Extracts visible, deduplicated non-contact text lines from an HTML board page. */
export function extractVisibleBoardLines(html: string): string[] {
  const out: string[] = [];
  for (const cleaned of extractRawVisibleLines(html)) {
    if (CONTACT_OR_UI_LINE_RE.test(cleaned) || looksPersonal(cleaned)) continue;
    if (out.length === 0 || out[out.length - 1] !== cleaned) {
      out.push(cleaned);
    }
  }
  return out;
}

function parseCandidateName(raw: string): string | null {
  let text = raw.trim().replace(/^[,:\u2013\s-]+|[,:\u2013\s-]+$/gu, '');
  const inverted = LAST_FIRST_RE.exec(text);
  if (inverted !== null && inverted[1] && inverted[2]) {
    text = `${inverted[2]} ${inverted[1]}`;
  }
  if (/^[A-Z][A-Z .',-]+$/u.test(text) && /[A-Z]{2}/u.test(text)) {
    text = titleCaseAllCaps(text);
  }
  const match = CANDIDATE_NAME_RE.exec(text);
  if (match === null || text.length > 48 || !match[1]) return null;
  const tokens = match[1].split(' ').map((w) => w.replace(/\.$/u, '').toLowerCase());
  if (tokens.some((w) => STOP_WORDS.has(w))) return null;
  return match[1];
}

function isPrimaryChairOrPresident(roleLine: string): boolean {
  return (
    /\b(?:president|chair(?:man|woman|person)?)\b/iu.test(roleLine) &&
    !/\bvice\b/iu.test(roleLine) &&
    !/\bassistant\b|\basst\.?\b/iu.test(roleLine)
  );
}

function hasPastYear(text: string, todayYear: number, todayMonth: number | null = null): boolean {
  const activeSchoolStart =
    todayMonth !== null ? (todayMonth >= 7 ? todayYear : todayYear - 1) : todayYear;
  for (const match of text.matchAll(SCHOOL_YEAR_SPAN_RE)) {
    const start = Number(match[1]);
    const endYear = match[2] ? Number(match[2]) : Math.floor(start / 100) * 100 + Number(match[3]);
    if (endYear === start + 1 && start < activeSchoolStart) return true;
  }
  const withoutActiveSchoolYear = text.replace(
    SCHOOL_YEAR_SPAN_RE,
    (full, y1: string, y2Full?: string, y2Short?: string) => {
      const start = Number(y1);
      const endYear = y2Full ? Number(y2Full) : Math.floor(start / 100) * 100 + Number(y2Short);
      return endYear === start + 1 && start === activeSchoolStart ? ' ' : full;
    },
  );
  for (const match of withoutActiveSchoolYear.matchAll(FOUR_DIGIT_YEAR_RE)) {
    const year = Number(match[1]);
    if (year < todayYear) return true;
  }
  return false;
}

function hasHiddenMemberName(html: string): boolean {
  const $ = load(html);
  $('script, style, noscript, svg, nav, footer, header, select').remove();
  const hidden = $('del, s, strike, [hidden], [aria-hidden="true"], .hidden, .d-none').add(
    $('[style]').filter((_, el) =>
      /(?:display:\s*none|visibility:\s*hidden|line-through)/iu.test($(el).attr('style') ?? ''),
    ),
  );
  if (hidden.length === 0) return false;
  for (const el of hidden.toArray()) {
    const withBreaks = $.html(el).replace(
      /<\/?(?:p|div|li|tr|h[1-6]|br|td|th|ul|table|section|article|figure|figcaption|dt|dd|button|a)\b[^>]*>/giu,
      '\n',
    );
    const text = load(`<div>${withBreaks}</div>`)
      .text()
      .replaceAll('\u00A0', ' ')
      .replace(/[\u200B\u00AD\uFEFF]/gu, '');
    for (const rawLine of text.split('\n')) {
      const cleaned = words(rawLine).replace(/^[•·*|\s]+|[•·*|\s]+$/gu, '');
      if (cleaned === '') continue;
      if (parseCandidateName(cleaned) !== null) return true;
      for (const sep of SAME_LINE_SEPS) {
        const idx = cleaned.indexOf(sep);
        if (idx < 0) continue;
        if (
          parseCandidateName(cleaned.slice(0, idx)) !== null ||
          parseCandidateName(cleaned.slice(idx + sep.length)) !== null
        ) {
          return true;
        }
      }
    }
  }
  return false;
}

function holderNameKey(rawName: string): string | null {
  const holder = holderName(rawName);
  if (holder === null || holder.first === null || holder.last === null) return null;
  return nameKey(holder.first, holder.last);
}

/**
 * Parses a school board HTML page into `(status, members)` without requiring a winner list.
 * Enforces board size bounds (`3..13`), at most one board president/chair and vice president/chair,
 * and rejects archived/former headings, unparseable terms, hidden/duplicate lists, and mixed cards.
 */
export function parseSchoolBoardLines(
  html: string,
  opts: ParseSchoolBoardLinesOptions = {},
): SchoolBoardLineResult {
  const $ = load(html);
  if ($('main').length > 1) {
    return { status: 'mixed_page', members: [] };
  }

  const todayYear =
    opts.today !== undefined && /^\d{4}-\d{2}-\d{2}$/u.test(opts.today)
      ? Number(opts.today.slice(0, 4))
      : null;
  const todayMonth =
    opts.today !== undefined && /^\d{4}-\d{2}-\d{2}$/u.test(opts.today)
      ? Number(opts.today.slice(5, 7))
      : null;

  const headingTexts = $('title, h1, h2, h3, h4, h5, h6')
    .toArray()
    .map((el) => words($(el).text()))
    .filter((t) => t !== '');
  for (const headingText of headingTexts) {
    if (DISQUALIFYING_PAGE_RE.test(headingText)) {
      return { status: 'mixed_page', members: [] };
    }
    if (todayYear !== null && hasPastYear(headingText, todayYear, todayMonth)) {
      return { status: 'mixed_page', members: [] };
    }
  }

  const rawLines = extractRawVisibleLines(html);
  for (const rawLine of rawLines) {
    if (DISQUALIFYING_PAGE_RE.test(rawLine)) {
      return { status: 'mixed_page', members: [] };
    }
    if (TERM_LINE_RE.test(rawLine)) {
      if (UNKNOWN_TERM_RE.test(rawLine) || !/\b20\d{2}\b/u.test(rawLine)) {
        return { status: 'mixed_page', members: [] };
      }
      if (todayYear !== null && hasPastYear(rawLine, todayYear, todayMonth)) {
        return { status: 'mixed_page', members: [] };
      }
    }
  }

  const lines = extractVisibleBoardLines(html);
  const inlineMatches = new Map<string, string>();
  const inlineNameKeys = new Set<string>();
  let inlineDuplicate = false;

  for (const line of lines) {
    for (const sep of SAME_LINE_SEPS) {
      const idx = line.indexOf(sep);
      if (idx < 0) continue;
      const a = line.slice(0, idx);
      const b = line.slice(idx + sep.length);
      for (const [namePart, rolePart] of [
        [a, b],
        [b, a],
      ] as const) {
        const cleanedRole = rolePart.trim().replace(/[)\s]+$/gu, '');
        if (!ROLE_LINE_RE.test(cleanedRole)) continue;
        const parsedName = parseCandidateName(namePart);
        if (parsedName !== null) {
          const nk = holderNameKey(parsedName);
          if (inlineMatches.has(parsedName) || (nk !== null && inlineNameKeys.has(nk))) {
            inlineDuplicate = true;
          } else {
            inlineMatches.set(parsedName, cleanedRole);
            if (nk !== null) inlineNameKeys.add(nk);
          }
        }
      }
    }
  }

  const roleIndices = lines
    .map((line, index) => ({ line, index }))
    .filter(({ line }) => ROLE_LINE_RE.test(line) && line.length < 80)
    .map(({ index }) => index);

  let bestOffsetMatches = new Map<string, string>();
  let bestOffsetDuplicate = false;
  let bestOffsetUsedIndices = new Set<number>();
  let bestOffsetMinIdx = Number.POSITIVE_INFINITY;
  let bestOffsetMaxIdx = -1;

  for (const offset of OFFSETS) {
    const candidate = new Map<string, string>();
    const candidateKeys = new Set<string>();
    const usedIndices = new Set<number>();
    let hasDuplicate = false;
    let minIdx = Number.POSITIVE_INFINITY;
    let maxIdx = -1;

    for (const idx of roleIndices) {
      const targetIdx = idx + offset;
      const targetLine = lines[targetIdx];
      const roleLine = lines[idx];
      if (targetLine === undefined || roleLine === undefined) continue;
      const parsedName = parseCandidateName(targetLine);
      if (parsedName !== null) {
        const nk = holderNameKey(parsedName);
        if (candidate.has(parsedName) || (nk !== null && candidateKeys.has(nk))) {
          hasDuplicate = true;
        } else {
          candidate.set(parsedName, roleLine);
          if (nk !== null) candidateKeys.add(nk);
          usedIndices.add(idx);
          usedIndices.add(targetIdx);
          minIdx = Math.min(minIdx, idx, targetIdx);
          maxIdx = Math.max(maxIdx, idx, targetIdx);
        }
      }
    }
    if (
      candidate.size > bestOffsetMatches.size ||
      (candidate.size === bestOffsetMatches.size && hasDuplicate && !bestOffsetDuplicate)
    ) {
      bestOffsetMatches = candidate;
      bestOffsetDuplicate = hasDuplicate;
      bestOffsetUsedIndices = usedIndices;
      bestOffsetMinIdx = minIdx;
      bestOffsetMaxIdx = maxIdx;
    }
  }

  const useOffset = bestOffsetMatches.size > inlineMatches.size;
  const chosen = useOffset ? bestOffsetMatches : inlineMatches;
  const chosenDuplicate = useOffset ? bestOffsetDuplicate : inlineDuplicate;
  const mode: 'inline' | 'offset' = useOffset ? 'offset' : 'inline';

  if (chosenDuplicate) {
    return { status: 'mixed_page', members: [] };
  }

  if (useOffset && bestOffsetMaxIdx >= bestOffsetMinIdx) {
    const checkStart = Math.max(0, bestOffsetMinIdx - 1);
    const checkEnd = Math.min(lines.length - 1, bestOffsetMaxIdx + 1);
    for (let i = checkStart; i <= checkEnd; i += 1) {
      if (bestOffsetUsedIndices.has(i)) continue;
      const stray = lines[i];
      if (stray !== undefined && parseCandidateName(stray) !== null) {
        return { status: 'mixed_page', members: [] };
      }
    }
    if (todayYear !== null) {
      for (let i = 0; i < bestOffsetMinIdx; i += 1) {
        const introLine = lines[i];
        if (introLine !== undefined && hasPastYear(introLine, todayYear, todayMonth)) {
          return { status: 'mixed_page', members: [] };
        }
      }
    }
  }

  // Reject mixed contact labels (for example, "Email Casey Example" inside Avery Sample's card).
  let lastMatchedKey: string | null = null;
  const matchedKeySet = new Set<string>();
  for (const name of chosen.keys()) {
    const nk = holderNameKey(name);
    if (nk !== null) matchedKeySet.add(nk);
  }
  for (const rawLine of rawLines) {
    const parsedName = parseCandidateName(rawLine);
    if (parsedName !== null && chosen.has(parsedName)) {
      lastMatchedKey = holderNameKey(parsedName);
      continue;
    }
    const emailMatch = EMAIL_OR_CONTACT_NAME_RE.exec(rawLine);
    if (emailMatch?.[1] !== undefined && lastMatchedKey !== null) {
      const targetName = parseCandidateName(emailMatch[1]);
      const targetKey = targetName === null ? null : holderNameKey(targetName);
      if (targetKey !== null && targetKey !== lastMatchedKey && matchedKeySet.has(targetKey)) {
        return { status: 'mixed_page', members: [] };
      }
    }
  }

  const members: SchoolBoardLineMember[] = [];
  const emittedKeys = new Set<string>();
  for (const [name, roleLine] of chosen) {
    if (looksPersonal(name) || looksPersonal(roleLine)) continue;
    const holder = holderName(name);
    if (
      holder === null ||
      holder.first === null ||
      holder.last === null ||
      hasUnsafeComma(name, holder)
    ) {
      continue;
    }
    const nk = nameKey(holder.first, holder.last);
    if (nk !== null && emittedKeys.has(nk)) {
      return { status: 'mixed_page', members: [] };
    }
    if (nk !== null) emittedKeys.add(nk);
    const seatMatch = AREA_EXTRACT_RE.exec(roleLine);
    const seat = seatMatch?.[1] !== undefined ? words(seatMatch[1]) : null;
    members.push({ name, holder, roleLine, seat });
  }

  if (members.length < 3) {
    return { status: 'too_few', members: [] };
  }

  if (hasHiddenMemberName(html)) {
    return { status: 'mixed_page', members: [] };
  }

  // On 7-seat boards that also list an appointed non-member board secretary/treasurer
  // (8 names for 7 seats under Missouri RSMo 162.301), exclude the trailing non-member staff line.
  const filteredMembers =
    members.length === 8 &&
    members.filter((m) => NON_MEMBER_STAFF_ROLE_RE.test(m.roleLine)).length === 1
      ? members.filter((m) => !NON_MEMBER_STAFF_ROLE_RE.test(m.roleLine))
      : members;

  const presidents = filteredMembers.filter((m) => isPrimaryChairOrPresident(m.roleLine));
  const vicePresidents = filteredMembers.filter((m) => VICE_CHAIR_OR_PRESIDENT_RE.test(m.roleLine));
  if (filteredMembers.length > 13 || presidents.length > 1 || vicePresidents.length > 1) {
    return { status: 'mixed_page', members: [] };
  }

  const boardRoleMatches = filteredMembers.filter((m) =>
    /\b(?:trustee|member|director|area|district)\b/iu.test(m.roleLine),
  ).length;
  const status: SchoolBoardLineStatus =
    presidents.length === 1 || boardRoleMatches >= 3 ? 'ok' : 'no_head';

  return status === 'ok'
    ? { status, members: filteredMembers, mode }
    : { status, members: filteredMembers };
}

/**
 * Converts an `'ok'` `parseSchoolBoardLines` result into PII-filtered `DirectoryRow` entries
 * for a given school district.
 */
export function schoolBoardLinesToDirectoryRows(
  html: string,
  opts: {
    readonly directory: string;
    readonly state: string;
    readonly districtName: string;
    readonly county: string | null;
    readonly sourceUrl: string;
    readonly readOn: string;
  },
): {
  readonly status: SchoolBoardLineStatus;
  readonly rows: readonly DirectoryRow[];
  readonly droppedContact: number;
} {
  const parsed = parseSchoolBoardLines(html);
  if (parsed.status !== 'ok') {
    return { status: parsed.status, rows: [], droppedContact: 0 };
  }

  const rawRows: DirectoryRow[] = parsed.members.map((member) =>
    directoryRow({
      directory: opts.directory,
      unit: {
        state: opts.state,
        name: opts.districtName,
        kind: 'school_district',
        county: opts.county,
      },
      officeTitle: 'School Board Member',
      bodyName: `${opts.districtName} School Board`,
      seat: member.seat,
      holder: member.holder,
      role: member.roleLine,
      selection: 'elected',
      sourceUrl: opts.sourceUrl,
      quote: words(`${opts.districtName} | ${member.name} | ${member.roleLine}`),
      readOn: opts.readOn,
    }),
  );

  const clean = cleanRows(rawRows);
  return {
    status: parsed.status,
    rows: clean.rows,
    droppedContact: clean.droppedContact,
  };
}
