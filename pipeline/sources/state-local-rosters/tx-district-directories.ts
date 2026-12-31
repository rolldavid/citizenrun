// Shared WordPress special-district directory reader for Texas water, utility, water control,
// and fresh water supply districts (`tx-district-directory`).
//
// Reads the WordPress REST page feed (`/wp-json/wp/v2/pages`) across five shared district
// directories (`districtdirectory.org`, `sklawdistrictdata.org`, `districtdata.org`,
// `winsteadspecialdistricts.com`, `bli-tax.com`) with incremental `modified_after` support.
//
// Strict data quality & privacy gates:
// - Excludes template, test, and archive pages as well as `Temporary Board` (appointed) pages.
// - Strips staff/consultants (managers, attorneys, bookkeepers, engineers, operators) and
//   everything at or after `ex officio` lines.
// - Pairs terms strictly by 1:1 seat alignment (counting Vacant rows) or directly adjacent
//   tokens so terms never shift onto the wrong director.
// - Drops ended terms (`termEnd <= readOn` or month `< readOn.slice(0, 7)`) and Vacant names.
// - Refuses boards whose URL slug names a different Texas county than the district title.
// - Drops all contact data (`rowCarriesContact === false`).
import { IsoDateSchema, looksPersonal } from '@citizenrun/shared';
import { load } from 'cheerio';
import type { RunContext } from '../../lib/runner.ts';
import { resolveTxDistrictTermEnd } from '../sd-rosters.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  failureOf,
  hasUnsafeComma,
  holderName,
  isNonPersonDirectoryPhrase,
  isTermEndBeyondReaderFloor,
  readFailure,
  withoutContact,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['tx-district-directory'] as const;

export const TX_DISTRICT_DIRECTORY_HOSTS = [
  'districtdirectory.org',
  'sklawdistrictdata.org',
  'districtdata.org',
  'winsteadspecialdistricts.com',
  'bli-tax.com',
] as const;

export const TX_DISTRICT_DIRECTORIES: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'TX',
  name: 'Texas Shared Special-District Directories (WordPress Page Feeds)',
  publisher: 'Texas Special-District Legal & Tax Directories',
  url: 'https://districtdirectory.org/',
  hosts: [...TX_DISTRICT_DIRECTORY_HOSTS],
  form: 'json',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://districtdirectory.org/',
    sentence:
      'Public Texas special-district transparency pages published under Tex. Water Code § 49.062 and Tex. Tax Code § 26.18 naming current elected directors and term expiration dates.',
    readOn: '2026-12-26',
  },
  fields: ['officeTitle', 'bodyName', 'holder', 'role', 'termEnd', 'asOf'],
  notes:
    'Reads the five shared WordPress special-district directories via /wp-json/wp/v2/pages, leaving out temporary boards, staff/consultants, ex officio members, ended terms, vacant lines, county-mismatched pages, and all contact fields.',
};

const MAX_BYTES = 8_000_000;
const MAX_PAGES_PER_HOST = 20;

const MONTH_NUMBERS: Readonly<Record<string, number>> = {
  jan: 1,
  january: 1,
  feb: 2,
  february: 2,
  mar: 3,
  march: 3,
  apr: 4,
  april: 4,
  may: 5,
  jun: 6,
  june: 6,
  jul: 7,
  july: 7,
  aug: 8,
  august: 8,
  sep: 9,
  sept: 9,
  september: 9,
  oct: 10,
  october: 10,
  nov: 11,
  november: 11,
  dec: 12,
  december: 12,
};

const MONTH_PATTERN = `(?:${Object.keys(MONTH_NUMBERS).join('|')})\\.?`;

const ROLE_ATOM =
  '(?:1st |2nd |First |Second )?(?:Interim )?(?:(?:Assistant|Asst\\.?|Ass\\.|Deputy|Executive) )?(?:Vice[- ]?Pres(?:ident|\\.)|Pres(?:ident|\\.)|(?:Vice )?Sec(?:retary|\\.)|Treas(?:urer|\\.)|Vice[- ]?Chair(?:man|person|woman)?|Chair(?:man|person|woman)?|Director|Supervisor|Board Member|Investment Officer|Records Management Officer)';
const ROLE_RE_SRC = `${ROLE_ATOM}(?:\\s*(?:/|,|and|&|-|–|—)\\s*${ROLE_ATOM})*`;
const ROLE_PREFIX_RE = new RegExp(`^(${ROLE_RE_SRC})\\b\\s*[:,–—-]?\\s*(.*)$`, 'iu');
const ROLE_SUFFIX_RE = new RegExp(
  `^(.+?),?\\s*[–—-]?\\s*\\(?(${ROLE_RE_SRC})(?:\\s+and)?\\)?$`,
  'iu',
);

const STAFF_RE =
  /\b(?:general\s+manager|district\s+manager|safety\s+director|executive\s+director|attorney|bookkeeper|engineer|operator|administrator|auditor|assessor)\b/iu;

const STOP_RE =
  /^(?:(?:official\s+)?contact|budget|operator|tax |district operator|financial|audit|meeting|location|mailing|physical|next (?:director|election)|consultants?|notice|click|change in|phone|tax code|revenues?|expenses?)/iu;

const HEAD_RE =
  /^(?!.*\bcontact\s+information\b)(?:(?:current |temporary )?(?:board of (?:directors|supervisors)|directors|board members)(?: and (?:terms|officers))?|name(?:\s*(?:,|&|and|\/)\s*|\s+of\s+)(?:term(?:\s+of\s+office)?|office)\b.*)$/iu;

const MONTH_OR_SLASH_DATE_ATOM = `${MONTH_PATTERN},?\\s+\\d{1,2},?\\s+20\\d\\d|${MONTH_PATTERN},?\\s+20\\d\\d|\\d{1,2}/\\d{1,2}/(?:19|20)?\\d\\d(?!\\d)|\\d{1,2}/(?:19|20)?\\d\\d(?!\\d)`;
const DATE_ATOM = `${MONTH_OR_SLASH_DATE_ATOM}|20\\d\\d`;
const DATE_FIND_RE = new RegExp(DATE_ATOM, 'giu');
const TERM_RE = new RegExp(
  `[(,–—-]?\\s*(?:current\\s+)?\\b(?:(?:terms?(?: of office)?|expir\\w+|ends?|exp)\\b\\W*)+(?:${DATE_ATOM})?(?:\\s*(?:–|—|-|to|through|thru)\\s*(?:${DATE_ATOM}))?\\s*\\)?|\\(?\\s*(?:${DATE_ATOM})\\s*(?:–|—|-|to|through|thru)\\s*(?:${DATE_ATOM})\\s*\\)?|\\(\\s*(?:${DATE_ATOM})\\s*\\)|(?:[,–—-]\\s*)(?:${MONTH_OR_SLASH_DATE_ATOM})\\s*$|TBD\\)?|^(?:${DATE_ATOM})$`,
  'iu',
);

const NAME_SHAPE_RE =
  /^(?:(?:Mr|Mrs|Ms|Dr|MR|MRS|MS|DR)\.? )?[A-Z][\w.’'“”‘"-]*(?: (?:[(“‘"'][“‘"']?[\w.’'-]+[”’"']?[)”’"']?|[A-Za-z][\w.’'“”"-]*,?)){1,5}[.)]?$/u;

const NON_NAME_WORDS_RE =
  /\b(?:district|suite|street|texas|section|board|llp|inc|for|of|here|information|office|tax|candidates?|certificate|water)\b/iu;

const ALL_CAPS_NON_NAME_WORDS_RE =
  /\b(?:county|municipal|utility|mud|wcid|fwsd|term|expir\w+|contact|address|phone|email|schedule|meeting|election|official|notice|member|position|title|name|none|applicable|available|pending|tbd|tba|director)\b/iu;

const SKIP_PAGE_RE = /\b(?:template|test|archive)\b/iu;
const SKIP_LINE_RE =
  /^(?:\((?:section|hb|tex\.)\b|e-?mail\b|\S+@\S+$|(?:name(?:\s+of\s+(?:director|board\s+member|member|office))?|director(?:'s)?\s+name|board\s+member(?:'s)?\s+name|member\s+name|office(?:\s+held)?|title|role|positions?|term(?:\s+(?:of\s+office|expires?|expiration|ends?|end|dates?))?|current\s+term|expiration(?:\s+date)?|elected|appointed)$)/iu;
const TABLE_HEADER_FOLLOW_RE =
  /^(?:name(?:\s+of\s+(?:director|board\s+member|member|office))?|office(?:\s+held)?|title|role|positions?|term(?:\s+(?:of\s+office|expires?|expiration|ends?|end|dates?))?|current\s+term|expiration(?:\s+date)?)$/iu;
const FIELD_LABEL_RE =
  /^(?:(?:(?:director|board\s+member|member)\s+)?name|(?:name\s+of\s+)?office|title|role)\s*:\s*/iu;
const POSITION_ATOM = '(?:Position|Pos\\.?|Place|Seat)(?:\\s*(?:No\\.?|#))?\\s*\\d+';
const POSITION_PREFIX_RE = new RegExp(`^\\(?${POSITION_ATOM}\\)?\\s*[:,–—-]?\\s*`, 'iu');
const POSITION_INLINE_RE = new RegExp(`\\(?${POSITION_ATOM}\\)?`, 'giu');
const BARE_POSITION_RE = new RegExp(`^\\(?${POSITION_ATOM}\\)?$`, 'iu');
const EX_OFFICIO_RE = /\bex.?officio\b/iu;

const TITLE_COUNTY_RE = /\b([A-Za-z]+(?:\s+[A-Za-z]+)?)\s+(?:County|Co\.?)\b/iu;
const URL_COUNTY_RE = /(?:^|\/|-)([a-z]+(?:-[a-z]+)?)-county(?:-|$|\/)/iu;

const KNOWN_TX_COUNTIES: ReadonlySet<string> = new Set([
  'bastrop',
  'bell',
  'bexar',
  'brazoria',
  'brazos',
  'caldwell',
  'cameron',
  'chambers',
  'collin',
  'comal',
  'dallas',
  'denton',
  'el paso',
  'ellis',
  'fort bend',
  'galveston',
  'grayson',
  'guadalupe',
  'harris',
  'hays',
  'henderson',
  'hidalgo',
  'hood',
  'hunt',
  'jefferson',
  'johnson',
  'kaufman',
  'kendall',
  'liberty',
  'medina',
  'montgomery',
  'nueces',
  'orange',
  'parker',
  'randall',
  'rockwall',
  'smith',
  'tarrant',
  'travis',
  'waller',
  'williamson',
  'wise',
]);

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function htmlLines(renderedHtml: string): string[] {
  const withoutShortcodes = renderedHtml.replace(/\[\/?vc_[^\]]*\]/gu, '\n');
  const withBreaks = withoutShortcodes.replace(/<[^>]+>/gu, '\n');
  const decoded = load(`<div>${withBreaks}</div>`).text();
  return decoded
    .split('\n')
    .map((line) => words(line).replace(/^[:*\u200b\s]+|[:*\u200b\s]+$/gu, ''))
    .filter((line) => line !== '');
}

function parseTermDateText(raw: string): string | null {
  const matches = raw.match(DATE_FIND_RE);
  if (!matches || matches.length === 0) return null;
  const last = matches[matches.length - 1] ?? '';
  const parts = last
    .trim()
    .split(/[/\s,]+/u)
    .filter(Boolean);
  const parseYear = (v: string): number => (v.length === 4 ? Number(v) : 2000 + Number(v));
  const parseMonth = (v: string): number => {
    const clean = v.replace(/\.$/u, '').toLowerCase();
    if (/^[a-z]+$/u.test(clean)) {
      return MONTH_NUMBERS[clean] ?? 0;
    }
    return Number(v);
  };
  if (parts.length === 3) {
    const m = parseMonth(parts[0] ?? '');
    const d = Number(parts[1] ?? '');
    const y = parseYear(parts[2] ?? '');
    if (m < 1 || m > 12 || d < 1 || d > 31) return null;
    const iso = `${String(y)}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    return IsoDateSchema.safeParse(iso).success ? iso : null;
  }
  if (parts.length === 2) {
    const m = parseMonth(parts[0] ?? '');
    const y = parseYear(parts[1] ?? '');
    if (m < 1 || m > 12 || y < 1990 || y > 2100) return null;
    return `${String(y)}-${String(m).padStart(2, '0')}`;
  }
  if (parts.length === 1 && /^20\d\d$/u.test(parts[0] ?? '')) {
    return parts[0] ?? null;
  }
  return null;
}

type Token =
  | { readonly kind: 'N'; readonly value: string }
  | { readonly kind: 'R'; readonly value: string }
  | { readonly kind: 'T'; readonly value: string }
  | { readonly kind: 'X' }
  | { readonly kind: '?'; readonly value: string };

function normalizeAllCapsName(raw: string): string {
  if (raw !== raw.toUpperCase() || !/[A-Z]/u.test(raw)) return raw;
  const parts = raw.split(' ');
  return parts
    .map((token, idx) => {
      const trailingComma = token.endsWith(',') ? ',' : '';
      const core = trailingComma ? token.slice(0, -1) : token;
      if (idx === parts.length - 1 && /^(?:II|III|IV|V|VI)$/u.test(core)) {
        return `${core}${trailingComma}`;
      }
      if (idx === parts.length - 1 && /^(?:JR|SR)\.?$/u.test(core)) {
        const title = core.charAt(0) + core.slice(1).toLowerCase();
        return `${title}${trailingComma}`;
      }
      if (/^[A-Z]\.$/u.test(core)) {
        return `${core}${trailingComma}`;
      }
      const titled = core.replace(/[A-Z]+/gu, (seg) => seg.charAt(0) + seg.slice(1).toLowerCase());
      return `${titled}${trailingComma}`;
    })
    .join(' ');
}

function tokenizeBoardBlock(lines: readonly string[]): Token[] {
  const tokens: Token[] = [];
  for (let idx = 0; idx < lines.length; idx += 1) {
    const line = lines[idx] ?? '';
    if (SKIP_LINE_RE.test(line)) continue;
    // Skip a table column header such as "Director" or "Board Member" before any member name appears.
    if (
      /^(?:director|board\s+member)$/iu.test(line) &&
      !tokens.some((t) => t.kind === 'N') &&
      TABLE_HEADER_FOLLOW_RE.test(lines[idx + 1] ?? '')
    ) {
      continue;
    }
    if (STOP_RE.test(line) && !/^(?:operator|contact)\b.*(?:president|secretary)/iu.test(line)) {
      break;
    }
    if (EX_OFFICIO_RE.test(line)) {
      tokens.push({ kind: 'X' });
      continue;
    }
    if (STAFF_RE.test(line)) {
      if (tokens.length > 0 && tokens[tokens.length - 1]?.kind === 'N') {
        tokens.pop();
      }
      continue;
    }
    const parts = line.split(/(?<=20\d\d\))\s+(?=[A-Z])|(?<=20\d\d)\s+(?=[A-Z][a-z]+ [A-Z])/u);
    for (const rawPart of parts) {
      let part = rawPart.replace(FIELD_LABEL_RE, '').trim();
      const termMatch = TERM_RE.exec(part);
      const hasTerm = termMatch !== null;
      const parsedTerm =
        termMatch !== null
          ? (parseTermDateText(termMatch[0]) ??
            (termMatch[0].includes('TBD') || line.includes('TBD') ? 'TBD' : null))
          : null;
      if (termMatch !== null) {
        part =
          `${part.slice(0, termMatch.index)} ${part.slice(termMatch.index + termMatch[0].length)}`
            .replace(/\(\s*\)/gu, '')
            .replace(/^[ ,(–—\-:]+|[ ,)–—\-:]+$/gu, '')
            .trim();
      }
      part = part.replace(POSITION_PREFIX_RE, '').trim();

      let role: string | null = null;
      let name: string | null = null;
      const prefix = part ? ROLE_PREFIX_RE.exec(part) : null;
      if (prefix !== null) {
        role = prefix[1] ?? null;
        name = prefix[2] ?? null;
      } else if (part) {
        const suffix = ROLE_SUFFIX_RE.exec(part);
        if (suffix !== null) {
          name = suffix[1] ?? null;
          role = suffix[2] ?? null;
        } else {
          name = part;
        }
      }
      const cleanName = (name ?? '')
        .replace(POSITION_INLINE_RE, '')
        .replace(/^[ ,–—\-:]+|[ ,–—\-:]+$/gu, '')
        .trim();
      if (role === null && BARE_POSITION_RE.test(part)) continue;
      if (/^vacan/iu.test(cleanName)) {
        tokens.push({ kind: 'N', value: 'VACANT' });
      } else if (
        cleanName !== '' &&
        NAME_SHAPE_RE.test(cleanName) &&
        !NON_NAME_WORDS_RE.test(cleanName) &&
        !isNonPersonDirectoryPhrase(cleanName) &&
        (cleanName !== cleanName.toUpperCase() || !ALL_CAPS_NON_NAME_WORDS_RE.test(cleanName))
      ) {
        tokens.push({ kind: 'N', value: normalizeAllCapsName(cleanName) });
      } else if (cleanName !== '' && !hasTerm && role === null) {
        tokens.push({ kind: '?', value: cleanName });
      }
      if (role !== null && role.trim() !== '') {
        tokens.push({ kind: 'R', value: words(role) });
      }
      if (parsedTerm !== null) {
        tokens.push({ kind: 'T', value: parsedTerm });
      }
    }
  }
  return tokens;
}

export type ParsedTxDirectoryMember = {
  readonly name: string;
  readonly role: string | null;
  readonly term: string | null;
};

export type ParsedTxDirectoryBoard = {
  readonly board: readonly ParsedTxDirectoryMember[];
  readonly temporary: boolean;
  readonly unpairedTerms: number;
  readonly unread: readonly string[];
};

/** Parses the strongest board-of-directors block out of rendered WordPress page HTML. */
export function parseTxDirectoryBoardHtml(renderedHtml: string): ParsedTxDirectoryBoard | null {
  const lines = htmlLines(renderedHtml);
  let best: ParsedTxDirectoryBoard | null = null;
  for (let i = 0; i < lines.length; i += 1) {
    const heading = lines[i] ?? '';
    if (!HEAD_RE.test(heading)) continue;
    let tokens = tokenizeBoardBlock(lines.slice(i + 1, i + 81));
    const exIdx = tokens.findIndex((t) => t.kind === 'X');
    if (exIdx >= 0) tokens = tokens.slice(0, exIdx);
    const names = tokens
      .filter((t): t is { kind: 'N'; value: string } => t.kind === 'N')
      .map((t) => t.value);
    const roles = tokens
      .filter((t): t is { kind: 'R'; value: string } => t.kind === 'R')
      .map((t) => t.value);
    let terms = tokens
      .filter((t): t is { kind: 'T'; value: string } => t.kind === 'T')
      .map((t) => t.value);
    if (terms.length !== names.length) {
      const near: (string | null)[] = [];
      for (const tok of tokens) {
        if (tok.kind === 'N') near.push(null);
        else if (tok.kind === 'T' && near.length > 0 && near[near.length - 1] === null) {
          near[near.length - 1] = tok.value;
        }
      }
      const sig = tokens.map((t) => t.kind).join(' ');
      if (terms.length > 0 && !/N T T|N R T T/u.test(sig)) {
        terms = near.map((v) => v ?? 'TBD');
      }
    }
    const board: ParsedTxDirectoryMember[] = names.map((name, j) => ({
      name,
      role: roles.length === names.length ? (roles[j] ?? null) : null,
      term: terms.length === names.length && terms[j] !== 'TBD' ? (terms[j] ?? null) : null,
    }));
    const candidate: ParsedTxDirectoryBoard = {
      board,
      temporary: /^temporary\b/iu.test(heading),
      unpairedTerms: terms.length === names.length ? 0 : terms.length,
      unread: tokens
        .filter((t): t is { kind: '?'; value: string } => t.kind === '?')
        .map((t) => t.value)
        .slice(0, 5),
    };
    if (board.length > 0 && (best === null || board.length > best.board.length)) {
      best = candidate;
    }
  }
  return best;
}

export type WpPageItem = {
  readonly link?: string;
  readonly modified?: string;
  readonly title?: { readonly rendered?: string };
  readonly content?: { readonly rendered?: string };
};

function normalizeCountyFromText(raw: string): string | null {
  const normalized = raw.toLowerCase().replace(/-/gu, ' ').replace(/\s+/gu, ' ').trim();
  if (!KNOWN_TX_COUNTIES.has(normalized)) return null;
  const titled = normalized
    .split(' ')
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');
  return `${titled} County`;
}

function detectTitleAndUrlCounty(
  title: string,
  link: string,
): { readonly county: string | null; readonly countyConflict: boolean } {
  const titleMatch = TITLE_COUNTY_RE.exec(title);
  const titleCounty = titleMatch?.[1] ? normalizeCountyFromText(titleMatch[1]) : null;
  let path = '';
  try {
    path = new URL(link).pathname.toLowerCase();
  } catch {
    path = link.toLowerCase();
  }
  const urlMatch = URL_COUNTY_RE.exec(path);
  const urlCounty = urlMatch?.[1] ? normalizeCountyFromText(urlMatch[1]) : null;
  if (titleCounty !== null && urlCounty !== null && titleCounty !== urlCounty) {
    return { county: titleCounty, countyConflict: true };
  }
  return { county: titleCounty ?? urlCounty, countyConflict: false };
}

function isTermTooFarAhead(term: string | null, readOn: string): boolean {
  if (term === null) return false;
  const readYear = Number.parseInt(readOn.slice(0, 4), 10);
  if (!Number.isFinite(readYear)) return false;
  const maxYear = readYear + 6;
  if (/^\d{4}-\d{2}-\d{2}$/u.test(term)) {
    return term > `${String(maxYear)}${readOn.slice(4)}`;
  }
  if (/^\d{4}-\d{2}$/u.test(term)) {
    return term > `${String(maxYear)}-${readOn.slice(5, 7)}`;
  }
  if (/^\d{4}$/u.test(term)) {
    return Number.parseInt(term, 10) > maxYear;
  }
  return false;
}

function isTermEnded(term: string | null, readOn: string): boolean {
  if (term === null) return false;
  if (/^\d{4}-\d{2}$/u.test(term)) {
    const resolved = resolveTxDistrictTermEnd(term);
    if (resolved !== null) return isTermEndBeyondReaderFloor(resolved, readOn);
  }
  return isTermEndBeyondReaderFloor(term, readOn);
}

/**
 * Parses a WordPress REST `/wp-json/wp/v2/pages` JSON array from one of the five shared Texas
 * district directories into PII-free `DirectoryRow` records.
 */
export function parseTxDistrictDirectoryPages(
  pages: readonly WpPageItem[],
  opts: { readonly readOn: string },
): {
  readonly rows: readonly DirectoryRow[];
  readonly droppedContact: number;
  readonly skippedTemporary: number;
  readonly skippedEnded: number;
  readonly skippedCountyConflict: number;
  readonly unread: readonly string[];
} {
  if (!IsoDateSchema.safeParse(opts.readOn).success) {
    return {
      rows: [],
      droppedContact: 0,
      skippedTemporary: 0,
      skippedEnded: 0,
      skippedCountyConflict: 0,
      unread: [],
    };
  }
  const rawRows: DirectoryRow[] = [];
  const unread: string[] = [];
  let skippedTemporary = 0;
  let skippedEnded = 0;
  let skippedCountyConflict = 0;

  for (const page of pages) {
    const link = page.link?.trim() ?? '';
    const titleHtml = page.title?.rendered ?? '';
    const contentHtml = page.content?.rendered ?? '';
    if (link === '' || titleHtml === '' || contentHtml === '') continue;

    const title = words(load(`<div>${titleHtml}</div>`).text());
    if (title === '' || looksPersonal(title) || SKIP_PAGE_RE.test(`${title} ${link}`)) continue;

    const { county, countyConflict } = detectTitleAndUrlCounty(title, link);
    if (countyConflict) {
      skippedCountyConflict += 1;
      continue;
    }

    const parsed = parseTxDirectoryBoardHtml(contentHtml);
    if (parsed === null) continue;
    if (parsed.temporary) {
      skippedTemporary += 1;
      continue;
    }

    const modifiedRaw = (page.modified ?? '').slice(0, 10);
    const asOf = IsoDateSchema.safeParse(modifiedRaw).success ? modifiedRaw : opts.readOn;
    const seen = new Set<string>();

    for (const member of parsed.board) {
      if (member.name === 'VACANT') continue;
      if (isTermEnded(member.term, opts.readOn)) {
        skippedEnded += 1;
        continue;
      }
      if (looksPersonal(member.name)) continue;
      const holder = holderName(member.name);
      if (
        holder === null ||
        holder.first === null ||
        holder.last === null ||
        hasUnsafeComma(member.name, holder)
      ) {
        unread.push(`${title} | ${member.name}`);
        continue;
      }
      const dedupKey = `${title.toLowerCase()}|${holder.full.toLowerCase()}`;
      if (seen.has(dedupKey)) continue;
      seen.add(dedupKey);

      const rawResolvedTerm =
        member.term === null
          ? null
          : /^\d{4}-\d{2}-\d{2}$/u.test(member.term)
            ? member.term
            : /^\d{4}-\d{2}$/u.test(member.term)
              ? (resolveTxDistrictTermEnd(member.term) ?? member.term)
              : null;
      const resolvedTerm = isTermTooFarAhead(rawResolvedTerm, opts.readOn) ? null : rawResolvedTerm;

      const quoteParts = [
        title,
        holder.full,
        ...(member.role ? [member.role] : []),
        ...(resolvedTerm !== null && member.term ? [`Term: ${member.term}`] : []),
      ];

      rawRows.push(
        directoryRow({
          directory: TX_DISTRICT_DIRECTORIES.key,
          unit: {
            state: 'TX',
            name: title,
            kind: 'special_district',
            county,
          },
          officeTitle: 'Board of Directors',
          bodyName: `${title} Board of Directors`,
          holder,
          role: member.role,
          termEnd: resolvedTerm,
          bodyPage: link,
          sourceUrl: link,
          quote: words(quoteParts.join(' | ')),
          readOn: opts.readOn,
          asOf,
        }),
      );
    }
  }

  rawRows.sort(
    (a, b) =>
      byteOrder(a.unit.name, b.unit.name) || byteOrder(a.holder?.full ?? '', b.holder?.full ?? ''),
  );
  const clean = cleanRows(rawRows);
  return {
    rows: clean.rows,
    droppedContact: clean.droppedContact,
    skippedTemporary,
    skippedEnded,
    skippedCountyConflict,
    unread: withoutContact(unread),
  };
}

/** Builds the WordPress REST API pages URL for one shared directory host. */
export function txDistrictDirectoryApiUrl(
  host: string,
  page: number,
  modifiedAfter?: string,
): string {
  const params = new URLSearchParams({
    per_page: '100',
    page: String(page),
    _fields: 'id,link,title,modified,content',
  });
  if (modifiedAfter) {
    params.set('modified_after', modifiedAfter);
  }
  return `https://${host}/wp-json/wp/v2/pages?${params.toString()}`;
}

/** Streams all five shared Texas district directories via WordPress REST page feeds. */
export async function readTxDistrictDirectories(
  ctx: Pick<RunContext, 'fetcher' | 'today'>,
  opts: {
    readonly hosts?: readonly string[];
    readonly modifiedAfter?: string;
    readonly maxPagesPerHost?: number;
  } = {},
): Promise<DirectoryRead> {
  const directory = TX_DISTRICT_DIRECTORIES.key;
  const hosts = opts.hosts ?? TX_DISTRICT_DIRECTORY_HOSTS;
  const maxPages = Math.max(1, opts.maxPagesPerHost ?? MAX_PAGES_PER_HOST);

  const allRows: DirectoryRow[] = [];
  const refused: string[] = [];
  const failed: string[] = [];
  const unreadLines: string[] = [];
  let documents = 0;
  let droppedContact = 0;

  for (const host of hosts) {
    for (let page = 1; page <= maxPages; page += 1) {
      const url = txDistrictDirectoryApiUrl(host, page, opts.modifiedAfter);
      const chunks: Uint8Array[] = [];
      const streamed = await ctx.fetcher.stream(
        {
          url,
          class: 'adapter',
          state: 'TX',
          maxBytes: MAX_BYTES,
          transientStream: true,
        },
        async (body) => {
          for await (const chunk of body) {
            if (!(chunk instanceof Uint8Array)) return 'abort';
            chunks.push(chunk);
          }
          return 'done';
        },
      );
      if (streamed.kind !== 'streamed') {
        const fail = readFailure(directory, failureOf(url, streamed));
        if (fail.kind === 'refused') refused.push(fail.url);
        else failed.push(url);
        break;
      }
      if (streamed.status === 400) {
        // WordPress returns 400 `rest_post_invalid_page_number` after the last page.
        break;
      }
      if (streamed.aborted || streamed.status !== 200) {
        failed.push(streamed.finalUrl);
        break;
      }
      let json: unknown;
      try {
        json = JSON.parse(Buffer.from(Buffer.concat(chunks)).toString('utf8'));
      } catch {
        failed.push(streamed.finalUrl);
        break;
      }
      if (!Array.isArray(json)) {
        failed.push(streamed.finalUrl);
        break;
      }
      documents += 1;
      const parsed = parseTxDistrictDirectoryPages(json as WpPageItem[], { readOn: ctx.today });
      allRows.push(...parsed.rows);
      droppedContact += parsed.droppedContact;
      unreadLines.push(...parsed.unread);
      if (json.length < 100) break;
    }
  }

  if (documents === 0) {
    if (refused.length > 0 && failed.length === 0) {
      return {
        kind: 'refused',
        directory,
        url: refused[0] ?? TX_DISTRICT_DIRECTORIES.url,
        status: null,
      };
    }
    if (failed.length > 0) {
      return { kind: 'fetch_error', directory, url: failed[0] ?? TX_DISTRICT_DIRECTORIES.url };
    }
    return { kind: 'format', directory, url: TX_DISTRICT_DIRECTORIES.url };
  }

  const clean = cleanRows(allRows);
  return {
    kind: 'ok',
    directory,
    rows: clean.rows,
    counts: countsOf(
      clean.rows,
      documents,
      droppedContact + clean.droppedContact,
      unreadLines.length,
    ),
    refused,
    failed,
    unreadLines: withoutContact(unreadLines),
  };
}
