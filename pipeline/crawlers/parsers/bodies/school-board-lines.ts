// Winner-free school board page parser: reads visible lines from a district's public board page
// without needing a prior list of election winners. Pairs board role/area lines ("Board President",
// "Trustee, Area 3") with adjacent member names either inline ("Name, Role" / "Role: Name") or at
// a single consistent line offset across the page, while rejecting mixed pages, contact strings,
// and non-board navigation text.
import { load } from 'cheerio';
import { looksPersonal } from '@citizenrun/shared';

export type SchoolBoardLineStatus = 'ok' | 'too_few' | 'mixed_page' | 'no_head';

export type SchoolBoardLineMember = {
  readonly name: string;
  readonly role: string;
};

export type SchoolBoardLineResult = {
  readonly status: SchoolBoardLineStatus;
  readonly members: readonly SchoolBoardLineMember[];
};

const ROLE_CORE =
  "(?:(?:school )?(?:board|governing board)(?: of (?:education|trustees|directors))?(?:'s)?[ -]*)?(?:(?:1st|2nd|first|second|asst\\.?|assistant|deputy) )?(?:vice[- ]?(?:president|chair(?:man|woman|person)?)|president(?: pro tem)?|chair(?:man|woman|person)?|clerk|secretary|treasurer|parliamentarian|trustee|director|member(?: at large)?|legislative (?:liaison|representative)|board member)(?: of the board| elect)?";
const AREA_CORE =
  '(?:(?:trustee |director |board )?(?:area|district|zone|ward|seat|position|place|region|dist\\.?)(?: no\\.?)? ?#? ?(?:\\d{1,2}|[A-K])\\b|at[- ]large)';
const UNIT_CORE = `(?:${ROLE_CORE}|${AREA_CORE})`;
const ROLE_LINE = new RegExp(
  `^\\W*(?:represent(?:s|ing) )?${UNIT_CORE}(?:\\s*[/,&|:()–-]*\\s*(?:and )?${UNIT_CORE}){0,3}\\W*(?:\\(?\\d{4}.*)?$`,
  'iu',
);

const NAME_TOKEN =
  '(?:[A-Z][\\w’\'ñéíóáüö-]*\\.?|[“"(][A-Z][\\w’\' .-]*[”")]|de|del|la|van|von|der)';
const PERSON_NAME = new RegExp(
  `^(?:(?:Mr|Mrs|Ms|Miss|Dr|Rev|Hon|Pastor|Col|Judge)\\.? )?(${NAME_TOKEN}(?: ${NAME_TOKEN}){1,4})(?:,? (?:Jr|Sr|II|III|IV|Ph\\.?D|Ed\\.?D|Esq|M\\.?D|DDS|DVM|CPA)\\.?)*$`,
  'u',
);

const CONTACT_OR_UI_LINE =
  /@|\[email|^\(?\d{3}\)?[ .-]\d{3}|^(?:email|send|phone|call|view|read|bio|contact|click)\b/iu;

const STOP_WORDS: ReadonlySet<string> = new Set([
  'board',
  'school',
  'schools',
  'district',
  'education',
  'trustee',
  'trustees',
  'member',
  'members',
  'president',
  'vice',
  'clerk',
  'secretary',
  'treasurer',
  'chair',
  'term',
  'terms',
  'expires',
  'expire',
  'email',
  'phone',
  'contact',
  'meeting',
  'meetings',
  'agenda',
  'agendas',
  'minutes',
  'policy',
  'policies',
  'view',
  'profile',
  'read',
  'more',
  'home',
  'about',
  "district's",
  'superintendent',
  'principal',
  'committee',
  'committees',
  'elected',
  'january',
  'february',
  'march',
  'april',
  'may',
  'june',
  'july',
  'august',
  'september',
  'october',
  'november',
  'december',
  'street',
  'road',
  'avenue',
  'drive',
  'high',
  'middle',
  'elementary',
  'public',
  'central',
  'community',
  'county',
  'city',
  "county's",
  'news',
  'calendar',
  'staff',
  'skip',
  'main',
  'content',
  'our',
  'mission',
  'vision',
  'statement',
  'department',
  'office',
  'information',
  'governing',
  'election',
  'elections',
  'unified',
  'independent',
  'area',
  'zone',
  'ward',
  'position',
  'seat',
  'send',
  'message',
  'bio',
  'biography',
  'download',
  'photo',
  'click',
  'here',
  'meet',
  'council',
  'services',
  'administration',
  'resources',
  'welcome',
  'strategic',
  'plan',
  'budget',
  'finance',
  'video',
  'live',
  'stream',
  'township',
  'parent',
  'student',
  'students',
  'director',
  'directors',
  'represents',
  'currently',
  'vacant',
  'monday',
  'tuesday',
  'wednesday',
  'thursday',
  'friday',
  'assistant',
  'executive',
  "superintendent's",
  'liaison',
  'regular',
  'special',
]);

function toTitleCase(input: string): string {
  return input.toLowerCase().replace(/\b[a-z]/gu, (ch) => ch.toUpperCase());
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
      const merged = `${cur.replace(/-\s*$/u, '').trim()} ${next.trim()}`.replace(/\s+/gu, ' ');
      out.push(merged);
      i += 1;
      continue;
    }
    out.push(cur);
  }
  return out;
}

/** Extracts visible, contact-stripped lines from a school district board HTML page. */
export function extractBoardPageLines(html: string): string[] {
  const $ = load(html);
  $('script,style,noscript,svg,nav,footer,header,select').remove();
  // Insert explicit newlines around block/cell elements so adjacent cards stay cleanly separated.
  $(
    'p,div,li,tr,h1,h2,h3,h4,h5,h6,br,td,th,ul,table,section,article,figure,figcaption,dt,dd,button,a',
  ).each((_, el) => {
    $(el).prepend('\n').append('\n');
  });

  const text = $.root()
    .text()
    .replace(/\u00a0/gu, ' ')
    .replace(/[\u200b\u00ad\ufeff]/gu, '');

  const out: string[] = [];
  for (const raw of text.split('\n')) {
    const cleaned = raw
      .replace(/\s+/gu, ' ')
      .replace(/^[ •·*|]+|[ •·*|]+$/gu, '')
      .trim();
    if (cleaned === '') continue;
    if (CONTACT_OR_UI_LINE.test(cleaned) || looksPersonal(cleaned)) continue;
    if (out.length === 0 || out[out.length - 1] !== cleaned) {
      out.push(cleaned);
    }
  }
  return recombineSplitOfficerLines(out);
}

/** Normalizes a candidate name line, returning null for headings, stop words, or non-names. */
export function normalizeBoardPersonName(raw: string): string | null {
  let candidate = raw.replace(/^[ ,:–-]+|[ ,:–-]+$/gu, '').trim();
  if (candidate === '' || candidate.length > 48) return null;

  const lastFirst = /^([A-Z][\w’'-]+),\s*([A-Z][\w.]+(?: [A-Z]\.?)?)$/u.exec(candidate);
  if (lastFirst !== null) {
    candidate = `${lastFirst[2] ?? ''} ${lastFirst[1] ?? ''}`;
  }
  if (candidate === candidate.toUpperCase() && /[A-Z]/u.test(candidate)) {
    candidate = toTitleCase(candidate);
  }

  const match = PERSON_NAME.exec(candidate);
  const core = match?.[1];
  if (core === undefined) return null;

  const words = core.split(/\s+/u).map((w) => w.replace(/\.+$/u, '').toLowerCase());
  if (words.some((w) => STOP_WORDS.has(w))) return null;
  return core;
}

const INLINE_SEPARATORS = [', ', ' - ', ' – ', ' — ', ': ', ' | ', ' ('] as const;
const PRESIDING_ROLE = /(?<!vice )(?<!vice-)\b(?:president|chair(?:man|woman|person)?)\b/iu;
const BOARD_ROLE_HINT = /\b(?:trustee|member|director|area|district)\b/iu;

/**
 * Extracts school-board members from a public board HTML page without requiring an external
 * election winner list. Returns `status: 'ok'` only when between 3 and 13 distinct members match
 * with at most one board president/chair and clear governing-board role signals.
 */
export function parseSchoolBoardLines(html: string): SchoolBoardLineResult {
  const lines = extractBoardPageLines(html);
  const inline = new Map<string, string>();

  for (const line of lines) {
    for (const sep of INLINE_SEPARATORS) {
      const idx = line.indexOf(sep);
      if (idx < 0) continue;
      const a = line.slice(0, idx);
      const b = line.slice(idx + sep.length);
      for (const [nRaw, rRaw] of [
        [a, b],
        [b, a],
      ] as const) {
        const role = rRaw.replace(/[ )]+$/u, '').trim();
        const person = normalizeBoardPersonName(nRaw);
        if (person !== null && ROLE_LINE.test(role) && !inline.has(person)) {
          inline.set(person, role);
        }
      }
    }
  }

  const roleIndices: number[] = [];
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? '';
    if (line.length < 80 && ROLE_LINE.test(line)) {
      roleIndices.push(i);
    }
  }

  let bestOffset = new Map<string, string>();
  for (const delta of [-1, 1, -2, 2, -3] as const) {
    const candidate = new Map<string, string>();
    for (const idx of roleIndices) {
      const target = idx + delta;
      if (target < 0 || target >= lines.length) continue;
      const person = normalizeBoardPersonName(lines[target] ?? '');
      const role = lines[idx] ?? '';
      if (person !== null && !candidate.has(person)) {
        candidate.set(person, role);
      }
    }
    if (candidate.size > bestOffset.size) {
      bestOffset = candidate;
    }
  }

  const chosen = bestOffset.size > inline.size ? bestOffset : inline;
  if (chosen.size < 3) {
    return { status: 'too_few', members: [] };
  }

  const presidents = [...chosen.entries()].filter(
    ([, role]) => PRESIDING_ROLE.test(role) && !/\bvice\b/iu.test(role),
  );
  if (chosen.size > 13 || presidents.length > 1) {
    return { status: 'mixed_page', members: [] };
  }

  const roleSignalCount = [...chosen.values()].filter((r) => BOARD_ROLE_HINT.test(r)).length;
  const members: SchoolBoardLineMember[] = [...chosen.entries()].map(([name, role]) => ({
    name,
    role,
  }));

  if (presidents.length > 0 || roleSignalCount >= 3) {
    return { status: 'ok', members };
  }
  return { status: 'no_head', members };
}
