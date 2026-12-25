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
import { looksPersonal } from '@citizenrun/shared';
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
  /@|\[email|^\(?\d{3}\)?[ .-]\d{3}|^(?:email|send|phone|call|view|read|bio|contact|click)\b/iu;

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
    "wednesday thursday friday assistant executive superintendent's liaison regular special"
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

/** Extracts visible, deduplicated non-contact text lines from an HTML board page. */
export function extractVisibleBoardLines(html: string): string[] {
  const $ = load(html);
  $('script, style, noscript, svg, nav, footer, header, select').remove();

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

/**
 * Parses a school board HTML page into `(status, members)` without requiring a winner list.
 * Enforces board size bounds (`3..13`) and at most one board president/chair.
 */
export function parseSchoolBoardLines(html: string): SchoolBoardLineResult {
  const lines = extractVisibleBoardLines(html);
  const inlineMatches = new Map<string, string>();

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
        if (parsedName !== null && !inlineMatches.has(parsedName)) {
          inlineMatches.set(parsedName, cleanedRole);
        }
      }
    }
  }

  const roleIndices = lines
    .map((line, index) => ({ line, index }))
    .filter(({ line }) => ROLE_LINE_RE.test(line) && line.length < 80)
    .map(({ index }) => index);

  let bestOffsetMatches = new Map<string, string>();
  for (const offset of OFFSETS) {
    const candidate = new Map<string, string>();
    for (const idx of roleIndices) {
      const targetLine = lines[idx + offset];
      const roleLine = lines[idx];
      if (targetLine === undefined || roleLine === undefined) continue;
      const parsedName = parseCandidateName(targetLine);
      if (parsedName !== null && !candidate.has(parsedName)) {
        candidate.set(parsedName, roleLine);
      }
    }
    if (candidate.size > bestOffsetMatches.size) {
      bestOffsetMatches = candidate;
    }
  }

  const chosen = bestOffsetMatches.size > inlineMatches.size ? bestOffsetMatches : inlineMatches;

  const members: SchoolBoardLineMember[] = [];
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
    const seatMatch = AREA_EXTRACT_RE.exec(roleLine);
    const seat = seatMatch?.[1] !== undefined ? words(seatMatch[1]) : null;
    members.push({ name, holder, roleLine, seat });
  }

  if (members.length < 3) {
    return { status: 'too_few', members: [] };
  }

  const presidents = members.filter((m) => isPrimaryChairOrPresident(m.roleLine));
  if (members.length > 13 || presidents.length > 1) {
    return { status: 'mixed_page', members: [] };
  }

  const boardRoleMatches = members.filter((m) =>
    /\b(?:trustee|member|director|area|district)\b/iu.test(m.roleLine),
  ).length;
  const status: SchoolBoardLineStatus =
    presidents.length === 1 || boardRoleMatches >= 3 ? 'ok' : 'no_head';

  return { status, members };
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
